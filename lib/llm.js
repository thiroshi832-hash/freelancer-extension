const ENDPOINT = "https://api.openai.com/v1/chat/completions";
const MAX_CHARS = 1400;

async function callChat({ apiKey, model, system, user, maxTokens = 1024, jsonMode = false, temperature = 0.7 }) {
  const body = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user }
    ],
    max_tokens: maxTokens,
    temperature
  };
  if (jsonMode) body.response_format = { type: "json_object" };

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OpenAI API ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || "").trim();
}

// Strip the punctuation and markup that give an AI away, so the bid reads like a
// human typed it. Runs even if the model ignores the prompt's style rules.
function humanize(s) {
  return (s || "")
    .replace(/\r/g, "")
    .replace(/\s*[—–]\s*/g, " - ") // em/en dash -> spaced hyphen (not "word-word")
    .replace(/[“”]/g, '"')         // curly double quotes -> straight
    .replace(/[‘’]/g, "'")         // curly single quotes -> straight
    .replace(/…/g, "...")          // ellipsis char -> dots
    .replace(/\*+/g, "")           // stray markdown bold/italic
    .replace(/^\s*[-•]\s+/gm, "")  // bullet leaders
    .replace(/[ \t]{2,}/g, " ")    // collapse runs of spaces
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Hard guarantee the bid stays within a character budget, cutting at a sentence
// boundary so it doesn't end mid-word.
function clampChars(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const cut = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("? "), slice.lastIndexOf("! "), slice.lastIndexOf("\n"));
  return (cut > max * 0.5 ? slice.slice(0, cut + 1) : slice).trim();
}

// High-signal stopwords per language. Whole-word frequency picks the language;
// English is very distinctive, so "English project -> Spanish bid" can't recur.
const STOPWORDS = {
  English: ["the", "and", "to", "of", "for", "with", "your", "our", "you", "are", "is", "in", "on", "this", "that", "will", "need", "looking", "experience", "an", "we", "my", "website", "developer", "skills"],
  Spanish: ["el", "la", "los", "las", "de", "que", "para", "con", "una", "un", "su", "necesito", "busco", "experiencia", "proyecto", "sitio", "en", "por", "mi", "más", "como", "tu", "puedo", "años"],
  Portuguese: ["o", "os", "as", "de", "que", "para", "com", "uma", "um", "seu", "preciso", "busco", "experiência", "projeto", "site", "em", "por", "você", "mais", "como", "meu", "anos"],
  French: ["le", "les", "des", "que", "pour", "avec", "une", "un", "votre", "notre", "je", "recherche", "expérience", "projet", "site", "et", "en", "vous", "mon", "plus", "comme", "ans"],
  German: ["der", "die", "das", "und", "für", "mit", "eine", "ein", "ich", "suche", "erfahrung", "projekt", "webseite", "zu", "von", "sie", "ist", "mein", "auf", "wir", "jahre"],
  Italian: ["il", "le", "di", "che", "per", "con", "una", "cerco", "esperienza", "progetto", "sito", "sono", "tuo", "più", "come", "mio", "anni"]
};

// Returns a language name ("English", "Spanish", ...) or "" when undecidable.
function detectLanguage(text) {
  const t = (text || "").slice(0, 1500);
  if (!t.trim()) return "";
  if (/[一-鿿]/.test(t)) return "Chinese";
  if (/[぀-ヿ]/.test(t)) return "Japanese";
  if (/[가-힯]/.test(t)) return "Korean";
  if (/[؀-ۿ]/.test(t)) return "Arabic";
  if (/[Ѐ-ӿ]/.test(t)) return ""; // Cyrillic: let the model match exactly

  const words = t.toLowerCase().split(/[^a-zàâäáéèêëíìîïóòôöúùûüñçãõ]+/).filter(Boolean);
  const set = new Set(words);
  let best = "", bestScore = 0;
  for (const [lang, list] of Object.entries(STOPWORDS)) {
    let score = 0;
    for (const w of list) if (set.has(w)) score++;
    if (score > bestScore) { bestScore = score; best = lang; }
  }
  return bestScore >= 2 ? best : "";
}

export async function verifyProject({ apiKey, model, project, profile }) {
  if (!apiKey) throw new Error("no api key");

  const system = `You evaluate a Freelancer.com project posting for a freelancer. Return JSON only, no markdown:

{
  "profileFit": integer 0-100,         // how well the project matches the freelancer's skills and experience
  "profileFitReason": string,           // one short sentence
  "scamRisk": integer 0-100,            // higher = more likely scam or bad client
  "scamFlags": [                        // empty if no concerns
    { "flag": string, "evidence": string }
  ],
  "recommendation": "bid" | "review" | "skip",
  "summary": string                     // one short sentence summary
}

Red flags to weigh in scamRisk:
- Requests to move conversation off-platform (WhatsApp, Telegram, Skype, Discord, email).
- "Free test", "small sample", or unpaid work before hiring.
- Vague descriptions with "details in chat / inbox / PM".
- Crypto trading bots, casino, gambling, MLM, binary options, essay writing.
- Unrealistic budget for stated scope (e.g. $30 for a full SaaS).
- Asks for personal info (ID, passport, banking) or account access.
- Payment via crypto, wire transfer, gift cards, Western Union.
- Generic copy-paste template description with no project specifics.
- Newly registered / unverified client (if mentioned in description).
- Aggressive urgency without justification.
- Client trust signals (weigh these): payment NOT verified, no deposit/funding, unverified email/phone/identity, a brand-new client with 0 completed projects and 0 reviews, or a low rating all RAISE scamRisk. A fully verified client with a solid history LOWERS it.

recommendation rules:
- "bid" when profileFit >= 60 and scamRisk <= 25
- "skip" when scamRisk >= 50 OR profileFit < 30
- "review" otherwise`;

  const c = project.client || {};
  const yn = v => (v === true ? "yes" : v === false ? "no" : "unknown");
  const userMsg = `Freelancer profile:
- Role: ${profile.role}
- Years experience: ${profile.experienceYears}
- Core skills: ${(profile.coreSkills || []).join(", ")}

Project:
- Title: ${project.title || ""}
- Description: ${project.description || ""}
- Required skills: ${(project.skills || []).join(", ")}
- Budget: ${project.budget || "unspecified"} (${project.type || "fixed"})

Client (from the About the Client panel):
- Payment verified: ${yn(c.paymentVerified)}; Deposit made: ${yn(c.depositMade)}
- Email verified: ${yn(c.emailVerified)}; Phone verified: ${yn(c.phoneVerified)}; Identity verified: ${yn(c.identityVerified)}
- Reviews: ${c.reviews ?? "unknown"}; Completed projects: ${c.completedProjects ?? "unknown"}; Rating: ${c.rating ?? "unknown"}; Member since: ${c.memberSince || "unknown"}

Return the JSON now.`;

  const raw = await callChat({
    apiKey, model, system, user: userMsg,
    maxTokens: 500, jsonMode: true
  });
  return JSON.parse(raw);
}

export async function generateProposal({ apiKey, model, project, profile, yourName, templateDraft, deliveryDays, standing, extraPrompt }) {
  if (!apiKey) throw new Error("no api key");

  const clientName = (project.clientName || "").trim();
  const signoffName = yourName || profile.yourName || profile.name || "Me";

  const st = standing || {};
  const newcomer = st.isNew === true || st.reviewCount === 0 || (typeof st.reviewCount === "number" && st.reviewCount < 5);
  const standingLine = [
    st.reviewCount != null ? `${st.reviewCount} reviews` : null,
    st.rating != null ? `rating ${st.rating}/5` : null,
    st.completedProjects != null ? `${st.completedProjects} completed projects` : null
  ].filter(Boolean).join(", ") || "not established yet";

  // Decide the language in code, then NAME it for the model (don't ask it to detect).
  const langName = detectLanguage(`${project.title || ""}\n${project.description || ""}`);
  const langDirective = langName
    ? `LANGUAGE (CRITICAL - overrides everything below, including the bidder's extra instructions): Write the ENTIRE proposal in ${langName} only - greeting, body, and sign-off. The client posted this project in ${langName}. Do not use or mix in any other language.`
    : `LANGUAGE (CRITICAL - overrides everything below, including the bidder's extra instructions): Write the ENTIRE proposal in the SAME language as THEIR project brief shown below. Do not switch to or mix in any other language.`;

  const system = `You write Freelancer.com bid proposals that win the job. Match the quality of a sharp freelancer who read the WHOLE brief and replied with real judgment - specific, human, and tuned to exactly what they asked for.

${langDirective}

Keep the bid UNDER ${MAX_CHARS} characters. Match length to the brief: short and tight for a simple job, fuller (up to the limit) for a detailed multi-part brief so you can address each part. Never pad.

Write 2 to 4 short paragraphs that flow naturally (no labels, no lists), covering:

- OPENING: show you grasped what they actually need. Simple brief: one or two sentences, no echo. Detailed brief: you may reflect the full scope back crisply so they see you read all of it.
- PLAN: concrete and specific to THEIR named features and deliverables. Name the actual items they listed (e.g. the templates, the block/pattern library, image standards) - not vague "I'll organize things".
- CONSTRAINTS AND APPLICATION ASKS: if the brief states a critical constraint ("do not...", "must...", an SEO rule) or a "to apply / please share / let us know" section, address it head-on. Spell out concretely how you would honor a constraint - for an SEO rule, name what you would NOT change (content, headings, slugs, title tags, meta) and that anything risky gets flagged for approval first. This is the strongest trust signal. Never skip it.
- ONE INSIGHT: a piece of judgment they did not state, specific to this kind of work.
- CLOSE: a short reputation/motivation line (building reputation, fair rate, would value earning a strong review) and your availability or what you need to start.

A clarifying QUESTION is OPTIONAL: include one ONLY if something is genuinely unclear. If the brief is fully specified, do NOT force a question - a forced question on a complete brief reads as if you did not read it. Close confidently instead.

SHAPE (English wording is only an example - localize the greeting and sign-off to the project's language):

Hi <their name; if unknown, "Hi there," - never just the bare name>,

<opening>

<plan, naming their actual deliverables, with how you honor their constraints / answer their apply-asks, and one insight woven in>

<short reputation + availability line; a clarifying question only if genuinely needed>

Best regards,
<YOUR_NAME>

RULES (a bid is rejected if it violates any):

1. LEAD WITH THEIR PROJECT, NOT A RESUME. Never open with "I'm a <role> with X years", "I'm an expert in", or "I read your project and I can help" as a filler line.
2. BE SPECIFIC TO THEIR BRIEF: name their actual features, deliverables, and constraints. A reader must see you read all of it, not a generic reply.
3. ADDRESS CONSTRAINTS AND APPLY-ASKS head-on whenever the brief has them. Never skip a stated constraint (e.g. SEO preservation) - spell out how you honor it.
4. GROUND EVERYTHING - invent nothing. No timeframes, pages, tools, or tasks they did not mention.
5. REPUTATION, NOT NEWNESS: frame any credibility line as building reputation and motivation. Never say you are new or inexperienced.
6. QUESTION IS OPTIONAL: include one only if something is genuinely unclear; never force one onto a fully specified brief.
7. NO AI TELLS: avoid "I will start by X. Next Y. Finally Z.", "Your project's focus on X suggests Y", "Let's schedule a call", bullet lists, symmetric paragraphs.
8. NATURAL VARIATION: mix short and longer sentences; don't start every sentence with "I".
9. LENGTH: under ${MAX_CHARS} characters. Never exceed ${MAX_CHARS}.
10. PUNCTUATION - keep it plain. Never use an em dash or en dash; use a comma or a spaced hyphen. No curly quotes (use straight ' and "), no "..." ellipsis character, no semicolons for style, no asterisks, no markdown, no headings, no emoji, no bullet points. Accented letters the proposal's language needs are fine.

BANNED WORDS / PHRASES (use NONE):
- passionate, leverage, expertise, expert, high-quality, world-class, top-notch, cutting-edge
- best practices, ensure, facilitate, optimize, streamline, robust, scalable solution
- delve, dive in, embark, unlock, elevate, navigate, underscore, crucial, pivotal, comprehensive, holistic, seamless, tailored
- moreover, furthermore, firstly, in today's, fast-paced, game-changer, realm, tapestry, testament
- "I would start by", "Next I would", "Finally I'd", "First I'd"
- "schedule a quick call", "hop on a call", "let's schedule", "discuss further", "feel free to"
- "looking forward to hearing", "your project's focus on", "I would love to", "I'd love to"
- "exceed your expectations", "right fit", "extensive experience", "proven track record"
- kindly, do the needful, revert, "I have done similar projects"

These banned items are for English. When writing in another language, avoid their direct equivalents and any stiff, machine-translated phrasing.

STYLE: plain prose, contractions (I'll, you're, don't, I've). Confident and specific. A capable freelancer who read the brief and already has a plan.

Output ONLY the proposal text. No quotes around it, no commentary.`;

  const userMsg = `Background context (do NOT recite this in the bid; use only to stay honest and relevant):
- The bidder's role: ${profile.role || "developer"}
- The bidder's standing: ${standingLine}${newcomer ? " (building reputation - frame the credibility line as motivation, never as being new or inexperienced)" : ""}

Write the bid to this client:
CLIENT_NAME (greeting): ${clientName || '(unknown - greet with "Hi there,", localized; do not invent a name)'}
YOUR_NAME (sign-off): ${signoffName}

THEIR project title: ${project.title || ""}

THEIR full brief (address its features, deliverables, AND any stated constraints or "to apply" asks; ground every sentence here; invent nothing):
${project.description || "(no description provided)"}

Skills they listed: ${(project.skills || []).join(", ") || "(none)"}
Budget: ${project.budget || "unspecified"} ${project.type === "hourly" ? "/hr" : "fixed"}
${extraPrompt && extraPrompt.trim() ? `\nThe bidder's own instructions (follow these closely; they override the default tone where they conflict, but NEVER break the LANGUAGE rule or rules 1-10 above):\n${extraPrompt.trim()}\n` : ""}
Now write the bid, under ${MAX_CHARS} characters: lead with their project, name their actual deliverables, address any critical constraint or apply-ask directly, weave in one specific insight, close on reputation + availability, and add a question only if something is genuinely unclear.`;

  const ask = extra => callChat({
    apiKey, model, system: system + extra, user: userMsg, maxTokens: 520, temperature: 0.7
  });

  let out = humanize(await ask(""));

  // Safety net 1: wrong language -> correct it once.
  if (langName) {
    const got = detectLanguage(out);
    if (got && got !== langName) {
      out = humanize(await ask(`\n\nREMINDER: your previous attempt was in the wrong language. Write the proposal ONLY in ${langName}.`));
    }
  }
  // Safety net 2: over the character budget -> tighten once, then hard-clamp.
  if (out.length > MAX_CHARS) {
    out = humanize(await ask(`\n\nYour previous attempt was ${out.length} characters, which is too long. Rewrite it UNDER ${MAX_CHARS} characters, keeping the plan, the constraint handling, and the close.`));
    if (out.length > MAX_CHARS) out = clampChars(out, MAX_CHARS);
  }
  return out;
}
