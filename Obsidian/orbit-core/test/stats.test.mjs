import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const STATS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../stats/stats.js");
const stats = require(STATS_PATH);
const { rankTerms, sealTerms, releaseTermIndexes, emptyMetrics, addMetrics, scoreOf, dayScoreOf, curveOf, capOf, shareOf, countWords, dayTerms, pathKey, MIN_PAGES, TERM_INDEX_MIN_LISTS, TERM_INDEX_TAIL_LISTS } = stats;

function referenceRank(lists, { max = 60, exclude = null, keyMap = null, allowNamed = false } = {}) {
  const terms = new Map();
  const resolve = keyMap instanceof Map ? key => keyMap.get(key) || key : keyMap && typeof keyMap === "object" ? key => keyMap[key] || key : key => key;
  for (const list of lists || []) {
    for (const entry of list || []) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "number" || !(entry[1] > 0) || exclude?.has(entry[0])) continue;
      if (!terms.has(entry[0])) terms.set(entry[0], { keys: new Set(), unkeyed: 0, named: false });
      const item = terms.get(entry[0]);
      if (entry[2]) item.named = true;
      const tokens = (typeof entry[3] === "string" ? entry[3] : "").split(" ").filter(Boolean);
      if (tokens.length) for (const token of tokens) item.keys.add(resolve(token));
      else item.unkeyed += entry[1];
    }
  }
  return [...terms]
    .map(([term, item]) => [term, item.keys.size + item.unkeyed, item.named])
    .filter(([, pages, named]) => pages >= MIN_PAGES || (allowNamed && named))
    .map(([term, pages]) => [term, pages])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, Math.max(0, max));
}

function seeded(seed) {
  let state = seed >>> 0 || 1;
  return () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
}

function randomList(random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const words = Array.from({ length: 40 }, (_, index) => `w${index}`), keys = Array.from({ length: 20 }, (_, index) => `k${index}`);
  return Array.from({ length: Math.floor(random() * 10) }, () => {
    const roll = random();
    if (roll < 0.05) return "junk";
    if (roll < 0.1) return [pick(words), 0, 0, "k1"];
    const raw = roll < 0.2 ? "" : roll < 0.25 ? "  " : Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(keys)).join(" ");
    return [pick(words), 1 + Math.floor(random() * 3), random() < 0.2 ? 1 : 0, raw];
  });
}

describe("statistics maths: keyword ranking", () => {
  it("ranks a term by the distinct pages it was written on, with the three-page threshold and named terms when asked", () => {
    const lists = [[["orbit", 2, 0, "a b"], ["note", 1, 1, "a"]], [["orbit", 1, 0, "b c"], ["solo", 4, 0, "z"]]];
    assert.deepEqual(rankTerms(lists), [["orbit", 3]]);
    assert.deepEqual(rankTerms(lists, { allowNamed: true }), [["orbit", 3], ["note", 1]]);
  });

  it("counts legacy entries without page keys by their page numbers", () => {
    assert.deepEqual(rankTerms([[["old", 2, 0]], [["old", 1, 0, ""]]]), [["old", 3]]);
  });

  it("maps renamed pages to one page through the key map and leaves out excluded terms", () => {
    const lists = [[["topic", 1, 0, "old"], ["alice", 5, 0, "x y z"]], [["topic", 1, 0, "new p q"]]];
    assert.deepEqual(rankTerms(lists, { keyMap: new Map([["old", "new"]]), exclude: new Set(["alice"]) }), [["topic", 3]]);
    assert.deepEqual(rankTerms(lists, { keyMap: { old: "new" } }), [["alice", 3], ["topic", 3]]);
  });

  it("gives the same ranking as the reference for sealed, loose and mixed lists over a sequence of refreshes", () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const random = seeded(seed);
      let lists = Array.from({ length: TERM_INDEX_MIN_LISTS + Math.floor(random() * 20) }, () => sealTerms(randomList(random)));
      const options = { max: [3, 10, 60][seed % 3], allowNamed: seed % 2 === 0, exclude: seed % 3 ? new Set(["w1", "w2"]) : null, keyMap: seed % 4 ? new Map([["k1", "k2"], ["k3", "k1"]]) : null };
      for (let step = 0; step < 8; step += 1) {
        const roll = random();
        if (roll < 0.4) lists = [...lists.slice(0, -1), sealTerms(randomList(random))];
        else if (roll < 0.55) lists = [...lists, randomList(random)];
        else if (roll < 0.65) lists = lists.slice(1);
        else if (roll < 0.8) lists = [...lists.slice(0, -2), sealTerms(randomList(random)), sealTerms(randomList(random))];
        assert.deepEqual(rankTerms(lists, options), referenceRank(lists, options), `seed ${seed}, step ${step}`);
      }
    }
  });

  it("a refresh that replaces only the newest sealed lists reads none of the older lists before its last TERM_INDEX_TAIL_LISTS again", () => {
    releaseTermIndexes();
    const random = seeded(99);
    const older = Array.from({ length: 100 }, () => sealTerms(randomList(random)));
    const reads = new Array(older.length).fill(0);
    const counted = older.map((list, index) => sealTerms(new Proxy(list, { get(target, property, receiver) { if (property === Symbol.iterator) reads[index] += 1; return Reflect.get(target, property, receiver); } })));
    rankTerms([...counted, sealTerms(randomList(random))]);
    rankTerms([...counted, sealTerms(randomList(random))]);
    const before = [...reads];
    const newest = sealTerms(randomList(random));
    assert.deepEqual(rankTerms([...counted, newest]), referenceRank([...older, newest]));
    const kept = older.length + 1 - TERM_INDEX_TAIL_LISTS;
    assert.deepEqual(reads.slice(0, kept), before.slice(0, kept), "the frozen older lists were not read again");
    releaseTermIndexes();
    assert.deepEqual(rankTerms([...counted, newest]), referenceRank([...older, newest]), "a released index ranks the same");
  });

  it("never trusts a list that can still change: a list mutated in place ranks as it is now", () => {
    const lists = Array.from({ length: TERM_INDEX_MIN_LISTS + 2 }, (_, index) => [["term", 1, 0, `p${index}`]]);
    assert.deepEqual(rankTerms(lists), [["term", lists.length]]);
    lists[0][0][3] = "p1";
    lists[2][0][3] = "p1";
    assert.deepEqual(rankTerms(lists), referenceRank(lists));
  });

  it("sealTerms freezes a list and its entries", () => {
    const list = sealTerms([["a", 1, 0, "k"]]);
    assert.equal(Object.isFrozen(list), true);
    assert.equal(Object.isFrozen(list[0]), true);
  });

  it("dayTerms keeps the page keys that rankTerms reads", () => {
    const pages = new Map([["A.md", new Map([["orbit", 2]])], ["B.md", new Map([["orbit", 1]])], ["C.md", new Map([["orbit", 1]])]]);
    const day = dayTerms(pages);
    assert.equal(day[0][0], "orbit");
    assert.equal(day[0][1], 3);
    assert.deepEqual(day[0][3].split(" ").sort(), ["A.md", "B.md", "C.md"].map(pathKey).sort());
    assert.deepEqual(rankTerms([day]), [["orbit", 3]]);
  });
});

describe("statistics maths: metrics and scores", () => {
  it("emptyMetrics gives a fresh zeroed object per call with the metrics in their order", () => {
    const ids = Object.freeze(["words", "pages", "changes"]);
    const a = emptyMetrics(ids), b = emptyMetrics(ids);
    assert.notEqual(a, b);
    assert.deepEqual(Object.keys(a), ids);
    assert.deepEqual(Object.values(a), [0, 0, 0]);
    a.words = 4;
    assert.equal(b.words, 0);
    assert.equal(Object.isFrozen(a), false);
  });

  it("emptyMetrics objects of many metrics keep fast properties", () => {
    const script = `const { emptyMetrics, addMetrics } = require(${JSON.stringify(STATS_PATH)});
      const ids = Object.freeze(Array.from({ length: 28 }, (_, i) => "metric" + i));
      const a = emptyMetrics(ids); addMetrics(a, emptyMetrics(ids)); a.metric3 += 1;
      process.stdout.write(String(%HasFastProperties(a)));`;
    assert.equal(execFileSync(process.execPath, ["--allow-natives-syntax", "-e", script], { encoding: "utf8" }), "true");
  });

  it("addMetrics adds the finite numbers of its own fields", () => {
    const target = { words: 1 };
    const source = Object.create({ inherited: 5 });
    Object.assign(source, { words: 2, pages: 3, label: "x", bad: Number.NaN });
    assert.deepEqual(addMetrics(target, source), { words: 3, pages: 3 });
    assert.equal(addMetrics(target, null), target);
  });

  it("exports the curve, cap and share of the score so a host computes no copy of them", () => {
    assert.equal(curveOf({ curve: "linear" })(0.25), 0.25);
    assert.equal(curveOf({})(0.25), 0.5);
    assert.equal(capOf({ dailyCap: 3 }), 3);
    assert.equal(capOf({ dailyCap: -1 }), null);
    assert.equal(shareOf(Math.sqrt, 4, 16), 0.5);
    assert.equal(shareOf(Math.sqrt, 4, 0), 1);
    const table = { week: 7, dimensions: [{ id: "writing", weight: 30, reference: 700, dailyCap: 100, terms: [["words", 1]] }] };
    const days = [{ words: 500 }, { words: 50 }];
    assert.equal(scoreOf(days, table).dimensions[0].quantity, 150);
    assert.equal(dayScoreOf({ words: 35 }, table), 50);
    assert.equal(dayScoreOf({ words: 1000 }, table), 85);
  });

  it("countWords counts a link as one word and a list marker as none", () => {
    assert.equal(countWords("- [ ] read https://example.com/a-b and www.example.org now"), 5);
    assert.equal(countWords("中文字"), 3);
  });
});
