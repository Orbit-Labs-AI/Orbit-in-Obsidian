import assert from "node:assert/strict";
import test from "node:test";
import { blobOid } from "../src/git.js";
import { originsOf, tiedEntries, tiedTo } from "../src/page-ways.js";

const lines = (what, count = 10) => `# Weekly report\n\n## Done\n\n## Next\n\n${Array.from({ length: count }, (_, i) => `${what} ${i + 1}`).join("\n")}\n`, oid = text => blobOid(Buffer.from(text), 40);
function hostOf(here, inGit) {
  const reads = [];
  return {
    reads, headBlobs: async pages => new Map(pages.map(p => [p, oid(inGit[p])])), hashFiles: async files => new Map(files.map(p => [p, oid(here[p])])),
    catBlobs: async shas => new Map(Object.values(inGit).filter(text => shas.includes(oid(text))).map(text => [oid(text), Buffer.from(text)])),
    readBounded: async p => { reads.push(p); return Buffer.from(here[p]); },
  };
}
const origins = async (here, inGit) => Object.fromEntries(await originsOf(hostOf(here, inGit), Object.keys(here), Object.keys(inGit)));

test("names that pages took over from each other are tied together, whatever their letter case, and each name knows which one keeps it waiting", () => {
  const causeOf = tiedTo([["a.md", "b.md"], ["c.md", "A.md"], ["d.md", "e.md"]], ["c.md", "x.md"]);
  assert.deepEqual(["a.md", "b.md", "c.md", "d.md", "e.md", "x.md"].map(causeOf), ["c.md", "c.md", "c.md", undefined, undefined, "x.md"]);
  assert.deepEqual(tiedEntries([{ path: "b.md", from: "a.md" }, { path: "a.md" }, { path: "e.md", from: "d.md" }], ["a.md"]).map(({ path }) => path), ["b.md", "a.md"]);
});

test("a file is the page whose bytes or most of whose lines it holds, also among pages made from one template", async () => {
  const [one, two] = [lines("One"), lines("Two")];
  assert.deepEqual(await origins({ "a.md": two, "new.md": one }, { "a.md": one, "b.md": two }), { "a.md": "b.md", "new.md": "a.md" });
  assert.deepEqual(await origins({ "a.md": `${two}More.\n`, "new.md": one.replace("One 3", "Three") }, { "a.md": one, "b.md": two }), { "a.md": "b.md", "new.md": "a.md" });
  assert.deepEqual(await origins({ "a.md": one.replace("One 3", "Three"), "copy.md": one }, { "a.md": one }), { "a.md": "a.md" }, "a copy of a page that is still there is no move");
  assert.deepEqual(await origins({ "new.md": "" }, { "a.md": "" }), {}, "an empty file tells nothing");
});

test("among very many files only equal bytes tell where a page went, and no other file is read", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `${i}.md`), inGit = Object.fromEntries(names.map(p => [p, lines(p)])), here = Object.fromEntries(names.map(p => [`moved/${p}`, p === "7.md" ? `${lines(p)}More.\n` : lines(p)])), host = hostOf(here, inGit);
  const found = await originsOf(host, Object.keys(here), names);
  assert.deepEqual([found.size, found.get("moved/3.md"), found.has("moved/7.md"), host.reads], [39, "3.md", false, []]);
});
