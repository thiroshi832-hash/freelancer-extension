import { generateProposal, verifyProject } from "./lib/llm.js";

async function getSettings() {
  const raw = await chrome.storage.local.get("settings");
  return raw.settings || {};
}

// Clicking the toolbar icon opens the side panel (set on every worker load).
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "install") {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  // fbh-* messages are content-script <-> side-panel relays; not handled here.
  if (typeof msg?.type === "string" && msg.type.startsWith("fbh-")) return false;
  (async () => {
    try {
      if (msg.type === "generate-proposal") {
        const settings = await getSettings();
        if (!settings.apiKey) {
          sendResponse({ ok: false, error: "no_api_key" });
          return;
        }
        const text = await generateProposal({
          apiKey: settings.apiKey,
          model: settings.model || "gpt-4o-mini",
          project: msg.project,
          profile: settings.profile,
          yourName: settings.bidDefaults?.yourName,
          templateDraft: msg.templateDraft || "",
          deliveryDays: msg.deliveryDays || 7,
          standing: {
            reviewCount: settings.profile?.reviewCount,
            rating: settings.profile?.rating,
            completedProjects: settings.profile?.completedProjects,
            isNew: settings.profile?.isNew
          },
          extraPrompt: msg.extraPrompt ?? settings.extraPrompt ?? ""
        });
        sendResponse({ ok: true, text });
      } else if (msg.type === "verify-project") {
        const settings = await getSettings();
        if (!settings.apiKey) {
          sendResponse({ ok: false, error: "no_api_key" });
          return;
        }
        const verdict = await verifyProject({
          apiKey: settings.apiKey,
          model: settings.model || "gpt-4o-mini",
          project: msg.project,
          profile: settings.profile
        });
        sendResponse({ ok: true, verdict });
      } else if (msg.type === "open-tab") {
        const tab = await chrome.tabs.create({ url: msg.url, active: !!msg.active });
        sendResponse({ ok: true, tabId: tab.id });
      } else if (msg.type === "notify-match") {
        const notifId = `fbh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        // Mirror Freelancer's card: project title, description (content) and
        // budget, so the Windows notification shows the same information.
        const title = (msg.title || "New project on Freelancer").toString().replace(/\s+/g, " ").trim();
        let message = (msg.body || "").toString().replace(/\s+/g, " ").trim();
        if (message.length > 220) message = `${message.slice(0, 217)}...`;
        const budget = (msg.budget || "").toString().replace(/\s+/g, " ").trim();
        const opts = {
          type: "basic",
          iconUrl: chrome.runtime.getURL("icons/freelancer128.png"),
          title,
          message: message || "Freelancer project",
          priority: 2,
          requireInteraction: false
        };
        if (budget) opts.contextMessage = /budget/i.test(budget) ? budget : `Budget: ${budget}`;

        // Create the notification and capture whether the OS accepted it, so the
        // caller (incl. the Test button) learns if something is blocking it.
        const created = await new Promise(resolve => {
          chrome.notifications.create(notifId, opts, id =>
            resolve({ id, error: chrome.runtime.lastError ? chrome.runtime.lastError.message : null }));
        });
        if (created.error) {
          console.warn("[FBH] notification failed:", created.error);
          sendResponse({ ok: false, error: created.error });
          return;
        }
        if (msg.url) {
          const raw = await chrome.storage.local.get("settings");
          const s = raw.settings || {};
          s.notifMap = s.notifMap || {};
          s.notifMap[notifId] = { url: msg.url, ts: Date.now() };
          await chrome.storage.local.set({ settings: s });
        }
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: "unknown_message_type" });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  const raw = await chrome.storage.local.get("settings");
  const map = raw.settings?.notifMap || {};
  const entry = map[notifId];
  if (entry?.url) {
    chrome.tabs.create({ url: entry.url });
  }
  chrome.notifications.clear(notifId);
});
