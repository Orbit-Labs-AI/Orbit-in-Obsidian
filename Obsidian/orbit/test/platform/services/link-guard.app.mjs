import assert from "node:assert/strict";
import { cp, copyFile, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

function tools() {
  const { vault, metadataCache, fileManager, workspace } = window.app;
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const until = async (test, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (test()) return true; await wait(15); } return false; };
  const at = path => vault.getAbstractFileByPath(path);
  const folder = async path => { const parts = path.split("/"); for (let i = 1; i <= parts.length; i++) { const dir = parts.slice(0, i).join("/"); if (dir && !at(dir)) await vault.createFolder(dir); } };
  const put = async (path, text) => { if (path.includes("/")) await folder(path.slice(0, path.lastIndexOf("/"))); return await vault.create(path, text); };
  const fresh = path => { const file = at(path), seen = metadataCache.fileCache[path]; return Boolean(file && seen?.hash && seen.mtime === file.stat.mtime && seen.size === file.stat.size && metadataCache.metadataCache[seen.hash]); };
  const look = path => {
    const cache = metadataCache.getFileCache(at(path)) ?? {}, rows = {};
    const row = one => ({ text: one.original, to: metadataCache.getFirstLinkpathDest(one.link.split("#")[0], path)?.path ?? null });
    for (const one of [...cache.links ?? [], ...cache.embeds ?? []]) rows["line " + one.position.start.line] = row(one);
    for (const one of cache.frontmatterLinks ?? []) rows["property " + one.key] = row(one);
    return rows;
  };
  window.judge = { wait, until, at, folder, put, fresh, look };
}

async function moves() {
  const { vault, plugins, metadataCache } = window.app, plugin = plugins.plugins.orbit;
  const { until, put, at, fresh, look, folder } = window.judge;
  vault.setConfig("alwaysUpdateLinks", false);
  const forms = ["---", "up: \"[[Note@]]\"", "---", "wiki name [[Note@]]", "md name [n](Note@.md)", "md name heading [n](Note@.md#Part)", "wiki part [[Deep@/Note@]]", "md part [n](Deep@/Note@.md)",
    "wiki full [[Projects@/Deep@/Note@]]", "md full [n](Projects@/Deep@/Note@.md)", "md relative [n](../Projects@/Deep@/Note@.md)", "wiki relative [[../Projects@/Deep@/Note@]]",
    "wiki alias [[Note@#Part|alias]]", "embed ![[Note@#^b1]]", "wiki lower [[note@]]", "md angle [n](<../Projects@/Deep@/Note@.md>)", "",
    "- loose list", "", "\t- nested [[Note@]]", "", "1. step", "", "    more of the step [[Note@]]", "", "- item", "\t\x60\x60\x60", "\tcode [[Note@]]", "\t\x60\x60\x60", "", "> quote [[Note@]]", "", "$$x$$ math [[Note@]]", ""].join("\n");
  const note = "# Note\n\n## Part\n\ntext ^b1\n", target = "Projects@/Deep@/Note@.md";
  const same = "wiki [[Meeting]]\nmd [m](Meeting.md)\n";
  const cases = [
    ["forms", { [target]: note, "Daily/Log.md": forms }, [[target, "Projects@/Deep@/Plan@.md"]]],
    ["same name", { "A/Meeting.md": "a", "B/Meeting.md": "b", "A/Log.md": same, "B/Log.md": same }, [["A/Meeting.md", "A/Minutes.md"]]],
    ["changing neighbours", { "C/Memo.md": "a", "D/Memo.md": "b", "C/Log.md": "[[Memo]]\n[m](Memo.md)" }, [["C/Log.md", "D/Log.md"]]],
    ["task", { "Task.md": "t", "Tasks/Log.md": "<!-- orbit-tasks:begin -->\n<!-- orbit-tasks:end -->\n\nMine [[Task]]\n" }, [["Task.md", "Renamed-task.md"]]],
    ["swap", { "S/A1.md": "A", "S/B1.md": "B", "S/Log.md": "[[A1]]\n[[B1]]" }, [["S/A1.md", "S/B1.md"], ["S/B1.md", "S/A1.md"]]],
    ...["C# plan", "50% off", "[Draft]", "a|b"].map((name, i) => [name, { ["Old" + i + ".md"]: "n", ["Name" + i + "/Log.md"]: "[[Old" + i + "]]\n[n](../Old" + i + ".md)" }, [["Old" + i + ".md", name + ".md"]]]),
  ];
  const failures = [];
  const quote = await metadataCache.computeMetadataAsync(new TextEncoder().encode("> ~~~\n> code\n[after](n.md)").buffer);
  if (quote.links?.length) failures.push(["link inside quoted fence", quote.links[0].original]);
  for (const [label, files, pairs] of cases) {
    const notes = Object.keys(files).filter(path => path.endsWith("/Log.md"));
    for (const [path, text] of Object.entries(files)) await put(path, text);
    if (!await until(() => notes.every(fresh))) throw new Error("index not ready: " + label);
    const before = notes.map(look);
    const moved = path => pairs.find(pair => pair[0] === path)?.[1] ?? path;
    const remembered = await plugin.rememberLinks(window.app, notes);
    const steps = label === "swap" ? [["S/A1.md", "S/tmp.md"], ["S/B1.md", "S/A1.md"], ["S/tmp.md", "S/B1.md"]] : pairs;
    for (const [from, to] of steps) await vault.rename(at(from), to);
    const answer = await plugin.updateLinks(window.app, pairs.map(([from, to]) => ({ from, to })), { remembered, notes: notes.map(moved) });
    await until(() => notes.every(path => fresh(moved(path))));
    for (const [i, path] of notes.entries()) {
      const now = moved(path), after = look(now);
      const special = /[#%|\[]/.test(label);
      if (!special && answer.unrepaired.length) failures.push([label, "unrepaired", answer.unrepaired.map(one => one.original)]);
      if (!Object.keys(before[i]).length) failures.push([label, "missing index"]);
      for (const [place, was] of Object.entries(before[i])) {
        const got = after[place]?.to ?? null;
        if (got !== moved(was.to) && !(special && answer.unrepaired.some(one => one.path === now && one.original === was.text))) failures.push([label, was.text, got]);
      }
      if (label === "forms" && !(await vault.adapter.read(now)).includes("\tcode [[Note@]]")) failures.push([label, "changed a code block"]);
    }
  }
  return failures;
}

async function excluded() {
  const { vault, workspace } = window.app, plugin = window.app.plugins.plugins.orbit, { put, until, fresh, at, wait } = window.judge;
  vault.setConfig("alwaysUpdateLinks", true);
  vault.setConfig("userIgnoreFilters", ["Frozen/"]);
  const report = {};
  for (const tag of ["Closed", "Open", "GuideOpen", "GuideClosed"]) {
    const open = tag.endsWith("Open");
    const log = (tag.startsWith("Guide") ? "Guides/" : "Frozen/") + tag + ".md";
    await put("P/" + tag + "Note.md", "# N\n");
    await put(log, "See [[" + tag + "Note]]\n");
    await until(() => fresh(log));
    let leaf;
    if (open) { leaf = workspace.getLeaf("tab"); await leaf.openFile(at(log)); }
    const remembered = await plugin.rememberLinks(window.app, [log]);
    await vault.rename(at("P/" + tag + "Note.md"), "P/" + tag + "Plan.md");
    const answer = await plugin.updateLinks(window.app, [{ from: "P/" + tag + "Note.md", to: "P/" + tag + "Plan.md" }], { remembered, notes: [log] });
    report[tag] = { ignored: window.app.metadataCache.isUserIgnored(log), onDisk: await vault.adapter.read(log), named: answer.unrepaired.map(one => one.reason) };
    await until(() => fresh(log));
    const second = await put("P/" + tag + "Second.md", "# S\n");
    if (open) { const cm = leaf.view.editor.cm; cm.dispatch({ changes: { from: 0, insert: "[[" + tag + "Second]] " }, userEvent: "input.type" }); await leaf.view.save(); }
    else await vault.process(at(log), text => "[[" + tag + "Second]] " + text);
    await wait(60); await until(() => fresh(log));
    await window.app.fileManager.renameFile(second, "P/" + tag + "Third.md");
    report[tag].afterObsidiansOwnRename = await vault.adapter.read(log);
    report[tag].notices = [...document.querySelectorAll(".notice")].map(one => one.textContent);
    leaf?.detach();
  }
  vault.setConfig("userIgnoreFilters", null);
  return report;
}

async function canvas() {
  const { vault, workspace, fileManager, plugins, metadataCache } = window.app;
  const { put, until, at, wait, fresh, folder } = window.judge;
  const plugin = plugins.plugins.orbit;
  const results = [];
  for (const [i, native] of [false, true, false, true].entries()) {
    vault.setConfig("alwaysUpdateLinks", native);
    const from = "P/Card" + i + ".md", to = "P/Linked" + i + ".md", board = "Board" + i + ".canvas";
    await put(from, "# Page\n");
    const card = (id, text, y) => ({ id, type: "text", text, x: 0, y, width: 300, height: 100 });
    const nodes = [card("b", "Card [[Card" + i + "]]", 0), card("c", "Mine", 200)];
    if (i >= 2) nodes.push({ id: "f", type: "file", file: from, x: 0, y: 400, width: 300, height: 100 });
    await put(board, JSON.stringify({ nodes, edges: [] }, null, "\t"));
    const leaf = workspace.getLeaf("tab");
    await leaf.openFile(at(board));
    if (!await until(() => leaf.view.canvas?.nodes?.size === nodes.length)) throw new Error("Canvas did not open");
    await wait(150);
    leaf.view.canvas.nodes.get("c").setText("Mine, and words typed just now");
    leaf.view.canvas.requestSave();
    const dirty = !(await vault.adapter.read(board)).includes("typed just now");
    if (native) await fileManager.renameFile(at(from), to);
    else {
      const remembered = await plugin.rememberLinks(window.app, [board]);
      await vault.rename(at(from), to);
      const answer = await plugin.updateLinks(window.app, [{ from, to }], { remembered, notes: [board] });
      if (answer.unrepaired.length) results.push(answer.unrepaired);
    }
    await wait(1200);
    const cards = raw => JSON.parse(raw).nodes.map(one => one.text ?? one.file);
    results.push({ dirty, disk: cards(await vault.adapter.read(board)), view: cards(leaf.view.getViewData()) });
    if (i < 3) leaf.detach();
  }
  const old = "Work/Deep/Page.md", archived = "Archive/Work/Deep/Page.md";
  await put("Work/Neighbour.md", "# n");
  await put(old, "[b](../Neighbour.md)\n");
  await folder("Archive/Work/Deep");
  await until(() => fresh(old));
  const leaf = workspace.getLeaf("tab");
  await leaf.openFile(at(old));
  const remembered = await plugin.rememberLinks(window.app, [old]);
  await vault.rename(at(old), archived);
  const answer = await plugin.updateLinks(window.app, [{ from: old, to: archived }], { remembered, notes: [archived] });
  results.push({ after: await vault.adapter.read(archived), named: answer.unrepaired.map(one => one.reason) });
  leaf.detach();
  return results;
}

async function switchedOff() {
  const { vault, fileManager, plugins } = window.app, { put, until, fresh, at, wait, folder } = window.judge, count = 200;
  vault.setConfig("alwaysUpdateLinks", true);
  await put("P/Note-s.md", "# N\n"); await folder("L");
  const names = Array.from({ length: count }, (_, i) => "L/x" + i + ".md");
  await Promise.all(names.map(name => vault.create(name, "See [[Note-s]]\n")));
  await until(() => names.every(fresh), 10000);
  const size = at(names[0]).stat.size;
  const renaming = fileManager.renameFile(at("P/Note-s.md"), "P/Plan-longer-s.md").then(() => "resolved", error => "rejected: " + error.message.slice(0, 80));
  if (!await until(() => names.some(name => at(name).stat.size !== size))) throw new Error("No link update started");
  if (names.every(name => at(name).stat.size !== size)) throw new Error("Disable did not overlap the rename");
  await plugins.disablePlugin("orbit");
  const ended = await renaming; await wait(400);
  const texts = await Promise.all(names.map(name => vault.adapter.read(name)));
  return { notes: count, stillOld: texts.filter(text => text.includes("[[Note-s]]")).length, renameEnded: ended, notices: [...document.querySelectorAll(".notice")].map(one => one.textContent.slice(0, 160)) };
}

const env = await createEnv({ devices: [{ name: "link-guard", login: "maint" }] });
try {
  const [device] = env.devices, config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  const source = resolve("Obsidian/orbit"), probe = join(device.dir, "probe");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  await cp(join(source, "src"), join(probe, "src"), { recursive: true });
  await copyFile(join(source, "manifest.json"), join(probe, "manifest.json"));
  await symlink(resolve("node_modules"), join(probe, "node_modules"));
  await rename(join(probe, "src/main.ts"), join(probe, "src/runtime.ts"));
  await writeFile(join(probe, "src/main.ts"), `
    import OrbitPlugin from "./runtime.ts";
    import * as links from "./platform/services/link-guard.ts";
    export default class extends OrbitPlugin { updateLinks = links.updateLinks; rememberLinks = links.rememberLinks; }
  `);
  writePlugin(join(config, "plugins", "orbit"), await buildPlugin(probe));
  const host = new Host(device, { shots: process.env.ORBIT_GATE_OUT });
  try {
    await host.launch();
    await host.openVault();
    await host.enablePlugins([]);
    await host.eval(async () => { await window.app.plugins.enablePlugin("orbit"); await window.app.plugins.plugins.orbit.ready; });
    await host.eval(tools);
    await host.key("Escape", "Escape", 27);
    console.log("OBSIDIAN", await host.eval(() => window.appVersion ?? navigator.userAgent));
    const index = await host.eval(moves);
    const boards = await host.eval(canvas);
    if (host.shots) {
      await host.key("Escape", "Escape", 27);
      await host.screenshot("link-guard");
    }
    const ignored = await host.eval(excluded);
    const off = await host.eval(switchedOff);
    console.log("INDEX", JSON.stringify(index));
    console.log("CANVAS", JSON.stringify(boards));
    console.log("EXCLUDED", JSON.stringify(ignored));
    console.log("OFF", JSON.stringify(off));
    assert.deepEqual(index, []);
    assert.equal(off.stillOld, 0);
    assert.equal(off.renameEnded, "resolved");
    for (const name of ["Open", "Closed", "GuideOpen", "GuideClosed"]) {
      assert.equal(ignored[name].onDisk, "See [[" + name + "Note]]\n");
      assert.deepEqual(ignored[name].named, ["excluded"]);
      assert.ok(ignored[name].afterObsidiansOwnRename.includes("[[" + name + "Third]]"));
    }
    for (const i of [0, 1, 2, 3]) {
      const cards = ["Card [[Linked" + i + "]]", "Mine, and words typed just now"];
      if (i >= 2) cards.push("P/Linked" + i + ".md");
      assert.deepEqual(boards[i], { dirty: true, disk: cards, view: cards });
    }
    assert.deepEqual(boards[4], { after: "[b](../../../Work/Neighbour.md)\n", named: [] });
    console.log("LINK_GUARD_OBSIDIAN_OK");
  } finally { await host.quit(); }
} finally { await destroyEnv(env.root); }
