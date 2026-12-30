import assert from "node:assert/strict";
import { projects } from "../../../src/contracts/project.ts";
import { tasks } from "../../../src/contracts/task.ts";
import type { RecordProof } from "../../../src/contracts/identity.ts";
import { test } from "node:test";
import type { Answer, Found, Place, ItemSource } from "../../../src/contracts/search.ts";
import { fileKinds } from "../../../src/contracts/search.ts";
import { chips, filters } from "../../../src/modules/search/page/chips.ts";
import type { Screen } from "../../../src/kernel/index.ts";
import { hasTerms, keys, start, title } from "../../../src/modules/search/page/field.ts";
import { findRows, finds, tablesOf, openAt, type Row } from "../../../src/modules/search/page/finds.ts";
import { coverage, foot, meaningLabel, meaningNote, nothing } from "../../../src/modules/search/page/foot.ts";
import { chooseKind } from "./picker.ts";
import { h, mount, Page, state, type Entries, type Words } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";

const first: Place = { at: "/one", under: ["Quay"], in: "text", excerpt: "At the harbour", marks: [{ from: 7, to: 14 }] };
const second: Place = { ...first, at: "/two", excerpt: "旧港口", marks: [{ from: 1, to: 3 }] };
const note: Found = {
  kind: "note", file: "Port.md", item: null, where: null, title: "Port", state: null,
  version: "seen", changed: null, matches: 2, places: [first, second], reached: null,
};
const empty: Answer = {
  found: [], all: { found: 0, matches: 0 }, complete: false, next: null, looked: { notes: 38, of: 200 },
  left: [{ count: 2, what: "PDF", why: "names-only" }, { count: null, what: null, why: "private" }],
};

test("a tab reopens with its own question and scroll, but an explicit search starts at the top", { tags: ["search.filters"] }, () => {
  const look = { ask: { words: "港口", path: "港湾", changed: { ref: "last-days", days: 7 } }, top: 138 };
  assert.deepEqual(start({}, look), look);
  assert.deepEqual(start({ words: "bay", with: "orbit" }, look), { ask: { words: "bay" }, top: 0 });
  assert.deepEqual(start({}, { ask: { words: 12 }, top: -80 }), { ask: { words: "" }, top: 0 });
  assert.equal(hasTerms({ words: "  ", order: "name", reverse: true, matchCase: true }), false);
  assert.equal(hasTerms({ words: "", path: "Voyages" }), true);
});

test("taking off a filter keeps the other conditions and the words, including dynamic kinds and relative dates", { tags: ["search.filters"] }, () => {
  const ask = { words: "port", kinds: ["task", "note"], path: "Notes", changed: { ref: "last-days", days: 7 }, matchCase: true, order: "name", reverse: true } as const;
  const active = chips(ask, { task: ["任务", "Tasks"] });
  assert.deepEqual(active[0]?.label, ["任务", "Tasks"]);
  assert.deepEqual(active[0]?.without, { ...ask, kinds: ["note"] });
  assert.deepEqual(active.find(one => one.label[1].includes("7"))?.without, { words: "port", kinds: ["task", "note"], path: "Notes", matchCase: true, order: "name", reverse: true });
  assert.deepEqual(chips({ words: "", kinds: ["note"] }, {})[0]?.without, { words: "" });
});

test("a find keeps its identity when results move and a second passage opens at its own mark", { tags: ["search.find"] }, () => {
  const more = { ...note, title: "A".repeat(300), file: "Elsewhere/Port.md" };
  const before = findRows([note]);
  const after = findRows([more, { ...note, state: { en: "Done", zh: "已完成" } }]);
  assert.equal(after.length, 4);
  assert.equal(new Set(after.map(row => row.id)).size, 4);
  assert.equal(after[3]!.id, before[1]!.id);
  assert.equal(after[3]!.parent, before[0]!.id);
  assert.deepEqual(openAt(after[3]!, true), { file: "Port.md", at: "/two", version: "seen", mark: "港口", beside: "tab" });
  assert.deepEqual(openAt(before[0]!, false), { file: "Port.md", at: "/one", version: "seen", mark: "harbour", beside: "here" });
  const byName = findRows([{ ...note, places: [], version: null }])[0]!;
  assert.deepEqual(openAt(byName, false), { file: "Port.md", beside: "here" });
});

const footButtons = (answer: Answer, status?: Parameters<typeof foot>[3]) =>
  (foot(answer, () => {}, undefined, status ?? { form: "computer", meaning: undefined }) as unknown as { props: { children: readonly ({ props: { label: Words; onPress: unknown } } | null)[] } }).props.children.filter(one => one);
const footLabel = (answer: Answer): Words => footButtons(answer)[0]!.props.label;

test("a complete search with only the private item-scope notice does not claim things were left out", { tags: ["search.left-out"] }, () => {
  const scopeOnly: Answer = { ...empty, complete: true, left: [{ count: null, what: null, why: "private" }] };
  assert.deepEqual(footLabel(scopeOnly), ["38/200 篇笔记", "38/200 notes"]);
  assert.deepEqual(footLabel({ ...scopeOnly, left: [] }), ["38/200 篇笔记", "38/200 notes"]);
  for (const words of coverage(scopeOnly)) {
    assert.doesNotMatch(words, /部分未查|some skipped/);
  }
});

test("the popover names private items rather than private notes", { tags: ["search.left-out"] }, () => {
  const scopeOnly: Answer = { ...empty, complete: true, left: [{ count: null, what: null, why: "private" }] };
  const [zh, en] = coverage(scopeOnly);
  assert.ok(zh.includes("没有查找私密条目（任务、评论、项目和决策）"), zh);
  assert.ok(!zh.includes("没有查找私密内容"), zh);
  assert.ok(en.includes("Private items (tasks, comments, projects and decisions) were not searched"), en);
  assert.ok(!en.includes("Private things were not looked through"), en);
});

test("counts without a what name their noun in both languages, and real omissions are still said", { tags: ["search.left-out"] }, () => {
  const cases = [
    { why: "names-only", zhNoun: "个附件", enOne: "attachment", enMany: "attachments" },
    { why: "inside-on-computer", zhNoun: "个附件", enOne: "attachment", enMany: "attachments" },
    { why: "unread", zhNoun: "篇笔记", enOne: "note", enMany: "notes" },
    { why: "meaning-partly", zhNoun: "篇笔记", enOne: "note", enMany: "notes" },
  ] as const;
  for (const { why, zhNoun, enOne, enMany } of cases) {
    const two = coverage({ ...empty, complete: true, left: [{ count: 2, what: null, why }] });
    assert.ok(two[0].includes(`2 ${zhNoun}：`), two[0]);
    assert.ok(two[1].includes(`2 ${enMany}: `), two[1]);
    const one = coverage({ ...empty, complete: true, left: [{ count: 1, what: null, why }] });
    assert.ok(one[0].includes(`1 ${zhNoun}：`), one[0]);
    assert.ok(one[1].includes(`1 ${enOne}: `), one[1]);
    assert.ok(!one[1].includes(`1 ${enMany}:`), one[1]);
  }

  const files = coverage({ ...empty, left: [{ count: 1, what: "picture", why: "no-text" }, { count: 2, what: "psd", why: "names-only" }] });
  assert.match(files[0], /1 张图片：没有找到可搜索的文字.*2 个 PSD 文件：只查了名称/);
  assert.match(files[1], /1 picture: No searchable text found.*2 PSD files: Searched filenames only/);
  const withPrivate = (left: Answer["left"]): Answer => ({ ...empty, complete: true, left: [{ count: null, what: null, why: "private" }, ...left] });
  assert.deepEqual(footLabel(withPrivate([{ count: 2, what: "PDF", why: "names-only" }])), ["38/200 篇笔记，部分未查", "38/200 notes, some skipped"]);
  assert.deepEqual(footLabel(withPrivate([{ count: 2, what: null, why: "unread" }])), ["38/200 篇笔记，部分未查", "38/200 notes, some skipped"]);
});

test("no empty verdict while looking, and no hidden count is guessed in either language", { tags: ["search.left-out"] }, () => {  assert.match(nothing(empty)[1], /yet/i);
  assert.doesNotMatch(nothing({ ...empty, complete: true })[1], /yet/i);
  for (const words of coverage(empty)) {
    assert.match(words, /38.*200/);
    assert.match(words, /2.*PDF/);
    assert.match(words, /private|私密|私有|私人/i);
    assert.doesNotMatch(words, /null|undefined/);
  }
});
const kinds = { task: { name: ["任务", "Task"] as Words, icon: "circle-check" } };
const drawn = (rows: readonly Row[]) => (finds(rows, () => {}, kinds) as unknown as { props: Entries<Row> }).props;
const signOf = (row: Row) => (drawn([row]).sign!(row) as unknown as { props: { icon: string } }).props.icon;

test("every kind has its own sign, the breadcrumb joins with a chevron, and the fact at the right says kind, page and meaning", { tags: ["search.find"] }, () => {
  const pdf = { ...note, kind: "file", file: "Docs/Plan.pdf", title: "Plan", where: "Docs", places: [{ ...first, at: "page=3" }] };
  const task: Found = { ...note, kind: "task", item: "task:1", file: null, title: "Check", matches: 0, places: [] };
  const canvas = { ...note, kind: "file", file: "Map.canvas", places: [] };
  const rows = findRows([{ ...note, where: "项目" }, pdf, task, canvas]), whole = rows.filter(row => row.parent === null);
  const list = drawn(rows);
  assert.deepEqual(list.belongs!(rows[0]!, false), ["项目 › Quay", "项目 › Quay"]);
  assert.deepEqual(whole.map(signOf), ["file-text", "paperclip", "circle-check", "layout-dashboard"]);
  assert.deepEqual(whole.map(row => list.facts[0]!.draw(row)), [
    null, ["第 3 页", "Page 3"], ["按意思匹配", "By meaning"], null,
  ], "what the sign before the name says isn't said a second time");
  assert.equal(list.facts[0]!.end, true);
});

test("each additional passage keeps the note name for readers, not a repeated heading, sign or Markdown", { tags: ["search.excerpts"] }, t => {
  const env = domHost(), doc = env.win.document, root = doc.createElement("div");
  doc.body.append(root);
  const places = [
    { ...first, excerpt: "## At the harbour", marks: [{ from: 10, to: 17 }] },
    { ...second, excerpt: "- [ ] 旧港口\n## 清晨\n- 2 厘米", marks: [{ from: 7, to: 9 }, { from: 18, to: 22 }] },
  ];
  const rows = findRows([{ ...note, places }]);
  const mounted = mount(env.host, root, () => finds(rows, () => {}, kinds));
  t.after(() => { mounted.end(); env.dispose(); });
  env.flushFrames();
  const passages = [...root.querySelectorAll(".orbit-search-excerpt")];
  const child = root.querySelector('.orbit-list-line[aria-level="2"]')!;
  assert.equal(child.querySelector(".orbit-stem-sign > *") === null, true);
  assert.equal(child.querySelector(".orbit-list-words [data-unseen]")?.textContent?.trim(), "Port");
  assert.equal(child.querySelector(".orbit-list-belongs") === null, true);
  assert.deepEqual(passages.map(one => one.closest(".orbit-list-more") !== null), [true, true], "passages share the full-width preview, not the title column reserved for actions");
  assert.deepEqual(passages.map(one => one.textContent), ["At the harbour", "旧港口\n清晨\n2 厘米"]);
  assert.deepEqual(passages.flatMap(one => [...one.querySelectorAll("mark")].map(mark => mark.textContent)), ["harbour", "港口", "2 厘米"]);
  assert.equal(openAt(rows[1]!, false).mark, "港口");
});

test("filter is a quiet tool that counts what is active, and what is active can be taken off as a chip", { tags: ["search.filters"] }, () => {
  const ask = { words: "port", kinds: ["task", "note"], path: "Notes" } as const;
  const active = filters(ask, { task: ["任务", "Task"] }, () => {});
  assert.equal(active.tool.id, "search.filter");
  assert.equal(active.tool.icon, "list-filter");
  assert.deepEqual(active.tool.label, ["筛选和排序", "Filter and sort"]);
  assert.equal(active.tool.count, 3);
  assert.deepEqual((active.counts as unknown as { props: { label: Words } }[]).map(one => one.props.label), [["任务", "Task"], ["笔记", "Notes"], ["在 Notes 中", "In Notes"]]);
  const none = filters({ words: "" }, {}, () => {});
  assert.equal(none.tool.count, undefined);
  assert.deepEqual(none.counts, []);
});

test("the kind picker offers every kind of file in the order of the contract, the item kinds beside them, and each of the five can be chosen", { tags: ["search.filters"] }, async () => {
  const { offered, errors } = await chooseKind({ words: "lantern" }, undefined, { task: ["任务", "Task"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(offered, ["Files", ...Object.keys(fileKinds), "Items", "task"]);
  for (const kind of Object.keys(fileKinds)) {
    const chosen = await chooseKind({ words: "lantern" }, kind);
    assert.deepEqual(chosen.question, { words: "lantern", kinds: [kind] });
  }
});

test("attachment coverage distinguishes local OCR, document text and names without changing the query", { tags: ["search.files"] }, async t => {
  const env = domHost(), doc = env.win.document;
  t.after(env.dispose);
  const words = state("港口");
  for (const [platform, answer] of [["mac", empty], ["windows", null], ["linux", null], ["phone", null]] as const) {
    const root = doc.createElement("div");
    doc.body.append(root);
    const mounted = mount(env.host, root, () => h(Page, {
      title, find: { label: title, value: words, stays: true },
      foot: foot(answer, () => {}, undefined, { form: platform === "phone" ? "phone" : "computer", platform, meaning: null }),
    }));
    env.flushFrames();
    const details = root.querySelector<HTMLElement>(".orbit-foot-line .orbit-button");
    assert.ok(details, "the coverage button is available on " + platform);
    details.click();
    await new Promise(setImmediate);
    env.flushFrames();
    const text = doc.querySelector(".orbit-popover")?.textContent ?? "";
    assert.match(text, /DOCX/);
    assert.match(text, platform === "phone" ? /20 MB/ : /50 MB/);
    if (platform === "mac" || platform === "windows") {
      assert.match(text, /BMP/);
      assert.match(text, /40/);
      assert.match(text, /can’t match visually similar images/);
    } else {
      assert.doesNotMatch(text, /BMP/);
      assert.match(text, /name/i);
    }
    if (platform === "phone") {
      assert.match(text, /attachment names only/);
      assert.match(text, /ask an agent for excerpts.*embedded text/);
    }
    assert.equal(root.querySelector<HTMLInputElement>(".orbit-page-find input")!.value, "港口");
    mounted.end();
    root.remove();
  }
  assert.deepEqual(env.errors, []);
});

test("the one-line search summary names the notes and the method without repeating the setup offer", { tags: ["search.meaning"] }, () => {
  const result = { ...empty, complete: true, left: [], looked: { notes: 7, of: 7 } };
  for (const form of ["phone", "computer"] as const) {
    assert.deepEqual(footButtons(result, { form, meaning: null })[0]!.props.label, ["7 篇笔记，仅按字词", "7 notes, by words only"]);
  }
  const wordsOnly: Answer = { ...result, left: [{ why: "meaning-off", what: null, count: null }] };
  assert.deepEqual(footButtons(wordsOnly, { form: "computer", meaning: null })[0]!.props.label, ["7 篇笔记，仅按字词", "7 notes, by words only"]);
  assert.deepEqual(footLabel({ ...result, looked: { notes: 1, of: 1 } }), ["1 篇笔记", "1 note"]);
});

test("the foot line says in one button how the search was made and what it covered", { tags: ["search.meaning"] }, () => {
  const ready = { model: "EmbeddingGemma 2", here: true, ready: 40, all: 40, waits: null };
  assert.deepEqual(meaningLabel("phone", ready), ["仅按字词", "by words only"]);
  assert.deepEqual(meaningLabel("computer", null), ["仅按字词", "by words only"]);
  assert.deepEqual(meaningLabel("computer", ready), ["字词 + 语义 · 本机", "Words + meaning · Local"]);
  assert.deepEqual(meaningLabel("computer", { ...ready, here: false }), ["字词 + 语义 · 远程", "Words + meaning · Remote"]);
  assert.deepEqual(meaningLabel("computer", { ...ready, ready: 10 }), ["语义索引 25%", "Meaning 25%"]);
  assert.deepEqual(meaningLabel("computer", { ...ready, waits: { zh: "额度用完", en: "Out of quota" } }), ["仅字词 · 语义暂停", "Words only · meaning paused"]);
  assert.deepEqual(meaningNote({ ...ready, ready: 10 }), ["EmbeddingGemma 2：语义 10/40 篇", "EmbeddingGemma 2: meaning 10/40 notes"]);
  assert.deepEqual(meaningNote({ ...ready, waits: { zh: "额度用完", en: "Out of quota" } }), ["EmbeddingGemma 2：语义 40/40 篇 · 额度用完", "EmbeddingGemma 2: meaning 40/40 notes · Out of quota"]);
  const [covered, ...others] = footButtons(empty, { form: "computer", meaning: ready });
  assert.deepEqual(covered!.props.label, ["38/200 篇笔记，部分未查，字词 + 语义 · 本机", "38/200 notes, some skipped, Words + meaning · Local"]);
  assert.deepEqual(others, []);
  assert.deepEqual(footButtons(empty, undefined)[0]!.props.label, ["38/200 篇笔记，部分未查", "38/200 notes, some skipped"]);
});

test("Escape from the results list unfolds a folded search field and returns focus to it", { tags: ["search.find"] }, async t => {
  const env = domHost(), doc = env.win.document, root = doc.createElement("div");
  root.className = "orbit-search";
  doc.body.append(root);
  const words = state("港口");
  const mounted = mount(env.host, root, () => h(Page, {
    title,
    find: { label: title, value: words, stays: true },
  }, finds(findRows([note]), () => {}, kinds)));
  t.after(() => { mounted.end(); env.dispose(); });
  keys({ el: root } as unknown as Screen, env.life, () => {});
  env.flushFrames();

  const top = root.querySelector<HTMLElement>(".orbit-page-top")!;
  const input = root.querySelector<HTMLInputElement>(".orbit-page-find input")!;
  const row = root.querySelector<HTMLElement>(".orbit-list-line")!;
  top.dataset.fold = "1";
  top.removeAttribute("data-finding");
  row.focus();
  assert.equal(doc.activeElement, row);
  assert.equal(top.hasAttribute("data-finding"), false);

  const escape = new env.win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  row.dispatchEvent(escape);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(top.hasAttribute("data-finding"), true);
  assert.equal(doc.activeElement, input);

  input.blur();
  top.removeAttribute("data-finding");
  words.value = "灯塔";
  await new Promise(setImmediate);
  env.flushFrames();
  assert.equal(input.value, "灯塔");
});

test("work-90: a find that nobody signed carries the quiet sign once, of whatever kind, and none while its proof is loading", { tags: ["search.items"] }, () => {
  const found = (kind: string): Row => ({ id: kind, parent: null, found: { kind, item: `${kind}:one`, title: kind, matches: 1, places: [] } as unknown as Row["found"] });
  const none = { device: "phone", deviceName: null, signer: null, person: null };
  const marked = (row: Row, proof: RecordProof) =>
    JSON.stringify((finds([row], () => {}, kinds, () => proof) as unknown as { props: Entries<Row> }).props.after!(row) ?? null).includes('"proof"');
  for (const kind of ["project", "task", "decision", "comment"]) {
    assert.equal(marked(found(kind), { ...none, state: "unproven", why: "unsigned" }), true, kind);
    assert.equal(marked(found(kind), { ...none, state: "proven", person: "chenmo" }), false, kind);
    assert.equal(marked(found(kind), { ...none, state: "proven", why: "before-team", person: "chenmo" }), false, kind);
    assert.equal(marked(found(kind), { ...none, state: "unproven", why: "old" }), false, kind);
    assert.equal(marked(found(kind), { ...none, state: "unknown", why: "loading" }), false, kind);
    assert.equal(marked({ ...found(kind), id: "second", parent: kind }, { ...none, state: "unproven", why: "unsigned" }), false, "a further passage of the same find");
  }
});

test("work-90: a module that can't load takes only its own finds out of the check", { tags: ["search.items"] }, async () => {
  const source = (tables: ItemSource["tables"]): ItemSource => ({ tables, entries: () => [], watch: () => () => {} });
  const found = await tablesOf([
    { load: async () => source([projects]) }, { load: () => Promise.reject(new Error("broken")) }, { load: async () => source([projects, tasks]) },
  ]);
  assert.deepEqual(found.map(table => table.id), [projects.id, tasks.id]);
});
