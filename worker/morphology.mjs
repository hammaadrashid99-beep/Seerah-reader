// Conservative, ranked clitic analysis. These are lookup candidates, not
// asserted lemmas: the exact OCR form always stays first and no root is guessed.
function normaliseCandidate(value) {
  return String(value || "").normalize("NFC")
    .replace(/[\\u064B-\\u065F\\u0670\\u06D6-\\u06ED\\u0640]/g, "")
    .replace(/[\\u0622\\u0623\\u0625\\u0671]/g, "ا")
    .replace(/\\u0649/g, "ي")
    .replace(/\\s+/g, "").trim();
}

export function buildLemmaCandidates(word) {
  const raw = String(word || "").normalize("NFC")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, "")
    .replace(/\s+/g, "").trim();
  const candidates = [];
  const add = value => {
    const term = String(value || "").trim();
    if (term.length > 1 && !candidates.some(item => normaliseCandidate(item) === normaliseCandidate(term))) {
      candidates.push(term);
    }
  };
  const addArticle = stem => {
    add(stem);
    if (stem.startsWith("ال") && stem.length > 4) add(stem.slice(2));
  };
  addArticle(raw);
  const proclitics = ["و", "ف", "ب", "ك", "ل"];
  for (const prefix of proclitics) {
    if (raw.startsWith(prefix) && raw.length > prefix.length + 2) {
      addArticle(raw.slice(prefix.length));
    }
  }
  const pronouns = ["كما", "هما", "كم", "كن", "هم", "هن", "نا", "ني", "ها", "ه", "ك", "ي"];
  for (const candidate of candidates.slice()) {
    for (const suffix of pronouns) {
      if (!candidate.endsWith(suffix)) continue;
      const stem = candidate.slice(0, -suffix.length);
      if (stem.length >= 3) addArticle(stem);
    }
  }
  return candidates.slice(0, 8);
}
