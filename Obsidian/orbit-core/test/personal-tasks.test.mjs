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

  it("a region written in English by an older build still parses", () => {
    const english = tasks.emptyRegion().replace("待规划", "Backlog").replace("待处理", "To do").replace("进行中", "In progress").replace("待验收", "In review").replace("已完成", "Done").replace("已取消", "Canceled");
    const raw = tasks.appendTask(`# Tasks\n\n${english}`, task(1), "body");
    assert.deepEqual(tasks.parsePersonalTasks(raw).tasks.map(item => item.data.id), [id(1)]);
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

  it("appending a task to a large member file parses it once", () => {
    const raw = `${documentWith(3)}${"filler line outside the region\n".repeat(9000)}`;
    assert.ok(raw.length > 262144);
    const scanned = scannedByIndexOf(() => tasks.appendTask(raw, task(50), "new"));
    const once = scannedByIndexOf(() => tasks.parsePersonalTasks(raw));
    assert.ok(scanned < 1.2 * once, `append scanned ${scanned}, one parse scans ${once}`);
  });
});
