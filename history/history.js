// Full-page view of every placed bid (FBH.storage.bidHistory). Read/manage only:
// it never touches a Freelancer page. Notes autosave; entries can be removed.
const $ = id => document.getElementById(id);

let bids = [];          // sorted newest-first
let query = "";

// ---- Theme (mirrors options.js / sidepanel.js) ----------------------------
function effectiveTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "light" || t === "dark") return t;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(pref) {
  if (pref === "light" || pref === "dark") document.documentElement.setAttribute("data-theme", pref);
  else document.documentElement.removeAttribute("data-theme");
  $("theme-toggle").textContent = effectiveTheme() === "dark" ? "☀" : "🌙";
}
async function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  await FBH.storage.patch({ theme: next });
  applyTheme(next);
}

// ---- Formatting -----------------------------------------------------------
function fmtMoney(amount, currency) {
  const c = currency || "$";
  if (amount == null || amount === "") return "—";
  // ISO codes / letter tokens go after the number ("320 USD"); symbols before.
  return /^[A-Za-z]{2,4}$/.test(c) ? `${amount} ${c}` : `${c}${amount}`;
}
function timeAgo(ts) {
  if (!ts) return "";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
function fmtDate(ts) {
  if (!ts) return "";
  try { return new Date(ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }
  catch { return new Date(ts).toLocaleString(); }
}

function matchesQuery(b) {
  if (!query) return true;
  const hay = `${b.title || ""} ${(b.skills || []).join(" ")} ${b.note || ""}`.toLowerCase();
  return hay.includes(query);
}

// ---- Render ---------------------------------------------------------------
function recChip(verdict) {
  if (!verdict || !verdict.recommendation) return null;
  const map = { bid: ["ok", "Recommended: bid"], review: ["warn", "Recommended: review"], skip: ["bad", "Recommended: skip"] };
  const [cls, label] = map[verdict.recommendation] || ["", verdict.recommendation];
  const span = document.createElement("span");
  span.className = `chip ${cls}`;
  span.textContent = label;
  return span;
}

function chip(text, cls) {
  const span = document.createElement("span");
  span.className = `chip ${cls || ""}`;
  span.textContent = text;
  return span;
}

function card(b) {
  const el = document.createElement("div");
  el.className = "card";

  // Head: title (link if we have a url) + delete
  const head = document.createElement("div");
  head.className = "card-head";
  const h = document.createElement("h3");
  h.className = "card-title";
  if (b.url) {
    const a = document.createElement("a");
    a.href = b.url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = b.title || "(untitled project)";
    h.appendChild(a);
  } else {
    h.textContent = b.title || "(untitled project)";
  }
  const del = document.createElement("button");
  del.className = "del"; del.title = "Remove from history"; del.textContent = "✕";
  del.addEventListener("click", () => removeOne(b.id, b.title));
  head.append(h, del);
  el.appendChild(head);

  // Meta line
  const meta = document.createElement("div");
  meta.className = "meta";
  const bits = [
    `<span><b>${fmtMoney(b.amount, b.currency)}</b>${b.type === "hourly" ? "/hr" : ""}</span>`,
    b.days != null ? `<span><b>${b.days}</b> day${b.days === 1 ? "" : "s"}</span>` : "",
    b.budget != null ? `<span>Budget ${fmtMoney(b.budget, b.currency)}</span>` : "",
    `<span title="${fmtDate(b.bidAt)}">${fmtDate(b.bidAt)} · ${timeAgo(b.bidAt)}</span>`
  ].filter(Boolean);
  meta.innerHTML = bits.join("");
  el.appendChild(meta);

  // Verdict chips
  const chips = document.createElement("div");
  chips.className = "chips";
  const rc = recChip(b.verdict);
  if (rc) chips.appendChild(rc);
  if (b.verdict && b.verdict.profileFit != null) chips.appendChild(chip(`Fit ${b.verdict.profileFit}`, ""));
  if (b.verdict && b.verdict.scamRisk != null) chips.appendChild(chip(`Risk ${b.verdict.scamRisk}`, ""));
  if (chips.children.length) el.appendChild(chips);

  // Skills
  if (b.skills && b.skills.length) {
    const sk = document.createElement("div");
    sk.className = "skills";
    for (const s of b.skills.slice(0, 12)) {
      const t = document.createElement("span");
      t.className = "skill"; t.textContent = s;
      sk.appendChild(t);
    }
    el.appendChild(sk);
  }

  // Proposal (collapsible)
  if (b.proposal) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "View submitted proposal";
    const pre = document.createElement("div");
    pre.className = "proposal";
    pre.textContent = b.proposal;
    details.append(summary, pre);
    el.appendChild(details);
  }

  // Note (autosaves)
  const label = document.createElement("label");
  label.className = "note-label";
  label.textContent = "Note";
  const saved = document.createElement("span");
  saved.className = "note-saved";
  label.appendChild(saved);
  const ta = document.createElement("textarea");
  ta.className = "note"; ta.rows = 2; ta.value = b.note || "";
  ta.placeholder = "e.g. client replied, follow up Monday…";
  let timer = null;
  const persist = async () => {
    b.note = ta.value;
    await FBH.storage.setBidNote(b.id, ta.value);
    saved.textContent = "saved";
    setTimeout(() => { saved.textContent = ""; }, 1500);
  };
  ta.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(persist, 500); });
  ta.addEventListener("blur", () => { clearTimeout(timer); persist(); });
  el.append(label, ta);

  return el;
}

function render() {
  const list = $("list");
  list.innerHTML = "";
  const shown = bids.filter(matchesQuery);

  $("lead").textContent = bids.length
    ? `${bids.length} bid${bids.length === 1 ? "" : "s"} placed. Add notes to track follow-ups.`
    : "Every project you placed a bid on, with the proposal that went out. Add notes to track follow-ups.";

  $("empty").hidden = bids.length !== 0;
  if (!shown.length && bids.length) {
    const none = document.createElement("div");
    none.className = "empty";
    none.textContent = "No bids match your search.";
    list.appendChild(none);
    return;
  }
  for (const b of shown) list.appendChild(card(b));
}

// ---- Actions --------------------------------------------------------------
async function removeOne(id, title) {
  if (!confirm(`Remove "${title || "this bid"}" from your history?`)) return;
  await FBH.storage.removeBid(id);
  bids = bids.filter(b => b.id !== id);
  render();
}
async function clearAll() {
  if (!bids.length) return;
  if (!confirm(`Clear all ${bids.length} bids from your history? This cannot be undone.`)) return;
  await FBH.storage.clearBids();
  bids = [];
  render();
}

// ---- Load -----------------------------------------------------------------
async function load() {
  const s = await FBH.storage.get();
  applyTheme(s.theme);
  const map = await FBH.storage.getBids();
  bids = Object.values(map || {}).sort((a, b) => (b.bidAt || 0) - (a.bidAt || 0));
  render();
}

$("theme-toggle").addEventListener("click", toggleTheme);
$("clear-all").addEventListener("click", clearAll);
$("search").addEventListener("input", e => { query = e.target.value.trim().toLowerCase(); render(); });

// Re-pull when returning to this tab (e.g. after placing a bid in the panel),
// but not while a note field is being edited.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !(document.activeElement && document.activeElement.classList.contains("note"))) {
    load();
  }
});

load();
