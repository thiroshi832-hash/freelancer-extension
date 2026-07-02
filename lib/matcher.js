(function () {
  const ns = (typeof globalThis !== "undefined") ? globalThis : self;
  ns.FBH = ns.FBH || {};

  function lower(s) { return (s || "").toString().toLowerCase(); }
  function anyIn(haystackTokens, needles) {
    if (!needles || needles.length === 0) return false;
    const set = new Set(haystackTokens.map(lower));
    return needles.some(n => set.has(lower(n)) || [...set].some(t => t.includes(lower(n))));
  }
  function anyKeywordIn(text, keywords) {
    if (!keywords || keywords.length === 0) return false;
    const t = lower(text);
    return keywords.some(k => t.includes(lower(k)));
  }

  ns.FBH.matcher = {
    score(project, criteria) {
      const reasons = [];
      let score = 0;

      const titleDesc = `${project.title || ""} ${project.description || ""}`;
      const skills = project.skills || [];

      if (criteria.excludeKeywords?.length && anyKeywordIn(titleDesc, criteria.excludeKeywords)) {
        return { match: false, score: 0, reasons: ["excluded keyword"] };
      }
      if (criteria.excludeSkills?.length && anyIn(skills, criteria.excludeSkills)) {
        return { match: false, score: 0, reasons: ["excluded skill"] };
      }
      if (criteria.excludeCountries?.length && project.country
        && criteria.excludeCountries.map(lower).includes(lower(project.country))) {
        return { match: false, score: 0, reasons: ["excluded country"] };
      }
      if (criteria.verifiedOnly && project.verified === false) {
        return { match: false, score: 0, reasons: ["client unverified"] };
      }

      if (criteria.skills?.length && anyIn(skills, criteria.skills)) {
        score += 3; reasons.push("skill match");
      }
      if (criteria.keywords?.length && anyKeywordIn(titleDesc, criteria.keywords)) {
        score += 2; reasons.push("keyword match");
      }

      if (project.type === "fixed" && project.budget != null) {
        if (criteria.budgetMin != null && project.budget < criteria.budgetMin) {
          return { match: false, score: 0, reasons: ["under budget min"] };
        }
        if (criteria.budgetMax != null && project.budget > criteria.budgetMax) {
          return { match: false, score: 0, reasons: ["over budget max"] };
        }
        score += 1; reasons.push(`budget ${project.budget}`);
      } else if (project.type === "hourly" && project.hourlyMax != null) {
        if (criteria.hourlyMin != null && project.hourlyMax < criteria.hourlyMin) {
          return { match: false, score: 0, reasons: ["under hourly min"] };
        }
        score += 1; reasons.push(`hourly ${project.hourlyMax}`);
      }

      if (criteria.projectType && criteria.projectType !== "any"
        && project.type && project.type !== criteria.projectType) {
        return { match: false, score: 0, reasons: ["wrong type"] };
      }

      return { match: score >= 2, score, reasons };
    }
  };
})();
