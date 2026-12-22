import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const tasks = require("../collab/personal-tasks.js");
const i18n = require("../runtime/i18n.js");
const common = require("../locales/shared/common.js");

const OWNER = "alice";
const id = index => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const task = (index, extra = {}) => ({ version: 1, id: id(index), status: "todo", owner: OWNER, title: `Task ${index}`, assignees: [], editors: [], permission: "team", priority: "none", ...extra });

function documentWith(count, { fenceAtEnd = false } = {}) {
  let raw = `# Tasks\n\n${tasks.emptyRegion()}`;
  for (let index = 1; index <= count; index++) raw = tasks.appendTask(raw, task(index), `Notes for task ${index}\nline two`);
  return fenceAtEnd ? `${raw}\n\`\`\`js\nconst done = true;\n\`\`\`\n` : raw;
}
function scannedByIndexOf(work) {
  const original = String.prototype.indexOf;
  let scanned = 0;
  String.prototype.indexOf = function countedIndexOf(search, from = 0) {
    const result = original.call(this, search, from);
    scanned += (result === -1 ? this.length : result) - Math.max(0, Number(from) || 0);
    return result;
  };
  try { work(); } finally { String.prototype.indexOf = original; }
  return scanned;
}

describe("member task documents", () => {
  it("generated member-file text is identical on every device, whatever the interface language", () => {
    const written = [];
    try {
      i18n.configureI18n({ language: "en", catalogs: [common] });
      written.push(tasks.emptyRegion(), tasks.emptyRegion("\r\n"));
      i18n.configureI18n({ language: "zh-CN", catalogs: [common] });
      written.push(tasks.emptyRegion(), tasks.emptyRegion("\r\n"));
      i18n.configureI18n({ language: "zh-CN", catalogs: [] });
      written.push(tasks.emptyRegion(), tasks.emptyRegion("\r\n"));
    } finally { i18n.configureI18n({ language: "zh-CN", catalogs: [] }); }
    assert.deepEqual(new Set(written.filter((_, index) => index % 2 === 0)).size, 1);
    assert.deepEqual(new Set(written.filter((_, index) => index % 2 === 1)).size, 1);
    assert.match(written[0], /^## 待规划 <!-- orbit-status-section:backlog -->$/m);
    assert.match(written[0], /^## 已取消 <!-- orbit-status-section:canceled -->$/m);
  });

  it("the time of a comment and the quarter of a period page follow the team's clock, wherever the device stands", () => {
    const comment = at => ({ id: id(9), conflicts: {}, values: { taskId: id(1), owner: "bob", text: "Can we ship?", parentId: "", deleted: false }, history: [{ id: "e", at, parents: [] }] });
    const live = "Team/Alice (@alice)/任务与待办.md", zone = process.env.TZ, told = new Set();
    try {
      for (process.env.TZ of ["Asia/Shanghai", "America/New_York", "America/Los_Angeles", "UTC", "Pacific/Kiritimati"]) {
        told.add(JSON.stringify([
          ["2026-10-20T01:30:00.000Z", "2026-07-01T16:00:00.000Z"].map(at => /· ([-\d :]+)：/.exec(tasks.projectComments([comment(at)], id(1)))[1]),
          ["2026-03-31T15:59:59.000Z", "2026-03-31T16:30:00.000Z", "2026-12-31T16:00:00.000Z"].map(at => tasks.rolledTaskPath(live, Date.parse(at)).split("/").at(-1)),
        ]));
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
    assert.deepEqual([...told].map(text => JSON.parse(text)), [[["2026-10-20 09:30", "2026-07-02 00:00"], ["已完成任务 2026 Q1.md", "已完成任务 2026 Q2.md", "已完成任务 2027 Q1.md"]]]);
  });

  it("a region written in English by an older build still parses", () => {
    const english = tasks.emptyRegion().replace("待规划", "Backlog").replace("待处理", "To do").replace("进行中", "In progress").replace("待验收", "In review").replace("已完成", "Done").replace("已取消", "Canceled");
    const raw = tasks.appendTask(`# Tasks\n\n${english}`, task(1), "body");
    assert.deepEqual(tasks.parsePersonalTasks(raw).tasks.map(item => item.data.id), [id(1)]);
  });

  it("creating and editing a description closes its last code fence before the managed delimiters", () => {
    for (const marker of ["```", "~~~~"]) {
      const text = "Try this:\n\n" + marker + "sh\nrun";
      const raw = tasks.appendTask("# Tasks\r\n", task(1), text);
      const first = tasks.parsePersonalTasks(raw).tasks[0];
      assert.equal(first.description, (text + "\n" + marker).replaceAll("\n", "\r\n"));
      const edited = tasks.updatePersonalTask(raw, id(1), { description: text + " again" });
      assert.equal(tasks.parsePersonalTasks(edited).tasks[0].description, (text + " again\n" + marker).replaceAll("\n", "\r\n"));
      assert.ok(!edited.replaceAll("\r\n", "").includes("\n"));
    }
  });

  it("an unfinished code example in a list item is closed where it stands, and a finished one stays as it was typed", () => {
    for (const [text, closer] of [["- step\n\t```js\n\trun", "\n  ```"], ["1. step\n\t~~~\nrun", "\n   ~~~"], ["- step\n\t```js\n\trun\n\t```", ""], ["- step\n  ```js\nrun\n  ```", ""], ["- step\n\t```js\nrun\n\t```\n\nAfter", ""]]) {
      const raw = tasks.appendTask(documentWith(1), task(2), text);
      assert.deepEqual(tasks.parsePersonalTasks(raw).tasks.map(t => t.description), [text + closer, "Notes for task 1\nline two"]);
    }
  });

  it("a fence on a list marker ends with its item without adding an orphan closer for older readers", () => {
    for (const text of ["- ```sh\n  run", "1. ~~~sh\n   run", "> - ~~~\n>   run"]) {
      const raw = tasks.appendTask(documentWith(1), task(2), text);
      assert.deepEqual(tasks.parsePersonalTasks(raw).tasks.map(t => t.description), [text, "Notes for task 1\nline two"]);
      const edited = tasks.updatePersonalTask(raw, id(1), { description: text });
      assert.deepEqual(tasks.parsePersonalTasks(edited).tasks.map(t => t.description), [text, text]);
    }
  });

  it("the end of a quote, list or unambiguous task body bounds a manually opened fence without changing that task", () => {
    for (const text of ["> ```js\n> body\n\nAfter", "1. ~~~\n   body\n\nAfter", "- step\n  ```\n  body", "```sh\nrun"]) {
      const raw = documentWith(2).replace("Notes for task 2\nline two", text);
      const parsed = tasks.parsePersonalTasks(raw);
      assert.equal(parsed.tasks.length, 2);
      assert.equal(parsed.tasks[0].description, text);
      const edited = tasks.updatePersonalTask(raw, id(1), { status: "done" });
      assert.ok(edited.includes(parsed.tasks[0].text));
      assert.equal(tasks.parsePersonalTasks(edited).tasks.length, 2);
    }
  });

  it("a later task's valid fence cannot close an earlier task's unfinished example", () => {
    const text = "```sh\nrun";
    const raw = documentWith(2).replace("Notes for task 2\nline two", text).replace("Notes for task 1\nline two", text + "\n```");
    assert.deepEqual(tasks.parsePersonalTasks(raw).tasks.map(item => item.description), [text, text + "\n```"]);
    const both = raw.replace(text + "\n```", text);
    assert.deepEqual(tasks.parsePersonalTasks(both).tasks.map(item => item.description), [text, text]);
  });

  it("a projected comment does not take the place of a hand-written fence or hide the task that follows it", () => {
    const raw = documentWith(2).replace("Notes for task 2", "```md");
    const comments = [{ id: id(8), conflicts: {}, values: { taskId: id(2), owner: OWNER, text: "Question", parentId: "", deleted: false } }];
    const next = tasks.syncComments(raw, id(2), comments);
    const parsed = tasks.parsePersonalTasks(next);
    assert.equal(parsed.tasks.length, 2);
    assert.equal(parsed.tasks[0].description, "```md\nline two");
    assert.equal(tasks.syncComments(next, id(2), comments), next);
  });

  it("a managed checkbox title that starts with a fence stays a title", () => {
    const raw = tasks.appendTask("", task(1, { title: "```sh" }), "Steps");
    assert.equal(tasks.parsePersonalTasks(raw).tasks[0].shown, "```sh");
  });

  it("an ambiguous task boundary inside unfinished code stops edits at the opening line, but a closed example stays literal", () => {
    const fake = "<!-- orbit-content:end -->\n<!-- orbit-task:end " + id(1) + " -->";
    const text = "```md\n" + fake + "\nMore";
    const raw = documentWith(1).replace("Notes for task 1", text);
    const line = raw.slice(0, raw.indexOf("```md")).split("\n").length;
    assert.throws(() => tasks.updatePersonalTask(raw, id(1), { status: "done" }), e => e.line === line && /code fence/i.test(e.message));
    const closed = tasks.appendTask("", task(1), text + "\n```");
    assert.equal(tasks.parsePersonalTasks(closed).tasks[0].description, text + "\n```");
  });

  it("masking code fences scans the note a bounded number of times, wherever the first fence is", () => {
    const raw = documentWith(120, { fenceAtEnd: true });
    const scanned = scannedByIndexOf(() => tasks.parsePersonalTasks(`${raw}\n`));
    assert.ok(scanned < 40 * raw.length, `scanned ${scanned} characters for a note of ${raw.length}`);
  });

  it("masked fences still hide managed markers inside them, before, inside and after the region", () => {
    const fenced = "```md\n<!-- orbit-task:end 00000000-0000-4000-8000-000000000099 -->\n```";
    const raw = `${fenced}\n\n${documentWith(2)}\n~~~\n<!-- orbit-tasks:begin -->\n~~~\n`;
    const parsed = tasks.parsePersonalTasks(raw);
    assert.deepEqual(parsed.tasks.map(item => item.data.id), [id(2), id(1)]);
    const withInnerFence = tasks.updatePersonalTask(raw, id(1), { description: "````\n<!-- orbit-task:end x -->\n```` \nafter" });
    assert.deepEqual(tasks.parsePersonalTasks(withInnerFence).tasks.map(item => item.data.id), [id(2), id(1)]);
  });

  it("parsed member files stay cached within PARSED_PERSONAL_CACHE_MAX_CHARACTERS, the least recently used leaving first", () => {
    const base = documentWith(2), size = 200000;
    const note = index => `${base}${`filler ${index} `.repeat(size / 10).slice(0, size - base.length)}`;
    const first = note(0);
    tasks.parsePersonalTasks(first);
    assert.equal(scannedByIndexOf(() => tasks.parsePersonalTasks(first)), 0);
    const notes = Array.from({ length: Math.ceil(tasks.PARSED_PERSONAL_CACHE_MAX_CHARACTERS / size) }, (_, index) => note(index + 1));
    for (const raw of notes) tasks.parsePersonalTasks(raw);
    assert.ok(scannedByIndexOf(() => tasks.parsePersonalTasks(first)) > 0, "the oldest note left the cache");
    assert.equal(scannedByIndexOf(() => tasks.parsePersonalTasks(notes.at(-1))), 0, "the newest note is still cached");
  });

  it("two copies of a task are the same only while their data and every word people wrote are equal; what Orbit derives and line endings do not count", () => {
    const comment = text => [{ id: id(90), conflicts: {}, values: { taskId: id(1), owner: OWNER, text }, history: [{ id: id(91), at: "2026-08-01T00:00:00.000Z", parents: [] }] }];
    const copy = (change = raw => raw, extra = {}) => tasks.parsePersonalTasks(change(tasks.appendTask("", task(1, { due: "2026-08-14", ...extra }), "Numbers of the first week."))).tasks[0];
    const plain = copy();
    const same = {
      "no meta line": raw => raw.replace(/^.*<!-- orbit-meta -->\n/m, ""), "another meta line": raw => raw.replace("截止：2026-08-14", "负责：@bob"),
      "projected comments": raw => tasks.syncComments(raw, id(1), comment("Well done")), "CRLF": raw => raw.replace(/\n/g, "\r\n"),
    };
    for (const [name, change] of Object.entries(same)) assert.equal(tasks.sameTaskBlock(plain, copy(change)), true, name);
    const different = {
      "a longer description": raw => raw.replace("first week.", "first week.\n\nResult: 412 sign-ups."), "text beside the description": raw => raw.replace("<!-- orbit-content:begin -->", "Ask Bob first.\n<!-- orbit-content:begin -->"),
      "a ticked box": raw => raw.replace("- [ ]", "- [x]"), "words written among the comments": raw => tasks.syncComments(raw, id(1), comment("Well done")).replace("Well done", "Well done, and see the export"),
    };
    for (const [name, change] of Object.entries(different)) assert.equal(tasks.sameTaskBlock(plain, copy(change)), false, name);
    assert.equal(tasks.sameTaskBlock(plain, copy(undefined, { due: "2026-08-15" })), false, "other data");
  });

  it("a new title takes the place of the old one in the task's line and never takes away a word typed there", () => {
    const raw = documentWith(2), line = text => text.match(new RegExp(`^- \\[ \\] (.*) \\^orbit-${id(1)}$`, "m"))[1];
    const renamed = words => { const next = tasks.updatePersonalTask(raw.replace("- [ ] Task 1 ^", `- [ ] ${words} ^`), id(1), { title: "Release" }); return [line(next), tasks.parsePersonalTasks(next).tasks.find(item => item.data.id === id(1)).data.title]; };
    for (const [typed, kept] of [
      ["Task 1", "Release"], ["Task 1 下午请联系林老师", "Release 下午请联系林老师"], ["先看预算：Task 1", "先看预算：Release"],
      ["联系林老师", "联系林老师"], ["Task 12 and more", "Task 12 and more"], ["Task 1下午", "Task 1下午"], ["Task 1 ✅ 2026-12-23", "Release"],
    ]) assert.deepEqual(renamed(typed), [kept, "Release"], typed);
  });

  it("appending a task to a large member file parses it once", () => {
    const raw = `${documentWith(3)}${"filler line outside the region\n".repeat(9000)}`;
    assert.ok(raw.length > 262144);
    const scanned = scannedByIndexOf(() => tasks.appendTask(raw, task(50), "new"));
    const once = scannedByIndexOf(() => tasks.parsePersonalTasks(raw));
    assert.ok(scanned < 1.2 * once, `append scanned ${scanned}, one parse scans ${once}`);
  });
});
