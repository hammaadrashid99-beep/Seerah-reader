// Conservative, ranked clitic analysis. These are lookup candidates, not
// asserted lemmas: the exact OCR form always stays first and no root is guessed.
function normaliseCandidate(value) {
  return String(value || "").normalize("NFC")
    .replace(/\p{M}/gu, "")
    .replace(/\u0640/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/\u0649/g, "ي")
    .replace(/\s+/g, "").trim();
}

export function buildLemmaCandidates(word) {
  const raw = String(word || "").normalize("NFC")
    .replace(/[\p{M}\u0640]/gu, "")
    .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, "")
    .replace(/\s+/g, "").trim();
  const candidates = [];
  const add = value => {
    const term = String(value || "").trim();
    if (term.length > 1 && !candidates.some(item => normaliseCandidate(item) === normaliseCandidate(term))) candidates.push(term);
  };
  const addBaseVariants = stem => {
    add(stem);
    if (stem.startsWith("ال") && stem.length > 4) add(stem.slice(2));
    if (stem.startsWith("لل") && stem.length > 5) add(stem.slice(2));
  };
  addBaseVariants(raw);
  const queue = [{ value: raw, depth: 0 }];
  const seen = new Set([normaliseCandidate(raw)]);
  const proclitics = ["و", "ف", "ب", "ك", "ل"];
  while (queue.length && candidates.length < 12) {
    const current = queue.shift();
    if (current.depth >= 3) continue;
    for (const prefix of proclitics) {
      if (!current.value.startsWith(prefix) || current.value.length <= prefix.length + 2) continue;
      const stem = current.value.slice(prefix.length);
      addBaseVariants(stem);
      const key = normaliseCandidate(stem);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push({ value: stem, depth: current.depth + 1 });
      }
    }
  }
  const pronouns = ["كما", "هما", "كم", "كن", "هم", "هن", "نا", "ني", "ها", "ه", "ك", "ي"];
  for (const candidate of candidates.slice()) {
    for (const suffix of pronouns) {
      if (!candidate.endsWith(suffix)) continue;
      const stem = candidate.slice(0, -suffix.length);
      if (stem.length >= 3) addBaseVariants(stem);
    }
  }

  // Common inflectional endings: sound masculine plural / dual and
  // sound feminine plural. These produce lookup candidates, never claims
  // that the stripped form is certainly the lemma.
  const inflectionalEndings = ["ين", "ون", "ان", "ات"];
  for (const candidate of candidates.slice()) {
    for (const suffix of inflectionalEndings) {
      if (!candidate.endsWith(suffix)) continue;
      const stem = candidate.slice(0, -suffix.length);
      if (stem.length >= 3) addBaseVariants(stem);
    }
  }
  return candidates.slice(0, 12);
}
