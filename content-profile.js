// Scrapes the signed-in user's own Freelancer profile (the /u/<username> page)
// so the side panel can remember their name, rate, role and skills for bids.
// Pure reader: it only responds to a request, never changes the page.
(function () {
  const TAG = "[FBH:profile]";

  function isProfilePage() {
    return /^\/(u|users)\//i.test(location.pathname);
  }

  function pickText(selectors) {
    for (const s of selectors) {
      const t = document.querySelector(s)?.textContent?.trim();
      if (t) return t;
    }
    return "";
  }

  function meta(prop) {
    const el = document.querySelector(`meta[property='${prop}'], meta[name='${prop}']`);
    return el?.getAttribute("content")?.trim() || "";
  }

  function getName() {
    const t = pickText([
      ".Username-displayName", "[data-testid*='display-name' i]",
      "fl-username .NativeElement", "[data-username] h1", "h1"
    ]);
    if (t && t.length <= 60) return t;
    const og = meta("og:title").replace(/\s*[|\-–—].*$/, "").trim();
    if (og) return og;
    return (document.title || "").replace(/\s*[|\-–—]\s*Freelancer.*$/i, "").trim();
  }

  function getRole() {
    const t = pickText([
      ".Username-tagline", "[data-testid*='tagline' i]", ".PageProfile-tagline",
      "h1 + div", "h1 + p", "h2"
    ]);
    return (t && t.length >= 3 && t.length <= 80) ? t : "";
  }

  function getHourlyRate() {
    const body = document.body.textContent || "";
    const re = new RegExp(`(?:${FBH.currency.TOKEN})?\\s*(${FBH.currency.NUM})\\s*(?:${FBH.currency.TOKEN})?\\s*\\/\\s*(?:hr|hour)`, "i");
    const m = body.match(re);
    return m ? Math.round(parseFloat(m[1].replace(/,/g, ""))) : null;
  }

  function getSkills() {
    const els = document.querySelectorAll(
      "a[href*='/jobs/'], .Skill, [data-testid*='skill' i] a, fl-tag, fl-skill"
    );
    const seen = new Set();
    const out = [];
    for (const el of els) {
      const t = (el.textContent || "").trim();
      const key = t.toLowerCase();
      if (t && t.length < 40 && !seen.has(key)) {
        seen.add(key);
        out.push(t);
      }
      if (out.length >= 16) break;
    }
    return out;
  }

  function bodyNum(re) {
    const m = (document.body.textContent || "").match(re);
    return m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
  }

  // ---- Competitive standing (reviews, rating, completed) -------------------
  function getReviewCount() {
    return bodyNum(/(\d[\d,]*)\s+reviews?\b/i);
  }

  function getCompletedProjects() {
    return bodyNum(/(\d[\d,]*)\s+(?:projects?\s+completed|completed\s+projects?)/i)
      ?? bodyNum(/(?:completed)\D{0,12}(\d[\d,]*)\s+projects?/i);
  }

  function getRating() {
    const body = document.body.textContent || "";
    let m = body.match(/(\d(?:\.\d)?)\s*\/\s*5\b/);                 // "4.9 / 5"
    if (!m) m = body.match(/(\d\.\d)\s*(?:\(|out of|stars?\b|reviews?\b)/i);
    return m ? parseFloat(m[1]) : null;
  }

  // Years are rarely stated outright; pull "X years" from a summary block if present.
  function getExperienceYears() {
    const sum = pickText([
      ".Username-summary", "[data-testid*='summary' i]", ".PageProfile-summary",
      "[class*='summary' i]", "[class*='about' i]"
    ]);
    const m = sum.match(/(\d{1,2})\+?\s*years?\b/i);
    return m ? parseInt(m[1], 10) : null;
  }

  function scrapeProfile() {
    const skills = getSkills();
    const reviewCount = getReviewCount();
    const completedProjects = getCompletedProjects();
    const rating = getRating();
    return {
      yourName: getName(),
      role: getRole(),
      hourlyRate: getHourlyRate(),
      experienceYears: getExperienceYears(),
      coreSkills: skills.slice(0, 8),
      allSkills: skills,
      reviewCount,
      completedProjects,
      rating,
      isNew: reviewCount === 0 && completedProjects === 0
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "fbh-get-bidder-profile") {
      sendResponse({ profile: isProfilePage() ? scrapeProfile() : null });
    }
  });

  console.log(TAG, isProfilePage() ? "profile page ready" : "loaded");
})();
