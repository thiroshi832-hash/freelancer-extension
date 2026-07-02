(function () {
  const TAG = "[FBH:feed]";
  const PAGE_LOAD_TIME = Date.now();
  const INITIAL_BATCH_MS = 4000;
  const TOP_N = 8;                  // newest projects sit at the top of a "Latest" feed
  const MAX_ALERTS_PER_PASS = 8;    // safety valve against dumping a whole backlog at once
  const openedProjects = new Set();
  const notifiedIds = new Set();    // project ids already alerted / seen (persisted)
  const bidedIds = new Set();       // project ids already bid on (no alert for these)
  let firstEverUse = true;          // true until we've stored at least one seen id

  // Send the desktop (Windows) notification for a project. Mirrors Freelancer's
  // card: project title -> notification title, description -> body, budget below.
  // Dedupe / "is this new" decisions are made by the caller (processCards).
  function sendNotification(project) {
    chrome.runtime.sendMessage({
      type: "notify-match",
      title: project.title,
      body: project.description || "",
      budget: project.budgetText || (project.budget != null ? `${project.currency || ""}${project.budget}`.trim() : ""),
      url: project.url
    }).catch(() => {});
  }

  const SELECTORS = {
    card: "fl-card.MaxContent, fl-card[class*='MaxContent'], [data-project-id], app-search-result-item, .JobSearchCard-item",
    title: "a[href*='/projects/']",
    descriptionCandidates: [
      ".JobSearchCard-primary-description",
      "[data-project-description]",
      "fl-text[class*='description' i] p",
      "fl-text p",
      "p"
    ],
    skills: "a[href*='/jobs/'], .JobSearchCard-primary-tagsLink, [data-skill-tag]"
  };

  function parseBudget(text) {
    if (!text) return { type: "fixed", budget: null, hourlyMax: null };
    const t = text.toLowerCase();
    const nums = (text.match(/\d[\d,]*/g) || []).map(n => parseInt(n.replace(/,/g, ""), 10));
    if (t.includes("/hr") || t.includes("hour")) {
      return { type: "hourly", budget: null, hourlyMax: nums[nums.length - 1] || null };
    }
    return { type: "fixed", budget: nums[nums.length - 1] || null, hourlyMax: null };
  }

  function pickDescription(card, titleEl) {
    for (const sel of SELECTORS.descriptionCandidates) {
      const els = card.querySelectorAll(sel);
      for (const el of els) {
        if (el === titleEl || titleEl?.contains(el) || el.contains(titleEl)) continue;
        const t = el.textContent.trim();
        if (t.length > 40) return t;
      }
    }
    const full = card.textContent.replace(titleEl?.textContent || "", "").trim();
    return full.slice(0, 800);
  }

  function pickBudget(card) {
    const text = card.textContent || "";
    const C = FBH.currency.TOKEN, N = FBH.currency.NUM;
    // Capture the budget the way Freelancer renders it, including a range and a
    // trailing ISO code, e.g. "€30 - 250 EUR" or "£20 - 250 GBP / hr".
    const re = new RegExp(`${C}\\s*${N}(?:\\s*[-–—~]\\s*(?:${C}\\s*)?${N})?(?:\\s*${C})?(?:\\s*(?:\\/\\s*hr|per\\s*hour|hourly))?`, "i");
    const m = text.match(re);
    return m ? m[0].replace(/\s+/g, " ").trim() : "";
  }

  function readCard(card) {
    const titleEl = card.querySelector(SELECTORS.title);
    if (!titleEl) return null;

    const skillEls = card.querySelectorAll(SELECTORS.skills);
    const title = titleEl.textContent.trim();
    const href = titleEl.getAttribute("href") || "";
    let projectId = card.getAttribute("data-project-id");
    if (!projectId) {
      const slugMatch = href.match(/\/projects\/[^/]+\/([^/?#]+)/);
      const numMatch = href.match(/\/(\d+)(?:[/?]|$)/);
      projectId = slugMatch?.[1] || numMatch?.[1] || `t_${Math.random().toString(36).slice(2, 8)}`;
    }

    const description = pickDescription(card, titleEl);
    const budgetText = pickBudget(card);
    const budgetInfo = parseBudget(budgetText);

    return {
      id: projectId,
      url: href.startsWith("http") ? href : `https://www.freelancer.com${href}`,
      title,
      description,
      skills: Array.from(skillEls).map(e => e.textContent.trim()).filter(Boolean),
      ...budgetInfo,
      budgetText,
      currency: FBH.currency.detect(budgetText)
    };
  }

  function badge(text, cls) {
    const b = document.createElement("div");
    b.className = `fbh-badge ${cls || ""}`;
    b.textContent = text;
    return b;
  }

  // Locate project cards. Try the known card selectors first; if Freelancer has
  // changed its markup and none match, fall back to deriving a card from each
  // project link by climbing to the nearest ancestor that also shows a budget
  // (a currency token) - that boundary is the card. This keeps the feed working
  // across layout changes without hard-coding the latest class names.
  function findCards() {
    const primary = document.querySelectorAll(SELECTORS.card);
    if (primary.length) return Array.from(primary);

    const tokenRe = new RegExp(FBH.currency.TOKEN);
    const out = [];
    const seen = new Set();
    for (const a of document.querySelectorAll("a[href*='/projects/']")) {
      const href = a.getAttribute("href") || "";
      if (!/\/projects\/[^/?#]+/.test(href)) continue;        // a real project link
      if ((a.textContent || "").trim().length < 5) continue;  // looks like a title, not an icon
      let el = a;
      for (let i = 0; i < 8 && el.parentElement; i++) {
        el = el.parentElement;
        if (tokenRe.test(el.textContent || "")) break;        // reached the card (has a budget)
      }
      if (!el || seen.has(el)) continue;
      seen.add(el);
      out.push(el);
    }
    if (out.length) console.log(TAG, `using link-based card fallback (${out.length} cards)`);
    return out;
  }

  async function processCards(settings) {
    const v = settings.verification || {};
    const cards = findCards();
    if (!cards.length) console.log(TAG, "no project cards detected on this page yet");
    let alertsThisPass = 0;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      if (card.dataset.fbhProcessed) continue;
      card.dataset.fbhProcessed = "1";

      const project = readCard(card);
      if (!project || !project.title || !project.id) continue;

      const result = FBH.matcher.score(project, settings.criteria);
      const scam = FBH.scamRules.scan(`${project.title} ${project.description}`);
      const isSafe = result.match && scam.score <= (v.maxLocalScamScore ?? 25) && result.score >= 3;

      // ---- Desktop notification (each project alerts at most once, ever) -----
      // A project is "new" if it was injected live after the page settled, OR it
      // sits at the top of the feed (newest first) and we have prior history -
      // i.e. it appeared since the last time we looked. The very first run (no
      // stored history) only seeds the dedupe set, so the backlog isn't dumped.
      if (project.id && !notifiedIds.has(project.id)) {
        const liveInjected = Date.now() - PAGE_LOAD_TIME > INITIAL_BATCH_MS;
        const topAndSeenBefore = i < TOP_N && !firstEverUse;
        const isNewProject = liveInjected || topAndSeenBefore;
        const alreadyBid = bidedIds.has(project.id);   // never alert on a project we've bid on

        const wantNew = v.notifyOnNewProject && isNewProject && !alreadyBid;
        const wantStrong = v.notifyOnStrongMatch && isSafe && isNewProject && !alreadyBid;

        notifiedIds.add(project.id);
        FBH.storage.markNotified(project.id);

        if ((wantNew || wantStrong) && alertsThisPass < MAX_ALERTS_PER_PASS) {
          sendNotification(project);
          alertsThisPass++;
        }
      }

      // ---- Feed badge + match persistence (matching projects only) -----------
      if (!result.match) continue;
      project.scamScore = scam.score;
      project.scamFlags = scam.flags;

      const host = card.querySelector(SELECTORS.title)?.parentElement || card;
      let cls, label;
      if (scam.score >= 40) {
        cls = "fbh-risk"; label = `⚠ Risk ${scam.score}`;
        card.classList.add("fbh-match-risk");
      } else if (scam.score >= 20) {
        cls = "fbh-caution"; label = `⚠ Caution ${scam.score}`;
        card.classList.add("fbh-match-caution");
      } else {
        cls = "fbh-safe"; label = `★ Safe match (${result.score})`;
        card.classList.add("fbh-match-safe");
      }
      host.prepend(badge(label, cls));
      await FBH.storage.markMatched(project.id, project);

      if (v.autoOpenSafeMatches && isSafe && (Date.now() - PAGE_LOAD_TIME > INITIAL_BATCH_MS)
        && !openedProjects.has(project.id)) {
        openedProjects.add(project.id);
        console.log(TAG, "auto-opening new safe match:", project.title);
        chrome.runtime.sendMessage({ type: "open-tab", url: project.url, active: true });
      }
    }

    // After the first sweep, later sweeps may alert top-of-feed newcomers.
    firstEverUse = false;
  }

  async function init() {
    const settings = await FBH.storage.get();
    if (!settings.enabled) {
      console.log(TAG, "disabled");
      return;
    }
    // Seed the dedupe set from persisted notified ids (and prune stale ones), so
    // a reload or a second feed tab doesn't re-alert projects already seen. If
    // there is no history at all, this is the first-ever run: the first sweep
    // only seeds (no alerts) so the existing backlog isn't dumped as notifications.
    try {
      const notified = await FBH.storage.pruneNotified();
      for (const id of Object.keys(notified || {})) notifiedIds.add(id);
    } catch (e) { /* storage unavailable -> in-memory dedupe still applies */ }
    firstEverUse = notifiedIds.size === 0;

    // Projects already bid on never alert. Seed from history, then keep the set
    // current so a bid placed while this feed tab is open also suppresses it.
    try {
      const bids = await FBH.storage.getBids();
      for (const id of Object.keys(bids || {})) bidedIds.add(id);
    } catch (e) { /* ignore */ }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      const bids = (changes.settings.newValue || {}).bidHistory || {};
      bidedIds.clear();
      for (const id of Object.keys(bids)) bidedIds.add(id);
    });

    await processCards(settings);

    const obs = new MutationObserver(() => processCards(settings));
    obs.observe(document.body, { childList: true, subtree: true });
    console.log(TAG, "watching feed");
  }

  init().catch(e => console.warn(TAG, e));
})();
