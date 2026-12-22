import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { readPages } = createRequire(import.meta.url)("../../orbit-core/projects/pages.js");
const START = "https://api.github.com/repos/o/r/issues/7/comments?per_page=3";

for (const newest of ["first", "last"]) test("a list with its newest rows " + newest + " that changes between and during its reads never comes out with a row missing, repeated or outdated", async () => {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const below = n => Math.floor(random() * n);
  for (let run = 0; run < 300; run++) {
    let id = 0, rows = [], versions = [], moving = false, saved = new Map();
    const add = () => { rows = newest === "first" ? [{ id: ++id, edits: 0 }, ...rows] : [...rows, { id: ++id, edits: 0 }]; };
    const change = () => {
      const kind = below(4), at = below(rows.length);
      if (kind < 2 || !rows.length) add();
      else rows = kind === 2 ? rows.filter((_, i) => i !== at) : rows.map((row, i) => i === at ? { ...row, edits: row.edits + 1 } : row);
      versions.push(rows);
    };
    const read = async (address, { etag }) => {
      if (moving && below(5) === 0) change();
      const url = new URL(address), page = Number(url.searchParams.get("page") || 1);
      const body = rows.slice(page * 3 - 3, page * 3), tag = JSON.stringify(body);
      if (etag === "W/" + tag) return { status: 304, body: null, etag: tag, links: {} };
      const link = n => { const to = new URL(url); to.searchParams.set("page", String(n)); return to.href; };
      return { status: 200, body, etag: "W/" + tag, links: rows.length > page * 3 ? { next: link(page + 1), last: link(Math.ceil(rows.length / 3)) } : {} };
    };
    for (let i = below(14); i > 0; i--) add();
    for (let round = 0; round < 6; round++) {
      moving = round % 2 === 0;
      versions = [rows];
      const result = await readPages(read, START, { maxPages: 50, previous: url => saved.get(url) }).catch(error => error);
      const where = "history " + run + ", read " + round;
      if (moving && result.code === "incomplete") continue;
      assert.ok(result.complete, where + ": " + result.message);
      const shown = result.rows, ids = new Set(shown.map(row => row.id));
      assert.equal(ids.size, shown.length, where + ": a row came twice");
      assert.ok(shown.every(row => versions.some(list => list.includes(row) || list.some(r => r.id === row.id && r.edits === row.edits))), where + ": an outdated row");
      assert.ok(versions[0].every(row => ids.has(row.id) || versions.some(list => !list.some(r => r.id === row.id))), where + ": a row is missing");
      if (!moving) assert.deepEqual(shown, rows, where);
      saved = new Map(result.pages.map(page => [page.url, page]));
      for (let i = below(3); i > 0; i--) change();
    }
  }
});
