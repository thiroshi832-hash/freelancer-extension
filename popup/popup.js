async function getSettings() {
  const raw = await chrome.storage.local.get("settings");
  return raw.settings || {};
}
async function setSettings(s) { await chrome.storage.local.set({ settings: s }); }

function render(matches) {
  const ul = document.getElementById("matches");
  ul.innerHTML = "";
  const entries = Object.entries(matches || {}).sort((a, b) => (b[1].matchedAt || 0) - (a[1].matchedAt || 0)).slice(0, 20);
  if (entries.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No matches yet. Browse the project feed.";
    ul.appendChild(li);
    return;
  }
  for (const [, p] of entries) {
    const li = document.createElement("li");
    const ago = Math.max(1, Math.round((Date.now() - (p.matchedAt || 0)) / 60000));
    li.innerHTML = `<a href="${p.url}" target="_blank">${p.title}</a><div class="meta">${ago} min ago${p.budget ? ` · $${p.budget}` : ""}</div>`;
    ul.appendChild(li);
  }
}

async function load() {
  const s = await getSettings();
  document.getElementById("enabled").checked = s.enabled !== false;
  document.getElementById("api-warn").hidden = !!s.apiKey;
  render(s.matchedProjects || {});
}

document.getElementById("enabled").addEventListener("change", async e => {
  const s = await getSettings();
  s.enabled = e.target.checked;
  await setSettings(s);
});
document.getElementById("open-history").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("history/history.html") });
});
document.getElementById("test-notif").addEventListener("click", async () => {
  const out = document.getElementById("test-result");
  out.textContent = "Sending test notification…";
  try {
    const resp = await chrome.runtime.sendMessage({
      type: "notify-match",
      title: "Zoho CRM Advanced Configuration",
      body: "I need my Zoho CRM instance fully configured so the Sales, Marketing and Customer Support modules work together.",
      budget: "€30 – 250 EUR"
    });
    if (resp?.ok) {
      out.textContent = "Sent ✓ If nothing appeared, the block is in Windows/Chrome notification settings (see below).";
    } else {
      out.textContent = `Chrome rejected it: ${resp?.error || "unknown error"}`;
    }
  } catch (e) {
    out.textContent = `Could not reach the extension: ${e.message}`;
  }
});
document.getElementById("open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.getElementById("clear").addEventListener("click", async () => {
  const s = await getSettings();
  s.matchedProjects = {};
  await setSettings(s);
  render({});
});

load();
