import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { closeFirstStart } from "./first-start.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

const rest = ms => new Promise(r => setTimeout(r, ms));
const phone = process.argv.includes("--phone");
const native = process.argv.includes("--native");
const only = process.argv.find(a => a.startsWith("--only="))?.slice(7).split(",");
const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "pagesclashes", login: "maint" }] });
const [device] = env.devices;
const host = new Host(device, { log: () => {} });
const results = {};

async function start() {
  await host.eval(async native => {
    const { plugins, vault } = window.app;
    if (!native) await plugins.enablePlugin("orbit");
    const plugin = plugins.plugins.orbit;
    if (!native) await plugin.ready;
    const J = window.J = { events: [], plugin, slow: 0, stop: null };
    if (!native) {
      const { bridge } = plugin.services;
      const emit = bridge.emit;
      bridge.emit = function (sig, change) { if (change && "before" in change) J.events.push(change); return emit.call(this, sig, change); };
    }
    const process = vault.process;
    vault.process = async function (file, fn, options) {
      if (J.slow) await new Promise(r => setTimeout(r, J.slow));
      return await process.call(this, file, fn, options);
    };
    J.rest = ms => new Promise(r => setTimeout(r, ms));
    J.open = async (path, text, state = { mode: "source", source: true }) => {
      const file = vault.getAbstractFileByPath(path) ?? await vault.create(path, text);
      const leaf = window.app.workspace.getLeaf("tab");
      await leaf.openFile(file, { state });
      window.app.workspace.setActiveLeaf(leaf, { focus: true });
      await J.rest(200);
      J.events.length = 0;
      return leaf;
    };
    J.at = (leaf, word) => { const cm = leaf.view.editor.cm; cm.focus(); cm.dispatch({ selection: { anchor: cm.state.doc.toString().indexOf(word) + word.length } }); };
    J.turn = (path, find, by, signal = new AbortController().signal) => plugin.pages.service.turn(path, { is: "orbit", by: { person: "ada" }, module: "docmodel" }, now => ({ write: now.raw.replace(find, by), then: saved => ({ saved, saw: now.raw }) }), signal);
  }, native);
  if (!native) await closeFirstStart(host);
}

const disk = path => readFile(join(device.vault, path), "utf8").catch(e => e.code);
const put = (path, text) => writeFile(join(device.vault, path), text);
const doc = () => host.eval(() => J.leaf.view.editor.getValue());
const reload = async () => {
  const was = await host.eval(() => performance.timeOrigin);
  await host.eval(() => { location.reload(); }).catch(() => {});
  await host.waitFor(o => performance.timeOrigin !== o && window.app?.workspace?.layoutReady, [was], { timeout: 30000 });
  await start();
};
const cases = {
  async clashThenClosedAtOnce(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "one"); }, p);
    await host.type(" TYPED");
    await put(p, "one SYNCED\n\ntwo came\n");
    await rest(400);
    await host.eval(async () => { await J.leaf.view.save(); J.leaf.detach(); });
    await rest(500);
    const closed = await disk(p);
    const read = () => host.eval(async p => {
      const { orbit, host: { local } } = J.plugin.running;
      const { versions } = (await orbit.me.call(orbit.part("pages").of.operations.bothVersions, { path: p }, { press: orbit.press() })).out;
      return { versions, logs: await local.keys("kernel/") };
    }, p);
    const notices = await host.eval(() => [...document.querySelectorAll(".notice")].map(el => el.textContent));
    const now = await read();
    await reload();
    const { versions, logs } = await read();
    const doc = await host.eval(async p => { J.leaf = await J.open(p, ""); return J.leaf.view.editor.getValue(); }, p);
    return { closed, notices, now, versions, logs, doc };
  },
  async byteOrderMark(p) {
    const raw = "\uFEFF# Mixed\r\n\r\none\r\n\r\ntwo\r\n";
    const closed = await host.eval(async ({ p, raw }) => { await window.app.vault.create(p, raw); await J.rest(200); return J.turn(p, "one", "one ORBIT"); }, { p, raw });
    const first = await disk(p);
    await host.eval(async p => { J.leaf = await J.open(p, ""); J.at(J.leaf, "two"); }, p);
    await host.type(" typed");
    const open = await host.eval(p => J.turn(p, "one ORBIT", "one ORBIT again"), p);
    const second = await disk(p);
    await host.eval(() => J.at(J.leaf, "two typed")); await host.type(" MORE");
    await put(p, second.replace("two typed", "two typed SYNCED"));
    await rest(400);
    await host.eval(() => J.leaf.view.save());
    return { closed: closed?.saved, first, open: open?.saved, second, third: await disk(p) };
  },
  async closedByTheTab(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); }, p);
    await host.type(" typed");
    await put(p, "one SYNCED\n\ntwo\n");
    await host.eval(() => J.leaf.detach());
    await rest(700);
    return { disk: await disk(p) };
  },
  async anotherNoteInTheTab(p) {
    const other = p.replace(".md", "-other.md");
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); }, p);
    await host.type(" typed");
    const shown = await host.eval(async other => { const f = await window.app.vault.create(other, "second\n"); await J.leaf.openFile(f); await J.rest(400); return J.leaf.view.editor.getValue(); }, other);
    return { disk: await disk(p), other: await disk(other), shown, events: await host.eval(() => J.events.map(e => [e.path, e.origin.is, e.after])) };
  },
  async secondPane(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); }, p);
    await host.type(" typed");
    const docs = await host.eval(async p => { const { vault, workspace } = window.app; const leaf = workspace.getLeaf("tab"); await leaf.openFile(vault.getAbstractFileByPath(p), { state: { mode: "source", source: true } }); await J.rest(300); const out = [J.leaf, leaf].map(l => l.view.editor.getValue()); leaf.detach(); return out; }, p);
    return { docs, disk: await disk(p) };
  },
  async listByEnter(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "- [ ] one\n"); J.at(J.leaf, "one"); }, p);
    await host.key("Enter", "Enter", 13);
    await rest(700);
    return { doc: await doc(), events: await host.eval(() => J.events.map(e => e.origin.is)) };
  },
  async sectionCard(p) {
    const c = p.replace(".md", ".canvas");
    const at = await host.eval(async ({ p, c }) => {
      const { vault, workspace } = window.app; await vault.create(p, "# A\n\none\n\n# B\n\ntwo\n"); await J.rest(500);
      const f = await vault.create(c, JSON.stringify({ nodes: [{ id: "a", type: "file", file: p, subpath: "#B", x: 0, y: 0, width: 400, height: 400 }], edges: [] }));
      J.leaf = workspace.getLeaf("tab"); await J.leaf.openFile(f); await J.rest(800);
      const node = [...J.leaf.view.canvas.nodes.values()][0]; J.leaf.view.canvas.selectOnly(node); node.startEditing(); await J.rest(500);
      J.card = node.child.editMode.cm; J.card.focus(); J.at({ view: { editor: { cm: J.card } } }, "two");
      return { shows: J.card.state.doc.toString(), panes: J.plugin.pages.service.panes(p).length };
    }, { p, c });
    await host.type(" typed");
    const out = await host.eval(p => J.turn(p, "one", "one ORBIT"), p);
    await rest(300);
    const first = await disk(p);
    await host.type("!");
    await rest(3500);
    return { ...at, out, first, disk: await disk(p) };
  },
  async cardClosedAtOnce(p) {
    const c = p.replace(".md", ".canvas");
    await host.eval(async ({ p, c }) => {
      const { vault, workspace } = window.app; await vault.create(p, "one\n\ntwo\n");
      const f = await vault.create(c, JSON.stringify({ nodes: [{ id: "a", type: "file", file: p, x: 0, y: 0, width: 400, height: 400 }], edges: [] }));
      J.leaf = workspace.getLeaf("tab"); await J.leaf.openFile(f); await J.rest(800);
      const node = [...J.leaf.view.canvas.nodes.values()][0]; J.leaf.view.canvas.selectOnly(node); node.startEditing(); await J.rest(500);
      J.card = node.child.editMode.cm; J.card.focus(); J.at({ view: { editor: { cm: J.card } } }, "two");
    }, { p, c });
    await host.type(" typed");
    await rest(400);
    const events = await host.eval(p => J.events.filter(e => e.path === p).map(e => [e.origin.is, e.after]), p);
    await put(p, "one SYNCED\n\ntwo\n");
    await host.eval(() => J.leaf.detach());
    await rest(1500);
    return { events, disk: await disk(p) };
  },
  async afterUnload(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n"); J.at(J.leaf, "one"); }, p);
    await host.type(" typed");
    const native = await host.eval(async () => { await window.app.plugins.disablePlugin("orbit"); await J.plugin.close(); const { save, writeData, loadFileInternal } = Object.getPrototypeOf(J.leaf.view); return [save, writeData, loadFileInternal].every(f => !String(f).includes("handler(")); });
    await rest(2500);
    return { native, disk: await disk(p) };
  },
};

const same = (a, b) => { assert.deepEqual(a, b); return true; };
const holds = {
  clashThenClosedAtOnce: r => same([r.closed, r.doc, r.versions.map(v => [v.yours, v.other]), r.notices.filter(t => t.includes("one SYNCED")).length], ["one TYPED\n\ntwo came\n", "one TYPED\n\ntwo came\n", [["one TYPED\n", "one SYNCED\n"]], 1]),
  byteOrderMark: r => same([r.closed, r.first, r.open, r.second, r.third], [true, "\uFEFF# Mixed\r\n\r\none ORBIT\r\n\r\ntwo\r\n", true, "\uFEFF# Mixed\r\n\r\none ORBIT again\r\n\r\ntwo typed\r\n", "\uFEFF# Mixed\r\n\r\none ORBIT again\r\n\r\ntwo typed MORE\r\n"]),
  closedByTheTab: r => same(r.disk, "one SYNCED\n\ntwo typed\n"),
  anotherNoteInTheTab: r => same([r.disk, r.other, r.shown, r.events.filter(e => e[2] === "")], ["one\n\ntwo typed\n", "second\n", "second\n", []]),
  secondPane: r => same([r.docs, r.disk], [Array(2).fill("one\n\ntwo typed\n"), "one\n\ntwo typed\n"]),
  listByEnter: r => same([r.doc, r.events], ["- [ ] one\n- [ ] \n", ["typed"]]),
  sectionCard: r => same([r.panes, r.out.saved, r.first, r.disk], [0, true, "# A\n\none ORBIT\n\n# B\n\ntwo typed\n", "# A\n\none ORBIT\n\n# B\n\ntwo typed!\n"]),
  cardClosedAtOnce: r => same([r.events, r.disk], [[["typed", "one\n\ntwo typed\n"]], "one SYNCED\n\ntwo typed\n"]),
  afterUnload: r => same([r.native, r.disk], [true, "one typed\n"]),
};

try {
  const config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  writePlugin(join(config, "plugins", "orbit"), files);
  await host.launch(); await host.openVault(); await host.enablePlugins([]);
  if (phone) {
    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const was = await host.eval(() => performance.timeOrigin);
    await host.eval(() => window.app.emulateMobile(true));
    await host.waitFor(o => performance.timeOrigin !== o && window.app?.workspace?.layoutReady, [was], { timeout: 30000 });
    await host.enablePlugins([]);
  }
  await start();
  let i = 0, limit;
  for (const [name, run] of Object.entries(cases)) {
    if (only && !only.includes(name)) continue;
    try { results[name] = await Promise.race([run("case" + (10 + i++) + ".md"), new Promise(r => { limit = setTimeout(r, 60000, "TIMED OUT"); })]); }
    catch (error) { results[name] = { threw: String(error?.message ?? error).slice(0, 500) }; }
    await host.eval(() => { J.slow = 0; J.leaf?.detach?.(); }).catch(() => {});
    clearTimeout(limit);
    let ok = false; try { ok = holds[name](results[name]); } catch (error) { console.log(String(error.message).slice(0, 900)); }
    if (!ok) process.exitCode = 1;
    console.log((ok ? "PASS " : "FAIL ") + name + " " + JSON.stringify(results[name]));
  }
  console.log("CONSOLE " + JSON.stringify(host.consoleErrors.slice(0, 5)).slice(0, 1500));
} finally {
  await host.quit().catch(e => console.log("quit " + e.message));
  await destroyEnv(env.root);
}
