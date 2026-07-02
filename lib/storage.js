(function () {
  const ns = (typeof globalThis !== "undefined") ? globalThis : self;
  ns.FBH = ns.FBH || {};

  const DEFAULTS = {
    enabled: true,
    apiKey: "",
    model: "gpt-4o-mini",
    extraPrompt: "",
    theme: "auto",
    autoScrape: true,
    profile: {
      role: "full-stack developer",
      experienceYears: 8,
      coreSkills: ["JavaScript", "React", "Node.js"],
      timezone: "UTC",
      hourlyRate: 35
    },
    criteria: {
      skills: ["javascript", "react", "node", "typescript", "chrome extension"],
      excludeSkills: [],
      keywords: [],
      excludeKeywords: ["casino", "gambling", "essay writing"],
      budgetMin: 100,
      budgetMax: null,
      projectType: "any",
      hourlyMin: 15,
      excludeCountries: [],
      verifiedOnly: false
    },
    bidDefaults: {
      marginPercent: 5,
      deliveryDays: 7,
      yourName: "Your Name"
    },
    verification: {
      autoVerifyOnProjectPage: true,
      autoDraftOnProjectPage: true,
      autoOpenSafeMatches: true,
      autoFillBidForm: true,
      showSubmitAlert: true,
      autoClickSubmit: false,
      autoClickSubmitDelay: 5,
      notifyOnStrongMatch: true,
      notifyOnNewProject: true,
      minProfileFit: 60,
      maxScamRisk: 25,
      maxLocalScamScore: 25
    },
    matchedProjects: {},
    bidHistory: {},
    notifiedProjects: {},
    notifMap: {}
  };

  function deepMerge(target, source) {
    if (typeof target !== "object" || target === null) return source;
    const out = Array.isArray(target) ? [...target] : { ...target };
    for (const k of Object.keys(source || {})) {
      out[k] = (typeof source[k] === "object" && source[k] !== null && !Array.isArray(source[k]))
        ? deepMerge(target[k] || {}, source[k])
        : source[k];
    }
    return out;
  }

  ns.FBH.storage = {
    DEFAULTS,
    async get() {
      const raw = await chrome.storage.local.get("settings");
      return deepMerge(DEFAULTS, raw.settings || {});
    },
    async set(settings) {
      await chrome.storage.local.set({ settings });
    },
    async patch(partial) {
      const cur = await this.get();
      const next = deepMerge(cur, partial);
      await this.set(next);
      return next;
    },
    async markMatched(projectId, info) {
      const cur = await this.get();
      cur.matchedProjects = cur.matchedProjects || {};
      cur.matchedProjects[projectId] = { ...info, matchedAt: Date.now() };
      await this.set(cur);
    },
    async getMatched(projectId) {
      const cur = await this.get();
      return (cur.matchedProjects || {})[projectId] || null;
    },
    // ---- Placed-bid history -------------------------------------------------
    // Record (or update) a bid keyed by project id. Re-bidding the same project
    // refreshes the snapshot but keeps any note the user already wrote.
    async recordBid(projectId, info) {
      if (!projectId) return;
      const cur = await this.get();
      cur.bidHistory = cur.bidHistory || {};
      const prev = cur.bidHistory[projectId] || {};
      cur.bidHistory[projectId] = {
        ...prev,
        ...info,
        id: projectId,
        note: prev.note || info.note || "",
        bidAt: Date.now()
      };
      await this.set(cur);
    },
    async getBids() {
      const cur = await this.get();
      return cur.bidHistory || {};
    },
    async setBidNote(projectId, note) {
      const cur = await this.get();
      if (!cur.bidHistory || !cur.bidHistory[projectId]) return;
      cur.bidHistory[projectId].note = note;
      await this.set(cur);
    },
    async removeBid(projectId) {
      const cur = await this.get();
      if (cur.bidHistory) delete cur.bidHistory[projectId];
      await this.set(cur);
    },
    async clearBids() {
      const cur = await this.get();
      cur.bidHistory = {};
      await this.set(cur);
    },
    // ---- New-project notification dedupe ------------------------------------
    // Remembers which projects already fired a desktop alert, so a reload or a
    // second feed tab never re-notifies the same project.
    async markNotified(projectId) {
      if (!projectId) return;
      const cur = await this.get();
      cur.notifiedProjects = cur.notifiedProjects || {};
      cur.notifiedProjects[projectId] = Date.now();
      await this.set(cur);
    },
    // Prune notified ids older than maxAge and return the surviving map (so the
    // feed can seed its in-memory dedupe set in one read/write).
    async pruneNotified(maxAgeMs = 24 * 60 * 60 * 1000) {
      const cur = await this.get();
      const now = Date.now();
      const fresh = {};
      for (const [id, ts] of Object.entries(cur.notifiedProjects || {})) {
        if (now - (ts || 0) < maxAgeMs) fresh[id] = ts;
      }
      cur.notifiedProjects = fresh;
      await this.set(cur);
      return fresh;
    },
    async pruneOld(maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
      const cur = await this.get();
      const now = Date.now();
      const fresh = {};
      for (const [id, info] of Object.entries(cur.matchedProjects || {})) {
        if (now - (info.matchedAt || 0) < maxAgeMs) fresh[id] = info;
      }
      cur.matchedProjects = fresh;
      await this.set(cur);
    }
  };
})();
