import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";
import { memoryApp, recordPlugin } from "./helpers/memory-vault.mjs";

const require = requireWithObsidian(import.meta.url);
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
require("../plugins/orbit-personal/src/plugin.js");

const NOTE = "Notes/day.md";

async function board(text, change = () => {}) {
  const app = memoryApp();
  app.put(NOTE, text);
  change(app);
  const service = new WorkspaceService(recordPlugin(app));
  await service.start();
  const titled = title => service.list().filter(record => record.values.title === title);
  const tick = (record, status = "done") => service.updateTask(record.id, { title: record.values.title, status }, { expectedHeads: record.heads });
  return { app, service, titled, tick, text: () => app.files.get(NOTE) };
}
const titles = service => service.list().map(record => record.values.title);

describe("the checkboxes that Board lists", () => {
  it("are those that Obsidian shows: none from code, formulas or hidden text", async () => {
    const hidden = ["````md", "```", "- [ ] In code", "```", "- [ ] Still in code", "````", "%%", "- [ ] Hidden", "%%", "<!--", "- [ ] Also hidden", "-->", "$$", "- [ ] Formula", "$$"];
    const { service } = await board(["---", "tags: a", "---", "- [ ] Shown", ...hidden, "- [x] After"].join("\n"));
    assert.deepEqual(titles(service), ["Shown", "After"]);
  });

  it("include those of a quote or a callout, and ticking one keeps its marks", async () => {
    const { titled, tick, text } = await board("> [!todo] Today\n> - [ ] Call\n> > - [ ] Deeper\n");
    await tick(titled("Call")[0]);
    await tick(titled("Deeper")[0]);
    assert.equal(text(), "> [!todo] Today\n> - [x] Call\n> > - [x] Deeper\n");
  });

  it("read a line of many quote marks without stalling", async () => {
    const { service } = await board(`${"> ".repeat(4000)}no checkbox [ ]\n- [ ] Next\n`);
    assert.deepEqual(titles(service), ["Next"]);
  });

  it("show a title without its block ID, which stays in the note when the title changes", async () => {
    const { service, titled, text } = await board("- [ ] Buy milk ^shop\n");
    await service.updateTask(titled("Buy milk")[0].id, { title: "Buy oat milk" });
    assert.equal(text(), "- [ ] Buy oat milk ^shop\n");
  });

  it("leave out the notes that Obsidian's own setting excludes and archived ones", async () => {
    const { service } = await board("- [ ] Here\n", app => {
      app.metadataCache.isUserIgnored = path => path.startsWith("Templates/");
      app.put("Templates/a.md", "- [ ] Template\n");
      app.put("归档/b.md", "- [ ] Archived\n");
    });
    assert.deepEqual(titles(service), ["Here"]);
  });
});

describe("ticking a checkbox on Board", () => {
  it("works for one longer than a title and cuts nothing; its text is changed in the note only", async () => {
    const long = "word ".repeat(100).trim(), { service, tick, text } = await board(`- [ ] ${long}\n`);
    const [record] = service.list();
    assert.equal((await tick(record)).values.status, "done");
    assert.equal(text(), `- [x] ${long}\n`);
    await assert.rejects(service.updateTask(service.list()[0].id, { title: "Short" }));
    assert.equal(text(), `- [x] ${long}\n`);
  });

  it("refuses a state that a checkbox does not have", async () => {
    const { service, text } = await board("- [ ] Ship\n");
    await assert.rejects(service.updateTask(service.list()[0].id, { status: "in-progress" }));
    assert.equal(text(), "- [ ] Ship\n");
  });

  it("changes only its line in a note that mixes line endings", async () => {
    const { titled, tick, text } = await board("Start\r\nKeep\n- [ ] Ship\n\nLast\n");
    await tick(titled("Ship")[0]);
    assert.equal(text(), "Start\r\nKeep\n- [x] Ship\n\nLast\n");
  });

  it("works in a note that begins with a byte order mark", async () => {
    const { titled, tick, text } = await board("\uFEFF- [ ] First\n- [ ] Second\n");
    await tick(titled("First")[0]);
    await tick(titled("Second")[0]);
    assert.equal(text(), "\uFEFF- [x] First\n- [x] Second\n");
  });

  it("finds the right one of two that read the same after lines moved, and refuses when one of them is gone", async () => {
    const { app, titled, tick, text } = await board("- [ ] Water\n- [ ] Water\n"), [, second] = titled("Water");
    app.put(NOTE, "New line\n- [ ] Water\n- [ ] Water\n");
    await tick(second);
    assert.equal(text(), "New line\n- [ ] Water\n- [x] Water\n");
    const [again] = titled("Water");
    app.put(NOTE, "- [ ] Water\n");
    await assert.rejects(tick(again), { code: "CONFLICT" });
    assert.equal(text(), "- [ ] Water\n");
  });

  it("keeps what was typed into the open note and not saved yet", async () => {
    const saved = "- [ ] Ship\n", { app, titled, tick, text } = await board(saved);
    const view = { file: app.vault.getAbstractFileByPath(NOTE), data: `${saved}Typed\n`, lastSavedData: saved, dirty: true, getViewData() { return this.data; }, setViewData(next) { this.data = next; } };
    app.workspace.getLeavesOfType = type => (type === "markdown" ? [{ view }] : []);
    await tick(titled("Ship")[0]);
    assert.equal(text(), "- [x] Ship\nTyped\n");
    assert.equal(view.getViewData(), "- [x] Ship\nTyped\n");
  });
});

describe("ticking a checkbox that repeats", () => {
  const line = "- [ ] Pay rent 🔁 every month 📅 2026-12-01";

  it("lets the Tasks plugin add the next one and changes no other line", async () => {
    const calls = [], next = "- [ ] Pay rent 🔁 every month 📅 2027-01-01", done = `${line.replace("[ ]", "[x]")} ✅ 2026-12-01`;
    const { service, tick, text } = await board(`Top\r\n${line}\nLast\n`, app => {
      app.plugins = { plugins: { "obsidian-tasks-plugin": { apiV1: { executeToggleTaskDoneCommand: (...given) => { calls.push(given); return `${next}\n${done}`; } } } } };
    });
    const saved = await tick(service.list()[0]);
    assert.deepEqual(calls, [[line, NOTE]]);
    assert.equal(text(), `Top\r\n${next}\n${done}\nLast\n`);
    assert.equal(saved.values.status, "done");
    assert.equal(service.list().length, 2);
  });

  it("is refused without the Tasks plugin, because the repetition would end", async () => {
    const { service, tick, text } = await board(`${line}\n`);
    await assert.rejects(tick(service.list()[0]));
    assert.equal(text(), `${line}\n`);
  });
});
