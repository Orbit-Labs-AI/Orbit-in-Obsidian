import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { isWhole, listTaken, outgo, type Cut, type FileRef, type NoteRef, type Outgoing, type Ways } from "../../src/shared/outgoing.ts";
import { apply } from "../../src/shared/markdown/text.ts";
import { ALL_NOTES } from "./markdown/corpus/index.ts";

const source = "status: secret\nSee [[Salaries|the table]] and %% ask Ada %%[site](https://example.org).\n![[Tides]]\n";
const at = (words: string, cut: Omit<Cut, "from" | "to">): Cut => ({ from: source.indexOf(words), to: source.indexOf(words) + words.length, ...cut });
const note = (what: string): NoteRef => ({ note: what, heading: null, block: null });
const made = (src: string, cuts: readonly Cut[], more: Partial<Outgoing> = {}): Outgoing =>
  ({ source: src, cuts, text: apply(src, cuts), heading: null, files: [], notes: [], addresses: [], ...more });

const inner = made("High at noon. ^t1", [{ from: 13, to: 17, insert: "", kind: "block-id", does: "out", what: "t1" }]);
const cuts = [
  at("status: secret\n", { insert: "", kind: "property", does: "out", what: "status" }),
  at("[[Salaries|the table]]", { insert: "the table", kind: "vault-link", does: "changed", what: "Salaries", ref: note("Salaries") }),
  at("%% ask Ada %%", { insert: "", kind: "comment", does: "out", what: "ask Ada" }),
  at("![[Tides]]", { insert: inner.text, kind: "embed", does: "brought in", what: "Tides", inner, ref: note("Tides") }),
];

test("what goes out is the author's text with the named cuts and nothing else", { tags: ["export.redact"] }, () => {
  const whole = made(source, cuts);
  strictEqual(whole.text, "See the table and [site](https://example.org).\nHigh at noon.\n");
  strictEqual(isWhole(whole), true);
  strictEqual(isWhole({ ...whole, text: whole.text + "one word more" }), false);
  strictEqual(isWhole({ ...whole, cuts: whole.cuts.toReversed() }), false, "cuts stand in the order of the note");
  strictEqual(isWhole(made(source, [{ ...cuts[0]!, insert: "a word" }])), false, "what is taken out leaves no words behind");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, inner: { ...inner, text: "Low at noon." } }])), false, "words that were brought in are proven like the note");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, insert: "Salaries: 90,000" }])), false, "what stands there is what was cleaned");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, insert: "> High at noon." }])), true, "a quotation keeps its marks");
  const { inner: _, ...without } = cuts[3]!;
  strictEqual(isWhole(made(source, [without])), false, "words from elsewhere never come without their source");
});

test("the list of what was taken out names what came in with an embedded note as well", { tags: ["export.redact"] }, () => {
  deepStrictEqual(listTaken(made(source, cuts)), [
    { kind: "property", what: ["status"] }, { kind: "vault-link", what: ["Salaries"] }, { kind: "comment", what: ["ask Ada"] }, { kind: "block-id", what: ["t1"] },
  ]);
  const goes = { ...cuts[1]!, insert: "[the table](salaries.md)", goes: "salaries.md" };
  deepStrictEqual(listTaken(made(source, [goes])), [], "a link to a note that goes out as well is no loss");
});

function assertValid(res: Outgoing, label = ""): void {
  strictEqual(isWhole(res), true, `isWhole failed${label ? ": " + label : ""}`);
}

function assertIdempotent(raw: string, ways?: Ways, label = ""): Outgoing {
  const first = outgo(raw, ways);
  assertValid(first, label);
  const second = outgo(first.text, ways);
  assertValid(second, label + " (second)");
  strictEqual(second.text, first.text, `not idempotent${label ? ": " + label : ""}`);
  strictEqual(second.cuts.length, 0, `second run emitted cuts${label ? ": " + label : ""}: ${JSON.stringify(second.cuts)}`);
  return first;
}

test("properties stay in the vault unless explicitly ticked and handle BOM, CRLF, and comments", { tags: ["export.redact"] }, () => {
  const raw = [
    "\uFEFF---",
    "title: Release notes",
    "# secret yaml comment",
    "Reviewer:",
    "  - alice",
    "  - bob",
    "orbit_review_decision: internal",
    "related: '[[Private/Roadmap]]'",
    "---",
    "",
    "Body text.",
  ].join("\r\n");

  const stripped = assertIdempotent(raw, undefined, "all props stripped");
  strictEqual(stripped.text, "Body text.");
  ok(!stripped.source.includes("\r") && !stripped.source.startsWith("\uFEFF"));
  deepStrictEqual(listTaken(stripped), [
    { kind: "property", what: ["title", "Reviewer", "orbit_review_decision", "related"] },
  ]);

  const keptTitle = assertIdempotent(raw, { keep: new Set(["title"]) }, "keep title");
  strictEqual(keptTitle.text, "---\ntitle: Release notes\n---\n\nBody text.");
  ok(!keptTitle.text.includes("alice") && !keptTitle.text.includes("secret yaml") && !keptTitle.text.includes("Roadmap"));
  deepStrictEqual(
    listTaken(keptTitle).find(x => x.kind === "property")?.what,
    ["Reviewer", "orbit_review_decision", "related"],
  );

  const keptNone = assertIdempotent(raw, { keep: new Set(["nonexistent"]) }, "keep nonexistent");
  strictEqual(keptNone.text, "Body text.");

  strictEqual(outgo("\uFEFF---\r\nsource: private\r\n---\r\nText\r\n").text, "Text\n");
  strictEqual(outgo("---\nsource: private\n--- \nText").text, "Text");
  strictEqual(outgo("---\n---\nText\n\n---\n\nMore").text, "Text\n\n---\n\nMore");
  strictEqual(outgo("---\nsource: private\n...\nmore: private\n---\nText").text, "Text");
  strictEqual(outgo("--- \nsource: private\n---\nText").text, "Text");
  strictEqual(outgo("---\nsource: private\n...\nText").text, "Text");
});

test("comments including block, inline, multiline, quoted, and unclosed never leak", { tags: ["export.redact"] }, () => {
  const hiddenNotes = [
    ["Public", "%%", "secret plan", "```js", "secret()", "```", "secret end", "%%", "Rest"],
    ["Public %%secret `code` secret%%", "Rest"],
    ["Public", "<!-- secret `code`", "", "secret --> ", "Rest"],
    ["Public, up 5%% this year", "", "%%secret%%", "", "Rest"],
    ["Public", "> %% secret", "> secret %%", "", "Rest"],
    ["$", "Public", "$ %% secret %%", "Rest"],
    ["Public", "Rest", "%% secret", "", "secret to the end"],
    ["Public", "Rest", "<!-- secret", "```", "secret", "```"],
    ["Public %% secret", "", "still secret"],
    ["Public <!-- secret", "", "still secret -->", "Rest"],
    ["Public <!-- secret", "", "still secret"],
    ["Public %% secret to eof"],
    ["Public <!-- secret to eof"],
    ["Public <!-- secret [[Private/A|secret]]", "", "still secret"],
    ["Public %% secret [[Private/A|secret]]", "", "still secret"],
    ["Public <!-- secret", "```js", "secret()", "```", "still secret -->", "Rest"],
    ["<div>Public</div>", "<!-- secret html block -->"],
  ];
  for (const lines of hiddenNotes) {
    const res = assertIdempotent(lines.join("\n"), undefined, lines.join(" / "));
    ok(!/secret/.test(res.text), `leaked secret in: ${lines.join(" / ")} => ${JSON.stringify(res.text)}`);
    ok(res.text.includes("Public"), `lost Public in: ${lines.join(" / ")}`);
    if (lines.includes("Rest")) ok(res.text.includes("Rest"), `lost Rest in: ${lines.join(" / ")}`);
  }

  for (const spliced of [
    "%<!-- secret -->%",
    "<%%secret%%!-- hidden -->",
    "[%%secret%%[Private/Plan|Public]]",
    "@%%secret%%ada",
    "obsidian:%%secret%%//open?vault=Mine",
  ]) {
    const res = assertIdempotent(spliced, undefined, spliced);
    ok(!/secret|hidden|Private|obsidian:|@/.test(res.text), `spliced leak in ${spliced} => ${JSON.stringify(res.text)}`);
  }
});

test("review callout lines are removed without swallowing body lines or normal callouts", { tags: ["export.redact"] }, () => {
  const team1 = [
    "---",
    "title: Release notes",
    "Reviewer:",
    "  - alice",
    "  - bob",
    "orbit_review_decision: internal",
    "related: '[[Private/Roadmap]]'",
    "---",
    "> [!success|orbit-review-10000000-0000-4000-8000-000000000000] Agent 撰写 · bob 已审阅通过",
    "See [[Private/Plan#Dates|the schedule]] and [the draft][draft].",
    "![Preview](<Private/Release chart.png>)",
    "",
    "[draft]: <Private/Next release.md>",
  ].join("\r\n");
  const res1 = assertIdempotent(team1, { keep: new Set(["title"]) }, "team page 1");
  strictEqual(res1.text, "---\ntitle: Release notes\n---\nSee the schedule and the draft.\n\n\n");
  ok(!/alice|bob|internal|Roadmap|Private|orbit-review|Release chart|Next release/.test(res1.text));
  ok(listTaken(res1).some(x => x.kind === "review"));

  const team2 = [
    "---",
    "Author: alice",
    "reviewed_by: bob",
    "---",
    "> [!danger] Agent 撰写 · 待 bob 审阅",
    "# Guide",
    "%%not for publication%%Use [the form](Private/Form.md) or [the site][web].",
    "",
    "[local]:",
    "  <Private/Form.md>",
    "[web]: https://example.org",
  ].join("\n");
  const res2 = assertIdempotent(team2, undefined, "team page 2");
  strictEqual(res2.text, "# Guide\nUse the form or [the site][web].\n\n[web]: https://example.org");
  deepStrictEqual(res2.heading, { from: 0, to: 7, words: "Guide" });
  deepStrictEqual(res2.addresses, ["https://example.org"]);

  const normalCallout = "> [!warning] Watch out\n> Stay alert.\n";
  strictEqual(assertIdempotent(normalCallout, undefined, "normal callout").text, normalCallout);
});

test("hidden Orbit marks and block IDs are removed while keeping code and math intact", { tags: ["export.redact"] }, () => {
  const raw = [
    "<!-- orbit-tasks:begin -->",
    "- [ ] Call the shop ^orbit-0f8fad5b-d9cb-469f-a165-70867728950e",
    "y = x^2 and $y = x ^2$ and `^t1`",
    "<!-- orbit-id:blk-123 -->",
    "High at noon. ^t1",
    "<!-- orbit-task:{\"id\":\"t1\"} -->",
    "<!-- orbit-container-id:q1 -->",
    "",
    "| A | B |",
    "| - | - |",
    "| 1 | 2 |",
    "",
    "^tbl-1",
    "",
    "Done.",
  ].join("\n");
  const res = assertIdempotent(raw, undefined, "marks and block ids");
  ok(!res.text.includes("orbit-"));
  ok(!res.text.includes("^t1") || res.text.includes("`^t1`"));
  ok(!res.text.includes("^tbl-1"));
  ok(res.text.includes("- [ ] Call the shop\n"));
  ok(res.text.includes("y = x^2 and $y = x ^2$ and `^t1`"));
  ok(res.text.includes("High at noon.\n"));
  ok(res.text.includes("Done."));
  const kinds = listTaken(res).map(x => x.kind);
  ok(kinds.includes("orbit-mark"));
  ok(kinds.includes("block-id"));

  const orphan = assertIdempotent("^orphan-id\n\nAfter", undefined, "orphan block id");
  strictEqual(orphan.text, "\nAfter");
});

test("queries and unrendered live blocks are stripped while frozen live blocks are cleaned and brought in", { tags: ["export.redact"] }, () => {
  for (const kind of ["dataview", "dataviewjs", "base", "query", "tasks"]) {
    const raw = `Before\n\n\`\`\`${kind}\nLIST FROM "Private"\n\`\`\`\n\`\`\`js\nshown()\n\`\`\`\n\nAfter`;
    const res = assertIdempotent(raw, undefined, kind);
    strictEqual(res.text, "Before\n\n```js\nshown()\n```\n\nAfter", kind);
    deepStrictEqual(listTaken(res), [{ kind: "query", what: [kind] }]);
  }

  const quotedQuery = assertIdempotent("> ~~~dataview\n> LIST FROM #private\nText", undefined, "quoted dataview");
  strictEqual(quotedQuery.text, "Text");

  const liveRaw = "Before\n\n```orbit-folders\nroot: Private\n```\n\nAfter";
  const unfrozen = assertIdempotent(liveRaw, undefined, "unfrozen live block");
  strictEqual(unfrozen.text, "Before\n\n\nAfter");
  deepStrictEqual(listTaken(unfrozen), [{ kind: "live-block", what: ["orbit-folders"] }]);

  const frozen = outgo(liveRaw, {
    freeze: (block, info) => info === "orbit-folders" && block.includes("root: Private")
      ? "- [ ] Check [[Private/Tides|tides]] %%secret%% @ada ^lb1\n- [x] Visit [site](https://example.org)"
      : null,
  });
  assertValid(frozen, "frozen live block");
  strictEqual(frozen.text, "Before\n\n- [ ] Check tides  ada\n- [x] Visit [site](https://example.org)\n\nAfter");
  deepStrictEqual(frozen.addresses, ["https://example.org"]);
  deepStrictEqual(listTaken(frozen), [
    { kind: "vault-link", what: ["Private/Tides"] },
    { kind: "comment", what: ["secret"] },
    { kind: "mention", what: ["@ada"] },
    { kind: "block-id", what: ["lb1"] },
  ]);

  const quotedLive = outgo("> ```orbit\n> live\n> ```", {
    freeze: () => "Line 1\n\nLine 2",
  });
  assertValid(quotedLive, "quoted frozen live block");
  strictEqual(quotedLive.text, "> Line 1\n>\n> Line 2");
});

test("vault links, local addresses, card marks, mentions, and HTML attributes are cleaned cleanly", { tags: ["export.redact"] }, () => {
  const localAndLinks = [
    "See [the plan](../Private/Plan%20B.md), [a page](<Private/My page.md> \"title\") and [the vault](obsidian://open?vault=Mine&file=Private).",
    "Also [a file](file:///Users/me/Private/a.pdf), [another](C:/Users/me/Private/b.pdf) and obsidian://open?vault=Private here.",
    "[open](vscode://file/Users/me/a.md) [paper](zotero://select/items/A1) [mail](mailto:me@example.com) vscode://file/Users/me/a.md",
    "![a chart](Private/chart.png) ![[Private/map.png|300]] ![[Private/map.png|The map]]",
    '<img src="Private/keys.svg" alt="keys"> <a href="Private/Form.md">the form</a> <svg><image href="Private/x.png"/></svg>',
    '<a href="&#111;bsidian://open?vault=Private">obfuscated</a> <img srcset="https://example.org/a.png 1x, Private/b.png 2x">',
    '<video poster="Private/p.jpg" src="https://example.org/v.mp4"></video><object data="Private/d.pdf"></object>',
    "The [draft][d] is old.",
    "",
    "[d]: Private/Draft.md",
    "> [e]:",
    ">   <Private/Other.md>",
    "| [[Private/Plan\\|Plan]] | [[Private/Notes/Day#Evening]] |",
    "| --- | --- |",
    "| a | b |",
  ].join("\n");
  const res = assertIdempotent(localAndLinks, undefined, "personal full matrix");
  ok(!/Private|Users|obsidian:|file:|vscode:|zotero:|300|Draft|Other|keys\.svg|chart\.png|map\.png|x\.png|p\.jpg|d\.pdf/.test(res.text), res.text);
  for (const kept of ["the plan", "a page", "the vault", "a file", "another", "open", "paper", "[mail](mailto:me@example.com)", "the form", "<svg></svg>", "obfuscated", "The draft is old.", "| Plan | Day > Evening |"]) {
    ok(res.text.includes(kept), `missing ${kept} in ${res.text}`);
  }
  const refCuts = res.cuts.filter(c => c.ref !== undefined);
  ok(refCuts.some(c => "note" in c.ref! && c.ref.note === "../Private/Plan B.md"));
  ok(refCuts.some(c => "target" in c.ref! && c.ref.target === "Private/chart.png"));
  ok(refCuts.some(c => "target" in c.ref! && c.ref.target === "Private/keys.svg"));
  ok(refCuts.some(c => "note" in c.ref! && c.ref.note === "Private/Form.md"));

  const cards = assertIdempotent('[Orbit|480](https://example.com/a_(b) "card") and [x](https://example.com "nocard") and [y][c]\n\n[c]: https://example.org "card"', undefined, "card marks");
  strictEqual(cards.text, "[Orbit](https://example.com/a_(b)) and [x](https://example.com) and [y][c]\n\n[c]: https://example.org");
  deepStrictEqual(cards.addresses, ["https://example.com/a_(b)", "https://example.com", "https://example.org"]);

  const mentions = assertIdempotent("Ask @ada and 请@小明看 and [@Ada Lovelace](obsidian://orbit?mention=1) and [[@bob]], keep me@example.com, a+1@b.co, https://example.com/@ada, `@code`, $@math$, \\@escaped.", undefined, "mentions");
  strictEqual(mentions.text, "Ask ada and 请小明看 and Ada Lovelace and bob, keep me@example.com, a+1@b.co, https://example.com/@ada, `@code`, $@math$, \\@escaped.");
});

test("Markdown export ways: same-note headings, PDFs, width images, and nested embeds with Ways.inside", { tags: ["export.redact"] }, () => {
  const selfHeading = outgo("Back to [[#小标题]] and [[#Start]].", {
    link: to => to.note === "" && to.heading ? `#${to.heading.toLowerCase()}` : null,
  });
  assertValid(selfHeading, "self heading link");
  strictEqual(selfHeading.text, "Back to [小标题](#小标题) and [Start](#start).");
  deepStrictEqual(listTaken(selfHeading), []);
  strictEqual(outgo("Back to [[#Start]].").text, "Back to Start.");

  const media = outgo("![[Private/map.png|Harbour map|480]] ![[Private/plain.png]] ![[Private/spec.pdf]] [[Private/spec.pdf|The spec]]", {
    along: (f: FileRef) => f.target.endsWith("map.png") ? "assets/harbour-map.png"
      : f.target.endsWith("plain.png") ? "assets/plain.png"
      : f.target.endsWith("spec.pdf") ? "assets/spec.pdf"
      : null,
  });
  assertValid(media, "media with along");
  strictEqual(media.text, '<img src="assets/harbour-map.png" width="480" alt="Harbour map"> ![plain](assets/plain.png) [spec.pdf](assets/spec.pdf) [The spec](assets/spec.pdf)');
  strictEqual(media.files.length, 4);
  deepStrictEqual(media.files[0], { ref: { target: "Private/map.png", words: "Harbour map", width: 480 }, to: "assets/harbour-map.png" });
  deepStrictEqual(listTaken(media), []);

  const parent = "Parent ![[photo.png]]\n\n> ![[Sub/Child]]\n\n![[Sub/Child]]";
  const child = "---\nsecret: yes\n---\nChild line 1 %%hidden%%\n\nChild ![[photo.png|300]] and [[Grandchild]] ^c1";
  const waysFor = (folder: string): Ways => ({
    along: f => `assets/${folder}-${f.target}`,
    embed: of => of.note === "Sub/Child" ? child : null,
    inside: of => of.note === "Sub/Child" ? waysFor("sub") : waysFor(folder),
  });
  const nested = outgo(parent, waysFor("root"));
  assertValid(nested, "nested embed with inside and quote");
  ok(nested.text.includes("![root-photo](assets/root-photo.png)"));
  ok(nested.text.includes('> Child line 1 \n>\n> Child <img src="assets/sub-photo.png" width="300" alt="sub-photo"> and Grandchild'));
  ok(!nested.text.includes("secret") && !nested.text.includes("hidden") && !nested.text.includes("^c1"));
  deepStrictEqual(nested.notes, [{ note: "Sub/Child", heading: null, block: null }]);
  deepStrictEqual(nested.files.map(f => f.to), ["assets/root-photo.png", "assets/sub-photo.png", "assets/sub-photo.png"]);
  const takenKinds = listTaken(nested).map(x => x.kind);
  ok(takenKinds.includes("property") && takenKinds.includes("comment") && takenKinds.includes("vault-link") && takenKinds.includes("block-id"));
});

test("cyclic and overly deep embeds terminate safely without leaking", { tags: ["export.redact"] }, () => {
  const notes: Record<string, string> = {
    A: "In A ![[B]]",
    B: "In B ![[A]]",
  };
  const cyc = outgo("Start ![[A]]", { embed: of => notes[of.note] ?? null });
  assertValid(cyc, "cycle A->B->A");
  strictEqual(cyc.text, "Start In A In B ");
  deepStrictEqual(cyc.notes, [note("A"), note("B")]);
  deepStrictEqual(listTaken(cyc), [{ kind: "embed", what: ["A"] }]);

  let n = 0;
  const deep = outgo("![[N0]]", { embed: () => `D${++n} ![[N${n}]]` });
  assertValid(deep, "deep chain");
  ok(deep.notes.length <= 16);
  ok(listTaken(deep).some(x => x.kind === "embed"));
});

test("code and formulas stay letter by letter regardless of what they contain", { tags: ["export.redact"] }, () => {
  const kept = [
    "[site](https://example.com/a_(b)) and ![photo](https://example.com/p.png) and [web][w].",
    "Use `[[example]]`, ``%%not hidden%%``, `<!-- not comment -->`, `@ada`, `obsidian://open`, and $[[1,2],[3,4]]$.",
    "",
    "$$",
    "[[A]] + %%comment%% + @ada + ^id",
    "$$",
    "",
    "- a list",
    "",
    "  ```md",
    "  %%shown%% [[Shown]] @ada obsidian://open",
    "  ```",
    "",
    "> ```md",
    "> %%shown%% [[Shown]] <!-- shown -->",
    "> ```",
    "",
    "    indented [[Shown]] %%shown%% @ada",
    "",
    "[w]: https://example.com",
  ].join("\n");
  const res = assertIdempotent(kept, undefined, "code and formulas");
  strictEqual(res.text, kept);
  strictEqual(res.cuts.length, 0);
});

test("isWhole and idempotence hold for every note in the markdown corpus", { tags: ["export.redact"] }, () => {
  let count = 0;
  for (const item of ALL_NOTES) {
    for (const version of item.versions) {
      const res = assertIdempotent(version.text, undefined, `${item.id}/${version.label}`);
      if (res.heading) {
        ok(res.heading.from >= 0 && res.heading.to <= res.text.length && res.heading.from < res.heading.to);
        ok(res.heading.words.length > 0 || res.text.slice(res.heading.from, res.heading.to).startsWith("#"));
      }
      count++;
    }
  }
  ok(count > 20, `expected corpus notes, saw ${count}`);
});

test("isWhole and idempotence hold across 1000 random note compositions", { tags: ["export.redact"] }, () => {
  let seed = 0x5eed1234;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!;
  const pieces = [
    "# Heading One",
    "## Sub heading ^h2",
    "Plain sentence with @ada and [[Private/Note|alias]].",
    "Web [link](https://example.org/p_(1)) and [card|480](https://example.org \"card\").",
    "Local [file](file:///Users/me/a.md) and obsidian://open?vault=V and vscode://file/a.",
    "%% inline secret %% text <!-- html secret --> end.",
    "%%\nblock secret\n%%",
    "<!-- orbit-id:abc-123 -->",
    "<!-- orbit-task:{\"k\":1} -->",
    "- [ ] Task item ^orbit-0f8fad5b-d9cb-469f-a165-70867728950e",
    "> [!danger] Agent 撰写 · 待 bob 审阅",
    "> Quoted [[Private/Q|q]] and ![[Private/img.png|200]]",
    "```dataview\nLIST FROM #priv\n```",
    "```orbit-folders\nroot: Secret\n```",
    "```ts\nconst x = \"[[keep]] %%keep%% @ada\";\n```",
    "$$\n[[keep]] + @ada\n$$",
    "Use `[[code]] %%code%%` and $x + y$.",
    "| [[Private/A\\|A]] | @bob %%c%% |\n| --- | --- |\n| 1 | 2 |",
    "See [^1] and ^[inline %%c%% [[Private/F|f]]].\n\n[^1]: Footnote [[Private/N|n]] @ada ^fn1",
    "See [ref][r].\n\n[r]: <Private/Ref.md>",
    '<a href="Private/x.md">anchor</a> <img src="Private/i.png" alt="a">',
    "![[Private/Note]]",
    "%<!-- splice -->%",
    "Public %% unclosed comment",
    "Public <!-- unclosed html",
    "---",
  ];
  const headers = ["", "---\ntitle: Pub\nsecret: Priv\n---\n", "\uFEFF---\r\nAuthor: alice\r\n---\r\n"];
  for (let i = 0; i < 1000; i++) {
    const k = 2 + Math.floor(next() * 7);
    const sep = next() < 0.3 ? "\r\n\r\n" : next() < 0.6 ? "\n\n" : "\n";
    let body = pick(headers);
    for (let j = 0; j < k; j++) body += (j ? sep : "") + pick(pieces);
    assertIdempotent(body, undefined, `rand-${i}`);
  }
});

test("private canary words planted in every note construct never appear in outgoing text", { tags: ["export.redact"] }, () => {
  const canaries: string[] = [];
  const c = (tag: string) => {
    const token = `PRIVCANARY-${tag}-${canaries.length}`;
    canaries.push(token);
    return token;
  };
  const doc = [
    "---",
    `${c("propKey")}: ${c("propVal")}`,
    `# ${c("yamlComment")}`,
    `orbit_secret: ${c("orbitProp")}`,
    "---",
    `> [!success|orbit-review-10000000-0000-4000-8000-000000000000] Agent 撰写 · ${c("reviewHook")} 已审阅通过`,
    `> [!danger] Agent 撰写 · 待 ${c("reviewPlain")} 审阅`,
    `# Public Heading %%${c("headingComment")}%% ^${c("headingId")}`,
    `Inline %%${c("inlinePct")}%% and <!-- ${c("inlineHtml")} --> and <!-- orbit-id:${c("orbitId")} -->.`,
    "%%",
    c("blockPct"),
    "```js",
    c("codeInsidePct"),
    "```",
    "%%",
    `<!-- ${c("blockHtml")}`,
    "",
    `${c("blockHtmlLine2")} -->`,
    `<!-- orbit-task:{"secret":"${c("orbitTask")}"} -->`,
    `- [ ] Public task ^orbit-0f8fad5b-d9cb-469f-a165-70867728950e`,
    `Link [public](${c("mdLinkPath")}.md "${c("mdLinkTitle")}") and [[folder/${c("wikiTarget")}#${c("wikiHead")}|public]].`,
    `Image ![${c("mdImgAlt")}](${c("mdImgPath")}.png) and ![[${c("wikiImg")}.png|${c("wikiImgAlt")}]] and ![[${c("wikiEmbed")}]].`,
    `Local [public](obsidian://open?vault=${c("obsLink")}) [public](file:///${c("fileLink")}) [public](app://${c("appLink")}) [public](vscode://${c("vscodeLink")}) [public](cursor://${c("cursorLink")}) [public](C:/${c("winLink")}).`,
    `Bare obsidian://${c("obsBare")} file:///${c("fileBare")} app://${c("appBare")} vscode://${c("vscodeBare")} <obsidian://${c("obsAuto")}>.`,
    `Ref [public][${c("refLabel")}] and ![alt][${c("refImgLabel")}].`,
    "",
    `[${canaries.at(-2)}]: ${c("refDefPath")}.md`,
    `[${canaries.at(-2)}]: ${c("refImgPath")}.png`,
    "",
    `<a href="${c("htmlHref")}.md">public</a> <a href="&#111;bsidian://${c("htmlEntity")}">public</a> <a xlink:href="${c("svgLink")}.md">public</a>`,
    `<img src="${c("htmlImgSrc")}.png" alt="${c("htmlImgAlt")}">`,
    `<img srcset="https://example.org/ok.png 1x, ${c("htmlSrcset")}.png 2x">`,
    `<video poster="${c("htmlPoster")}.jpg" src="${c("htmlVideo")}.mp4"></video>`,
    `<object data="${c("htmlData")}.pdf"></object>`,
    `<svg><image href="${c("svgHref")}.png"/><use href="${c("svgUse")}.svg#i"/></svg>`,
    "",
    `| [[${c("tableWiki")}\\|cell]] | %%${c("tablePct")}%% | <img src="${c("tableImg")}.png"> |`,
    "| --- | --- | --- |",
    "| a | b | c |",
    "",
    `> Quoted %%${c("quotePct")}%% and [[${c("quoteWiki")}|q]] ^${c("quoteId")}`,
    "",
    `- List item %%${c("listPct")}%% [[${c("listWiki")}|li]] ^${c("listId")}`,
    "",
    `Footnote [^fn] and ^[inline %%${c("inlineFnPct")}%% [[${c("inlineFnWiki")}|f]]].`,
    "",
    `[^fn]: Def %%${c("fnDefPct")}%% [[${c("fnDefWiki")}|fd]] ^${c("fnDefId")}`,
    "",
    `\`\`\`base\n${c("queryBase")}\n\`\`\``,
    `\`\`\`dataview\n${c("queryDv")}\n\`\`\``,
    `\`\`\`tasks\n${c("queryTasks")}\n\`\`\``,
    `\`\`\`query\n${c("queryQ")}\n\`\`\``,
    `\`\`\`orbit-folders\n${c("liveBlock")}\n\`\`\``,
    "![[EmbeddedNote]]",
    `%% ${c("unclosedPct")}`,
    c("afterUnclosedPct"),
  ].join("\n");

  const embeddedCanary = c("embeddedSecret");
  const res = outgo(doc, {
    embed: of => of.note === "EmbeddedNote"
      ? `---\npriv: ${embeddedCanary}\n---\nSafe embedded %%${embeddedCanary}%%`
      : null,
  });
  assertValid(res, "canary matrix");
  for (const canary of canaries) {
    ok(!res.text.includes(canary), `leaked canary ${canary} in outgoing text`);
  }
  ok(res.text.includes("Public Heading"));
  ok(res.text.includes("Safe embedded"));
});

test("slash-separated and adjacent HTML attributes are parsed and their entity-encoded URLs are cleaned", { tags: ["export.redact"] }, () => {
  const res = assertIdempotent([
    '<img/src="Port/Guide.md">',
    '<a id="1"href="Port/Guide.md">x</a>',
    '<img/src="file&#58;///Users/me/Work">',
    '<img/src="file&#x3a;///Users/me/Work">',
    '<div data="Private/a.png" href="Private/b.md">keep</div>',
  ].join("\n"), undefined, "compact html attributes");
  ok(!/Port|Guide|Users|file:|Private|a\.png|b\.md/.test(res.text), res.text);
  ok(res.text.includes("x"));
  ok(res.text.includes("<div>keep</div>"));
});

test("autolinks are never parsed as HTML tags and local app URLs are cleaned", { tags: ["export.redact"] }, () => {
  const res = assertIdempotent([
    "<file:///Users/me/Work>",
    "<app://open?x=1>",
    "<vscode://file/Users/me/a.md>",
    "<vscode-insiders://file/Users/me/a.md>",
    "<cursor://open>",
    "<zotero://select/items/A1>",
  ].join("\n"), undefined, "autolinks");
  ok(res.cuts.length >= 6, JSON.stringify(res.cuts));
  ok(!/file:|Users|app:|vscode:|cursor:|zotero:/.test(res.text), res.text);
});

test("unclosed HTML code and pre tags do not shield following local addresses", { tags: ["export.redact"] }, () => {
  for (const raw of ["<code> file:///Users/me/Work", "<pre> file:///Users/me/Work"]) {
    const res = assertIdempotent(raw, undefined, "unclosed code tag");
    ok(!/file:|Users/.test(res.text), res.text);
    ok(res.text.startsWith("<code>") || res.text.startsWith("<pre>"), res.text);
  }
});

test("adversarial HTML attributes, script/style bodies, link titles, UNC paths, quoted comments, and embed splices never leak", { tags: ["export.redact"] }, () => {
  const htmlAttrs = assertIdempotent([
    '<input type="image" src="Private/secret.png">',
    '<frame src="file:///Users/me/secret.html">',
    '<div data="obsidian://open?vault=Secret">hi</div>',
    '<a href="https://example.com" poster="Private/secret.png" data="file:///secret">hi</a>',
    '<style>body{background:url(file:///Users/me/secret.png)} /* %%secret2%% */</style>',
    '<script>const x = "obsidian://open?vault=Secret";</script>',
  ].join("\n"), undefined, "adversarial html");
  ok(!/Private|secret|Secret|obsidian:|file:/.test(htmlAttrs.text), htmlAttrs.text);
  ok(htmlAttrs.text.includes("<div>hi</div>"));
  ok(htmlAttrs.text.includes('<a href="https://example.com">hi</a>'));

  const uncAndTitle = assertIdempotent('See \\\\server\\share\\secret.txt and [ok](https://example.com "obsidian://open?vault=Secret").', undefined, "unc and link title");
  ok(!/server|secret|Secret|obsidian:/.test(uncAndTitle.text), uncAndTitle.text);
  ok(uncAndTitle.text.includes("https://example.com"));

  const sameAnchor = assertIdempotent("[go][#intro]\n\n[#intro]: #intro", { link: r => r.heading === "intro" ? "#custom-intro" : null }, "linkdef same anchor");
  strictEqual(sameAnchor.text, "[go][#intro]\n\n[#intro]: #custom-intro");

  const htmlPct = assertIdempotent("<div>%% secret 1</div>\n\nmiddle secret 2\n\n<div>secret 3 %%</div>\n\nPublic", undefined, "html pct across blocks");
  ok(!htmlPct.text.includes("secret") && htmlPct.text.includes("Public"), htmlPct.text);

  const quoteUnclosedPct = assertIdempotent("> Public\n> %% secret\n\nMore secret", undefined, "unclosed pct in quote");
  ok(!quoteUnclosedPct.text.includes("secret") && quoteUnclosedPct.text.includes("Public"), quoteUnclosedPct.text);

  const quotedReview = assertIdempotent("> [!danger|orbit-review-10000000-0000-4000-8000-000000000000] Agent 撰写 · 待 bob 审阅\n> Review detail for bob\n\nPublic body", undefined, "review callout quoted body");
  ok(!quotedReview.text.includes("bob") && quotedReview.text.includes("Public body"), quotedReview.text);

  const labelEmbed = assertIdempotent("[see ![[Sub]]](Private/Secret.md)", { embed: () => "SUB_TEXT" }, "embed inside link label");
  ok(!labelEmbed.text.includes("Secret") && !labelEmbed.text.includes("SUB_TEXT"), labelEmbed.text);

  const emptySplice = assertIdempotent("%![[Empty]]%secret%%\nPublic", { embed: () => "" }, "empty embed splice");
  ok(!emptySplice.text.includes("secret"), emptySplice.text);

  const pctSplice = assertIdempotent("%![[Sub]]", { embed: () => "%secret" }, "nonempty embed pct splice");
  strictEqual(pctSplice.text, "");

  const htmlSplice = assertIdempotent("<!-![[Sub]]", { embed: () => "- secret" }, "nonempty embed html splice");
  strictEqual(htmlSplice.text, "");

  const embedResolved = outgo("![[Sub]]", { embed: () => "[[Other|go]]", link: r => r.note === "Other" ? "other.md" : null });
  assertValid(embedResolved, "embed resolved link");
  strictEqual(embedResolved.text, "[go](other.md)");
});

test("1 MB adversarial bracket and delimiter inputs finish in bounded time", { tags: ["export.redact"] }, () => {
  const inputs = [
    ["open-brackets", "[".repeat(1_000_000)],
    ["close-brackets", "]".repeat(1_000_000)],
    ["wiki-open", "[[".repeat(500_000)],
    ["parens", "(".repeat(1_000_000)],
    ["html-open", "<a ".repeat(300_000)],
    ["comments", "%%".repeat(250_000)],
    ["mentions", "@a ".repeat(200_000)],
  ] as const;
  for (const [name, raw] of inputs) {
    const t0 = performance.now();
    const res = outgo(raw);
    const ms = performance.now() - t0;
    assertValid(res, name);
    ok(ms < 5000, `${name} took ${Math.round(ms)}ms`);
  }
});

test("ordinary prose with a scheme word and no slash or query stays, real local URIs go", { tags: ["export.redact"] }, () => {
  const lines = [
    "Set cursor:pointer on the button.",
    "Label the field app:name in the form.",
    "Error in file:main.ts line 3.",
    "Bring the vscode:latest image",
    "Cite with zotero:key",
  ];
  const prose = assertIdempotent(lines.join("\n"), undefined, "prose with scheme words");
  strictEqual(prose.text, lines.join("\n"));
  strictEqual(prose.cuts.length, 0);
  const local = assertIdempotent([
    "file:///Users/me/Work",
    "file:Users/me/Work",
    "obsidian:open?vault=Elsewhere",
    "zotero:select/items/A1",
    "<file:main.ts>",
    "<vscode-insiders:open>",
  ].join("\n"), undefined, "local uris");
  ok(!/file:|Users|obsidian:|zotero:|vscode/i.test(local.text), local.text);
});

test("long text full of scheme words, angle brackets and dashes is scanned in linear time", { tags: ["export.redact"] }, () => {
  for (const text of ["cursor:pointer;".repeat(12000), "<a:".repeat(30000), "-a".repeat(40000) + ":"]) {
    const started = performance.now();
    const res = outgo(text);
    const elapsed = performance.now() - started;
    ok(res.text === text, "text changed");
    ok(elapsed < 2000, "scanning " + text.length + " characters took " + elapsed.toFixed(1) + " ms");
  }
});

test("Windows backslash paths and encoded local URIs behind a scheme word are removed", { tags: ["export.redact"] }, () => {
  const local = assertIdempotent([
    "file:C:\\Users\\ann",
    "file:\\\\Users\\ann",
    "file:Users\\me\\Work",
    "file:%2fUsers%2fme",
    "file:%5cUsers%5cme",
    "obsidian:open%3fvault=x",
    "obsidian:open&quest;vault=x",
    "vscode:file\\Users\\a",
    "file:&sol;Users&sol;ann",
    "file:&bsol;Users&bsol;ann",
    "file:Users%2fme%zz",
  ].join("\n"), undefined, "encoded local uris");
  ok(!/file:|obsidian:|vscode:|Users|Work|ann/.test(local.text), local.text);
  const prose = assertIdempotent("Scale app:name% to 50% and keep file:main.ts.", undefined, "prose with percent signs");
  strictEqual(prose.text, "Scale app:name% to 50% and keep file:main.ts.");
});

test("a resolved anchor destination or web label never hides leaks in its outer token", { tags: ["export.redact"] }, () => {
  const ways: Ways = {
    embed: ref => ref.note === "PartFile" ? "file:" : null,
    link: ref => ref.heading ? "#myheading" : null,
    inside: () => ways,
  };
  const res = outgo("[see ![[PartFile]]///Users/alice/secret.txt](#MyHeading)", ways);
  assertValid(res, "spliced local uri under heading link");
  ok(!/file:|Users|alice|secret/i.test(res.text), res.text);
  ok(res.text.includes("#myheading"), res.text);
  const wrap = outgo("[![[good-pic.png]] [<!-- -->[Private/Secret]]](https://example.com)", {
    along: ref => ref.target === "good-pic.png" ? "note.assets/good-pic.png" : null,
    link: () => null,
  });
  assertValid(wrap, "web link wrapping exported picture");
  ok(!/Private/.test(wrap.text), wrap.text);
  ok(wrap.text.includes("https://example.com"), wrap.text);
});

test("a settled primary link definition still claims its label so a duplicate private definition cannot break references", { tags: ["export.redact"] }, () => {
  const res = outgo("[see][pic]\n\n[pic]: good-pic.png\n%%x%%\n[pic]: Private/Secret.md", {
    along: ref => ref.target === "good-pic.png" ? "note.assets/good-pic.png" : null,
  });
  assertValid(res, "duplicate private definition");
  ok(res.text.includes("[see][pic]"), res.text);
  ok(!res.text.includes("Private/Secret"), res.text);
  ok(res.text.includes("[pic]: note.assets/good-pic.png"), res.text);
});
