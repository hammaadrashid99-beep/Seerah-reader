import { buildLemmaCandidates } from "./morphology.mjs";

const MODEL_ID = "@cf/qwen/qwen3.8-27b";
const WIKTAPI_BASE = "https://api.wiktapi.dev/v1/en/word/";
const MAX_WORD_CHARS = 90;
const MAX_CONTEXT_CHARS = 1800;

function json(data, status = 200, origin = "") {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, GET, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function allowedOrigin(origin, env) {
  if (!origin) return true;
  const allowed = new Set([
    env.ALLOWED_ORIGIN || "https://hammaadrashid99-beep.github.io",
    "http://localhost:8000",
    "http://127.0.0.1:8000"
  ]);
  return allowed.has(origin);
}

function extractModelText(output) {
  if (typeof output === "string") return output;
  return String(
    output && output.response ||
    output && output.result ||
    output && output.choices && output.choices[0] && output.choices[0].message && output.choices[0].message.content ||
    output && output.output_text ||
    ""
  );
}

function parseModelJson(output) {
  const text = extractModelText(output).replace(/```(?:json)?/gi, "").trim();
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("The language model did not return structured JSON.");
  return JSON.parse(text.slice(first, last + 1));
}

async function askModel(env, system, user, maxTokens = 320) {
  const output = await env.AI.run(MODEL_ID, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user }
    ],
    temperature: 0.1,
    max_completion_tokens: maxTokens
  });
  return parseModelJson(output);
}

const ARRAMOOZ_BASE = "https://raw.githubusercontent.com/hammaadrashid99-beep/Seerah-reader/main/data/arramooz-";
const ARRAMOOZ_SHARDS = 10;

async function getCachedArramoozShard(index) {
  const url = ARRAMOOZ_BASE + String(index).padStart(2, "0") + ".json";
  const request = new Request(url);
  const cache = caches.default;
  let response = await cache.match(request);
  if (!response) {
    response = await fetch(request, { headers: { "Accept": "application/json" } });
    if (!response.ok) return [];
    response = new Response(await response.text(), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" }
    });
    await cache.put(request, response.clone());
  }
  try {
    const data = await response.json();
    return Array.isArray(data.entries) ? data.entries : [];
  } catch (_) {
    return [];
  }
}

function normaliseArramoozKey(value) {
  return String(value || "").normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "ا")
    .replace(/\u0649/g, "ي")
    .replace(/\s+/g, "").trim();
}

async function getArramoozDictionaryEvidence(terms) {
  const wanted = new Set((terms || []).map(normaliseArramoozKey).filter(Boolean));
  if (!wanted.size) return [];
  const shards = await Promise.all(Array.from({ length: ARRAMOOZ_SHARDS }, (_, i) => getCachedArramoozShard(i + 1)));
  const matches = [];
  const matchedRoots = new Set();
  for (const entries of shards) {
    for (const item of entries) {
      const word = item[0], root = item[1], origin = item[2], type = item[3], pattern = item[4], arabicDefinition = item[5], vocalized = item[6];
      if (!word || !root || !arabicDefinition) continue;
      if (!wanted.has(normaliseArramoozKey(word))) continue;
      matchedRoots.add(normaliseArramoozKey(root));
      matches.push({ headword: vocalized || word, root, origin, partOfSpeech: type || "Arabic lexical entry", pattern, definition: arabicDefinition, source: "Arramooz Alwaseet", sourceUrl: "https://github.com/linuxscout/arramooz" });
    }
  }
  // Bring in a small number of related entries from the same root. This lets
  // the sense selector distinguish a participle from its verb or verbal noun.
  if (matchedRoots.size) {
    for (const entries of shards) {
      for (const item of entries) {
        const root = item[1], arabicDefinition = item[5];
        if (!root || !arabicDefinition || !matchedRoots.has(normaliseArramoozKey(root))) continue;
        const key = normaliseArramoozKey(item[0]);
        if (matches.some(match => normaliseArramoozKey(match.headword) === key)) continue;
        matches.push({ headword: item[6] || item[0], root, origin: item[2] || "", partOfSpeech: item[3] || "Related form", pattern: item[4] || "", definition: arabicDefinition, source: "Arramooz Alwaseet (related root family)", sourceUrl: "https://github.com/linuxscout/arramooz" });
        if (matches.length >= 12) return matches;
      }
    }
  }
  return matches.slice(0, 12);
}

async function getArabicDictionaryEvidence(term) {
  const url = WIKTAPI_BASE + encodeURIComponent(term) + "?lang=ar";
  try {
    const response = await fetch(url, {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(9000)
    });
    if (!response.ok) return [];
    const payload = await response.json();
    const entries = Array.isArray(payload.entries) ? payload.entries : [];
    const evidence = [];

    for (const entry of entries) {
      const languageCode = String(entry.lang_code || "").toLowerCase();
      const languageName = String(entry.lang || "").toLowerCase();
      if (languageCode !== "ar" && languageCode !== "arb" && languageName !== "arabic") continue;
      const senses = Array.isArray(entry.senses) ? entry.senses : [];
      for (const sense of senses) {
        const glosses = Array.isArray(sense.glosses) ? sense.glosses
          : (sense.gloss ? [sense.gloss] : []);
        const definition = glosses.map(String).map(s => s.trim()).filter(Boolean).join("; ");
        if (!definition) continue;
        const examples = Array.isArray(sense.examples)
          ? sense.examples.map(item => typeof item === "string" ? item : item && item.text || "").filter(Boolean).slice(0, 2)
          : [];
        evidence.push({
          headword: String(entry.word || term),
          partOfSpeech: String(entry.pos || "Arabic"),
          definition,
          examples,
          source: "Wiktionary via WiktAPI",
          sourceUrl: "https://en.wiktionary.org/wiki/" + encodeURIComponent(String(entry.word || term))
        });
      }
    }
    return evidence.slice(0, 12);
  } catch (_) {
    return [];
  }
}

function normaliseArabicTerm(value) {
  return String(value || "").normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "ا")
    .replace(/\u0649/g, "ي")
    .replace(/\s+/g, "")
    .trim();
}

function uniqueArabicTerms(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const term = String(value || "").normalize("NFC").trim();
    if (!/[\u0600-\u06FF]/.test(term) || term.length > MAX_WORD_CHARS) continue;
    const key = term.replace(/[\u064B-\u065F\u0670\u0640]/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(term);
    if (result.length >= 10) break;
  }
  return result;
}



async function analyseMeaning(body, env) {
  if (!env.AI) throw new Error("The AI binding is not configured for this Worker.");
  const word = String(body.word || "").normalize("NFC").trim();
  const line = String(body.line || "").slice(0, MAX_CONTEXT_CHARS).trim();
  const context = String(body.context || line).slice(0, MAX_CONTEXT_CHARS).trim();
  if (!word || word.length > MAX_WORD_CHARS || !/[\u0600-\u06FF]/.test(word)) {
    return { status: "insufficient_evidence", reason: "Select one recognised Arabic word." };
  }
  if (!context) {
    return { status: "insufficient_evidence", reason: "A sentence or nearby passage is required for contextual analysis." };
  }

  const localRaw = Array.isArray(body.localEntries) && body.localEntries.length
    ? body.localEntries.slice(0, 8)
    : (body.localEntry ? [body.localEntry] : []);
  const localEntries = [];
  const localSeen = new Set();
  for (const entry of localRaw) {
    const headword = String(entry.word || word).slice(0, MAX_WORD_CHARS).trim();
    const key = headword.replace(/[\u064B-\u065F\u0670\u0640]/g, "");
    if (!entry.translation || !headword || localSeen.has(key)) continue;
    localSeen.add(key);
    localEntries.push({
      word: headword,
      translation: String(entry.translation).slice(0, 220),
      root: String(entry.root || "").slice(0, 50),
      type: String(entry.type || "").slice(0, 50),
      note: String(entry.note || "").slice(0, 160)
    });
  }
  const local = localEntries[0] || null;

  const morphologySystem = [
    "You are an Arabic lexicography and morphology assistant.",
    "The input is one Arabic OCR word with its sentence and paragraph context.",
    "Identify likely dictionary headwords (lemmas), not just the triliteral root.",
    "Account for attached conjunctions, prepositions, the definite article, attached pronouns, noun number/gender, verb tense/person, participles and masdars.",
    "Do not translate or invent meanings in this stage.",
    "Return JSON only: {\"lemmas\":[\"Arabic headword\",...],\"root\":\"Arabic root or empty\",\"partOfSpeech\":\"short label or empty\"}.",
    "List no more than four plausible headwords, most likely first. Keep the original form if it could itself be a headword."
  ].join(" ");
  const morphologyUser = JSON.stringify({
    selectedWord: word,
    sentence: line,
    nearbyPassage: context,
    knownLocalEntry: local ? { word: local.word, root: local.root, type: local.type } : null
  });
  const deterministicCandidates = buildLemmaCandidates(word);
  let morphology = { lemmas: deterministicCandidates.slice(1, 5), root: "", partOfSpeech: "" };
  try {
    const modelMorphology = await askModel(env, morphologySystem, morphologyUser, 180);
    morphology = {
      lemmas: Array.isArray(modelMorphology.lemmas) ? modelMorphology.lemmas : morphology.lemmas,
      root: String(modelMorphology.root || ""),
      partOfSpeech: String(modelMorphology.partOfSpeech || "")
    };
  } catch (error) {
    // A transient morphology-stage model failure should not discard useful
    // deterministic clitic candidates; the later sense stage still validates evidence.
    console.warn("Morphology model unavailable; using deterministic candidates.", error);
  }
  const lemmaCandidates = uniqueArabicTerms(deterministicCandidates.concat(
    Array.isArray(morphology.lemmas) ? morphology.lemmas : [],
    local ? [local.word] : []
  ));
  const [retrieved, arramoozEvidence] = await Promise.all([
    Promise.all(lemmaCandidates.map(getArabicDictionaryEvidence)),
    getArramoozDictionaryEvidence(lemmaCandidates)
  ]);
  const evidence = retrieved.flat().concat(arramoozEvidence).slice(0, 30);

  for (const item of localEntries.slice().reverse()) {
    evidence.unshift({
      headword: item.word,
      partOfSpeech: item.type || "Local dictionary entry",
      definition: item.translation + (item.note ? " (" + item.note + ")" : ""),
      examples: [],
      source: "Your imported local dictionary",
      sourceUrl: ""
    });
  }

  if (!evidence.length) {
    return {
      status: "insufficient_evidence",
      lemma: lemmaCandidates[1] || lemmaCandidates[0] || word,
      root: morphology.root || "",
      partOfSpeech: morphology.partOfSpeech || "",
      reason: "No matching Arabic lexical entry was retrieved for this spelling or its candidate lemma."
    };
  }

  const senseSystem = [
    "You are a careful Arabic-to-English lexicographer working with classical and modern written Arabic.",
    "Choose the dictionary sense that best fits the selected word in the supplied sentence and nearby passage.",
    "Use the retrieved dictionary definitions as evidence. Some Arramooz entries provide Arabic definitions rather than English glosses: interpret and translate those definitions carefully into concise English, preserving their sense and examples. Do not invent a definition or claim a source said something it did not.",

    "You may paraphrase an evidence gloss into natural English for this sentence, but the core meaning must be supported by at least one evidence item.",
    "Distinguish a lemma from its root. Use each entry's root, underlying/source form, grammatical category and pattern to connect participles, masdars, nouns and verbs in the same lexical family. A verbal noun is not the same thing as the person who performs the action. Prefer the matched headword's own definition over a merely related root-family entry.",

    "If the evidence is weak, unrelated, or contradictory, set status to insufficient_evidence rather than guessing.",
    "Return JSON only with keys: status, lemma, root, partOfSpeech, meaning, explanation, certainty, selectedEvidence, alternatives.",
    "status must be ok or insufficient_evidence. selectedEvidence is an array of zero-based evidence indexes. certainty must be low, medium or high.",
    "meaning is a concise contextual English gloss. explanation is one short sentence explaining the contextual choice.",
    "alternatives is an array of at most two objects with meaning and whyNot."
  ].join(" ");
  const senseUser = JSON.stringify({
    selectedWord: word,
    sentence: line,
    nearbyPassage: context,
    morphology: {
      candidateLemmas: lemmaCandidates,
      suggestedRoot: String(morphology.root || ""),
      suggestedPartOfSpeech: String(morphology.partOfSpeech || "")
    },
    dictionaryEvidence: evidence.map((item, index) => ({
      index,
      headword: item.headword,
      partOfSpeech: item.partOfSpeech,
      definition: item.definition,
      examples: item.examples,
      root: item.root || "",
      relatedLemma: item.origin || "",
      pattern: item.pattern || ""
    }))
  });
  const decision = await askModel(env, senseSystem, senseUser, 420);
  const selectedIndexes = Array.isArray(decision.selectedEvidence)
    ? decision.selectedEvidence.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < evidence.length).slice(0, 5)
    : [];
  if (decision.status !== "ok" || !String(decision.meaning || "").trim() || !selectedIndexes.length) {
    return {
      status: "insufficient_evidence",
      lemma: String(decision.lemma || lemmaCandidates[0] || word),
      root: String(decision.root || morphology.root || ""),
      partOfSpeech: String(decision.partOfSpeech || morphology.partOfSpeech || ""),
      reason: "The model could not select a contextual sense supported by the retrieved dictionary evidence."
    };
  }

  const chosen = selectedIndexes.map(index => evidence[index]);
  const allowedLemmas = new Set(
    lemmaCandidates.concat(evidence.map(item => item.headword))
      .map(normaliseArabicTerm)
      .filter(Boolean)
  );
  const proposedLemma = String(decision.lemma || "").trim();
  const validatedLemma = allowedLemmas.has(normaliseArabicTerm(proposedLemma))
    ? proposedLemma
    : (chosen[0].headword || lemmaCandidates[0]);
  const sources = [];
  const sourceSeen = new Set();
  for (const item of chosen) {
    if (!item.sourceUrl || sourceSeen.has(item.sourceUrl)) continue;
    sourceSeen.add(item.sourceUrl);
    sources.push({ label: item.source, title: item.headword, url: item.sourceUrl });
  }
  return {
    status: "ok",
    word,
    lemma: validatedLemma,
    root: String(decision.root || morphology.root || ""),
    partOfSpeech: String(decision.partOfSpeech || morphology.partOfSpeech || chosen[0].partOfSpeech || ""),
    meaning: String(decision.meaning).trim(),
    explanation: String(decision.explanation || "").trim(),
    certainty: ["low", "medium", "high"].includes(decision.certainty) ? decision.certainty : "medium",
    alternatives: Array.isArray(decision.alternatives) ? decision.alternatives.slice(0, 2) : [],
    dictionaryEvidence: chosen.map(item => ({
      source: item.source,
      partOfSpeech: item.partOfSpeech,
      definition: item.definition
    })),
    sources,
    model: "Qwen 3.8 27B",
    dictionary: "Wiktionary, Arramooz Alwaseet and the local glossary when available"
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (!allowedOrigin(origin, env)) return json({ error: "Origin not allowed." }, 403);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        name: "Nass Arabic Context Engine",
        status: "ready",
        model: MODEL_ID,
        dictionary: "WiktAPI (Wiktionary-derived)"
      }, 200, origin);
    }

    if (request.method !== "POST" || url.pathname !== "/meaning") {
      return json({ error: "Use POST /meaning or GET /health." }, 404, origin);
    }
    if (!origin) return json({ error: "A browser origin is required." }, 403);

    try {
      const clientKey = request.headers.get("CF-Connecting-IP") || "unknown-client";
      const allowance = await env.LOOKUP_LIMITER.limit({ key: clientKey });
      if (!allowance.success) return json({ error: "Lookup limit reached. Please try again in a minute." }, 429, origin);

      const body = await request.json();
      if (JSON.stringify(body).length > 9000) return json({ error: "Request is too large." }, 413, origin);

      const result = await analyseMeaning(body, env);
      return json(result, 200, origin);
    } catch (error) {
      return json({ error: error && error.message || "Lookup request failed." }, 502, origin);
    }
  }
};
