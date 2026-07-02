(function () {
  const ns = (typeof globalThis !== "undefined") ? globalThis : self;
  ns.FBH = ns.FBH || {};

  const RULES = [
    {
      flag: "off-platform contact",
      weight: 30,
      patterns: [
        /\bwhats[\s-]?app\b/i,
        /\btelegram\b/i,
        /\bskype\b/i,
        /\bdiscord\b/i,
        /\bsignal\b/i,
        /\bzoom\s+(?:me|call)\b/i,
        /\b(?:send|share)\s+(?:me\s+)?(?:your\s+)?(?:email|phone|number|contact)/i,
        /@(?:gmail|yahoo|hotmail|outlook|protonmail)\.com\b/i,
        /\b\+\d{1,3}[\s.-]?\(?\d{1,4}\)?[\s.-]?\d{2,4}[\s.-]?\d{2,4}\b/
      ]
    },
    {
      flag: "free test / sample work",
      weight: 25,
      patterns: [
        /\b(?:small|quick)\s+test\b/i,
        /\bfree\s+sample\b/i,
        /\bunpaid\s+test\b/i,
        /\btest\s+(?:task|project|work)\s+(?:first|before)/i,
        /\bprove\s+your(?:self)?\s+(?:skill|ability)/i,
        /\bdo\s+a\s+(?:short|small)\s+(?:demo|sample)/i
      ]
    },
    {
      flag: "vague / details in chat",
      weight: 15,
      patterns: [
        /\bdetails?\s+(?:will\s+be\s+)?(?:given|provided|shared)\s+(?:in|via|on)\s+(?:chat|inbox|pm|dm|message)/i,
        /\bi\s+(?:will\s+)?(?:explain|tell)\s+(?:details?|more)\s+(?:in|via|on)\s+(?:chat|inbox|pm|dm)/i,
        /\bcontact\s+me\s+(?:in|via|on|for)\s+(?:chat|inbox|pm|dm|details)/i,
        /\bplease\s+(?:contact|message|ping)\s+me\b/i
      ]
    },
    {
      flag: "fake urgency",
      weight: 10,
      patterns: [
        /\bneed\s+(?:it\s+)?(?:in|within)\s+(?:1|one)\s+hour\b/i,
        /\bvery\s+urgent\b/i,
        /\burgent(?:ly)?\s+need(?:ed)?\b/i,
        /\bstart\s+(?:right\s+)?now\b/i
      ]
    },
    {
      flag: "high-risk vertical",
      weight: 25,
      patterns: [
        /\bcrypto\s+(?:trading|signals?|bot|arbitrage)/i,
        /\bcasino\b/i,
        /\bgambling\b/i,
        /\bbinary\s+option/i,
        /\bforex\s+(?:bot|signal|robot)/i,
        /\bmlm\b/i,
        /\bmulti[-\s]?level\s+market/i,
        /\bessay\s+writing/i,
        /\bghost\s*writ/i,
        /\bwrite\s+my\s+(?:essay|assignment|thesis|paper)\b/i,
        /\bpyramid\s+scheme/i
      ]
    },
    {
      flag: "asks for credentials / personal info",
      weight: 35,
      patterns: [
        /\b(?:send|share|provide)\s+(?:me\s+)?(?:your\s+)?(?:id\s+card|passport|driver'?s?\s+license|ssn|social\s+security)/i,
        /\b(?:bank\s+account|routing\s+number|credit\s+card)\b.*\b(?:details|info)/i,
        /\bgive\s+me\s+access\s+to\s+your\s+(?:account|email|github)/i,
        /\blogin\s+(?:credential|password)/i
      ]
    },
    {
      flag: "payment off-platform / crypto",
      weight: 30,
      patterns: [
        /\bpay\s+(?:you\s+)?(?:in|via|with|by)\s+(?:bitcoin|btc|eth|usdt|crypto|paypal\s+friends)/i,
        /\bwestern\s+union\b/i,
        /\bmoneygram\b/i,
        /\bwire\s+transfer\s+(?:directly|outside)/i,
        /\bgift\s+card/i
      ]
    }
  ];

  function scan(text) {
    const t = String(text || "");
    const flags = [];
    let score = 0;
    for (const rule of RULES) {
      for (const p of rule.patterns) {
        const m = t.match(p);
        if (m) {
          flags.push({ flag: rule.flag, evidence: m[0].slice(0, 80) });
          score += rule.weight;
          break;
        }
      }
    }
    return { score: Math.min(100, score), flags };
  }

  // Risk from the "About the Client" panel. Only counts signals that are
  // explicitly negative (false) or zero - unknown values never add risk.
  function clientRisk(c) {
    if (!c) return { score: 0, flags: [] };
    const flags = [];
    let score = 0;
    const add = (cond, w, flag, evidence) => { if (cond) { score += w; flags.push({ flag, evidence: evidence || "" }); } };
    add(c.paymentVerified === false, 25, "client payment not verified", "no verified payment method");
    add(c.depositMade === false, 12, "no deposit made", "project not funded yet");
    add(c.identityVerified === false, 8, "client identity not verified", "");
    add(c.emailVerified === false, 6, "client email not verified", "");
    add(c.phoneVerified === false, 4, "client phone not verified", "");
    add(c.completedProjects === 0, 10, "new client", "0 completed projects");
    add(typeof c.rating === "number" && c.rating > 0 && c.rating < 3.5, 15, "low client rating", `${c.rating}/5`);
    return { score: Math.min(100, score), flags };
  }

  ns.FBH.scamRules = { scan, clientRisk, RULES };
})();
