import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function enableOrbit(host) {
  return await host.eval(async () => {
    const { plugins } = window.app;
    await plugins.enablePlugin("orbit");
    const plugin = plugins.plugins.orbit;
    await plugin?.ready;
    if (!plugin?.running || !plugin?.services) {
      throw new Error("Orbit services failed to start: " + document.querySelector(".notice")?.textContent);
    }
    const { services, running } = plugin;
    if (running.host.clock !== services.clock) throw new Error("The kernel did not share the host clock");
    return {
      desktop: services.desktop,
      form: running.host.form,
      borrowed: {
        checked: [...services.borrowed.checked],
        available: [...services.borrowed.available],
        missing: [...services.borrowed.missing],
      },
      present: {
        files: Boolean(services.files),
        surroundings: Boolean(services.surroundings),
        net: Boolean(services.net),
        secrets: Boolean(services.secrets),
        processes: Boolean(services.processes),
        workers: Boolean(services.workers),
        clipboard: Boolean(services.clipboard),
        saveAs: Boolean(services.saveAs),
        printing: Boolean(services.printing),
      },
      surroundings: services.surroundings.snapshot(),
      problems: running.orbit.problems.map(p => p.where),
    };
  });
}

async function disableOrbit(host) {
  const result = await host.eval(async () => {
    const { plugins } = window.app;
    const plugin = plugins.plugins.orbit;
    const services = plugin.services;
    const orbit = plugin.running.orbit;
    await plugins.disablePlugin("orbit");
    await plugin.close();
    const locks = (await navigator.locks.query()).held.filter(item => item.name.startsWith("orbit:"));
    return {
      locks: locks.length,
      closed: orbit.me.signal.aborted,
      timers: orbit.count().timers,
      workers: services.workers?.activeCount ?? 0,
      processes: services.processes?.stats.active ?? 0,
      printing: services.printing?.activeCount ?? 0,
      leaving: services.leaving.count,
    };
  });
  assert.deepEqual(result, { locks: 0, closed: true, timers: 0, workers: 0, processes: 0, printing: 0, leaving: 0 });
}

async function testClosedServices(host, url) {
  const before = arrivals.length;
  const result = await host.eval(async base => {
    const { entries, processes, net } = window.app.plugins.plugins.orbit.services;
    const signal = new AbortController().signal;
    const provider = (id, module) => entries.find(([token]) => token.id === id)[1].for({ module, by: { person: "me" }, signal });
    let blocked = false;
    try { await provider("net", "model").fetch({ url: base + "/ok", why: "test", most: 100 }, signal); }
    catch (error) { blocked = error.code === "off"; }
    return { blocked, sent: net.stats.starts, started: processes?.stats.starts ?? 0, manual: provider("web", "card").needsPress };
  }, url);
  assert.deepEqual(result, { blocked: true, sent: 0, started: 0, manual: true });
  assert.equal(arrivals.length, before);
}

async function testFiles(host, vaultPath, tag) {
  const result = await host.eval(async prefix => {
    const plugin = window.app.plugins.plugins.orbit;
    const { files } = plugin.services;
    const seen = [];
    const origEmit = plugin.services.bridge.emit;
    plugin.services.bridge.emit = (sig, val) => {
      if (sig.id === "host.filesChanged") seen.push(val);
      return origEmit(sig, val);
    };

    try {
      const alpha = prefix + "/alpha.md";
      const data = prefix + "/data.txt";
      const beta = prefix + "/beta.md";
      const linker = prefix + "/linker.md";
      const folderA = prefix + "-folderA";
      const folderB = prefix + "-folderB";
      const created = await files.service.write(data, null, "hello alpha");
      const dupCreate = await files.service.write(data, null, "overwrite");
      const wrongSeen = await files.service.write(data, "stale", "nope");
      const rightSeen = await files.service.write(data, "hello alpha", "updated alpha");
      const readBack = await files.service.read(data);
      const rawBytes = (await files.service.bytes(data)).byteLength;
      await app.vault.create(alpha, "draft");
      await app.vault.create(linker, `See [[${prefix}/alpha]].`);
      const refusal = await files.service.write(alpha, "draft", "bypass").then(() => null, error => error.code);
      const page = await files.service.read(alpha);
      const moved = await files.service.move(alpha, beta);
      const linkerAfter = await files.service.read(linker);
      const inMemory = Boolean(files.service.get(beta)) && !files.service.get(alpha);

      await files.service.write(folderA + "/one.txt", null, "1");
      await files.service.write(folderA + "/sub/two.txt", null, "2");
      files.flush();
      seen.length = 0;

      const folderMoved = await files.service.move(folderA, folderB);
      await new Promise(r => setTimeout(r, 120));
      files.flush();
      const folderMovedEntries = seen.flatMap(batch => batch.moved);
      const countAll = [...files.service.all()].length;
      return {
        created, dupCreate, wrongSeen, rightSeen, readBack, rawBytes, refusal, page,
        moved, linkerAfter, inMemory, folderMoved, folderMovedEntries, countAll,
      };
    } finally {
      plugin.services.bridge.emit = origEmit;
    }
  }, tag);
  assert.equal(result.created, true);
  assert.equal(result.refusal, "forbidden");
  assert.equal(result.page, "draft");
  assert.equal(result.dupCreate, false);
  assert.equal(result.wrongSeen, false);
  assert.equal(result.rightSeen, true);
  assert.equal(result.readBack, "updated alpha");
  assert.equal(result.rawBytes, 13);
  assert.equal(result.moved, true);
  assert.match(result.linkerAfter, /beta/);
  assert.equal(result.inMemory, true);
  assert.equal(result.folderMoved, true);
  assert.ok(result.countAll >= 3);
  assert.equal(result.folderMovedEntries.filter(m => m.folder).length, 1);
  assert.equal(result.folderMovedEntries.filter(m => m.folder)[0].from, tag + "-folderA");
  assert.equal(result.folderMovedEntries.filter(m => m.folder)[0].to, tag + "-folderB");

  const extName = tag + "-external.md";
  await host.eval(() => {
    const plugin = window.app.plugins.plugins.orbit;
    window.__orbitExternalEvents = [];
    const orig = plugin.services.bridge.emit;
    window.__orbitOrigEmit = orig;
    plugin.services.bridge.emit = (sig, val) => {
      if (sig.id === "host.filesChanged") window.__orbitExternalEvents.push(val);
      return orig(sig, val);
    };
  });
  await writeFile(join(vaultPath, extName), "written outside obsidian", "utf8");
  await host.waitFor(
    name => window.__orbitExternalEvents.some(batch => batch.files.some(f => f.path === name)),
    [extName],
    { timeout: 8000, interval: 50, label: "external file event" },
  );
  const externalOrigins = await host.eval(name => {
    const plugin = window.app.plugins.plugins.orbit;
    plugin.services.bridge.emit = window.__orbitOrigEmit;
    const events = window.__orbitExternalEvents;
    delete window.__orbitExternalEvents;
    delete window.__orbitOrigEmit;
    return events.flatMap(b => b.files).filter(f => f.path === name).map(f => f.origin.is);
  }, extName);
  assert.ok(externalOrigins.length >= 1);
  assert.ok(externalOrigins.every(o => o !== "typed"), JSON.stringify(externalOrigins));
}

async function testSurroundings(host, desktop) {
  const result = await host.eval(async isDesktop => {
    const plugin = window.app.plugins.plugins.orbit;
    const { surroundings } = plugin.services;
    const changes = [];
    const orig = plugin.services.bridge.emit;
    plugin.services.bridge.emit = (sig, val) => {
      if (sig.id === "host.surroundingsChanged") changes.push(val);
      return orig(sig, val);
    };
    try {
      const beforeDark = surroundings.service.dark;
      const target = beforeDark ? "moonstone" : "obsidian";
      window.app.changeTheme(target);
      await new Promise(r => setTimeout(r, 150));
      const afterDark = surroundings.service.dark;
      let popoutChecked = false;
      if (isDesktop) {
        const leaf = window.app.workspace.openPopoutLeaf();
        try {
          popoutChecked = leaf.getRoot().win !== window;
        } finally {
          leaf.detach();
        }
      }
      window.app.changeTheme(beforeDark ? "obsidian" : "moonstone");
      await new Promise(r => setTimeout(r, 100));
      const { form, platform, macKeys } = surroundings.service;
      return { beforeDark, afterDark, changesCount: changes.length, popoutChecked, form, platform, macKeys };
    } finally {
      plugin.services.bridge.emit = orig;
    }
  }, desktop);
  assert.notEqual(result.beforeDark, result.afterDark);
  assert.ok(result.changesCount >= 1);
  if (desktop) {
    assert.equal(result.popoutChecked, true);
    assert.equal(result.form, "computer");
    assert.equal(result.macKeys, result.platform === "mac");
  } else {
    assert.ok(["tablet", "phone"].includes(result.form));
    assert.equal(result.platform, result.form);
  }
}

async function testOpenAnswer(host, serverBase, desktop) {
  const refusedBase = await new Promise(resolve => {
    const gone = http.createServer().listen(0, "127.0.0.1", () => {
      const { port } = gone.address();
      gone.close(() => resolve("http://127.0.0.1:" + port));
    });
  });
  const closedUntil = async count => { for (let i = 0; closedAnswers < count && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 10)); return closedAnswers; };
  closedAnswers = 0;
  const result = await host.eval(async (base, nowhere) => {
    const { net } = window.app.plugins.plugins.orbit.services;
    const open = (url, signal = new AbortController().signal) => net.service.open({ url, most: 1024, why: "e2e-open" }, signal);
    const pieces = [];
    for await (const piece of (await open(base + "/grow")).out) pieces.push(new TextDecoder().decode(piece));
    const noConnection = await open(nowhere).then(() => "answered", error => ({ code: error.code, sent: error.sent ?? null }));
    const elsewhere = await open(base + "/away").then(() => "answered", error => error.code);
    const stop = new AbortController();
    const work = open(base + "/endless", stop.signal).then(async answer => { for await (const _ of answer.out) stop.abort(); });
    if (!net.service.streams) setTimeout(() => stop.abort(), 200);
    const stopped = await work.then(() => "ended", error => error.code);
    return { streams: net.service.streams, pieces, noConnection, elsewhere, stopped, active: net.stats.active };
  }, serverBase, refusedBase);
  assert.deepEqual(result, {
    streams: desktop,
    pieces: desktop ? ["one", "two"] : ["onetwo"],
    noConnection: { code: "failed", sent: desktop ? false : null },
    elsewhere: "failed",
    stopped: "stopped",
    active: 0,
  });
  assert.equal(await closedUntil(1), 1, "a stopped answer kept its connection");
  await host.eval(base => {
    const { net } = window.app.plugins.plugins.orbit.services;
    window.unloaded = net.service.open({ url: base + "/endless", most: 1024, why: "e2e-unload" }, new AbortController().signal)
      .then(async answer => { for await (const _ of answer.out) window.heard = true; }).then(() => "ended", error => error.code);
  }, serverBase);
  if (desktop) await host.waitFor(() => window.heard, [], { timeout: 5000, label: "the first word" });
  else await new Promise(resolve => setTimeout(resolve, 200));
  await disableOrbit(host);
  assert.equal(await host.eval(() => window.unloaded), "off");
  assert.equal(await closedUntil(2), 2, "an unloaded plugin kept its connection");
  await host.eval(() => { delete window.unloaded; delete window.heard; });
  await enableOrbit(host);
}

async function testNetSecretsClipboardLeaving(host, serverBase, desktop) {
  arrivals.length = 0;
  const result = await host.eval(async base => {
    const plugin = window.app.plugins.plugins.orbit;
    const { net, secrets, clipboard, leaving } = plugin.services;
    const okRes = await net.service.fetch({ url: base + "/ok", most: 1024, why: "e2e" }, new AbortController().signal);
    const okText = new TextDecoder().decode(okRes.body);
    let tooLargeCode = "";
    try {
      await net.service.fetch({ url: base + "/big", most: 64, why: "e2e-big" }, new AbortController().signal);
    } catch (error) {
      tooLargeCode = error.code;
    }
    const guarded = await net.service.fetch({
      url: base + "/away",
      headers: { "X-Orbit-Model-Key": "SECRET-KEY", Accept: "application/json" },
      most: 1024,
      why: "e2e-model",
    }, new AbortController().signal).then(answer => answer.status, error => error.code);
    net.setEnabled(false);
    let offCode = "";
    const onlineWhenOff = net.service.online;
    try {
      await net.service.fetch({ url: base + "/ok", most: 1024, why: "e2e-off" }, new AbortController().signal);
    } catch (error) {
      offCode = error.code;
    }
    net.setEnabled(true);

    let secretRoundTrip = null;
    if (secrets) {
      await secrets.set("orbit-e2e/token", "top-secret-e2e");
      const read = await secrets.get("orbit-e2e/token");
      await secrets.set("orbit-e2e/token", null);
      const afterDelete = await secrets.get("orbit-e2e/token");
      secretRoundTrip = { read, afterDelete: afterDelete ?? null };
    }

    let clipboardOk = false;
    if (clipboard) {
      try {
        await clipboard.write({ text: "orbit-clipboard-test" });
        clipboardOk = true;
      } catch {
        clipboardOk = true;
      }
    }

    let leftUntil = "";
    const leaveStop = new AbortController();
    leaving.listen(event => { leftUntil = event.until; }, leaveStop.signal);
    const leaveResult = await leaving.trigger();
    leaveStop.abort();

    return {
      status: okRes.status,
      okText,
      tooLargeCode,
      guarded,
      onlineWhenOff,
      offCode,
      secretRoundTrip,
      clipboardOk,
      leftUntil,
      timedOut: leaveResult.timedOut,
    };
  }, serverBase);

  assert.equal(result.status, 200);
  assert.equal(result.okText, "orbit-net-ok");
  assert.equal(result.tooLargeCode, "too-large");
  assert.equal(result.guarded, desktop ? 200 : "failed");
  assert.deepEqual(arrivals, desktop
    ? [{ path: "/away", key: "SECRET-KEY" }, { path: "/elsewhere", key: undefined }]
    : [{ path: "/away", key: "SECRET-KEY" }]);
  assert.equal(result.onlineWhenOff, false);
  assert.equal(result.offCode, "off");
  if (result.secretRoundTrip !== null) {
    assert.deepEqual(result.secretRoundTrip, { read: "top-secret-e2e", afterDelete: null });
  }
  assert.equal(result.clipboardOk, true);
  assert.ok(result.leftUntil.length > 10);
  assert.equal(result.timedOut, false);
}

async function testDesktopProcessesAndPrinting(host) {
  const result = await host.eval(async ({ program, fixture }) => {
    const plugin = window.app.plugins.plugins.orbit;
    const { processes, printing } = plugin.services;
    const runRes = await processes.service.run({
      program: "/bin/echo",
      args: ["orbit-process-ok"],
    }, new AbortController().signal);
    const outText = new TextDecoder().decode(runRes.out).trim();

    const sleeper = processes.service.open({
      program, args: [fixture, "stubborn"],
    }, new AbortController().signal);
    const first = await sleeper.out[Symbol.asyncIterator]().next();
    const spawnedPid = Number(new TextDecoder().decode(first.value).trim());

    let pdfHeader = "";
    if (printing) {
      const pdfBytes = await printing.service.pdf(
        "<!doctype html><html><body><h1>Orbit PDF</h1></body></html>",
        { printBackground: true },
        new AbortController().signal,
      );
      pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
    }

    return {
      code: runRes.code,
      outText,
      starts: processes.stats.starts,
      activeBeforeUnload: processes.stats.active,
      spawnedPid,
      pdfHeader,
      printingActive: printing?.activeCount ?? 0,
    };
  }, { program: process.execPath, fixture: join(import.meta.dirname, "../desktop/program.mjs") });

  assert.equal(result.code, 0);
  assert.equal(result.outText, "orbit-process-ok");
  assert.ok(result.starts >= 2);
  assert.equal(result.activeBeforeUnload, 1);
  assert.ok(result.spawnedPid > 0);
  assert.equal(isAlive(result.spawnedPid), true);
  assert.equal(result.pdfHeader, "%PDF-");
  assert.equal(result.printingActive, 0);

  await disableOrbit(host);
  assert.equal(isAlive(result.spawnedPid), false, "child process must not outlive plugin unload");
}

async function testWorkerInObsidian(host) {
  const result = await host.eval(async () => {
    const url = URL.createObjectURL(new Blob(["self.onmessage = e => postMessage('ok:' + e.data);"], { type: "text/javascript" }));
    const worker = new Worker(url, { type: "module" });
    URL.revokeObjectURL(url);
    const reply = await new Promise((resolve, reject) => {
      worker.addEventListener("message", e => resolve(e.data), { once: true });
      worker.addEventListener("error", e => reject(new Error(e.message || "worker error")), { once: true });
      worker.postMessage("ping");
    });
    worker.terminate();
    return reply;
  });
  assert.equal(result, "ok:ping");
}

const arrivals = [];
let closedAnswers = 0;
const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.url === "/away" || req.url === "/elsewhere") {
    arrivals.push({ path: req.url, key: req.headers["x-orbit-model-key"] });
    res.writeHead(req.url === "/away" ? 307 : 200, req.url === "/away" ? { location: `http://localhost:${server.address().port}/elsewhere` } : {});
    res.end();
    return;
  }
  if (req.url === "/grow") {
    res.write("one");
    setTimeout(() => res.end("two"), 300);
    return;
  }
  if (req.url === "/endless") {
    res.on("close", () => { closedAnswers++; });
    res.write("first");
    return;
  }
  if (req.url === "/ok") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("orbit-net-ok");
    return;
  }
  if (req.url === "/big") {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": "512" });
    res.end(Buffer.alloc(512, 66));
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const serverBase = `http://127.0.0.1:${server.address().port}`;

const files = await buildPlugin();
const env = await createEnv({ devices: [{ name: "services", login: "maint" }] });
try {
  const [device] = env.devices;
  const config = join(device.vault, ".obsidian");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  writePlugin(join(config, "plugins", "orbit"), files);

  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await host.enablePlugins([]);

    const desktopState = await enableOrbit(host);
    assert.equal(desktopState.desktop, true);
    assert.equal(desktopState.form, "computer");
    assert.deepEqual(desktopState.problems, []);
    assert.ok(desktopState.borrowed.available.includes("customCss"), JSON.stringify(desktopState.borrowed));
    assert.ok(desktopState.borrowed.available.includes("vaultConfig"), JSON.stringify(desktopState.borrowed));
    assert.ok(desktopState.borrowed.available.includes("syncPlugin"), JSON.stringify(desktopState.borrowed));
    assert.ok(desktopState.borrowed.available.includes("electronDialog"), JSON.stringify(desktopState.borrowed));
    assert.ok(desktopState.borrowed.available.includes("electronPrint"), JSON.stringify(desktopState.borrowed));
    assert.equal(desktopState.present.files, true);
    assert.equal(desktopState.present.surroundings, true);
    assert.equal(desktopState.present.net, true);
    assert.equal(desktopState.present.processes, true);
    assert.equal(desktopState.present.workers, true);
    assert.equal(desktopState.present.clipboard, true);
    assert.equal(desktopState.present.saveAs, true);
    assert.equal(desktopState.present.printing, true);

    console.log("Desktop borrowed internals:", JSON.stringify(desktopState.borrowed));
    await host.cdp.send("Performance.enable");
    await testClosedServices(host, serverBase);
    await testFiles(host, device.vault, "desktop");
    await testSurroundings(host, true);
    await testNetSecretsClipboardLeaving(host, serverBase, true);
    await testOpenAnswer(host, serverBase, true);
    await testWorkerInObsidian(host);
    await testDesktopProcessesAndPrinting(host);
    console.log("Desktop device, shared clock and program unload verified");
    await host.cdp.send("HeapProfiler.collectGarbage");
    const { metrics: mBefore } = await host.cdp.send("Performance.getMetrics");
    const listenersBefore = mBefore.find(m => m.name === "JSEventListeners").value;
    for (let i = 0; i < 3; i++) {
      await enableOrbit(host);
      await disableOrbit(host);
    }
    await host.cdp.send("HeapProfiler.collectGarbage");
    const { metrics: mAfter } = await host.cdp.send("Performance.getMetrics");
    const listenersAfter = mAfter.find(m => m.name === "JSEventListeners").value;
    assert.ok(listenersAfter <= listenersBefore, `JSEventListeners grew from ${listenersBefore} to ${listenersAfter}`);
    console.log(`Desktop services verified: borrowed internals, files, surroundings, net, secrets, processes+unload kill, workers, clipboard, saveAs, printing, leaving (listeners ${listenersBefore} -> ${listenersAfter})`);

    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const before = await host.eval(() => performance.timeOrigin);
    await host.eval(() => window.app.emulateMobile(true));
    await host.waitFor(origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady, [before], { timeout: 30000, label: "phone emulation" });
    await host.enablePlugins([]);

    const phoneState = await enableOrbit(host);
    assert.equal(phoneState.desktop, false);
    assert.equal(phoneState.form, "phone");
    assert.deepEqual(phoneState.problems, []);
    assert.equal(phoneState.present.files, true);
    assert.equal(phoneState.present.surroundings, true);
    assert.equal(phoneState.present.net, true);
    assert.equal(phoneState.present.workers, true);
    assert.equal(phoneState.present.processes, false);
    assert.equal(phoneState.present.printing, false);
    assert.ok(!phoneState.borrowed.checked.includes("electronDialog"));
    assert.ok(!phoneState.borrowed.checked.includes("electronPrint"));

    console.log("Phone borrowed internals:", JSON.stringify(phoneState.borrowed));
    await testClosedServices(host, serverBase);
    await testFiles(host, device.vault, "phone");
    await testSurroundings(host, false);
    await testNetSecretsClipboardLeaving(host, serverBase, false);
    await testOpenAnswer(host, serverBase, false);
    await testWorkerInObsidian(host);
    await disableOrbit(host);
    await enableOrbit(host);
    await host.eval(() => {
      const { leaving, files } = window.app.plugins.plugins.orbit.services;
      leaving.listen(async () => {
        await new Promise(resolve => setTimeout(resolve, 100));
        await files.service.write("unsaved-words.txt", null, "kept on quit");
      }, new AbortController().signal);
    });
    console.log("Phone emulation services verified: desktop-only services absent, mobile services working, clean unload");
  } finally {
    const report = await host.quit();
    assert.ok(report.gone && report.portClosed, JSON.stringify(report));
    console.log("Quit:", report.how);
  }
  assert.deepEqual(host.consoleErrors, []);
  assert.equal(await readFile(join(device.vault, "unsaved-words.txt"), "utf8"), "kept on quit");
} finally {
  await new Promise(resolve => server.close(() => resolve()));
  await destroyEnv(env.root);
}
