"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { NoteHost, wait } = require("./note-view.cjs");

const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const SyncPlugin = (loaded => loaded.default || loaded)(loadLocal(path.resolve(__dirname, "../src/plugin.js"), HOST));
const PAGE = "page.md", OLD = "First line.\n\nSecond line.\n", END = OLD.length - 1;

async function twoTabs(t, text = OLD) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-two-tabs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, PAGE), text);
  const host = new NoteHost(root), plugin = host.plugin(SyncPlugin), disputes = [], record = plugin.notes.record.bind(plugin.notes), { process } = host.vault;
  plugin.notes.record = (file, found) => { disputes.push(...found); return record(file, found); };
  const tabs = [await host.show(PAGE, "source"), await host.show(PAGE, "source")];
  const change = async (tab, spec) => { tabs[tab].dispatch({ changes: spec, userEvent: "input.type" }); await wait(20); };
  const close = tab => { host.views.splice(host.views.indexOf(tabs[tab]), 1); return tabs[tab].open(null).catch(() => {}); };
  return {
    host, tabs, disputes, change, close, plugin,
    hold: () => { host.vault.process = async () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); }; },
    free: () => { host.vault.process = process; },
    pull: raw => fs.writeFileSync(path.join(root, PAGE), raw),
    saved: () => fs.readFileSync(path.join(root, PAGE), "utf8"),
  };
}

const CHANGES = {
  "a word typed in one tab, and another one typed behind it and taken back in the other tab": async at => {
    await at.change(0, { from: END, insert: " kept" });
    await at.change(1, { from: END + 5, insert: " gone" });
    await at.change(1, { from: END + 5, to: END + 10 });
    return "First line.\n\nSecond line. kept\n";
  },
  "a word typed in one tab and another one typed behind it in the other tab": async at => {
    await at.change(0, { from: END, insert: " one" });
    await at.change(1, { from: END + 4, insert: " two" });
    return "First line.\n\nSecond line. one two\n";
  },
  "a word typed in one tab, and its line removed in the other tab": async at => {
    await at.change(0, { from: END, insert: " gone" });
    await at.change(1, { from: 12, to: END + 5 });
    return "First line.\n\n";
  },
};

for (const [name, act] of Object.entries(CHANGES)) {
  test(`a note is saved as both tabs showed it when they close together, without a conflict: ${name}`, async t => {
    const at = await twoTabs(t), shown = await act(at);
    assert.deepEqual(at.tabs.map(tab => tab.getViewData()), [shown, shown]);
    await Promise.all([at.close(0), at.close(1)]);
    assert.equal(at.saved(), shown);
    assert.equal(at.disputes.length, 0);
  });

  test(`a note is saved as both tabs showed it when they close one after the other while another program holds the file: ${name}`, async t => {
    const at = await twoTabs(t);
    at.hold();
    const shown = await act(at);
    assert.deepEqual(at.tabs.map(tab => tab.getViewData()), [shown, shown]);
    await at.close(0);
    await at.close(1);
    at.free();
    await at.plugin.notes.meetAll();
    assert.equal(at.saved(), shown);
    assert.equal(at.disputes.length, 0);
  });
}

test("a tab that closed while another program held the file does not bring back what the other tab removed afterwards", async t => {
  const at = await twoTabs(t);
  at.hold();
  await at.change(0, { from: END, insert: " gone" });
  await at.close(0);
  await at.change(1, { from: END, to: END + 5, insert: " new" });
  await at.close(1);
  at.free();
  await at.plugin.notes.meetAll();
  assert.equal(at.saved(), "First line.\n\nSecond line. new\n");
});

test("a word that both closed tabs showed stays when a canvas card of one section is typed in while another program holds the file", async t => {
  const at = await twoTabs(t, `${OLD}\n# Part\npart text\n`), card = await at.host.card(PAGE, "#Part");
  at.hold();
  await CHANGES["a word typed in one tab, and another one typed behind it and taken back in the other tab"](at);
  await at.close(0);
  await at.close(1);
  await card.save(`${card.text}card\n`, true).catch(() => {});
  at.free();
  await at.plugin.notes.meetAll();
  await card.save(card.text, true);
  assert.equal(at.saved(), "First line.\n\nSecond line. kept\n\n# Part\npart text\ncard\n");
  assert.equal(at.disputes.length, 0);
});

test("a word that two tabs showed stays when a pull lands and a third tab opens while another program holds the file", async t => {
  const at = await twoTabs(t);
  at.hold();
  await at.change(0, { from: END, insert: " kept" });
  at.pull(OLD.replace("First line.", "First line, by the team."));
  at.tabs.push(await at.host.show(PAGE, "source"));
  await at.change(1, { from: END + 5, insert: " gone" });
  await at.change(1, { from: END + 5, to: END + 10 });
  at.free();
  await at.host.noticed();
  await at.plugin.notes.meetAll();
  const saved = "First line, by the team.\n\nSecond line. kept\n";
  assert.equal(at.saved(), saved);
  assert.deepEqual(at.tabs.map(tab => tab.getViewData()), [saved, saved, saved]);
  assert.equal(at.disputes.length, 0);
});
