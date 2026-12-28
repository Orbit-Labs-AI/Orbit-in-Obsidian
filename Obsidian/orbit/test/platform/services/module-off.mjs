import assert from "node:assert/strict";
import { copyFile, cp, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createEnv, destroyEnv } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../../scripts/build.ts";

let opened = 0, closed = 0;
const server = createServer((_, res) => {
  opened++;
  res.on("close", () => { closed++; });
  res.writeHead(200, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
  res.write("first");
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port + "/";
const until = async (true_, label) => {
  for (let i = 0; !true_(); i++) {
    assert.ok(i < 300, label);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

async function holds(host, desktop) {
  await host.enablePlugins([]);
  await host.eval(() => window.app.plugins.enablePlugin("orbit"));
  const [openedBefore, closedBefore] = [opened, closed];
  const begun = await host.eval(async url => {
    const plugin = window.app.plugins.plugins.orbit;
    await plugin.ready;
    const { orbit } = plugin.running;
    await orbit.part("holder").start();
    const { net, workers, processes } = plugin.holder.tokens;
    const { context } = plugin.holder;
    const never = new AbortController().signal;
    const kept = window.kept = { net: context.use(net), workers: context.use(workers), ...(context.has(processes) ? { processes: context.use(processes) } : {}) };
    kept.heard = 0;
    kept.answer = kept.net.open({ url, most: 4096, why: "module off" }, never)
      .then(async answer => { for await (const piece of answer.out) kept.heard += piece.byteLength; }).then(() => "ended", error => error.code);
    kept.channel = kept.workers.start("proof", never);
    kept.program = kept.processes?.run({ program: "sleep", args: ["60"] }, never).then(() => "ended", error => error.code) ?? "none";
    return { streams: kept.net.streams, workers: plugin.services.workers.activeCount };
  }, url);
  assert.deepEqual(begun, { streams: desktop, workers: 1 });
  await until(() => opened === openedBefore + 1, "the request never arrived");
  if (desktop) await host.waitFor(() => window.kept.heard === 5, [], { timeout: 5000, label: "the first word" });
  const after = await host.eval(async url => {
    const { services, running, holder } = window.app.plugins.plugins.orbit;
    const { orbit } = running, { kept } = window, never = new AbortController().signal;
    const before = [services.net.stats.active, services.workers.activeCount, services.processes?.stats.active ?? 0];
    await orbit.me.call(holder.switchModule, { module: "holder", on: false, for: "person" }, { press: orbit.press() });
    const answers = [await kept.answer, await kept.program];
    const code = work => { try { return Promise.resolve(work()).then(() => "answered", error => error.code); } catch (error) { return error.code; } };
    const late = [
      await code(() => kept.net.open({ url, most: 64, why: "late" }, never)),
      await code(() => kept.workers.start("proof", never)),
      ...(kept.processes ? [await code(() => kept.processes.run({ program: "true", args: [] }, never))] : []),
    ];
    const left = [services.net.stats.active, services.workers.activeCount, services.processes?.stats.active ?? 0];
    const state = orbit.part("holder").state;
    await orbit.me.call(holder.switchModule, { module: "holder", on: true, for: "person" }, { press: orbit.press() });
    for (let i = 0; orbit.part("holder").state === "off" && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 10));
    await orbit.part("holder").start();
    const again = holder.context.use(holder.tokens.net).streams;
    delete window.kept;
    return { before, answers, late, left, state, again };
  }, url);
  assert.deepEqual(after, {
    before: [1, 1, desktop ? 1 : 0],
    answers: ["stopped", desktop ? "stopped" : "none"],
    late: Array(desktop ? 3 : 2).fill("off"),
    left: [0, 0, 0],
    state: "off",
    again: desktop,
  });
  await until(() => closed === closedBefore + 1, "the connection outlived its module");
  assert.equal(opened, openedBefore + 1, "a kept handle still reached the server");
  console.log(`A module that is switched off leaves nothing ${desktop ? "on desktop" : "in phone emulation"}:`, JSON.stringify(after));
}

const env = await createEnv({ devices: [{ name: "module-off", login: "maint" }] });
try {
  const [device] = env.devices;
  const config = join(device.vault, ".obsidian"), source = join(import.meta.dirname, "../../.."), probe = join(device.dir, "probe");
  await rename(join(config, "plugins"), join(device.dir, "legacy"));
  await writeFile(join(config, "community-plugins.json"), "[]");
  await mkdir(join(device.vault, "Orbit"), { recursive: true });
  await cp(join(source, "src"), join(probe, "src"), { recursive: true });
  await copyFile(join(source, "manifest.json"), join(probe, "manifest.json"));
  await symlink(join(source, "../../node_modules"), join(probe, "node_modules"));
  await writeFile(join(probe, "src/workers/proof.ts"), "self.onmessage = event => postMessage(event.data);\n");
  await writeFile(join(probe, "src/modules/holder.ts"), `
    import { contract, implement, operation, shape, switchModule } from "../kernel/index.ts";
    import { net, processes, workers } from "../contracts/services.ts";
    const words = { en: "Holder", zh: "持有者" };
    const uses = [net, workers, processes];
    const [ask, count, start] = uses.map(service => operation({ id: "holder." + service.id, feature: "holder.go", does: "read", agent: "never", name: words, what: words, input: shape({}), output: shape({}), uses: [service] }));
    export const of = contract({ id: "holder", name: words, what: words, operations: { ask, count, start } });
    export const holder = { tokens: { net, processes, workers }, switchModule, context: undefined };
    export default implement(of, context => {
      holder.context = context;
      return { operations: { ask: () => ({}), count: () => ({}), start: () => ({}) } };
    });
  `);
  const registry = join(probe, "src/modules/index.ts");
  await rename(registry, join(probe, "src/modules/shipped.ts"));
  await writeFile(registry, `
    import { modules as shipped } from "./shipped.ts";
    import * as holder from "./holder.ts";
    export { loadExport } from "./shipped.ts";
    export const modules = [...shipped, { of: holder.of, load: async () => holder }];
  `);
  await rename(join(probe, "src/main.ts"), join(probe, "src/runtime.ts"));
  await writeFile(join(probe, "src/main.ts"), `
    import OrbitPlugin from "./runtime.ts";
    import { holder } from "./modules/holder.ts";
    export default class extends OrbitPlugin { holder = holder; }
  `);
  writePlugin(join(config, "plugins", "orbit"), await buildPlugin(probe));
  const host = new Host(device, { log: console.log });
  try {
    await host.launch();
    await host.openVault();
    await holds(host, true);
    await host.eval(async () => {
      const plugin = window.app.plugins.plugins.orbit;
      await window.app.plugins.disablePlugin("orbit");
      await plugin.close();
    });
    await host.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const before = await host.eval(() => performance.timeOrigin);
    await host.eval(() => window.app.emulateMobile(true));
    await host.waitFor(origin => performance.timeOrigin !== origin && window.app?.workspace?.layoutReady, [before], { timeout: 30000, label: "phone emulation" });
    await holds(host, false);
  } finally {
    const quit = await host.quit();
    assert.ok(quit.gone && quit.portClosed);
  }
} finally {
  await destroyEnv(env.root);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
