(function () {
  const ns = (typeof globalThis !== "undefined") ? globalThis : self;
  ns.FBH = ns.FBH || {};

  function clamp(n, min, max) {
    if (min != null && n < min) return min;
    if (max != null && n > max) return max;
    return n;
  }

  /**
   * How hard the bidder needs to compete, 0..1.
   *   0   = strong reputation (can bid relaxed)
   *   1   = new / no reviews / low rating (must undercut and deliver fast to win)
   * Unknown standing -> 0.5 (moderate).
   */
  function aggressiveness(standing) {
    if (!standing) return 0.5;
    const r = standing.reviewCount;
    const rating = standing.rating;
    let a = null;
    if (standing.isNew === true) {
      a = 1;
    } else if (typeof r === "number") {
      if (r === 0) a = 1;
      else if (r < 5) a = 0.7;
      else if (r < 20) a = 0.4;
      else a = 0.15;
    }
    if (a === null) a = 0.5;                       // unknown standing
    if (typeof rating === "number" && rating > 0 && rating < 4.5) a = Math.max(a, 0.6);
    return Math.min(1, Math.max(0, a));
  }

  /**
   * Competitive bid amount. Lower wins, so weak-reputation bidders sit nearer the
   * floor / undercut the average by more. Always clamped to the project's budget
   * range and the user's own minimums.
   */
  function amount({ budgetMin, budgetMax, averagePrice, singleBudget, marginPercent, criteria, projectType, standing }) {
    const a = aggressiveness(standing);
    const baseMargin = Math.max(0, Math.min(30, marginPercent ?? 5));
    const margin = Math.min(40, baseMargin + a * 14);    // undercut more when weak
    let bid;

    if (averagePrice && averagePrice > 0) {
      bid = averagePrice * (1 - margin / 100);
    } else if (budgetMin != null && budgetMax != null) {
      const pos = 0.45 - 0.33 * a;                       // 0.45 (strong) .. 0.12 (weak)
      bid = budgetMin + (budgetMax - budgetMin) * pos;
    } else if (singleBudget) {
      bid = singleBudget * (1 - margin / 100);
    } else {
      bid = 100; // last resort
    }

    // honor the user's own minimums
    if (projectType === "hourly" && criteria?.hourlyMin) {
      bid = Math.max(bid, criteria.hourlyMin);
    } else if (criteria?.budgetMin) {
      bid = Math.max(bid, criteria.budgetMin);
    }

    // never below the project floor (looks desperate / disqualifies)
    if (budgetMin != null && budgetMax != null) {
      bid = clamp(bid, budgetMin, budgetMax);
    }
    return Math.round(bid);
  }

  /**
   * Realistic-but-fast delivery estimate. Shorter wins, so the base scope estimate
   * is kept tight and trimmed further for weak-reputation bidders. Explicit client
   * deadlines are honored as-is. Always >= 1.
   */
  function days({ description, title, projectType, defaultDays = 7, standing }) {
    // Drop the "Bidding ends in N days" countdown - it is not a delivery deadline.
    const text = `${title || ""} ${description || ""}`.toLowerCase().replace(/bidding ends in[\s\S]{0,40}/g, " ");
    const a = aggressiveness(standing);
    // Scope-based estimate is kept to 3-4 days (the bidder prefers a fast turnaround);
    // weak reputation leans toward 3. An explicit client deadline is honored up to 7.
    const fit = base => clamp(Math.round(base * (1 - 0.3 * a)), 3, 4);

    const explicitDay = text.match(/(?:within|in|under|next)\s+(\d{1,2})\s*(?:days?|d\b)/);
    if (explicitDay) return clamp(parseInt(explicitDay[1], 10), 3, 7);
    if (/(?:within|in|under|next)\s+\d{1,2}\s*weeks?/.test(text)) return 4;
    if (/\b(?:asap|urgently|right\s+now|today|tonight)\b/.test(text)) return 3;

    let base;
    if (/\b(small\s+fix|quick\s+fix|one\s+page|tiny|minor\s+(?:bug|change|update)|single\s+page)\b/.test(text)) base = 3;
    else if (/\b(bug\s*fix|fix\s+(?:a\s+)?bug|debug)\b/.test(text)) base = 3;
    else if (/\b(landing\s+page|one[\s-]page\s+(?:site|website))\b/.test(text)) base = 3;
    else if (/\b(website|web\s*app|mobile\s*app|api|dashboard|admin\s*panel|cms|crm|integration|scrape?r?|automation|bot)\b/.test(text)) {
      base = 4;
    } else if (/\b(complex|enterprise|large|saas|platform|mvp)\b/.test(text)) {
      base = 4;
    } else {
      base = 4;
    }
    return fit(base);
  }

  ns.FBH.bidStrategy = { amount, days, aggressiveness };
})();
