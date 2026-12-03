"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const md = require("../markdown");
const { parseStructure, blockAt, resolveStructure, structureAnchor } = require("../structure");
const { captureOrigin, blobId, legacyEnd, LEGACY_QUOTE } = require("../comment-origin");
const { resolveSelector } = require("../comment-selector");
const { sharedVault, device, disposeDevices } = require("./comment-service-fixture.cjs");

afterEach(() => disposeDevices());

const AGENT = { harness: "Codex", model: "GPT" };
const RICH = [
  "# Guide", "Intro paragraph.", "", "## Setup", "- install the tool", "  - run it once", "- open the vault", "",
  "```sh", "npm install", "npm test", "```", "", "![[diagram.png]]", "", "$$", "E = mc^2", "$$", "",
  "| Step | Owner |", "| --- | --- |", "| build | alice |", "| test | bob |", "", "> [!note] Remember", "> Keep backups.", "", "## Later", "Closing words.", "",
].join("\n");
async function placeOf(node, id) { await node.comments.refresh(); return node.comments.location(id); }
async function rewrite(node, vault, path, raw) { vault.put(path, raw); await node.workspace.scan(); await node.comments.refresh(); }
async function setup(raw = RICH) { const vault = sharedVault({ "Notes/guide.md": raw }), alice = device(vault); await alice.workspace.scan(); return { vault, alice }; }

test("the structure parser names headings with their sections, lists and items, code, images, formulas, tables and callouts", () => {
  const structure = parseStructure(RICH);
  const kinds = structure.blocks.map(block => block.kind);
  for (const kind of ["heading", "paragraph", "list", "item", "code", "embed", "math", "table", "callout"]) assert.ok(kinds.includes(kind), kind);
  const code = structure.blocks.find(block => block.kind === "code");
  assert.deepEqual([code.info, code.headings, code.line, code.endLine], ["sh", ["Guide", "Setup"], 8, 11]);
  const nested = structure.blocks.filter(block => block.kind === "item");
  assert.deepEqual(nested.map(block => block.line), [4, 5, 6]);
  assert.equal(blockAt(structure, RICH.indexOf("E = mc^2")).kind, "math");
  assert.equal(blockAt(structure, RICH.indexOf("| build")).kind, "table");
});

test("a selection from a heading through a list into a code block, across an image and a formula, follows edits before, inside and after it", async () => {
  const { vault, alice } = await setup();
  const from = RICH.indexOf("## Setup"), to = RICH.indexOf("E = mc^2") + 8;
  const thread = await alice.comments.post({ path: "Notes/guide.md", selector: { start: { quote: "## Setup" }, end: { quote: "E = mc^2" } }, text: "Check this part.", agent: AGENT });
  assert.equal(thread.anchor.quote.startsWith("## Setup"), true);
  assert.equal(thread.anchor.length, to - from);
  let raw = RICH.replace("Intro paragraph.", "Intro paragraph, now longer.\nWith a new line.");
  await rewrite(alice, vault, "Notes/guide.md", raw);
  let place = await placeOf(alice, thread.id);
  assert.equal(raw.slice(place.from, place.to).startsWith("## Setup"), true);
  assert.equal(raw.slice(place.from, place.to).endsWith("E = mc^2"), true);
  raw = raw.replace("npm test", "npm run test -- --watch").replace("- open the vault", "- open the vault in Obsidian");
  await rewrite(alice, vault, "Notes/guide.md", raw);
  place = await placeOf(alice, thread.id);
  assert.equal(place.status, "attached");
  assert.equal(raw.slice(place.from, place.to).endsWith("E = mc^2"), true);
  raw = raw.replace("Closing words.", "Closing words, edited after.");
  await rewrite(alice, vault, "Notes/guide.md", raw);
  place = await placeOf(alice, thread.id);
  assert.equal(raw.slice(place.from, place.to).includes("npm run test"), true);
});

test("a table cell range and a quote that occurs five times anchor where they were chosen", async () => {
  const raw = RICH + "\nalpha\nalpha\nalpha\nalpha\nalpha\n";
  const { vault, alice } = await setup(raw);
  const cell = await alice.comments.post({ path: "Notes/guide.md", selector: { quote: "alice", prefix: "| build | " }, text: "Owner?", agent: AGENT });
  assert.equal(cell.anchor.block, "table");
  const fourth = await alice.comments.post({ path: "Notes/guide.md", selector: { quote: "alpha", occurrence: 4 }, text: "fourth", agent: AGENT });
  const line = fourth.anchor.startLine;
  const edited = raw.replace("Intro paragraph.", "A new first line.\nIntro paragraph.");
  await rewrite(alice, vault, "Notes/guide.md", edited);
  const thread = await alice.comments.thread(fourth.id);
  assert.equal(thread.anchor.startLine, line + 1);
});

test("a structure anchor follows its code block when every line changes, and its list when every item is rewritten", async () => {
  const { vault, alice } = await setup();
  const code = await alice.comments.post({ path: "Notes/guide.md", selector: { block: { kind: "code" } }, text: "Pin versions.", agent: AGENT });
  const list = await alice.comments.post({ path: "Notes/guide.md", selector: { block: { kind: "list", heading: ["Setup"], occurrence: 1 } }, text: "Order?", agent: AGENT });
  assert.equal(code.anchor.mode, "structure");
  const raw = RICH.replace("npm install\nnpm test", "pnpm i --frozen-lockfile\npnpm vitest run\npnpm lint").replace("- install the tool\n  - run it once\n- open the vault", "- download the build\n- verify its checksum\n- start Obsidian");
  await rewrite(alice, vault, "Notes/guide.md", raw);
  const codePlace = await placeOf(alice, code.id), listPlace = await placeOf(alice, list.id);
  assert.equal(codePlace.status, "attached");
  assert.equal(raw.slice(codePlace.from, codePlace.to), "```sh\npnpm i --frozen-lockfile\npnpm vitest run\npnpm lint\n```");
  assert.equal(listPlace.status, "attached");
  assert.equal(raw.slice(listPlace.from, listPlace.to), "- download the build\n- verify its checksum\n- start Obsidian");
});

test("a structure anchor follows its paragraph to another section and degrades to the nearest structure, then the section, when it is gone", async () => {
  const raw = "# A\nFirst paragraph stays.\n\nThe moving paragraph has enough words to be found again.\n\n# B\nOther text.\n";
  const { vault, alice } = await setup(raw);
  const thread = await alice.comments.post({ path: "Notes/guide.md", selector: { block: { kind: "paragraph", heading: ["A"], occurrence: 2 } }, text: "Move?", agent: AGENT });
  const moved = "# A\nFirst paragraph stays.\n\n# B\nOther text.\n\nThe moving paragraph has enough words to be found again.\n";
  await rewrite(alice, vault, "Notes/guide.md", moved);
  let place = await placeOf(alice, thread.id);
  assert.equal(moved.slice(place.from, place.to), "The moving paragraph has enough words to be found again.");
  const gone = "# A\nFirst paragraph stays.\n\n# B\nOther text.\n";
  await rewrite(alice, vault, "Notes/guide.md", gone);
  place = await placeOf(alice, thread.id);
  assert.notEqual(place.status, "attached");
  assert.ok(["structure", "section"].includes(place.fallback.level));
  const model = await alice.comments.thread(thread.id);
  assert.equal(model.anchor.detached, true);
  assert.ok(model.anchor.fallback.startLine >= 1);
  assert.equal(model.comments[0].origin.quote, "The moving paragraph has enough words to be found again.");
  await rewrite(alice, vault, "Notes/guide.md", raw);
  place = await placeOf(alice, thread.id);
  assert.equal(place.status, "attached");
});

test("a paragraph split in two and merged back keeps its text thread", async () => {
  const raw = "# A\nOne sentence here. Another sentence there.\n\nTail.\n";
  const { vault, alice } = await setup(raw);
  const thread = await alice.comments.post({ path: "Notes/guide.md", selector: { quote: "One sentence here. Another sentence there." }, text: "Split?", agent: AGENT });
  const split = raw.replace("here. Another", "here.\n\nAnother");
  await rewrite(alice, vault, "Notes/guide.md", split);
  let place = await placeOf(alice, thread.id);
  assert.equal(place.status, "attached");
  assert.equal(split.slice(place.from, place.to).startsWith("One sentence here."), true);
  await rewrite(alice, vault, "Notes/guide.md", raw);
  place = await placeOf(alice, thread.id);
  assert.equal(raw.slice(place.from, place.to), "One sentence here. Another sentence there.");
});

test("a selection longer than the older builds' 4000-character limit keeps its whole range for this build", async () => {
  const body = Array.from({ length: 120 }, (_, index) => `Paragraph ${index} has some words to fill the page.`).join("\n\n");
  const raw = `# Long\n${body}\n`;
  const { vault, alice } = await setup(raw);
  const thread = await alice.comments.post({ path: "Notes/guide.md", selector: { start: { quote: "Paragraph 0 has" }, end: { quote: "Paragraph 119 has some words to fill the page." } }, text: "Whole thing", agent: AGENT });
  const root = alice.journal.get("comment", thread.id);
  assert.ok(root.values.anchor.quote.length <= LEGACY_QUOTE);
  assert.ok(thread.anchor.length > LEGACY_QUOTE);
  assert.equal(thread.anchor.endLine, 240);
  const edited = raw.replace("Paragraph 60 has", "Paragraph sixty has");
  await rewrite(alice, vault, "Notes/guide.md", edited);
  const place = await placeOf(alice, thread.id);
  assert.equal(edited.slice(place.from, place.to).endsWith("Paragraph 119 has some words to fill the page."), true);
  assert.equal(legacyEnd("x".repeat(5000), 0, 5000) <= LEGACY_QUOTE, true);
});

test("origins name the version by its SHA-256 and its Git blob, and bound the snapshot", () => {
  assert.equal(blobId("hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
  const raw = `# T\n${"word ".repeat(600)}\n`;
  const origin = captureOrigin(raw, { state: "range", from: 4, to: raw.length - 1 });
  assert.ok(origin.quote.length <= 1002);
  assert.ok(origin.quote.includes("\n…\n"));
  assert.equal(origin.length, raw.length - 5);
  assert.equal(origin.version.hash, md.digest(raw));
  assert.deepEqual(captureOrigin(raw, { state: "document" }).quote, "");
});

test("block and heading selectors refuse ambiguity and pick by occurrence", () => {
  assert.throws(() => resolveSelector(RICH, { block: { kind: "item" } }), { code: "ORBIT_COMMENT_SELECTOR_AMBIGUOUS" });
  assert.equal(resolveSelector(RICH, { block: { kind: "item", occurrence: 3 } }).from, RICH.indexOf("- open the vault"));
  assert.equal(RICH.slice(...Object.values(resolveSelector(RICH, { heading: ["Guide", "Later"] })).slice(1)), "## Later\nClosing words.");
  assert.throws(() => resolveSelector(RICH, { lines: { from: 0, to: 1 } }), { code: "INVALID_ARGUMENT" });
  assert.throws(() => resolveSelector(RICH, { quote: "x", extra: 1 }), { code: "INVALID_ARGUMENT" });
  const anchor = structureAnchor(parseStructure(RICH), parseStructure(RICH).blocks.find(block => block.kind === "table"));
  assert.equal(resolveStructure(anchor, RICH).status, "attached");
});
