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
  matchedProjects: {}
};

const csv = arr => (arr || []).join(", ");
const split = s => (s || "").split(",").map(x => x.trim()).filter(Boolean);

async function load() {
  const raw = await chrome.storage.local.get("settings");
  const s = { ...DEFAULTS, ...(raw.settings || {}) };
  applyTheme(s.theme);
  s.profile = { ...DEFAULTS.profile, ...(raw.settings?.profile || {}) };
  s.criteria = { ...DEFAULTS.criteria, ...(raw.settings?.criteria || {}) };
  s.bidDefaults = { ...DEFAULTS.bidDefaults, ...(raw.settings?.bidDefaults || {}) };
  s.verification = { ...DEFAULTS.verification, ...(raw.settings?.verification || {}) };

  document.getElementById("apiKey").value = s.apiKey;
  document.getElementById("model").value = s.model;

  document.getElementById("role").value = s.profile.role;
  document.getElementById("experienceYears").value = s.profile.experienceYears;
  document.getElementById("coreSkills").value = csv(s.profile.coreSkills);
  document.getElementById("hourlyRate").value = s.profile.hourlyRate;
  document.getElementById("yourName").value = s.bidDefaults.yourName;

  document.getElementById("skills").value = csv(s.criteria.skills);
  document.getElementById("keywords").value = csv(s.criteria.keywords);
  document.getElementById("excludeKeywords").value = csv(s.criteria.excludeKeywords);
  document.getElementById("excludeSkills").value = csv(s.criteria.excludeSkills);
  document.getElementById("budgetMin").value = s.criteria.budgetMin ?? "";
  document.getElementById("budgetMax").value = s.criteria.budgetMax ?? "";
  document.getElementById("hourlyMin").value = s.criteria.hourlyMin ?? "";
  document.getElementById("projectType").value = s.criteria.projectType;
  document.getElementById("excludeCountries").value = csv(s.criteria.excludeCountries);
  document.getElementById("verifiedOnly").checked = !!s.criteria.verifiedOnly;

  document.getElementById("marginPercent").value = s.bidDefaults.marginPercent;
  document.getElementById("deliveryDays").value = s.bidDefaults.deliveryDays;

  document.getElementById("autoVerifyOnProjectPage").checked = !!s.verification.autoVerifyOnProjectPage;
  document.getElementById("autoDraftOnProjectPage").checked = !!s.verification.autoDraftOnProjectPage;
  document.getElementById("autoOpenSafeMatches").checked = !!s.verification.autoOpenSafeMatches;
  document.getElementById("autoFillBidForm").checked = !!s.verification.autoFillBidForm;
  document.getElementById("showSubmitAlert").checked = !!s.verification.showSubmitAlert;
  document.getElementById("notifyOnStrongMatch").checked = !!s.verification.notifyOnStrongMatch;
  document.getElementById("notifyOnNewProject").checked = !!s.verification.notifyOnNewProject;
  document.getElementById("autoClickSubmit").checked = !!s.verification.autoClickSubmit;
  document.getElementById("autoClickSubmitDelay").value = s.verification.autoClickSubmitDelay ?? 5;
  document.getElementById("minProfileFit").value = s.verification.minProfileFit;
  document.getElementById("maxScamRisk").value = s.verification.maxScamRisk;
  document.getElementById("maxLocalScamScore").value = s.verification.maxLocalScamScore;
}

async function save() {
  const raw = await chrome.storage.local.get("settings");
  const existing = raw.settings || {};

  const settings = {
    ...DEFAULTS,
    ...existing,
    apiKey: document.getElementById("apiKey").value.trim(),
    model: document.getElementById("model").value,
    profile: {
      ...DEFAULTS.profile,
      ...(existing.profile || {}),
      role: document.getElementById("role").value.trim(),
      experienceYears: parseInt(document.getElementById("experienceYears").value, 10) || 0,
      coreSkills: split(document.getElementById("coreSkills").value),
      hourlyRate: parseFloat(document.getElementById("hourlyRate").value) || 0
    },
    criteria: {
      ...DEFAULTS.criteria,
      ...(existing.criteria || {}),
      skills: split(document.getElementById("skills").value),
      keywords: split(document.getElementById("keywords").value),
      excludeKeywords: split(document.getElementById("excludeKeywords").value),
      excludeSkills: split(document.getElementById("excludeSkills").value),
      budgetMin: parseInt(document.getElementById("budgetMin").value, 10) || null,
      budgetMax: parseInt(document.getElementById("budgetMax").value, 10) || null,
      hourlyMin: parseInt(document.getElementById("hourlyMin").value, 10) || null,
      projectType: document.getElementById("projectType").value,
      excludeCountries: split(document.getElementById("excludeCountries").value),
      verifiedOnly: document.getElementById("verifiedOnly").checked
    },
    bidDefaults: {
      ...DEFAULTS.bidDefaults,
      ...(existing.bidDefaults || {}),
      marginPercent: parseInt(document.getElementById("marginPercent").value, 10) || 0,
      deliveryDays: parseInt(document.getElementById("deliveryDays").value, 10) || 7,
      yourName: document.getElementById("yourName").value.trim() || "Your Name"
    },
    verification: {
      ...DEFAULTS.verification,
      ...(existing.verification || {}),
      autoVerifyOnProjectPage: document.getElementById("autoVerifyOnProjectPage").checked,
      autoDraftOnProjectPage: document.getElementById("autoDraftOnProjectPage").checked,
      autoOpenSafeMatches: document.getElementById("autoOpenSafeMatches").checked,
      autoFillBidForm: document.getElementById("autoFillBidForm").checked,
      showSubmitAlert: document.getElementById("showSubmitAlert").checked,
      notifyOnStrongMatch: document.getElementById("notifyOnStrongMatch").checked,
      notifyOnNewProject: document.getElementById("notifyOnNewProject").checked,
      autoClickSubmit: document.getElementById("autoClickSubmit").checked,
      autoClickSubmitDelay: parseInt(document.getElementById("autoClickSubmitDelay").value, 10) || 5,
      minProfileFit: parseInt(document.getElementById("minProfileFit").value, 10) || 60,
      maxScamRisk: parseInt(document.getElementById("maxScamRisk").value, 10) || 25,
      maxLocalScamScore: parseInt(document.getElementById("maxLocalScamScore").value, 10) || 25
    }
  };

  await chrome.storage.local.set({ settings });
  const flash = document.getElementById("saved");
  flash.hidden = false;
  setTimeout(() => (flash.hidden = true), 1400);
}

// ---- Theme (dark / light) -------------------------------------------------
function effectiveTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "light" || t === "dark") return t;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(pref) {
  if (pref === "light" || pref === "dark") document.documentElement.setAttribute("data-theme", pref);
  else document.documentElement.removeAttribute("data-theme");
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.textContent = effectiveTheme() === "dark" ? "☀" : "🌙";
}
async function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  const raw = await chrome.storage.local.get("settings");
  const s = raw.settings || {};
  s.theme = next;
  await chrome.storage.local.set({ settings: s });
  applyTheme(next);
}

document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
document.getElementById("save").addEventListener("click", save);
load();
