import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../data/", import.meta.url);
const fields = ["word", "root", "lemma", "partOfSpeech", "pattern", "arabicDefinition", "vocalized"];

function readShard(number) {
  const path = new URL(`arramooz-${String(number).padStart(2, "0")}.json`, root);
  return JSON.parse(readFileSync(path, "utf8"));
}

test("all Arramooz shards have the expected compact schema", () => {
  for (let i = 1; i <= 10; i++) {
    const shard = readShard(i);
    assert.equal(shard.schema, "nass-arramooz-lexicon");
    assert.deepEqual(shard.fields, fields);
    assert.ok(Array.isArray(shard.entries));
    for (const entry of shard.entries) {
      assert.equal(entry.length, fields.length);
      assert.ok(entry[0], "entry has a headword");
      assert.ok(entry[1], "entry has a root");
    }
  }
});

test("the screenshot word resolves to a sourced participle entry", () => {
  const entries = Array.from({ length: 10 }, (_, i) => readShard(i + 1).entries).flat();
  const match = entries.find(entry => entry[0] === "متقدم");
  assert.ok(match, "متقدم exists in the imported lexicon");
  assert.equal(match[1], "قدم");
  assert.equal(match[2], "تَقَدَّمَ");
  assert.equal(match[3], "فاعل");
  assert.match(match[5], /مُتَطَوِّرٌ/);
});
