import assert from "node:assert/strict";
import test from "node:test";
import { makeBundle, type MarkdownSource, type MarkdownTools } from "../../../../src/modules/export/markdown/bundle.ts";
import type { BundleWatch, MarkdownChoices } from "../../../../src/modules/export/markdown/parts.ts";
import { apply } from "../../../../src/shared/markdown/text.ts";
import type { Cut, NoteRef, Outgoing, Ways } from "../../../../src/shared/outgoing.ts";

const note = (path: string) => ({ path, basename: path.split("/").at(-1)!.slice(0, -3), extension: "md", kind: "note" as const });
const choices: MarkdownChoices = { reader: "github", as: "archive", several: "separate", properties: [] };
const watch: BundleWatch = { signal: new AbortController().signal, onProgress() {} };
const root = note("Port/Guide.md"), other = note("Port/Charts & tables.md");
const secret = "Diary/secret.png", image = "Images/Pasted image 2026.png";
const first = "# Harbour\n\n![[photo]]\n![[privatePic|secret label]]\n![[details]]\n[[tables]]";
const more = "Tides\n\n%%secret remark%%";
const result = (source: string, cuts: Cut[]): Outgoing => ({
  source, text: apply(source, cuts), cuts, heading: null, addresses: [], notes: [], files: [],
});
const link = (note: string): NoteRef => ({ note, heading: null, block: null });
const tools: MarkdownTools = {
  outgo(source, ways) {
    const cuts: Cut[] = [];
    if (source === more) cuts.push({ from: 7, to: more.length, insert: "", kind: "comment", does: "out", what: "secret remark" });
    if (source !== first) return result(source, cuts);
    for (const [target, label] of [["photo", ""], ["privatePic", "secret label"]] as const) {
      const from = first.indexOf("![[" + target), to = first.indexOf("]]", from) + 2;
      const ref = { target, words: label, width: null }, goes = ways?.along?.(ref);
      cuts.push({ from, to, ref, kind: "attachment", does: "changed", what: target, insert: goes ? "![](" + goes + ")" : label, ...goes && { goes } });
    }
    const from = first.indexOf("![[details]]"), ref = link("details"), embedded = ways?.embed?.(ref);
    const inner = embedded ? tools.outgo(embedded, ways) : null;
    cuts.push({ from, to: from + 12, ref, kind: "embed", what: "details", ...inner
      ? { does: "brought in", insert: inner.text, inner } : { does: "out", insert: "" } });
    const address = ways?.link?.(link("tables"));
    cuts.push({ from: first.indexOf("[[tables]]"), to: first.length, ref: link("tables"), kind: "vault-link", what: "tables", does: "changed",
      insert: address ? "[tables](" + address + ")" : "tables", ...address && { goes: address } });
    return result(source, cuts);
  },
  travel: text => ({ text, changes: [], diagrams: [] }),
  join: parts => parts.map(part => part.text).join("\n"),
  slugs: titles => titles.map(title => title.toLowerCase()),
};

function harbour() {
  const hidden = new Set([secret]), reads: string[] = [];
  const notes = new Map([[root.path, first], [other.path, "# Tables"], ["Port/Details.md", more]]);
  const targets = new Map([["photo", image], ["privatePic", secret], ["details", "Port/Details.md"], ["tables", other.path]]);
  const source: MarkdownSource = {
    language: "en", vault: "ForbiddenVault", breaks: true,
    shared: path => !hidden.has(path),
    async read(path) { reads.push(path); return { text: notes.get(path)!, version: "1" }; },
    follow: name => targets.get(name) ?? null,
    asset(path) { reads.push(path); return { bytes: 3, read: async () => new Uint8Array([1, 2, 3]) }; },
  };
  return { hidden, reads, notes, source };
}

test("export.markdown: private pictures never open or leave their alt text; an embedded note loses comments and exported links use the final file names", { tags: ["export.markdown"] }, async () => {
  const { source, hidden, reads } = harbour();
  const bundle = await makeBundle(source, tools)([root, other], "ForbiddenVault", choices, watch);
  assert.equal(bundle.name, "Notes");
  assert.deepEqual(bundle.files.map(f => f.to), ["assets/Guide 1.png"]);
  assert.equal(bundle.texts[0]!.text, "# Harbour\n\n![](assets/Guide%201.png)\n\nTides\n\n\n[tables](Charts%20%26%20tables.md)");
  assert.deepEqual(bundle.notes, ["Port/Details.md"]);
  assert.equal(reads.includes(secret), false);
  assert.doesNotMatch(JSON.stringify(bundle.texts), /ForbiddenVault|secret|Port\/|Images\//);
  hidden.add(image);
  await assert.rejects(bundle.files[0]!.read());
  assert.throws(() => bundle.check?.());
});

test("export.markdown: fail closed on a replaced or private source, even while an embedded note is loading", { tags: ["export.markdown"] }, async () => {
  const { source, hidden, reads } = harbour();
  hidden.add(root.path);
  await assert.rejects(makeBundle(source, tools)([root], "Guide", choices, watch), { code: "no-note" });
  assert.deepEqual(reads, []);
  hidden.delete(root.path);
  const slow: MarkdownSource = { ...source, async read(path) {
    const note = await source.read(path);
    if (path === "Port/Details.md") hidden.add(root.path);
    return note;
  } };
  await assert.rejects(makeBundle(slow, tools)([root], "Guide", choices, watch), { code: "no-note" });
});

test("export.markdown: a changed word without a named cut or a travel edit never leaves the vault", { tags: ["export.markdown"] }, async () => {
  const { source } = harbour();
  await assert.rejects(makeBundle(source, { ...tools, outgo: text => ({ ...result(text, []), text: "not the note" }) })([root], "Guide", choices, watch));
  await assert.rejects(makeBundle(source, { ...tools, travel: () => ({ text: "not the note", changes: [], diagrams: [] }) })([root], "Guide", choices, watch));
});

test("export.markdown: resolve a nested picture in its own folder and keep a private link explicit label without its path", { tags: ["export.markdown"] }, async () => {
  const { source, notes, reads } = harbour();
  const words = "Tides ![[photo]] [[diary|secret patient]]";
  notes.set(root.path, "![[details]]");
  notes.set("Port/Details.md", words);
  const sourceWithTwins: MarkdownSource = { ...source, follow(name, from) {
    if (name === "photo") return from === root.path ? "Wrong/Pier.png" : "Coast/View.png";
    return name === "diary" ? secret : source.follow(name, from);
  } };
  const nested: MarkdownTools = { ...tools, outgo(raw, ways) {
    if (raw === words) {
      const ref = { target: "photo", words: "photo", width: null };
      const picture = ways?.along?.(ref), diary = link("diary");
      ways?.link?.(diary);
      return result(raw, [
        { from: 6, to: 16, kind: "attachment", ref, what: "photo", does: "changed", insert: picture ? "![](" + picture + ")" : "", ...picture && { goes: picture } },
        { from: 17, to: words.length, kind: "vault-link", ref: diary, what: "diary", does: "changed", insert: "secret patient" },
      ]);
    }
    const ref = link("details"), inner = ways?.embed?.(ref);
    if (!inner) return result(raw, [{ from: 0, to: raw.length, kind: "embed", ref, what: "details", does: "out", insert: "" }]);
    const child = ways?.inside?.(ref) ?? ways;
    const inside = nested.outgo(inner, child);
    return result(raw, [{ from: 0, to: raw.length, kind: "embed", ref, what: "details", inner: inside, does: "brought in", insert: "> " + inside.text }]);
  } };
  const out = await makeBundle(sourceWithTwins, nested)([root], "Guide", choices, watch);
  assert.equal(out.texts[0]!.text.trim(), "> Tides ![](Guide.assets/View.png) secret patient");
  assert.ok(!out.texts[0]!.text.includes("Diary") && !out.texts[0]!.text.includes("secret.png"));
  assert.ok(!reads.includes("Wrong/Pier.png"));
  const skip = await makeBundle(sourceWithTwins, nested)([root], "Guide", { ...choices, includeEmbeds: false }, watch);
  assert.equal(skip.texts[0]!.text, "");
  assert.deepEqual(skip.notes, []);
});

test("export.markdown: a shared attachment in an existing assets folder still has a usable relative link", { tags: ["export.markdown"] }, async () => {
  const { source } = harbour();
  const matching: MarkdownSource = { ...source, follow: (name, from) => name === "photo" ? "assets/map.png" : source.follow(name, from) };
  const out = await makeBundle(matching, tools)([root, other], "Atlas", choices, watch);
  assert.match(out.texts[0]!.text, /assets\/map\.png/);
});

test("export.markdown: ordinary prose and note names that contain the vault name, a source path or a scheme word leave unchanged", { tags: ["export.markdown"] }, async () => {
  const { source, notes } = harbour();
  for (const text of [
    "ForbiddenVault",
    "Port/Guide.md",
    "We use ForbiddenVault here.",
    "Orbit Roadmap.md",
    "Daily.md",
    "Edit the config file: add the flag.",
    "Open the app: click the button.",
    "Obsidian: a note about things.",
    "Keep \\\\n as an escape.",
    "See //todo later.",
    "Set cursor:pointer on the button.",
    "Label the field app:name in the form.",
    "Error in file:main.ts line 3.",
    "Bring the vscode:latest image",
    "Cite with zotero:key",
  ]) {
    notes.set(root.path, text);
    const out = await makeBundle(source, tools)([root], "Guide", choices, watch);
    assert.equal(out.texts[0]!.text, text);
  }
  for (const text of [
    "file:///Users/me/Work",
    "obsidian://open?vault=Elsewhere",
    "obsidian:open?vault=Elsewhere",
    "file:Users/me/Work",
    "fi&#x09;le:///Users/me/Work",
    "file\\:///Users/me/Work",
    "\\\\host\\share",
    "//host/share",
    "See file:///Users/ann/x.png",
    "Path is C:/Users/ann",
    "Run it from /home/ann/work",
    "obsidian://open?vault=x",
    "obsidian:open?vault=x",
  ]) {
    notes.set(root.path, text);
    await assert.rejects(makeBundle(source, tools)([root], "Guide", choices, watch), { code: "unsafe" });
  }
});

test("export.markdown: every unrewritten local destination, definition, attribute, encoded bypass and frontmatter address is refused", { tags: ["export.markdown"] }, async () => {
  const { source, notes } = harbour();
  const leaks = [
    "[x](file:///Users/me/Work)",
    "[x](obsidian://open?vault=ForbiddenVault&file=Port/Guide)",
    "[x](Port/Guide.md)",
    "[x](ForbiddenVault/Port/Guide.md)",
    "<a href=\"obsidian://open?vault=ForbiddenVault\">x</a>",
    "Before <img src=\"Port/Guide.md\"> after",
    "<img srcset=\"Port%2FGuide.md 1x\">",
    "[ref]: Port/Guide.md\n\n[ref]",
    "[x](Port%2FGuide.md)",
    "[x](Port%5CGuide.md)",
    "[x](obsidian:%5C%5Copen?vault=ForbiddenVault)",
    "[[Port/Guide.md]]",
    "[[ForbiddenVault/Port/Guide]]",
    "[x](obsidian\\://open?vault=ForbiddenVault)",
    "[x](file&#58;///Users/me/Work)",
    "[x](file&#x3a;///Users/me/Work)",
    "[x](fi&#x09;le:///Users/me/Work)",
    "[x](file&colon;///Users/me/Work)",
    "[x](Port/Guide\\.md)",
    "[x](//host/share)",
    "[x](\\\\host\\share)",
    "<img/src=\"Port/Guide.md\">",
    "<a id=\"1\"href=\"Port/Guide.md\">x</a>",
    "<img/src=\"file&#58;///Users/me/Work\">",
    "<img src=\"file&#x3a;///Users/me/Work\">",
    "<img src=\"fi&#x09;le:///Users/me/Work\">",
    "<file:///Users/me/Work>",
    "<vscode-insiders://file/Users/me/a.md>",
    "<cursor://open>",
    "<zotero://select>",
    "[x](//todo)",
  ];
  for (const text of leaks) {
    notes.set(root.path, text);
    await assert.rejects(makeBundle(source, tools)([root], "Guide", choices, watch), { code: "unsafe" }, text);
  }
  notes.set(root.path, "---\nurl: file:///Users/me/Work\n---\nBody");
  await assert.rejects(makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["url"] }, watch), { code: "unsafe" });
  notes.set(root.path, "---\npath: Port/Guide.md\n---\nBody");
  await assert.rejects(makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["path"] }, watch), { code: "unsafe" });
  for (const [key, line] of [
    ["url", "url: obsidian:open?vault=ForbiddenVault"],
    ["url", "url: file:Users/me/Work"],
    ["url", "url: \\\\host\\share"],
    ["url", "url: fi&#x09;le:///Users/me/Work"],
  ] as const) {
    notes.set(root.path, "---\n" + line + "\n---\nBody");
    await assert.rejects(makeBundle(source, tools)([root], "Guide", { ...choices, properties: [key] }, watch), { code: "unsafe" }, line);
  }
  notes.set(root.path, "---\nurl: https://example.com/Port/Guide.md\n---\nBody");
  const web = await makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["url"] }, watch);
  assert.match(web.texts[0]!.text, /https:\/\/example\.com\/Port\/Guide\.md/);
  notes.set(root.path, "---\napp: Orbit\nfile: README.md\npattern: \"\\\\d+\"\n---\nBody");
  const safe = await makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["app", "file", "pattern"] }, watch);
  assert.match(safe.texts[0]!.text, /app: Orbit/);
  assert.match(safe.texts[0]!.text, /file: README\.md/);
  assert.match(safe.texts[0]!.text, /pattern: "\\\\d\+"/);
  notes.set(root.path, "![](Images/Pasted%20image%202026.png)");
  const image: MarkdownSource = { ...source, follow: (name, from) => name === "Images/Pasted image 2026.png" ? name : source.follow(name, from) };
  const touched: MarkdownTools = { ...tools, outgo(raw, ways) {
    ways?.along?.({ target: "Images/Pasted image 2026.png", words: "", width: null });
    return result(raw, []);
  } };
  await assert.rejects(makeBundle(image, touched)([root], "Guide", choices, watch), { code: "unsafe" });
});

test("export.markdown: only properly closed HTML code and pre pairs hide their contents", { tags: ["export.markdown"] }, async () => {
  const { source, notes } = harbour();
  for (const text of [
    "<code> file:///Users/me/Work",
    "<code/> file:///Users/me/Work",
    "<pre/> file:///Users/me/Work",
    "<!-- <code> --> file:///Users/me/Work",
    "<!-- <pre> --> file:///Users/me/Work",
  ]) {
    notes.set(root.path, text);
    await assert.rejects(makeBundle(source, tools)([root], "Guide", choices, watch), { code: "unsafe" }, text);
  }
  for (const text of [
    "<code>file:///Users/me/Work</code>",
    "<pre><code><a href=\"file:///Users/me/Work\">x</a></code></pre>",
    "<pre>obsidian://open?vault=Elsewhere</pre>",
  ]) {
    notes.set(root.path, text);
    const out = await makeBundle(source, tools)([root], "Guide", choices, watch);
    assert.equal(out.texts[0]!.text, text);
  }
});

test("export.markdown: autolinks without a slash or query and encoded local addresses in kept frontmatter are refused", { tags: ["export.markdown"] }, async () => {
  const { source, notes } = harbour();
  for (const text of ["<file:main.ts>", "<obsidian:open>", "<cursor:pointer>", "<zotero:select>", "<vscode-insiders:open>"]) {
    notes.set(root.path, text);
    await assert.rejects(makeBundle(source, tools)([root], "Guide", choices, watch), { code: "unsafe" }, text);
  }
  for (const text of ["`<file:main.ts>`", "<code><cursor:pointer></code>"]) {
    notes.set(root.path, text);
    const out = await makeBundle(source, tools)([root], "Guide", choices, watch);
    assert.equal(out.texts[0]!.text, text);
  }
  for (const line of ["link: file:My%20Folder/secret.md", "link: file:O'Brien/secret.md", "link: file:C:\\.env", "link: file:\\\\.env"]) {
    notes.set(root.path, "---\n" + line + "\n---\nBody");
    await assert.rejects(makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["link"] }, watch), { code: "unsafe" }, line);
  }
});

test("export.markdown: prose and kept frontmatter full of scheme words are checked in linear time", { tags: ["export.markdown"] }, async () => {
  const { source, notes } = harbour();
  const words = "cursor:pointer;".repeat(24000);
  notes.set(root.path, words);
  const started = performance.now();
  const prose = await makeBundle(source, tools)([root], "Guide", choices, watch);
  const elapsed = performance.now() - started;
  assert.ok(prose.texts[0]!.text === words);
  assert.ok(elapsed < 2000, "prose of " + words.length + " characters took " + elapsed.toFixed(1) + " ms");
  notes.set(root.path, "---\nlink: " + words + "\n---\nBody");
  const again = performance.now();
  const frontmatter = await makeBundle(source, tools)([root], "Guide", { ...choices, properties: ["link"] }, watch);
  const held = performance.now() - again;
  assert.ok(frontmatter.texts[0]!.text.includes("link: cursor:pointer;"));
  assert.ok(held < 2000, "frontmatter of " + words.length + " characters took " + held.toFixed(1) + " ms");
});
