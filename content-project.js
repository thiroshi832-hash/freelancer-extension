(function () {
  const TAG = "[FBH:project]";

  const SELECTORS = {
    title: "h1, app-project-title, [data-project-title], .project-view-title, .PageProjectViewLogout-detail-title, fl-heading h1",
    description: "app-project-description, [data-project-description], .project-description, fl-text p",
    skills: "a[href*='/jobs/'], .PageProjectViewLogout-detail-tags a, [data-skill]",
    bidAmount: "input[placeholder*='quantity to bid' i], input[placeholder*='Enter the quantity' i], input[placeholder*='your bid' i], input[name='bid-amount'], input[formcontrolname='bidAmount']",
    bidDays: "input[placeholder*='number of days' i], input[placeholder*='delivery' i], input[placeholder*='complete this project in' i], input[name='bid-period'], input[formcontrolname='period']",
    bidProposal: "textarea[placeholder*='best candid' i], textarea[placeholder*='proposal' i], textarea[placeholder*='describe' i]:not([placeholder*='milestone' i]), textarea[name='bid-description'], textarea[formcontrolname='description']"
  };

  // Freelancer project URLs vary: /projects/<cat>/<slug>/..., /projects/<slug>,
  // /projects/<id>, sometimes with ?projectId=. Be lenient.
  function getProjectId() {
    const m = location.pathname.match(/\/projects\/([^/?#]+)(?:\/([^/?#]+))?/i);
    if (m) return m[2] || m[1];
    const q = new URLSearchParams(location.search).get("projectId");
    if (q) return q;
    const num = location.pathname.match(/\/(\d{5,})(?:[/?#]|$)/);
    return num ? num[1] : null;
  }

  // The real project title — not the "Project Details" section heading.
  function getTitle() {
    for (const sel of SELECTORS.title.split(",")) {
      const t = document.querySelector(sel.trim())?.textContent?.trim();
      if (t && t.length > 3 && !/^project details$/i.test(t)) return t;
    }
    const dt = (document.title || "").replace(/\s*[|\-–—]\s*Freelancer.*$/i, "").trim();
    return (dt && !/^freelancer/i.test(dt)) ? dt : "";
  }

  function isReady() {
    return !!getProjectId() && !!getTitle();
  }

  // Gather text from light DOM AND open shadow roots. Freelancer renders parts of
  // the page (including the budget) inside web-component shadow DOM, which
  // document.body.textContent does not see.
  function deepText(root) {
    const parts = [];
    const visit = node => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.nodeValue && node.nodeValue.trim()) parts.push(node.nodeValue);
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.shadowRoot) node.shadowRoot.childNodes.forEach(visit);
      node.childNodes.forEach(visit);
    };
    visit(root);
    return parts.join(" ");
  }

  // Query across light DOM AND open shadow roots (Freelancer's bid form lives in
  // web-component shadow DOM, which document.querySelector cannot reach).
  function deepQueryAll(selector, root) {
    const out = [];
    const visit = node => {
      if (!node || !node.querySelectorAll) return;
      node.querySelectorAll(selector).forEach(el => out.push(el));
      node.querySelectorAll("*").forEach(el => { if (el.shadowRoot) visit(el.shadowRoot); });
    };
    visit(root || document);
    return out;
  }
  function deepQuery(selector, root) {
    return deepQueryAll(selector, root)[0] || null;
  }

  // Locate the bid amount / days / proposal fields, with fallbacks for when the
  // exact selectors miss: numeric inputs, and the largest non-milestone textarea.
  function findBidFields() {
    let amountEl = deepQuery(SELECTORS.bidAmount);
    let daysEl = deepQuery(SELECTORS.bidDays);
    let propEl = deepQuery(SELECTORS.bidProposal);

    if (!amountEl || !daysEl) {
      const nums = deepQueryAll("input[type='number'], input[inputmode='numeric'], input[inputmode='decimal']");
      if (!amountEl) amountEl = nums[0] || null;
      if (!daysEl) daysEl = nums.find(n => n !== amountEl) || null;
    }
    if (!propEl) {
      const tas = deepQueryAll("textarea").filter(t => !/milestone/i.test(t.placeholder || ""));
      const area = el => { const r = el.getBoundingClientRect(); return r.width * r.height; };
      propEl = tas.sort((a, b) => area(b) - area(a))[0] || null;
    }
    return { amountEl, daysEl, propEl };
  }

  function readProject() {
    const title = getTitle();
    const skillEls = document.querySelectorAll(SELECTORS.skills);
    const skills = Array.from(skillEls).map(e => e.textContent.trim()).filter(s => s && s.length < 40);

    let description = "";
    for (const sel of SELECTORS.description.split(",")) {
      const el = deepQuery(sel.trim());
      if (el && el.textContent.trim().length > 40) {
        description = el.textContent.trim();
        break;
      }
    }
    if (!description) {
      const main = document.querySelector("main, app-project-view-page, .project-view") || document.body;
      description = deepText(main).replace(title, "").trim().slice(0, 2000);
    }

    const bodyText = deepText(document.body) || document.body.textContent || "";

    // Budget range in any currency, e.g. "$250 - 750 USD", "₹600-1500 INR", "RM900".
    const range = FBH.currency.range(bodyText);
    const budgetMin = range ? range.min : null;
    const budgetMax = range ? range.max : null;

    // Average bid price: "Average price $453 USD", "Avg Bid: ₹50".
    const avgPhrase = bodyText.match(/(?:Average\s+(?:price|bid)|Avg\s*Bid|Trung\s*b[ìi]nh)[\s\S]{0,40}/i);
    const avgInfo = avgPhrase ? FBH.currency.amount(avgPhrase[0]) : null;
    const averagePrice = avgInfo ? avgInfo.value : null;

    // Bid count
    const bidCountMatch = bodyText.match(/(\d{1,5})\s+(?:bids?|quotes?|quotations?|freelancers?\s+(?:are\s+)?bidd?ing)/i)
      || bodyText.match(/(?:Price\s+quotation|B[áa]o\s*gi[áa])[:\s]+(\d{1,5})/i);
    const bidCount = bidCountMatch ? parseInt(bidCountMatch[1], 10) : null;

    // Project type detection
    const isHourly = /\bhourly\b|\/hr\b|\bper\s+hour\b/i.test(bodyText);
    const type = isHourly ? "hourly" : "fixed";

    // Fallback single budget number, and the currency to show in the panel.
    const single = FBH.currency.amount(bodyText);
    const singleBudget = single && single.value != null ? String(single.value) : "";
    const currency = (range && range.currency) || (single && single.currency) || FBH.currency.detect(bodyText) || "";

    return {
      id: getProjectId(),
      title,
      description,
      skills,
      budget: budgetMax || singleBudget,
      budgetMin,
      budgetMax,
      averagePrice,
      bidCount,
      type,
      currency,
      hasProposalField: !!findBidFields().propEl,
      client: readClient(bodyText)
    };
  }

  // "About the Client" panel: verification badges + engagement, used for scam/risk.
  // true = present, false = explicitly negated, null = not shown / undetermined.
  function readClient(all) {
    const lc = (all || "").toLowerCase();
    const flag = (pos, negs) => {
      if (negs.some(n => lc.includes(n))) return false;
      if (lc.includes(pos)) return true;
      return null;
    };
    const num = re => { const m = all.match(re); return m ? parseInt(m[1].replace(/,/g, ""), 10) : null; };
    const ratingMatch = all.match(/(\d(?:\.\d)?)\s*\/\s*5\b/);
    return {
      paymentVerified: flag("payment verified", ["payment not verified", "payment unverified"]),
      depositMade: flag("deposit made", ["no deposit", "deposit not made"]),
      emailVerified: flag("email verified", ["email not verified", "email unverified"]),
      phoneVerified: flag("phone verified", ["phone not verified"]),
      identityVerified: flag("identity verified", ["identity not verified"]),
      profileCompleted: flag("profile completed", ["profile incomplete", "profile not complete"]),
      reviews: num(/(\d[\d,]*)\s+reviews?\b/i),
      completedProjects: num(/completed\s+(\d[\d,]*)\s+projects?/i),
      rating: ratingMatch ? parseFloat(ratingMatch[1]) : null,
      memberSince: (all.match(/member since\s+([A-Za-z]{3,9}\.?\s+\d{1,2},?\s*\d{4}|\d{4})/i) || [])[1] || null
    };
  }

  // ---- Form filling (React/Angular-aware) ----------------------------------
  function setNativeValue(el, value) {
    const proto = el.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    el.focus();
    setter.call(el, value);

    // Fire a realistic, shadow-crossing (composed) event sequence so the page's
    // framework (Angular) registers the value and clears "required" validation.
    // The visible textarea often lives in a web component, so plain non-composed
    // events never reach the form control and it stays "empty".
    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: String(value) }));
    } catch (e) {
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    // blur/focusout commits the value for controls that validate updateOn:'blur'
    // and marks the field touched so the red "required" message clears.
    el.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
  }

  function fillForm({ amount, days, proposal }) {
    const { amountEl, daysEl, propEl } = findBidFields();

    if (!amountEl || !propEl) {
      console.warn(TAG, "bid form not found yet (searched light + shadow DOM); scroll to the bid box and try again");
      return false;
    }
    if (amount != null && !Number.isNaN(amount)) setNativeValue(amountEl, String(amount));
    if (daysEl && days != null && !Number.isNaN(days)) setNativeValue(daysEl, String(days));
    if (proposal) setNativeValue(propEl, proposal);

    // Focus the proposal field so the cursor lands there for review.
    try {
      propEl.focus();
      const len = (proposal || "").length;
      if (propEl.setSelectionRange) propEl.setSelectionRange(len, len);
      propEl.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (e) { /* ignore */ }
    return true;
  }

  // Freelancer's submit control is often <fl-button>Place Bid</fl-button>: the
  // label sits on the custom element (light DOM) while the real <button> is in
  // its shadow root with empty text. So match custom elements + anchors too, by
  // their text OR aria-label, not just <button> textContent.
  const CLICKABLE = "button, fl-button, [role='button'], a, input[type='submit'], input[type='button']";
  const SUBMIT_PATTERNS = [/place\s*a?\s*bid/i, /\bbid\s*now\b/i, /submit\s*(your\s*)?(proposal|bid)/i, /đặt\s*giá\s*thầu/i, /gửi\s*đề\s*xuất/i, /^\s*bid\s*$/i, /^\s*submit\s*$/i];

  function clickableLabel(el) {
    const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
    const aria = (el.getAttribute && el.getAttribute("aria-label")) || "";
    const val = el.value || "";
    return `${txt} ${aria} ${val}`.trim();
  }

  function findSubmitButton() {
    const matches = list => list.find(b => SUBMIT_PATTERNS.some(p => p.test(clickableLabel(b))));

    // Prefer a clickable inside the bid form (same root as the amount field).
    const { amountEl } = findBidFields();
    if (amountEl) {
      const scope = amountEl.closest("form, app-bid-form, [class*='bid' i]") || amountEl.getRootNode();
      if (scope && scope.querySelectorAll) {
        const inForm = [...scope.querySelectorAll(CLICKABLE)];
        const hit = matches(inForm) || inForm.find(b => (b.getAttribute && b.getAttribute("type") === "submit"));
        if (hit) return hit;
      }
    }

    // Otherwise search the whole page (light + shadow) for a Place Bid style control.
    return matches(deepQueryAll(CLICKABLE)) || null;
  }

  function revealSubmit() {
    const btn = findSubmitButton();
    const { amountEl, propEl } = findBidFields();
    const target = btn || propEl || amountEl;
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      if (btn) {
        btn.classList.add("fbh-pulse");
        setTimeout(() => btn.classList.remove("fbh-pulse"), 4000);
      }
    }
    return !!btn;
  }

  function isDisabled(el) {
    return !!(el.disabled || (el.getAttribute && el.getAttribute("aria-disabled") === "true"));
  }

  // Click Place Bid, waiting briefly for it to appear / become enabled (the form
  // needs a moment to validate after fillForm).
  async function clickSubmitWhenReady(timeoutMs) {
    const start = Date.now();
    let btn = null;
    while (Date.now() - start < (timeoutMs || 2500)) {
      btn = findSubmitButton();
      if (btn && !isDisabled(btn)) break;
      await new Promise(r => setTimeout(r, 200));
    }
    if (!btn) return false;
    btn.scrollIntoView({ behavior: "smooth", block: "center" });
    btn.click();
    return true;
  }

  // ---- Messaging with the side panel ---------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return;
    switch (msg.type) {
      case "fbh-get-project":
        sendResponse({ project: isReady() ? readProject() : null });
        return; // sync
      case "fbh-fill-form":
        sendResponse({ ok: fillForm(msg) });
        return; // sync
      case "fbh-reveal-submit":
        sendResponse({ found: revealSubmit() });
        return; // sync
      case "fbh-click-submit":
        clickSubmitWhenReady().then(ok => sendResponse({ clicked: ok }));
        return true; // async
      case "fbh-fill-submit": {
        // Fill the gaps (fillForm focuses the proposal and moves the caret to its
        // end), then click Place Bid once it is enabled.
        const filled = fillForm(msg);
        if (!filled) { sendResponse({ filled: false, clicked: false }); return; }
        clickSubmitWhenReady().then(clicked => sendResponse({ filled: true, clicked }));
        return true; // async
      }
      default:
        return;
    }
  });

  // Tell an open side panel when the project page appears or changes. Content
  // scripts persist across Freelancer's in-app (SPA) navigation, so poll the URL.
  // Fire when the project id OR title changes. On Freelancer's in-app navigation
  // the id can update a beat before the content swaps, so keying on the title too
  // lets the panel reload once the real project content has settled.
  let lastSig = null;
  function notifyIfChanged() {
    const sig = isReady() ? `${getProjectId()}|${getTitle()}` : null;
    if (sig === lastSig) return;
    lastSig = sig;
    chrome.runtime.sendMessage({ type: "fbh-project-changed" }).catch(() => {});
  }
  setInterval(notifyIfChanged, 800);
  notifyIfChanged();

  console.log(TAG, "scraper ready");
})();
