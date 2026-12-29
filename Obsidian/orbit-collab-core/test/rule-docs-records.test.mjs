import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

import { createSandbox } from "./load.cjs";
import { checkDocs, codeOf, markdown, pairOf, read, repoPath, rowSites, tables } from "./helpers/docs.mjs";

const cell = value => value.replace(/^`([^`]+)`$/, "$1");
const terms = value => value.replaceAll("`", "").replace(/\s+/g, "").replace(/[,，、]/g, "+");
const scoreOf = sandbox => sandbox.source("orbit-notify/src/stats-records.js").SCORE;
const kinds = {
  "contract/store": {
    header: ["Place", "位置"],
    expected: sandbox => sandbox.source("orbit-collab-core/store-catalog.js").catalogOf(2).places.map(({ key, path }) => `${key} ${path}`),
    keys: row => [row.slice(0, 2).map(cell).join(" ")],
  },
  "contract/activity": {
    header: ["Dimension", "维度"],
    expected: sandbox => scoreOf(sandbox).dimensions.map(({ id, weight, reference, dailyCap, terms }) =>
      [id, weight, reference, dailyCap ?? "—", terms.map(([name, value]) => `${name}×${value}`).join("+")].join(" ")),
    keys: row => [[...row.slice(0, 4).map(cell), terms(row[4] ?? "")].join(" ")],
  },
  "ui-kit": {
    header: ["Helper", "函数"],
    expected: sandbox => Object.keys(sandbox.source("orbit-core/ui/ui-kit.js")),
    keys: row => {
      const names = codeOf(row[0]);
      return names.length ? names.map(name => name.replace(/\(.*\)$/, "")) : [row[0]];
    },
  },
};

function scoreScaleSites(file, text, { curve, week }) {
  const descriptions = markdown(text).filter(row => codeOf(row.text).includes(curve));
  const days = new RegExp(`(?:^|[^0-9])${week}(?:[- ]days?\\b| *天)`, "i");
  if (descriptions.some(row => days.test(row.text))) return [];
  return [{ file, line: descriptions[0]?.line ?? 1, key: `describe the \`${curve}\` curve and ${week} days together` }];
}

function recordSites(file, text, kind, expected) {
  const rows = tables(markdown(text)).filter(table => kind.header.includes(table.header[0])).flatMap(table => table.rows);
  const actual = rows.flatMap(({ line, cells }) => kind.keys(cells).map(key => ({ line, key })));
  return rowSites(file, kind.header[0], expected, actual);
}

describe("contract tables match the records and exports they describe", () => {
  it("finds a planted layout change, wrong score factor and stale helper, even with unrelated tables", () => {
    const sample = [
      "| Place | Path |", "| --- | --- |", "| `team` | `old.json` |", "",
      "| 维度 | 权重 | 基准 | 上限 | 指标 |", "| --- | --- | --- | --- | --- |", "| `tasks` | 10 | 6 | — | `done` × 0.5 |", "",
      "| Helper | Purpose |", "| --- | --- |", "| `stale()` | Gone |", "",
      "| Label | Control |", "| --- | --- |", "| `button` | Not a helper row |",
    ].join("\n");
    const wrong = (kind, key) => recordSites("demo.md", sample, kinds[kind], [key]).map(site => site.key);
    assert.deepEqual(wrong("contract/store", "team current.json"), ["unexpected Place: team old.json", "missing Place: team current.json"]);
    assert.deepEqual(wrong("contract/activity", "tasks 10 6 — done×1"), ["unexpected Dimension: tasks 10 6 — done×0.5", "missing Dimension: tasks 10 6 — done×1"]);
    assert.deepEqual(wrong("ui-kit", "button"), ["unexpected Helper: stale", "missing Helper: button"]);
    assert.deepEqual(wrong("contract/store", "team old.json"), []);
    assert.deepEqual(wrong("contract/activity", "tasks 10 6 — done×0.5"), []);
    assert.deepEqual(wrong("ui-kit", "stale"), []);
    const scale = text => scoreScaleSites("demo.md", text, { curve: "sqrt", week: 7 });
    assert.equal(scale("`sqrt` over 17 days.").length, 1);
    assert.equal(scale("`linear` over 7 days.").length, 1);
    assert.deepEqual(scale("7-day rate and `sqrt`."), []);
    assert.deepEqual(scale("按 7 天折算，再用 `sqrt`。"), []);
  });

  it("store lists the places of catalogOf(2), activity the dimensions of SCORE and ui-kit its exports", t => {
    const sandbox = createSandbox({});
    const sites = [];
    for (const [name, kind] of Object.entries(kinds)) {
      const expected = kind.expected(sandbox);
      assert.ok(expected.length, `${name} has rows`);
      const page = `docs/archive/legacy-dev23/agent-orbit-collab/${name}.md`;
      const files = [page, pairOf(page)].filter(file => existsSync(repoPath(file)));
      t.diagnostic(`${name}: ${expected.length} rows, ${files.length} page(s)`);
      for (const file of files) {
        const text = read(file);
        sites.push(...recordSites(file, text, kind, expected));
        if (name === "contract/activity") sites.push(...scoreScaleSites(file, text, scoreOf(sandbox)));
      }
    }
    checkDocs(t, "records", sites);
  });
});
