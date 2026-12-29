import assert from "node:assert/strict";
import { copyFile, cp, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";
import { closeFirstStart } from "../pages/first-start.mjs";

async function enable(host) {
  await host.enablePlugins([]);
  await host.eval(async () => {
    await app.plugins.enablePlugin("orbit");
    await app.plugins.plugins.orbit?.ready;
    if (!app.plugins.plugins.orbit?.running) throw Error("Host services did not load");
  });
  await closeFirstStart(host);
}

async function incomingFolder(host, device) {
  const folder = join(device.dir, "incoming");
  await mkdir(folder);
  for (let i = 0; i < 200; i++) await writeFile(join(folder, i + ".txt"), String(i));
  await host.eval(() => {
    const { files, bridge } = app.plugins.plugins.orbit.services;
    files.flush();
    const send = bridge.emit;
    const batches = [];
    bridge.emit = (sig, detail) => {
      if (sig.id === "host.filesChanged") {
        const count = detail.files.filter(item => item.path.startsWith("incoming/")).length;
        if (count) batches.push(count);
      }
      return send(sig, detail);
    };
    window.finishBatch = () => {
      files.flush();
      bridge.emit = send;
      delete window.finishBatch;
      return batches;
    };
  });
  await rename(folder, join(device.vault, "incoming"));
  await host.waitFor(() => [...app.plugins.plugins.orbit.services.files.service.all()]
    .filter(file => file.path.startsWith("incoming/")).length === 200, [], { timeout: 8000, label: "incoming folder" });
  return await host.eval(() => window.finishBatch());
}

async function concurrentWrite(host) {
  return await host.eval(async () => {
    const { vault } = app;
    const { service } = app.plugins.plugins.orbit.services.files;
    const file = await vault.create(app.plugins.plugins.orbit.services.desktop ? "shared.txt" : "phone-shared.txt", "base");
    const process = vault.process;
    const read = vault.read;
    let intervened = false;
    vault.process = async function (target, ...args) {
      if (!intervened && target === file) {
        intervened = true;
        await vault.modify(file, "newer");
      }
      return process.call(this, target, ...args);
    };
    vault.read = async function (target, ...args) {
      const value = await read.call(this, target, ...args);
      if (!intervened && target === file) {
        intervened = true;
        await vault.modify(file, "newer");
      }
      return value;
    };
    try {
      const wrote = await service.write(file.path, "base", "stale");
      const result = await vault.adapter.read(file.path);
      return { wrote, intervened, result };
    } finally {
      vault.read = read;
      vault.process = process;
    }
  });
}

async function cancelledInput(host) {
  await host.eval(async () => {
    const file = await app.vault.create(app.plugins.plugins.orbit.services.desktop ? "editor.md" : "phone-editor.md", "base");
    await app.workspace.getLeaf().openFile(file, { state: { mode: "source" } });
    const { files, bridge } = app.plugins.plugins.orbit.services;
    files.flush();
    const send = bridge.emit;
    window.observed = { trusted: false };
    bridge.emit = (sig, detail) => {
      if (sig.id === "host.filesChanged") {
        for (const item of detail.files) if (item.path === file.path) window.observed.origin = item.origin.is;
      }
      return send(sig, detail);
    };
    window.finishInput = async () => {
      try {
        await app.vault.modify(file, "from a different writer");
        files.flush();
        return { ...window.observed, active: app.workspace.getActiveFile()?.path };
      } finally {
        bridge.emit = send;
        delete window.observed;
        delete window.finishInput;
      }
    };
  });
  await host.waitFor(() => document.querySelector(".workspace-leaf.mod-active .cm-content") != null, [], { timeout: 3000, label: "note editor" });
  await host.eval(() => {
    const editor = document.querySelector(".workspace-leaf.mod-active .cm-content");
    editor.focus();
    document.addEventListener("beforeinput", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      window.observed.trusted = event.isTrusted && event.defaultPrevented;
    }, { capture: true, once: true });
  });
  await host.cdp.send("Input.insertText", { text: "x" });
  return await host.eval(() => window.finishInput());
}

async function committedInput(host) {
  await host.eval(async () => {
    const file = await app.vault.create(app.plugins.plugins.orbit.services.desktop ? "actual.md" : "phone-actual.md", "start");
    await app.workspace.getLeaf().openFile(file, { state: { mode: "source" } });
    const { files, bridge } = app.plugins.plugins.orbit.services;
    files.flush();
    const emit = bridge.emit;
    window.savedEdits = [];
    bridge.emit = (sig, detail) => {
      if (sig.id === "host.filesChanged") {
        for (const item of detail.files) if (item.path === file.path) window.savedEdits.push(item.origin.is);
      }
      return emit(sig, detail);
    };
    window.finishEdits = async () => {
      bridge.emit = emit;
      const origins = window.savedEdits;
      delete window.savedEdits;
      delete window.finishEdits;
      return { origins, text: await app.vault.read(file) };
    };
  });
  await host.waitFor(() => document.querySelector(".workspace-leaf.mod-active .cm-content")?.textContent.includes("start"),
    [], { timeout: 3000, label: "actual page" });
  await host.eval(() => document.querySelector(".workspace-leaf.mod-active .cm-content").focus());
  await host.cdp.send("Input.insertText", { text: "human" });
  await host.waitFor(() => window.savedEdits.length > 0, [], { timeout: 5000, label: "saved editor input" });
  return await host.eval(() => window.finishEdits());
}

async function leaving(host) {
  return await host.eval(async () => {
    const plugin = app.plugins.plugins.orbit;
    const { leaving } = plugin.services;
    const signal = plugin.leavingSignal;
    let started = false;
    let saved = false;
    plugin.running.orbit.me.on(signal, async () => {
      started = true;
      await new Promise(resolve => setTimeout(resolve, 100));
      saved = true;
    });
    const { timedOut } = await leaving.trigger();
    const atReturn = { started, saved, timedOut };
    await new Promise(resolve => setTimeout(resolve, 150));
    return atReturn;
  });
}

async function failedStartup(host) {
  const result = await host.eval(async () => {
    const { createServices } = app.plugins.plugins.orbit;
    const pending = new Set();
    const cases = [];
    for (const interrupt of ["modify", "window-open", "editor"]) {
      const on = name => {
        if (name === interrupt) throw Error(name);
        const ref = { name };
        pending.add(ref);
        return ref;
      };
      const offref = ref => pending.delete(ref);
      const broken = {
        isMobile: app.isMobile,
        vault: { adapter: app.vault.adapter, getAllLoadedFiles: () => [], on, offref },
        workspace: { on, offref, onLayoutReady: ready => ready() },
      };
      try {
        await createServices({ app: broken, registerEditorExtension: () => { throw Error("editor"); } });
      } catch (error) {
        cases.push([error.message, pending.size]);
      }
    }
    return cases;
  });
  assert.deepEqual(result, [["modify", 0], ["window-open", 0], ["editor", 0]]);
  return result;
}

async function workerChecks(host) {
  const result = await host.eval(async () => {
    const { workers } = app.plugins.plugins.orbit.services;
    const life = new AbortController();
    const channel = workers.service.start("proof", life.signal);
    const bytes = new ArrayBuffer(8);
    channel.post(bytes, [bytes]);
    const it = channel.messages[Symbol.asyncIterator]();
    const size = (await it.next()).value;
    const marker = "private-fixture";
    channel.post(marker);
    const failure = await it.next().then(() => ({}), error => ({
      code: error.code,
      hidden: !JSON.stringify([error.message, error.says, error.detail]).includes(marker),
    }));
    life.abort();
    return { size, sender: bytes.byteLength, active: workers.activeCount, ...failure };
  });
  assert.deepEqual(result, { size: 8, sender: 0, active: 0, code: "failed", hidden: true });
  return result;
}

async function phoneNet(host) {
  const arrived = Promise.withResolvers();
  let closed = false;
  const server = createServer((_, res) => {
    res.on("close", () => { closed = true; });
    res.writeHead(200, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    res.write("ongoing");
    arrived.resolve(true);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await host.eval(url => {
      const { net, desktop } = app.plugins.plugins.orbit.services;
      if (desktop) throw Error("Expected phone");
      window.stopped = net.service.fetch({ url, most: 100, why: "test unload" }, new AbortController().signal)
        .then(() => "answered", reason => reason.code);
    }, "http://127.0.0.1:" + server.address().port + "/");
    const received = await Promise.race([arrived.promise, delay(3000, false, { ref: false })]);
    const after = await host.eval(async () => {
      const plugin = app.plugins.plugins.orbit;
      const { net } = plugin.services;
      const before = net.stats.active;
      await app.plugins.disablePlugin("orbit");
      await plugin.close();
      const answer = await window.stopped;
      delete window.stopped;
      return { before, answer, active: net.stats.active };
    });
    await delay(250);
    return { received, closed, ...after };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkDevice(host, prefix) {
  const write = await concurrentWrite(host);
  const input = await cancelledInput(host);
  const edit = await committedInput(host);
  const departure = await leaving(host);
  const worker = await workerChecks(host);
  const partial = await failedStartup(host);
  assert.deepEqual(write, { wrote: false, intervened: true, result: "newer" });
  assert.ok(input.trusted && input.active === prefix + "editor.md", JSON.stringify(input));
  assert.ok(["other", "carrier"].includes(input.origin), JSON.stringify(input));
  assert.ok(edit.origins.includes("typed") && edit.text.includes("human"), JSON.stringify(edit));
  assert.deepEqual(departure, { started: true, saved: true, timedOut: false });
  return { write, input, edit, departure, worker, partial };
}

const env = await createEnv({ devices: [{ name: "device-races", login: "maint" }] });
const results = {};
try {
  const [device] = env.devices;
  const config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  const source = join(import.meta.dirname, "../../..");
  const probe = join(device.dir, "probe");
  await cp(join(source, "src"), join(probe, "src"), { recursive: true });
  await copyFile(join(source, "manifest.json"), join(probe, "manifest.json"));
  await writeFile(join(probe, "src/workers/proof.ts"), `
    self.onmessage = event => {
      if (typeof event.data === "string") throw Error(event.data);
      postMessage(event.data.byteLength);
    };
  `);
  await symlink(join(source, "../../node_modules"), join(probe, "node_modules"));
  await rename(join(probe, "src/main.ts"), join(probe, "src/runtime.ts"));
  await writeFile(join(probe, "src/main.ts"), `
    import OrbitPlugin from "./runtime.ts";
    import { leaving } from "./kernel/index.ts";
    import { createHostServices } from "./platform/services/obsidian.ts";
    export default class extends OrbitPlugin {
      leavingSignal = leaving;
      createServices = createHostServices;
    }
  `);
  writePlugin(join(config, "plugins", "orbit"), await buildPlugin(probe));
  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await enable(host);
    results.batches = await incomingFolder(host, device);
    results.desktop = await checkDevice(host, "");
    await host.eval(async () => {
      const plugin = app.plugins.plugins.orbit;
      await app.plugins.disablePlugin("orbit");
      await plugin.close();
    });
    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const before = await host.eval(() => performance.timeOrigin);
    await host.eval(() => app.emulateMobile(true));
    await host.waitFor(origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady, [before], { timeout: 30000, label: "phone emulation" });
    await enable(host);
    results.phone = await checkDevice(host, "phone-");
    results.net = await phoneNet(host);
  } finally {
    console.log("Device race observations:", JSON.stringify(results));
    const quit = await host.quit();
    assert.ok(quit.gone && quit.portClosed);
  }
} finally {
  await destroyEnv(env.root);
}
assert.deepEqual({
  oneBatch: results.batches.length === 1 && results.batches[0] === 200,
  phoneTransportClosed: results.net.received && results.net.before === 1 && results.net.closed && results.net.active === 0,
}, {
  oneBatch: true,
  phoneTransportClosed: true,
});
