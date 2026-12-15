import test from "node:test";
import assert from "node:assert/strict";
import { buildLemmaCandidates } from "../worker/morphology.mjs";

test("keeps the exact OCR token as the first candidate", () => {
  assert.equal(buildLemmaCandidates("وَالْكِتَابُ")[0], "والكتاب");
});

test("removes a conjunction and definite article as lower-ranked candidates", () => {
  const candidates = buildLemmaCandidates("وَالْكِتَابُ");
  assert.ok(candidates.includes("الكتاب"));
  assert.ok(candidates.includes("كتاب"));
});

test("offers attached pronoun base forms without treating ta marbuta as ha", () => {
  const candidates = buildLemmaCandidates("كِتَابُهُ");
  assert.ok(candidates.includes("كتاب"));
  assert.ok(!candidates.includes("كتا"));
});

test("does not strip short stems into implausible fragments", () => {
  const candidates = buildLemmaCandidates("به");
  assert.deepEqual(candidates, ["به"]);
});

test("handles attached conjunction and pronoun in sequence", () => {
  const candidates = buildLemmaCandidates("وَكِتَابِهِ");
  assert.ok(candidates.includes("كتابه"));
  assert.ok(candidates.includes("كتاب"));
});

test("peels stacked conjunction and preposition clitics", () => {
  const candidates = buildLemmaCandidates("وَبِالْكِتَابِ");
  assert.ok(candidates.includes("كتاب"));
});

test("handles the contracted li plus definite article form", () => {
  const candidates = buildLemmaCandidates("لِلْكِتَابِ");
  assert.ok(candidates.includes("كتاب"));
});

test("reduces masculine sound plural with attached prepositions to a lemma candidate", () => {
  const candidates = buildLemmaCandidates("لِلْمُتَقَدِّمِينَ");
  assert.ok(candidates.includes("متقدم"));
});

test("reduces feminine sound plural to its singular stem candidate", () => {
  const candidates = buildLemmaCandidates("المؤمنات");
  assert.ok(candidates.includes("مؤمن"));
});

test("keeps the exact inflected token before speculative singular candidates", () => {
  const candidates = buildLemmaCandidates("المتقدمين");
  assert.equal(candidates[0], "المتقدمين");
  assert.ok(candidates.indexOf("متقدم") > 0);
});
