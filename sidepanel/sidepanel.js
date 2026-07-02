// Side-panel bid helper. Runs as an extension page (own document), so it cannot
// touch the Freelancer page DOM directly: it pulls the scraped project from the
// active tab's content script and asks that content script to fill / submit.
const TAG = "[FBH:panel]";
const $ = id => document.getElementById(id);

const state = { tabId: null, project: null, settings: null, bidProjects: new Set(), draftSeq: 0 };

// Once a bid is placed, freeze that project so nothing overwrites its values,
// and save it to the persistent bid history (with the verdict snapshot and the
// exact amount / days / proposal that went out).
async function markBidPlaced() {
  const p = state.project;
  if (!p) return;
  state.bidProjects.add(p.id);
  let url = "";
  try { url = (await activeTab())?.url || ""; } catch { /* opaque url */ }
  const v = state.lastVerdict || {};
  const verdict = (v.profileFit != null || v.scamRisk != null || v.recommendation)
    ? { profileFit: v.profileFit ?? null, scamRisk: v.scamRisk ?? null, recommendation: v.recommendation || null }
    : null;
  try {
    await FBH.storage.recordBid(p.id, {
      title: p.title,
      url,
      amount: parseFloat($("fbh-amount").value) || null,
      days: parseInt($("fbh-days").value, 10) || null,
      currency: p.currency || "",
      type: p.type || "fixed",
      budget: p.budget || null,
      skills: (p.skills || []).slice(0, 12),
      proposal: $("fbh-proposal").value || "",
      verdict
    });
  } catch (e) {
    console.warn(TAG, "could not save bid to history", e);
  }
}

function show(view) { // "empty" | "helper" | "profile"
  $("fbh-empty").hidden = view !== "empty";
  $("fbh-helper").hidden = view !== "helper";
  $("fbh-profile").hidden = view !== "profile";
}
function showEmpty(msg) {
  $("fbh-empty").textContent = msg;
  show("empty");
}
function showHelper() { show("helper"); }
function status(s) { $("fbh-status").textContent = s || ""; }

// ---- Theme (dark / light) -------------------------------------------------
function effectiveTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "light" || t === "dark") return t;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(pref) {
  if (pref === "light" || pref === "dark") document.documentElement.setAttribute("data-theme", pref);
  else document.documentElement.removeAttribute("data-theme"); // "auto" -> follow the OS
  const btn = $("fbh-theme");
  if (btn) btn.textContent = effectiveTheme() === "dark" ? "☀" : "🌙"; // sun when dark, moon when light
}
async function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  await FBH.storage.patch({ theme: next });
  if (state.settings) state.settings.theme = next;
  applyTheme(next);
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

// Returns the content script's response, or null if no content script is there
// (e.g. not a Freelancer tab, or the page is still loading).
async function sendToTab(tabId, msg) {
  if (tabId == null) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    return null;
  }
}

// Re-scrape the active tab so actions use the project currently on screen, not a
// possibly-stale cached one. Updates state.project and returns it.
async function syncProject() {
  const live = (await sendToTab(state.tabId, { type: "fbh-get-project" }))?.project;
  if (live && live.id && live.title) state.project = live;
  return state.project;
}

function standingFromSettings() {
  const p = state.settings?.profile || {};
  return {
    reviewCount: p.reviewCount,
    rating: p.rating,
    completedProjects: p.completedProjects,
    isNew: p.isNew
  };
}

// ---- Load / refresh -------------------------------------------------------
let refreshSeq = 0;
async function refresh(force = false) {
  const seq = ++refreshSeq;
  state.settings = await FBH.storage.get();
  applyTheme(state.settings.theme);
  $("fbh-enabled").checked = state.settings.enabled !== false;
  $("fbh-autoscrape").checked = state.settings.autoScrape !== false;

  if (state.settings.enabled === false) {
    state.project = null;
    showEmpty("Bid Helper is off — toggle it on above.");
    return;
  }

  const tab = await activeTab();
  if (seq !== refreshSeq) return;
  if (!tab) { showEmpty("No active tab."); return; }
  state.tabId = tab.id;

  // Profile page (/u/<username>) -> show the profile-capture view.
  let host = "", path = "";
  try { const u = new URL(tab.url || ""); host = u.hostname; path = u.pathname; } catch { /* opaque url */ }
  if (/(^|\.)freelancer\.com$/i.test(host) && /^\/(u|users)\//i.test(path)) {
    state.project = null;
    loadProfileView();
    return;
  }

  const resp = await sendToTab(tab.id, { type: "fbh-get-project" });
  if (seq !== refreshSeq) return;

  const project = resp?.project;
  if (!project || !project.id || !project.title) {
    state.project = null;
    showEmpty("Open a Freelancer project page to start.");
    return;
  }

  // Already bid on this project -> freeze it, never re-scrape (even on F5).
  if (state.bidProjects.has(project.id)) return;

  // No proposal textarea on the page (bid form gone / can't bid) -> don't
  // overwrite a project we've already loaded.
  if (!project.hasProposalField && state.project && state.project.id === project.id) return;

  // Same project already loaded -> keep the user's edits, don't reload, UNLESS
  // forced (a page reload / F5 should pull a fresh scrape).
  if (!force && state.project && state.project.id === project.id) return;
  await loadProject(project);
}

function hasBudget(p) {
  return (p.budgetMin != null && p.budgetMax != null) || p.averagePrice > 0;
}

// Amount + days are decided from the project, its budgets, and the bidder's
// standing (new / low-review bidders bid lower and faster to win).
function bidInputs(project) {
  const s = state.settings;
  const standing = standingFromSettings();
  return {
    amount: FBH.bidStrategy.amount({
      budgetMin: project.budgetMin,
      budgetMax: project.budgetMax,
      averagePrice: project.averagePrice,
      singleBudget: parseFloat(project.budget) || null,
      marginPercent: s.bidDefaults.marginPercent,
      criteria: s.criteria,
      projectType: project.type,
      standing
    }),
    days: FBH.bidStrategy.days({
      description: project.description,
      title: project.title,
      projectType: project.type,
      defaultDays: s.bidDefaults.deliveryDays,
      standing
    })
  };
}

// Write amount/days, but never clobber a value the user has manually edited.
// force=true (a fresh project load) always sets the fields. force=false (a
// same-project re-scrape) keeps a value the user typed for THIS project.
function applyBidFields(project, force = false) {
  const { amount, days } = bidInputs(project);
  const aEl = $("fbh-amount"), dEl = $("fbh-days");
  if (force || aEl.value === "" || aEl.value === String(state.lastAmount)) aEl.value = amount;
  if (force || dEl.value === "" || dEl.value === String(state.lastDays)) dEl.value = days;
  state.lastAmount = amount;
  state.lastDays = days;
}

const budgetSig = p => `${p.budgetMin}|${p.budgetMax}|${p.averagePrice}|${p.budget}`;

// Freelancer renders the budget a beat after the title and sometimes mis-parses
// on the first read. Re-scrape a few times and refresh the bid when the budget
// settles (without overwriting a value the user changed).
// Re-draft only when the description actually settled to something new and the
// user hasn't edited the proposal - so the bid always matches the real project.
function maybeRedraft(project) {
  const t = state.settings.verification || {};
  if (!t.autoDraftOnProjectPage) return;
  if ((project.description || "").trim().length < 40) return;            // still not a real description
  if ((project.description || "").trim() === (state.draftedDesc || "").trim()) return;
  const cur = $("fbh-proposal").value;
  if (cur !== "" && cur !== state.lastProposal) return;                  // user edited it - leave it
  autoDraft(project);
}

function scheduleRefresh(id, tries) {
  if (tries >= 3) return;
  setTimeout(async () => {
    if (state.project?.id !== id) return;
    if (state.bidProjects.has(id)) return;   // bid placed -> stop refreshing this project
    const resp = await sendToTab(state.tabId, { type: "fbh-get-project" });
    const fresh = resp?.project;
    if (fresh && fresh.id === id) {
      const budgetChanged = budgetSig(fresh) !== budgetSig(state.project);
      const descChanged = (fresh.description || "").trim() !== (state.project.description || "").trim();
      if (budgetChanged || descChanged) {
        state.project = fresh;
        $("fbh-project-title").textContent = fresh.title;
        if (budgetChanged) { applyBidFields(fresh); status("Bid updated from the project budget."); }
        if (descChanged) maybeRedraft(fresh);
      }
    }
    scheduleRefresh(id, tries + 1);
  }, 1300);
}

async function loadProject(project) {
  state.project = project;
  showHelper();
  $("fbh-project-title").textContent = project.title;
  resetVerdict();
  $("fbh-extra").value = state.settings.extraPrompt || "";
  $("fbh-proposal").value = "";

  // Manual mode: leave everything blank until the user clicks Draft with AI.
  if (state.settings.autoScrape === false) {
    $("fbh-amount").value = "";
    $("fbh-days").value = "";
    state.lastAmount = "";
    state.lastDays = "";
    $("fbh-verdict").querySelector(".fbh-rec").textContent = "Auto-build off";
    status("Click Draft with AI to build amount, days and proposal.");
    return;
  }

  applyBidFields(project, true); // fresh project -> recompute, ignore the prior project's manual edit
  runVerification();
  scheduleRefresh(project.id, 0);
}

// ---- Profile capture ------------------------------------------------------
function profileStatus(msg, isError = false) {
  const el = $("fbh-profile-status");
  el.textContent = msg || "";
  el.style.color = isError ? "#b91c1c" : "#16a34a";
}

function standingText(st) {
  if (!st) return "";
  const parts = [];
  if (st.reviewCount != null) parts.push(`${st.reviewCount} review${st.reviewCount === 1 ? "" : "s"}`);
  if (st.rating != null) parts.push(`rating ${st.rating}`);
  if (st.completedProjects != null) parts.push(`${st.completedProjects} completed`);
  if (st.isNew) parts.push("new");
  return parts.length ? `Standing: ${parts.join(", ")} — used to set a winning bid.` : "";
}
function renderStanding(st) {
  $("fbh-pf-standing").textContent = standingText(st);
}

function loadProfileView() {
  const s = state.settings;
  const name = s.bidDefaults?.yourName && s.bidDefaults.yourName !== "Your Name"
    ? s.bidDefaults.yourName : "";
  $("fbh-pf-name").value = name;
  $("fbh-pf-role").value = s.profile?.role || "";
  $("fbh-pf-years").value = s.profile?.experienceYears ?? "";
  $("fbh-pf-rate").value = s.profile?.hourlyRate ?? "";
  $("fbh-pf-skills").value = (s.profile?.coreSkills || []).join(", ");
  renderStanding(standingFromSettings());
  profileStatus("");
  show("profile");
}

async function saveProfileFields() {
  const name = $("fbh-pf-name").value.trim();
  const skills = $("fbh-pf-skills").value.split(",").map(x => x.trim()).filter(Boolean);
  await FBH.storage.patch({
    profile: {
      role: $("fbh-pf-role").value.trim(),
      experienceYears: parseInt($("fbh-pf-years").value, 10) || 0,
      hourlyRate: parseFloat($("fbh-pf-rate").value) || 0,
      coreSkills: skills
    },
    bidDefaults: { yourName: name || "Your Name" }
  });
  state.settings = await FBH.storage.get();
}

async function grabProfile() {
  profileStatus("Reading this page…");
  const resp = await sendToTab(state.tabId, { type: "fbh-get-bidder-profile" });
  const p = resp?.profile;
  if (!p) {
    profileStatus("Couldn't read this page. Open your Freelancer profile (the /u/ page) and try again.", true);
    return;
  }
  if (p.yourName) $("fbh-pf-name").value = p.yourName;
  if (p.role) $("fbh-pf-role").value = p.role;
  if (p.experienceYears != null) $("fbh-pf-years").value = p.experienceYears;
  if (p.hourlyRate != null) $("fbh-pf-rate").value = p.hourlyRate;
  if (p.coreSkills?.length) $("fbh-pf-skills").value = p.coreSkills.join(", ");

  await saveProfileFields();                  // remember editable fields
  await FBH.storage.patch({                   // remember standing (not user-editable)
    profile: {
      reviewCount: p.reviewCount ?? null,
      rating: p.rating ?? null,
      completedProjects: p.completedProjects ?? null,
      isNew: !!p.isNew
    }
  });
  state.settings = await FBH.storage.get();
  renderStanding(standingFromSettings());

  const caught = [
    p.yourName && "name", p.hourlyRate != null && "rate",
    p.role && "role", p.coreSkills?.length && "skills",
    p.reviewCount != null && "standing"
  ].filter(Boolean).join(", ");
  profileStatus(`Captured ${caught || "what it could"} and saved. Edit anything and click Save.`);
}

// ---- Verdict --------------------------------------------------------------
function resetVerdict() {
  const v = $("fbh-verdict");
  v.className = "fbh-verdict fbh-pending";
  v.querySelector(".fbh-rec").textContent = "Verifying…";
  $("fbh-fit-fill").style.width = "0%";
  $("fbh-fit-val").textContent = "—";
  $("fbh-risk-fill").style.width = "0%";
  $("fbh-risk-val").textContent = "—";
  $("fbh-flags").innerHTML = "";
  $("fbh-summary").textContent = "";
  status("");
}

function renderVerdict({ profileFit, scamRisk, recommendation, summary, flags }, thresholds) {
  const v = $("fbh-verdict");
  v.classList.remove("fbh-pending", "fbh-ok", "fbh-warn", "fbh-bad");

  const fit = Math.max(0, Math.min(100, profileFit ?? 0));
  const risk = Math.max(0, Math.min(100, scamRisk ?? 0));
  $("fbh-fit-fill").style.width = `${fit}%`;
  $("fbh-fit-val").textContent = `${fit}`;
  $("fbh-risk-fill").style.width = `${risk}%`;
  $("fbh-risk-val").textContent = `${risk}`;

  let rec = recommendation;
  if (!rec) {
    rec = (fit >= thresholds.minProfileFit && risk <= thresholds.maxScamRisk) ? "bid"
      : (risk >= 50 || fit < 30) ? "skip"
        : "review";
  }

  const recEl = v.querySelector(".fbh-rec");
  if (rec === "bid") { v.classList.add("fbh-ok"); recEl.textContent = "✓ Ready to bid"; }
  else if (rec === "skip") { v.classList.add("fbh-bad"); recEl.textContent = "✗ Skip — risky"; }
  else { v.classList.add("fbh-warn"); recEl.textContent = "⚠ Review carefully"; }

  // Remember the latest verdict so it can be snapshotted into the bid history.
  state.lastVerdict = { profileFit: profileFit ?? null, scamRisk: risk, recommendation: rec };

  const fEl = $("fbh-flags");
  fEl.innerHTML = "";
  for (const f of (flags || [])) {
    const li = document.createElement("div");
    li.className = "fbh-flag";
    const strong = document.createElement("strong");
    strong.textContent = f.flag;
    li.appendChild(strong);
    if (f.evidence) {
      const span = document.createElement("span");
      span.textContent = `: ${f.evidence}`;
      li.appendChild(span);
    }
    fEl.appendChild(li);
  }
  $("fbh-summary").textContent = summary || "";
}

// Local (regex + client-panel) risk; renders the verdict and returns it.
function localVerdict(project) {
  const t = state.settings.verification || {};
  const textScan = FBH.scamRules.scan(`${project.title}\n${project.description}`);
  const clientScan = FBH.scamRules.clientRisk ? FBH.scamRules.clientRisk(project.client) : { score: 0, flags: [] };
  const local = {
    score: Math.min(100, textScan.score + clientScan.score),
    flags: [...textScan.flags, ...clientScan.flags]
  };
  renderVerdict({
    profileFit: null,
    scamRisk: local.score,
    recommendation: local.score >= 50 ? "skip" : (local.score >= 25 ? "review" : null),
    summary: local.score > 0 ? `Local check: ${local.flags.length} red flag(s).` : "No local red flags.",
    flags: local.flags
  }, t);
  return local;
}

// AI risk check; renders the combined verdict, returns the recommendation (or null).
async function aiVerify(project, local) {
  const t = state.settings.verification || {};
  status("Asking AI for full verification…");
  const resp = await chrome.runtime.sendMessage({ type: "verify-project", project });
  if (state.project?.id !== project.id) return null; // navigated away mid-call
  if (resp?.ok) {
    const v = resp.verdict || {};
    renderVerdict({
      profileFit: v.profileFit,
      scamRisk: Math.max(local.score, v.scamRisk ?? 0),
      recommendation: v.recommendation,
      summary: v.summary || v.profileFitReason || "",
      flags: [...local.flags, ...(v.scamFlags || [])]
    }, t);
    status("Verification done.");
    return v.recommendation || (local.score >= 50 ? "skip" : null);
  }
  status(`AI verify error: ${resp?.error || "unknown"} (local result still applies).`);
  return local.score >= 50 ? "skip" : null;
}

// Re-detect risk only (local + AI), no draft/fill. Used by Re-verify and Draft.
async function verifyOnly(project) {
  const local = localVerdict(project);
  status("Local check done.");
  return await aiVerify(project, local);
}

async function runVerification() {
  const project = state.project;
  if (!project) return;
  const t = state.settings.verification || {};
  const local = localVerdict(project);
  status("Local check done.");
  const locallyRisky = local.score >= 50;

  // Auto-draft is a convenience and runs independently of the AI verdict.
  if (t.autoDraftOnProjectPage && !locallyRisky) {
    await autoDraft(project);
    if (state.project?.id !== project.id) return;
  }

  let rec = locallyRisky ? "skip" : null;
  if (t.autoVerifyOnProjectPage) {
    const r = await aiVerify(project, local);
    if (state.project?.id !== project.id) return;
    rec = r ?? rec;
  } else {
    status("Auto-verify off. Click Re-verify for the AI check.");
  }

  if (t.autoFillBidForm && rec !== "skip") {
    const ok = await doFill();
    if (ok) {
      status("Bid form filled and focused. Review before submitting.");
      if (t.autoClickSubmit && rec === "bid") {
        showAutoSubmitCountdown(project, Math.max(2, t.autoClickSubmitDelay || 5));
      } else if (t.showSubmitAlert) {
        showSubmitDialog(project);
      }
    } else {
      status("Could not find the bid form on the page.");
    }
  }
}

// ---- Proposal / fill ------------------------------------------------------
async function autoDraft(project) {
  const token = ++state.draftSeq;        // only the latest draft for the current view may write
  status("Drafting proposal from project description…");
  const resp = await chrome.runtime.sendMessage({
    type: "generate-proposal",
    project,
    templateDraft: "",                   // never seed from the (possibly stale) field
    deliveryDays: parseInt($("fbh-days").value, 10) || 7,
    extraPrompt: $("fbh-extra").value
  });
  // Discard if a newer draft started or we navigated to a different project.
  if (token !== state.draftSeq || state.project?.id !== project.id) return;
  if (resp?.ok) {
    $("fbh-proposal").value = resp.text;
    state.lastProposal = resp.text;                       // to detect later user edits
    state.draftedDesc = project.description || "";        // what this draft was grounded in
    status("Proposal drafted from project description.");
  } else {
    status(`Draft error: ${resp?.error || "unknown"} — keeping current text.`);
  }
}

async function doFill() {
  const resp = await sendToTab(state.tabId, {
    type: "fbh-fill-form",
    amount: parseFloat($("fbh-amount").value),
    days: parseInt($("fbh-days").value, 10),
    proposal: $("fbh-proposal").value
  });
  return !!resp?.ok;
}

// ---- Submit dialogs (rendered inside the panel) ---------------------------
function clearModal() { $("fbh-modal-root").innerHTML = ""; }

function fmtMoney(amount, currency) {
  const c = currency || "$";
  if (amount == null || amount === "") return c;
  // ISO codes / letter tokens go after the number ("320 USD"); symbols go before.
  return /^[A-Za-z]{2,4}$/.test(c) ? `${amount} ${c}` : `${c}${amount}`;
}
function budgetLabel(project) {
  const c = project.currency || "$";
  if (project.budget) return `${fmtMoney(project.budget, c)}${project.type === "hourly" ? "/hr" : ""}`;
  if (project.hourlyMax) return `${fmtMoney(project.hourlyMax, c)}/hr`;
  return "unspecified";
}

function showSubmitDialog(project) {
  clearModal();
  const overlay = document.createElement("div");
  overlay.id = "fbh-modal-overlay";
  const modal = document.createElement("div");
  modal.className = "fbh-modal";
  modal.innerHTML = `
    <h3>Bid ready to submit</h3>
    <div class="fbh-modal-body">
      <p><strong>Project:</strong> <span class="fbh-mp-title"></span></p>
      <p><strong>Budget:</strong> <span class="fbh-mp-budget"></span></p>
      <p>The bid amount, delivery days, and proposal are filled in on the page. Review them, then click Submit bid to place it.</p>
    </div>
    <div class="fbh-modal-buttons">
      <button id="fbh-modal-cancel">Cancel</button>
      <button id="fbh-modal-ok" class="fbh-primary">Submit bid</button>
    </div>`;
  overlay.appendChild(modal);
  $("fbh-modal-root").appendChild(overlay);
  modal.querySelector(".fbh-mp-title").textContent = project.title;
  modal.querySelector(".fbh-mp-budget").textContent = budgetLabel(project);
  $("fbh-modal-cancel").onclick = clearModal;
  $("fbh-modal-ok").onclick = async () => {
    clearModal();
    status("Placing bid…");
    const resp = await sendToTab(state.tabId, { type: "fbh-click-submit" });
    if (resp?.clicked) await markBidPlaced();
    status(resp?.clicked ? "Bid submitted." : "Place Bid not found — click it on the page.");
  };
}

function showAutoSubmitCountdown(project, seconds) {
  clearModal();
  const overlay = document.createElement("div");
  overlay.id = "fbh-modal-overlay";
  const modal = document.createElement("div");
  modal.className = "fbh-modal fbh-modal-danger";
  modal.innerHTML = `
    <h3>Auto-submitting bid</h3>
    <div class="fbh-modal-body">
      <p><strong>Project:</strong> <span class="fbh-mp-title"></span></p>
      <p>Submitting in <strong id="fbh-countdown">${seconds}</strong> seconds. Click Cancel to abort.</p>
    </div>
    <div class="fbh-modal-buttons">
      <button id="fbh-cancel-submit" class="fbh-primary fbh-danger-btn">Cancel</button>
    </div>`;
  overlay.appendChild(modal);
  $("fbh-modal-root").appendChild(overlay);
  modal.querySelector(".fbh-mp-title").textContent = project.title;

  let remaining = seconds;
  let cancelled = false;
  $("fbh-cancel-submit").onclick = () => {
    cancelled = true;
    clearModal();
    status("Auto-submit cancelled. Click submit yourself when ready.");
  };

  const tick = async () => {
    if (cancelled) return;
    remaining--;
    const cd = $("fbh-countdown");
    if (!cd) return;
    if (remaining <= 0) {
      clearModal();
      const resp = await sendToTab(state.tabId, { type: "fbh-click-submit" });
      if (resp?.clicked) await markBidPlaced();
      status(resp?.clicked ? "Bid submitted (auto-click)." : "Submit button not found — click it yourself.");
      return;
    }
    cd.textContent = String(remaining);
    setTimeout(tick, 1000);
  };
  setTimeout(tick, 1000);
}

// ---- Wiring ---------------------------------------------------------------
function wire() {
  $("fbh-enabled").addEventListener("change", async e => {
    await FBH.storage.patch({ enabled: e.target.checked });
    refresh();
  });
  $("fbh-autoscrape").addEventListener("change", async e => {
    await FBH.storage.patch({ autoScrape: e.target.checked });
    if (state.settings) state.settings.autoScrape = e.target.checked;
    // Turning it on with a project open -> build the bid now.
    if (e.target.checked && state.project) loadProject(state.project);
  });
  $("fbh-settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("fbh-history").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("history/history.html") });
  });
  $("fbh-theme").addEventListener("click", toggleTheme);

  // profile capture
  $("fbh-grab-profile").addEventListener("click", grabProfile);
  $("fbh-profile-save").addEventListener("click", async () => { await saveProfileFields(); profileStatus("Saved."); });
  $("fbh-open-options").addEventListener("click", e => { e.preventDefault(); chrome.runtime.openOptionsPage(); });

  // extra instructions persist as you type (remembered across projects)
  let extraTimer = null;
  $("fbh-extra").addEventListener("input", () => {
    clearTimeout(extraTimer);
    extraTimer = setTimeout(() => {
      if (state.settings) state.settings.extraPrompt = $("fbh-extra").value;
      FBH.storage.patch({ extraPrompt: $("fbh-extra").value });
    }, 400);
  });

  $("fbh-verify").addEventListener("click", async () => {
    const project = await syncProject();
    if (project) verifyOnly(project);
  });
  $("fbh-ai").addEventListener("click", async () => {
    const project = await syncProject();   // build from the project currently on screen
    if (!project) { status("Open a Freelancer project page first."); return; }
    applyBidFields(project, true);         // build amount + days for this project
    await Promise.all([autoDraft(project), verifyOnly(project)]); // draft proposal + re-detect risk
  });
  $("fbh-apply").addEventListener("click", async () => {
    // One atomic action in the page: fill the gaps, move the caret to the end of
    // the proposal, then click Place Bid once it is enabled.
    const resp = await sendToTab(state.tabId, {
      type: "fbh-fill-submit",
      amount: parseFloat($("fbh-amount").value),
      days: parseInt($("fbh-days").value, 10),
      proposal: $("fbh-proposal").value
    });
    if (!resp?.filled) { status("Bid form not visible on the page."); return; }
    if (resp.clicked) await markBidPlaced();
    status(resp.clicked ? "Filled and Place Bid clicked." : "Filled. Place Bid not found — click it on the page.");
  });

  // Refresh when the user switches tab, a page finishes loading, or the content
  // script reports the project changed. A page (re)load / F5 and a project change
  // force a fresh scrape; a plain tab switch keeps any edits.
  let timer = null, pendingForce = false;
  const kick = force => {
    if (force) pendingForce = true;
    clearTimeout(timer);
    timer = setTimeout(() => { const f = pendingForce; pendingForce = false; refresh(f); }, 250);
  };
  chrome.tabs.onActivated.addListener(() => kick(false));
  chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
    if (info.status === "complete" && tab?.active) kick(true);
  });
  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.type === "fbh-project-changed") kick(true);
  });
}

wire();
refresh();
