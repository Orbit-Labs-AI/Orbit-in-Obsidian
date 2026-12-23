import test from "node:test";
import assert from "node:assert/strict";

import { sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { createDevice, PANES } from "./vault-device.mjs";

const page = properties => "---\n" + properties + "\n---\ntext";
const log = page("tags:\n  - orbit/log");

async function listing(t, { files, settings } = {}) {
  const calls = { sorted: 0 };
  const d = await createDevice({
    files, layout: sidebarWith(...Object.values(PANES)), settings: { newestFirst: true, switcher: "Alpha\nBeta", ...settings },
    onProgram({ host }) {
      const { prototype } = host.explorer.View;
      const { getSortedFolderItems } = prototype;
      prototype.getSortedFolderItems = function (folder) { calls.sorted += 1; return getSortedFolderItems.call(this, folder); };
    },
  });
  t.after(() => d.dispose());
  const names = (pane, path) => d.view(pane).getSortedFolderItems(d.item(path)).map(row => row.file.name);
  const write = async (path, text) => { await d.on(d.app.vault.modify(d.item(path), text)); await d.settle(); };
  return { d, calls, names, write };
}

test("a change of one note's section forgets only the note and the folders above it; other folders keep what was worked out", async t => {
  const { d, write } = await listing(t, { files: { "Alpha/note.md": page("workspace: human"), "Alpha/extra.md": "", "Beta/other.md": page("workspace: agent") } });
  const { classifier, api } = d.plugin;
  const [alpha, beta] = d.items("Alpha", "Beta");
  for (const folder of [alpha, beta]) classifier.maskOf(folder);
  const { generation } = classifier;
  const forgotten = [];
  const forget = classifier.forget.bind(classifier);
  classifier.forget = (...args) => { forget(...args); forgotten.push([classifier.kindMasks.has(alpha), classifier.kindMasks.has(beta)]); };
  assert.equal(api.sectionOf("Alpha/note.md"), "human");
  await write("Alpha/note.md", page("workspace: agent"));
  assert.deepEqual(forgotten[0], [false, true], "Alpha is worked out again, Beta stays");
  assert.equal(api.sectionOf("Alpha/note.md"), "agent");
  assert.ok(classifier.generation > generation);
  const stable = classifier.generation;
  await write("Alpha/note.md", page("workspace: agent") + " more");
  assert.equal(classifier.generation, stable, "an edit of the text changes no section");
});

test("a folder is sorted once until a name, a tag, a mode, a reveal or the pane's folder changes what it shows", async t => {
  const { d, calls, names, write } = await listing(t, { files: {
    "Alpha/2026-01-01 Entry.md": "", "Alpha/2026-06-15 Entry.md": "", "Alpha/Log.md": log, "Beta/Guide.md": "",
  } });
  const [upper, alpha] = [d.view("upper"), d.item("Alpha")];
  d.plugin.setScope(upper, "");
  const dated = ["2026-06-15 Entry.md", "2026-01-01 Entry.md"];
  assert.deepEqual(names("upper", "Alpha"), dated);
  const before = calls.sorted;
  assert.deepEqual(names("upper", "Alpha"), dated);
  assert.equal(calls.sorted, before, "nothing changed, nothing is sorted");

  await d.on(d.app.vault.rename(d.item("Alpha/2026-01-01 Entry.md"), "Alpha/2026-12-25 Entry.md"));
  await d.settle();
  const renamed = ["2026-12-25 Entry.md", "2026-06-15 Entry.md"];
  assert.deepEqual(names("upper", "Alpha"), renamed, "the new date comes first");

  const isLog = () => upper.fileItems["Alpha/Log.md"].el.hasClass("split-explorer-record");
  d.plugin.setMode(upper, "record", true);
  assert.deepEqual(names("upper", "Alpha"), [...renamed, "Log.md"]);
  assert.equal(isLog(), true);
  d.plugin.setMode(upper, "record", false);
  assert.deepEqual(names("upper", "Alpha"), renamed);
  d.plugin.revealIn(alpha, "record", true);
  assert.deepEqual(names("upper", "Alpha"), [...renamed, "Log.md"]);
  d.plugin.revealIn(alpha, "record", false);
  assert.deepEqual(names("upper", "Alpha"), renamed);

  await write("Alpha/Log.md", "no longer a log");
  assert.deepEqual(names("upper", "Alpha"), [...renamed, "Log.md"]);
  assert.equal(isLog(), false);
  await write("Alpha/Log.md", page("workspace: agent"));
  assert.deepEqual(names("upper", "Alpha"), renamed);
  assert.deepEqual(names("agent", "Alpha"), ["Log.md"]);

  assert.deepEqual(names("upper", "/"), ["Alpha", "Beta"]);
  d.plugin.setScope(upper, "Beta");
  assert.deepEqual(names("upper", "/"), ["Guide.md"]);
});

test("hidden extensions are matched without regard to case and without building a key for every file", async t => {
  const { d } = await listing(t, { files: { "Alpha/data.PDF": "", "Alpha/table.json": "{}", "Alpha/note.md": "" }, settings: { hiddenExtensions: ["json", "pdf"] } });
  const hides = path => d.plugin.hidesExtension(d.item(path));
  let joins = 0;
  d.plugin.settings.hiddenExtensions = Object.assign(["json", "PDF"], { join(...args) { joins += 1; return Array.prototype.join.apply(this, args); } });
  for (let index = 0; index < 1000; index += 1) assert.deepEqual([hides("Alpha/data.PDF"), hides("Alpha/table.json"), hides("Alpha/note.md")], [true, true, false]);
  assert.equal(joins, 0);
  d.plugin.settings.hiddenExtensions = ["md"];
  assert.equal(hides("Alpha/note.md"), true);
});
