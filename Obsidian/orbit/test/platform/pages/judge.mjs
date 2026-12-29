import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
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
const env = await createEnv({ devices: [{ name: "pagesjudge", login: "maint" }] });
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
const compose = text => host.cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
const versions = path => host.eval(async path => { const { orbit } = J.plugin.running; return (await orbit.me.call(orbit.part("pages").of.operations.bothVersions, { path }, { press: orbit.press() })).out.versions.map(v => [v.yours, v.other]); }, path);
const cases = {
  async deletedUnderWords(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); }, p);
    await host.type(" typed");
    await unlink(join(device.vault, p));
    await rest(1500);
    const notices = await host.eval(() => [...document.querySelectorAll(".notice")].map(n => n.textContent));
    return { disk: await disk(p), versions: await versions(p), told: notices.filter(text => text.includes(p.slice(0, -3))).length };
  },
  async heldComposition(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\n@\n"); J.at(J.leaf, "@"); }, p);
    await compose("bo"); await compose("bot"); await rest(700);
    const during = await host.eval(() => J.events.length);
    await host.type("博"); await rest(700);
    const after = await host.eval(() => J.events.map(e => [e.origin.is, e.before, e.after]));
    await compose("ni"); await rest(500); await compose(""); await rest(700);
    return { during, after, cancelled: await host.eval(() => J.events.length), doc: await host.eval(() => J.leaf.view.editor.getValue()) };
  },
  async carrierInTurn(p) {
    const out = await host.eval(async p => {
      const enc = new TextEncoder(), dec = new TextDecoder(), sees = raw => now => raw === null ? now === null : now !== null && dec.decode(now) === raw;
      const { note } = J.plugin.pages, out = {};
      for (const open of [true, false]) {
        const path = open ? p : "folder/" + p, old = "one\n\ntwo\n";
        out[open] = [await note(path, sees(null), enc.encode(old))];
        await J.rest(700);
        if (open) J.leaf = await J.open(path, old);
        J.events.length = 0; J.slow = 300;
        const turn = J.turn(path, "one", "one ORBIT");
        await J.rest(50);
        out[open].push(await note(path, sees(old), enc.encode("one\n\ntwo NEW FROM GIT\n")), (await turn).saved);
        J.slow = 0;
        out[open].push(await note(path, sees("one ORBIT\n\ntwo\n"), enc.encode("one ORBIT\n\ntwo NEW FROM GIT\n")));
        await J.rest(800);
        out[open].push(J.events.map(e => e.origin.is).join(), await window.app.vault.adapter.read(path));
      }
      out.shown = J.leaf.view.editor.getValue();
      out.removed = await note(p, sees(out.shown), null);
      await J.rest(500);
      out.left = await window.app.vault.adapter.exists(p);
      return out;
    }, p);
    return out;
  },
  async typedWhileWriting(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); J.slow = 400; J.t = J.turn(p, "one", "one ORBIT"); await J.rest(80); }, p);
    await host.type("!");
    const out = await host.eval(async () => { const out = await J.t; J.slow = 0; await J.rest(1000); return { out, doc: J.leaf.view.editor.getValue(), events: J.events }; });
    await rest(2500);
    return { ...out, disk: await disk(p) };
  },
  async typedThenCancelled(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two"); J.slow = 400; J.stop = new AbortController(); J.t = J.turn(p, "one", "one ORBIT", J.stop.signal); await J.rest(80); }, p);
    await host.type(" typed");
    const out = await host.eval(async () => { const mid = J.leaf.view.editor.getValue(); J.stop.abort(); const out = await J.t; J.slow = 0; await J.rest(300); return { out, mid, doc: J.leaf.view.editor.getValue() }; });
    await rest(2500);
    return { ...out, disk: await disk(p) };
  },
  async oneFailedRead(p) {
    await host.eval(async p => {
      J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "two");
      const { vault } = window.app; const read = vault.read; let n = 0;
      vault.read = async function (f) { if (f.path === p && !n++) { vault.read = read; throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); } return read.call(this, f); };
    }, p);
    await host.type(" typed");
    await writeFile(join(device.vault, p), "one PULLED\n\ntwo\n");
    await rest(3500);
    return { disk: await disk(p), doc: await host.eval(() => J.leaf.view.editor.getValue()) };
  },
  async carrier(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n"); J.end = J.plugin.services.files.origins.beginCarrier(); }, p);
    await writeFile(join(device.vault, p), "one from sync\n"); await rest(1500);
    return await host.eval(() => { J.end(); return J.events; });
  },
  async canvasCard(p) {
    const c = p.replace(".md", ".canvas");
    const a = await host.eval(async ({ p, c }) => {
      const { vault, workspace } = window.app; await vault.create(p, "one\n\ntwo\n");
      const f = await vault.create(c, JSON.stringify({ nodes: [{ id: "a", type: "file", file: p, x: 0, y: 0, width: 400, height: 400 }], edges: [] }));
      const leaf = workspace.getLeaf("tab"); await leaf.openFile(f); await J.rest(800);
      const node = [...leaf.view.canvas.nodes.values()][0]; leaf.view.canvas.selectOnly(node); node.startEditing(); await J.rest(500);
      const cm = node.child?.editMode?.cm ?? node.child?.editor?.cm; if (!cm) return { none: Object.keys(node.child ?? {}) };
      J.card = cm; cm.focus(); cm.dispatch({ selection: { anchor: cm.state.doc.length - 1 } });
      return { panes: J.plugin.pages.service.panes(p).length, doc: cm.state.doc.toString() };
    }, { p, c });
    if (a.none) return a;
    await host.type(" typed");
    const out = await host.eval(async p => { const out = await J.turn(p, "one", "one ORBIT"); await J.rest(600); return { out, card: J.card.state.doc.toString() }; }, p);
    await rest(4000);
    return { ...a, ...out, disk: await disk(p), later: await host.eval(() => J.card.state.doc.toString()) };
  },
  async sameLineSyncedThenClosed(p) {
    await host.eval(async p => { J.leaf = await J.open(p, "one\n\ntwo\n"); J.at(J.leaf, "one"); }, p);
    await host.type(" TYPED"); await writeFile(join(device.vault, p), "one SYNCED\n\ntwo\n"); await rest(3000);
    const first = await disk(p);
    await host.eval(() => J.at(J.leaf, "two")); await host.type(" and an hour of work"); await rest(3000);
    await host.eval(() => J.leaf.detach()); await rest(800);
    return { first, closed: await disk(p) };
  },
  async cardWhileSynced(p) {
    const c = p.replace(".md", ".canvas");
    await host.eval(async ({ p, c }) => {
      const { vault, workspace } = window.app; await vault.create(p, "one\n\ntwo\n");
      const f = await vault.create(c, JSON.stringify({ nodes: [{ id: "a", type: "file", file: p, x: 0, y: 0, width: 400, height: 400 }], edges: [] }));
      J.leaf = workspace.getLeaf("tab"); await J.leaf.openFile(f); await J.rest(800);
      const node = [...J.leaf.view.canvas.nodes.values()][0]; J.leaf.view.canvas.selectOnly(node); node.startEditing(); await J.rest(500);
      J.card = node.child.editMode.cm; J.card.focus(); J.card.dispatch({ selection: { anchor: J.card.state.doc.length - 1 } });
    }, { p, c });
    await host.type(" typed"); await writeFile(join(device.vault, p), "one SYNCED\n\ntwo\n"); await rest(3500);
    return { disk: await disk(p), card: await host.eval(() => J.card.state.doc.toString()) };
  },
};

const has = (text, ...words) => words.every(word => text.includes(word));
const holds = {
  deletedUnderWords: r => r.disk === "ENOENT" && JSON.stringify(r.versions) === JSON.stringify([["one\n\ntwo typed\n", ""]]) && r.told === 1,
  heldComposition: r => r.during === 0 && JSON.stringify(r.after) === JSON.stringify([["typed", "one\n\n@\n", "one\n\n@博\n"]]) && r.cancelled === 1 && r.doc === "one\n\n@博\n",
  carrierInTurn: r => [r.true, r.false].every(one => JSON.stringify(one) === JSON.stringify([true, false, true, true, "orbit,carrier", "one ORBIT\n\ntwo NEW FROM GIT\n"])) && r.shown === r.true[5] && r.removed && !r.left,
  typedWhileWriting: r => !r.events.some(e => e.origin.is === "typed" && !e.before.includes("ORBIT") && e.after.includes("ORBIT")),
  typedThenCancelled: r => has(r.disk, "typed"),
  sameLineSyncedThenClosed: r => has(r.closed, "an hour of work"),
  oneFailedRead: r => has(r.disk, "PULLED", "typed"),
  carrier: r => r.length === 1 && r[0].origin.is === "carrier",
  canvasCard: r => r.panes === 1 && has(r.disk, "ORBIT", "typed"),
  cardWhileSynced: r => has(r.disk, "SYNCED", "typed"),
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
    let ok = false; try { ok = holds[name](results[name]); } catch {}
    if (!ok) process.exitCode = 1;
    console.log((ok ? "PASS " : "FAIL ") + name + " " + JSON.stringify(results[name]));
  }
  console.log("CONSOLE " + JSON.stringify(host.consoleErrors.slice(0, 5)).slice(0, 1500));
} finally {
  await host.quit().catch(e => console.log("quit " + e.message));
  await destroyEnv(env.root);
}
