import assert from "node:assert/strict";
import { cp, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

async function open(host) {
  await host.launch();
  await host.openVault();
  await host.enablePlugins([]);
  return await enable(host);
}

async function enable(host) {
  return await host.eval(async () => {
    const { plugins } = window.app;
    await plugins.enablePlugin("orbit");
    const plugin = plugins.plugins.orbit;
    await plugin?.ready;
    const running = plugin?.running;
    if (!running) throw new Error("No kernel: " + document.querySelector(".notice, .orbit-toast-text")?.textContent);
    const { host, orbit } = running;
    const settings = orbit.part("orbit").of.collections[0];
    return {
      form: host.form, keeps: host.disk.keeps, id: host.device.id, key: host.device.key,
      person: orbit.person, author: host.person.id, name: host.person.name,
      stored: orbit.me.get(settings, "orbit@" + (orbit.me.workspace.kind === "solo" ? "me" : orbit.person))?.values ?? {},
      problems: orbit.problems.map(problem => problem.where),
    };
  });
}

async function disable(host) {
  const quiet = await host.eval(async () => {
    const { plugins } = window.app;
    const plugin = plugins.plugins.orbit;
    const { orbit } = plugin.running;
    await plugins.disablePlugin("orbit");
    await plugin.close();
    const locks = (await navigator.locks.query()).held.filter(item => item.name.startsWith("orbit:"));
    return { locks: locks.length, closed: orbit.me.signal.aborted, timers: orbit.count().timers };
  });
  assert.deepEqual(quiet, { locks: 0, closed: true, timers: 0 });
}

async function act(host, module) {
  return await host.eval(async module => {
    const { orbit } = window.app.plugins.plugins.orbit.running;
    const { act } = await orbit.me.call(orbit.named("runtime.switch-module"), { module, on: false, for: "person" }, { press: orbit.press() });
    return act;
  }, module);
}

async function contend(host) {
  const name = await host.eval(async () => (await navigator.locks.query()).held.find(lock => lock.name.startsWith("orbit:image:"))?.name);
  assert.ok(name);
  await disable(host);
  const result = await host.eval(async name => {
    const { plugins } = window.app;
    let starting;
    const waiting = Promise.withResolvers();
    const request = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = (key, ...args) => {
      const promise = request(key, ...args);
      if (key === name && args[0]?.signal) waiting.resolve();
      return promise;
    };
    let shown;
    try {
      await request(name, async () => {
        starting = plugins.enablePlugin("orbit").then(() => plugins.plugins.orbit.ready);
        await Promise.race([waiting.promise, starting.then(() => { throw new Error("did not wait"); })]);
        shown = !plugins.plugins.orbit?.running;
      });
      await starting;
      return { waited: shown, ready: !!plugins.plugins.orbit.running };
    } finally { delete navigator.locks.request; }
  }, name);
  assert.deepEqual(result, { waited: true, ready: true });
}

async function storage(host) {
  const result = await host.eval(async () => {
    const { local, device } = window.app.plugins.plugins.orbit.running.host;
    await local.write(new Map([["proof/a", "old"], ["proof/乔", 1], ["unrelated", 2]]));
    let refused;
    try { await local.write(new Map([["proof/a", "new"], ["b", () => {}]]), ["proof/乔"]); }
    catch (error) { refused = error.name; }
    const keys = await local.keys("proof/");
    const data = await local.read([...keys, "absent", "device"]);
    return { refused, keys, value: data.get("proof/a"), missing: data.has("absent"),
      private: data.get("device")?.privateKey?.extractable, signature: (await device.sign("probe", "line")).signature };
  });
  assert.deepEqual(result.keys, ["proof/a", "proof/乔"]);
  assert.equal(result.value, "old");
  assert.equal(result.refused, "DataCloneError");
  assert.equal(result.missing, false);
  assert.equal(result.private, false);
  assert.match(result.signature, /^[\w-]+$/);
}

async function secondWindow(host) {
  const same = await host.eval(async () => {
    const { workspace, plugins } = window.app;
    const leaf = workspace.openPopoutLeaf();
    try {
      return leaf.getRoot().win !== window && leaf.app.plugins.plugins.orbit.running.orbit === plugins.plugins.orbit.running.orbit;
    } finally { leaf.detach(); }
  });
  assert.ok(same);
}

async function writeFailures(host) {
  const failures = await host.eval(async () => {
    const fs = require("node:fs/promises"), rename = fs.rename;
    const { orbit } = window.app.plugins.plugins.orbit.running;
    const errors = [], shown = [];
    try {
      for (const code of ["ENOSPC", "EACCES"]) {
        fs.rename = async (from, to) => {
          if (!to.endsWith(".jsonl")) return rename(from, to);
          throw Object.assign(new Error(code), { code });
        };
        try {
          await orbit.me.call(orbit.named("runtime.switch-module"), { module: code, on: false, for: "person" }, { press: orbit.press() });
        } catch (error) { errors.push(error.message); }
        shown.push([...document.querySelectorAll(".notice, .orbit-toast-text")].map(node => node.textContent).join(" "), ...errors);
      }
    } finally { fs.rename = rename; }
    return { errors, notices: shown.join(" ") };
  });
  assert.equal(failures.errors.length, 2);
  assert.match(failures.notices, /Free space|腾出空间/);
  assert.match(failures.notices, /write access|写入权限/);
}

async function interrupt(host) {
  const hidden = await host.eval(async () => {
    const fs = require("node:fs/promises"), rename = fs.rename;
    const { orbit } = window.app.plugins.plugins.orbit.running;
    const staged = Promise.withResolvers();
    fs.rename = async (from, to) => {
      if (!to.endsWith(".jsonl")) return rename(from, to);
      staged.resolve(from.endsWith(".part"));
      return new Promise(() => {});
    };
    orbit.me.call(orbit.named("runtime.switch-module"), { module: "killed", on: false, for: "person" }, { press: orbit.press() }).then(
      () => staged.reject(new Error("rename not intercepted")), staged.reject);
    return staged.promise;
  });
  assert.ok(hidden);
  const copies = await host.eval(async () => await window.app.plugins.plugins.orbit.running.host.local.keys("recover/"));
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^recover\/log\/[^/]+\/[^/]+\.jsonl$/);
  assert.ok(host.pid > 0);
  process.kill(host.pid, "SIGKILL");
}

async function movePrompt(host, name) {
  const choice = await host.waitFor(() => {
    const button = document.querySelector(".notice button.mod-cta");
    if (!button) return null;
    const { left, top, width, height } = button.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    return left >= 0 && left + width <= innerWidth && button.contains(document.elementFromPoint(x, y))
      && !button.closest(".notice").getAnimations().length && { x, y };
  }, [], { timeout: 5000, label: "visible move prompt" });
  await host.screenshot(name);
  return choice;
}

async function confirmMove(host, expected) {
  const choice = await movePrompt(host, "desktop-move");
  for (const type of ["mousePressed", "mouseReleased"]) {
    await host.cdp.send("Input.dispatchMouseEvent", { type, ...choice, button: "left", clickCount: 1 });
  }
  await host.waitFor(id => window.app.plugins.plugins.orbit.running?.host.device.id === id, [expected.id],
    { timeout: 10000, label: "confirmed move" });
  const after = await host.eval(async () => {
    const { host, orbit } = window.app.plugins.plugins.orbit.running;
    return { person: orbit.person, key: host.device.key, draft: (await host.local.read(["proof/a"])).get("proof/a") };
  });
  assert.deepEqual(after, { person: expected.person, key: expected.key, draft: "old" });
}

async function refused(host, expected) {
  await disable(host);
  await host.eval(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...args) => {
      if (args[0] === "orbit:profile") throw new DOMException("Unavailable", "SecurityError");
      return open(...args);
    };
  });
  assert.equal((await enable(host)).stored["on.desktop"], false);
  await assert.rejects(act(host, "refused"));
  assert.ok(await host.eval(() => Boolean(document.querySelector(".notice, .orbit-toast-text"))));
  await disable(host);
  await host.eval(async () => {
    delete indexedDB.open;
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("orbit:profile");
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });
  const pending = await enable(host);
  assert.equal(pending.person, "unclaimed");
  assert.equal(pending.key, null);
  await host.waitFor(() => {
    const group = document.querySelector(".orbit-dialog [role=radiogroup]");
    return group?.querySelector("[role=radio]") && !group.querySelector('[aria-checked="true"]');
  }, [], { timeout: 5000, label: "recovery without a preselected author" });
  await host.eval(async person => window.app.plugins.plugins.orbit.running.pendingIdentity.choose(person), expected.person);
  const recovered = await host.waitFor(person => {
    const running = window.app.plugins.plugins.orbit.running;
    if (running?.orbit.person !== person || !running.host.device.key) return;
    const settings = running.orbit.part("orbit").of.collections[0];
    return { id: running.host.device.id, key: running.host.device.key, stored: running.orbit.me.get(settings, "orbit@" + (running.orbit.me.workspace.kind === "solo" ? "me" : person))?.values ?? {} };
  }, [expected.person], { timeout: 10000, label: "explicit author recovery" });
  assert.notEqual(recovered.key, expected.key);
  assert.notEqual(recovered.id, expected.id);
  assert.equal(recovered.stored["on.desktop"], false);
  assert.equal(recovered.stored["on.refused"], undefined);
  return recovered;
}

async function session(device, check) {
  const host = new Host(device, { log: console.log, shots: process.env.ORBIT_E2E_SHOTS });
  try {
    await check(host, await open(host));
  } finally {
    const report = await host.quit();
    assert.ok(report.gone && report.portClosed, JSON.stringify(report));
    assert.deepEqual(host.consoleErrors, []);
  }
}

const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "ground", login: "maint" }] });
try {
  const [device] = env.devices, config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  writePlugin(join(config, "plugins", "orbit"), files);

  let first;
  await session(device, async (host, initial) => {
    assert.equal(initial.person, initial.author);
    assert.ok(initial.name);
    assert.equal(initial.keeps, "power");
    assert.equal(initial.form, "computer");
    assert.deepEqual(initial.problems, []);
    const started = await host.eval(async () => {
      const { orbit } = window.app.plugins.plugins.orbit.running;
      await orbit.still();
      const { out } = await orbit.me.call(orbit.named("lifecycle.list-finds"), { of: "loose", limit: 1 });
      return { kind: orbit.me.workspace.kind, waits: out.waits, problems: orbit.problems.map(problem => problem.where) };
    });
    assert.deepEqual(started, { kind: "team", waits: null, problems: [] });
    console.log("Team startup: lifecycle checked references after attachment without errors");
    await storage(host);
    await contend(host);
    await secondWindow(host);
    assert.ok(await act(host, "desktop"));
    await writeFailures(host);
    await disable(host);
    first = await enable(host);
    assert.equal(first.stored["on.ENOSPC"], undefined);
    assert.equal(first.stored["on.EACCES"], undefined);
    assert.equal(first.id, initial.id);
    assert.equal(first.key, initial.key);
    assert.equal(first.stored["on.desktop"], false);
    console.log("Desktop: two windows, transactional rollback, non-exportable signing key, act and reload");
    await interrupt(host);
  });
  const expectedStored = { ...first.stored, "on.killed": false };
  const moved = { ...device, vault: join(device.dir, "vault-moved") };
  await rename(device.vault, moved.vault);
  await session(moved, async (host, current) => {
    assert.deepEqual(
      [current.form, current.keeps, current.id, current.key, current.person, current.author, current.name],
      [first.form, first.keeps, first.id, first.key, first.person, first.author, first.name]);
    assert.deepEqual(current.stored, expectedStored);
    assert.equal(await host.eval(async () => (await window.app.plugins.plugins.orbit.running.host.local.read(["proof/a"])).get("proof/a")), "old");
    await disable(host);
    console.log("A kill after the recovery copy and at rename, and a moved vault, preserve the last complete act, local data and key");
  });
  const copy = { ...device, vault: join(device.dir, "vault-copy") };
  await cp(moved.vault, copy.vault, { recursive: true });
  await session(copy, async (host, current) => {
    assert.notEqual(current.id, first.id);
    assert.notEqual(current.person, first.person);
    assert.notEqual(current.key, first.key);
    assert.deepEqual(current.stored, expectedStored);
    await confirmMove(host, first);
    const recovered = await refused(host, first);
    assert.notEqual(recovered.id, current.id);
    assert.ok(await act(host, "fresh"));
    console.log("A copied vault gets its own key; refused and deleted databases recover records from files");
    await disable(host);
    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const before = await host.eval(() => performance.timeOrigin);
    await host.eval(() => window.app.emulateMobile(true));
    await host.waitFor(origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady, [before],
      { timeout: 20000, label: "phone emulation" });
    await host.enablePlugins([]);
    const phone = await enable(host);
    assert.equal(phone.form, "phone");
    assert.equal(phone.keeps, "app");
    await movePrompt(host, "phone-copy");
    assert.ok(await act(host, "phone"));
    await disable(host);
    const next = await enable(host);
    assert.equal(next.id, phone.id);
    assert.equal(next.stored["on.phone"], false);
    assert.equal(next.stored["on.desktop"], false);
    await disable(host);
    console.log("Phone emulation: local checkpoint, act, reload, no live lock or timer after unload");
  });
} finally {
  await destroyEnv(env.root);
}
