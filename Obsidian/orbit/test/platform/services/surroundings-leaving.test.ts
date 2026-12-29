import assert from "node:assert/strict";
import { hostDevice } from "../../../src/platform/host/form.ts";
import { test } from "node:test";
import type { App } from "obsidian";
import { createLeavingController, createObsidianSurroundings, probeBorrowed } from "../../../src/platform/services/index.ts";
import type { Surroundings } from "../../../src/contracts/services.ts";
import { createFakeSurroundings } from "../../kit/services/surroundings.ts";
import { Device, World } from "../../kit/world/world.ts";

test("surroundings tracks all fields through one source and emits only on real changes", () => {
  const stop = new AbortController();
  const seen: Surroundings[] = [];
  const env = createFakeSurroundings({
    initial: { language: "zh", dark: false, fontSize: 16, timeZone: "Asia/Shanghai", reducedMotion: false, online: true, carrier: null },
    emit: (_sig, snap) => seen.push(snap),
    signal: stop.signal,
  });

  assert.equal(env.service.form, "computer");
  assert.equal(env.service.dark, false);
  assert.equal(env.service.language, "zh");
  assert.equal(env.update({ dark: false }), false);
  assert.equal(seen.length, 0);

  assert.equal(env.update({ dark: true }), true);
  assert.equal(env.service.dark, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.dark, true);

  env.setCarrier("obsidian-sync");
  assert.equal(env.service.carrier, "obsidian-sync");
  assert.equal(seen.length, 2);

  env.update({ form: "tablet", fontSize: 18, reducedMotion: true, timeZone: "UTC", language: "en", online: false });
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[2], {
    form: "tablet", platform: "tablet", system: "other", macKeys: false,
    language: "en",
    app: "1.16",
    dark: true,
    fontSize: 18,
    timeZone: "UTC",
    reducedMotion: true,
    online: false,
    carrier: "obsidian-sync",
  });
  stop.abort();
});

test("Obsidian Sync carries a vault only when it is connected to one, not because it is switched on", { tags: ["sync.method-choice"] }, () => {
  const { clock } = new Device(new World(11), []), stop = new AbortController();
  const surroundings = (form: "computer" | "phone", instance?: object) => {
    const app = { vault: {}, workspace: { on: () => ({}), offref() {} }, internalPlugins: { plugins: { sync: { enabled: true, instance } } } } as unknown as App;
    return createObsidianSurroundings({
      app, clock, language: () => "en", device: hostDevice({ isPhone: form === "phone" }), apiVersion: "1.16.2",
      borrowed: probeBorrowed(app, { desktop: false }), emit() {}, signal: stop.signal,
      ...(form === "computer" ? { detectGit: () => true } : {}),
    }).service;
  };
  const carrier = (instance?: object) => surroundings("computer", instance).carrier;
  const instance = { initialized: true, vaultId: "remote" as string | null, getRemoteVaultId(): string | null { return this.vaultId; } };
  assert.deepEqual([undefined, { ...instance, initialized: false }, instance, { ...instance, getRemoteVaultId: () => "other" }, { ...instance, vaultId: null }].map(carrier),
    ["git", "git", "obsidian-sync", "git", "git"]);
  const service = surroundings("phone", instance);
  assert.equal(service.carrier, "obsidian-sync");
  instance.vaultId = null;
  assert.equal(service.carrier, null, "Obsidian says nothing on disconnect; whoever asks gets what holds now");
  stop.abort();
});

test("obsidian surroundings tracks a second popout window and detaches all listeners on unload", () => {
  const world = new World(10);
  const device = new Device(world, []);
  const stop = new AbortController();
  const wsHandlers = new Map<string, Set<(...args: any[]) => void>>();
  let refCount = 0;

  const fakeApp = {
    vault: { getConfig: (key: string) => (key === "baseFontSize" ? 17 : undefined) },
    internalPlugins: { plugins: { sync: { enabled: false } } },
    workspace: {
      on(name: string, cb: (...args: any[]) => void) {
        let set = wsHandlers.get(name);
        if (!set) wsHandlers.set(name, set = new Set());
        set.add(cb);
        refCount++;
        return { name, cb };
      },
      offref(ref: { name: string; cb: (...args: any[]) => void }) {
        if (wsHandlers.get(ref.name)?.delete(ref.cb)) refCount--;
      },
    },
  };

  let popoutReduced = false;
  const mediaListeners = new Set<() => void>();
  const winListeners = new Set<string>();
  const fakePopout = {
    document: {},
    addEventListener(name: string, _cb: () => void, opts?: { signal?: AbortSignal }) {
      winListeners.add(name);
      opts?.signal?.addEventListener("abort", () => winListeners.delete(name), { once: true });
    },
    matchMedia() {
      return {
        get matches() { return popoutReduced; },
        addEventListener(_t: string, cb: () => void, opts?: { signal?: AbortSignal }) {
          mediaListeners.add(cb);
          opts?.signal?.addEventListener("abort", () => mediaListeners.delete(cb), { once: true });
        },
      };
    },
  };

  const emitted: Surroundings[] = [];
  const borrowed = probeBorrowed(fakeApp, { desktop: true });
  const ctrl = createObsidianSurroundings({
    language: () => "en",
    app: fakeApp as any,
    device: { form: "computer", platform: "mac", system: "mac", macKeys: true },
    apiVersion: "1.16.2-beta.1",
    clock: device.clock,
    borrowed,
    emit: (_sig, snap) => emitted.push(snap),
    signal: stop.signal,
    detectGit: () => true,
  });

  assert.equal(ctrl.service.form, "computer");
  assert.equal(ctrl.service.platform, "mac");
  assert.equal(ctrl.service.macKeys, true);
  assert.equal(ctrl.service.carrier, "git");
  assert.equal(ctrl.service.app, "1.16");
  assert.equal(ctrl.service.system, "mac");
  const plugin = fakeApp.internalPlugins.plugins.sync;
  plugin.enabled = true;
  assert.equal(ctrl.service.carrier, "git");
  Object.assign(plugin, { instance: { initialized: true, vaultId: "test", getRemoteVaultId: () => "test" } });
  assert.equal(ctrl.service.carrier, "obsidian-sync");
  plugin.enabled = false;
  assert.equal(ctrl.service.carrier, "git");
  assert.equal(ctrl.service.fontSize, 17);
  assert.equal(ctrl.service.reducedMotion, false);

  for (const cb of wsHandlers.get("window-open") ?? []) cb({}, fakePopout);
  assert.ok(mediaListeners.size === 1);
  assert.ok(winListeners.size > 0);

  popoutReduced = true;
  for (const cb of mediaListeners) cb();
  assert.equal(ctrl.service.reducedMotion, true);
  assert.equal(emitted.length, 1);

  for (const cb of wsHandlers.get("window-close") ?? []) cb({}, fakePopout);
  assert.equal(mediaListeners.size, 0);
  assert.equal(winListeners.size, 0);
  assert.equal(ctrl.service.reducedMotion, false);

  stop.abort();
  assert.equal(refCount, 0);
});

test("leaving starts the draft writers and pending file drain together, without waiting for unrelated jobs", { tags: ["runtime.quit-flush"] }, async () => {
  const world = new World(12);
  const device = new Device(world, []);
  const { signal } = new AbortController();
  const start = world.now;
  const events: [string, number][] = [];
  const ctrl = createLeavingController({
    clock: device.clock, signal,
    drain: async () => {
      events.push(["drain", world.now - start]);
      await world.pause(60);
    },
  });
  ctrl.listen(async () => {
    events.push(["listener", world.now - start]);
    await world.pause(150);
  }, signal);
  const result = await world.finish(ctrl.trigger());
  assert.equal(result.timedOut, false);
  assert.deepEqual(events, [["listener", 0], ["drain", 0], ["drain", 150]]);
  assert.equal(world.now - start, 210);
});

test("leaving gives listeners three seconds and a hanging or throwing listener holds up nobody", { tags: ["runtime.quit-flush"] }, async () => {
  const world = new World(11);
  const device = new Device(world, []);
  const life = new AbortController();
  const errors: unknown[] = [];
  const seen: string[] = [];

  const ctrl = createLeavingController({
    clock: device.clock,
    onError: error => errors.push(error),
    signal: life.signal,
  });

  const fastStop = new AbortController();
  ctrl.listen(async event => {
    await world.pause(50);
    seen.push("fast:" + event.until);
  }, fastStop.signal);
  ctrl.listen(() => {
    throw new Error("boom");
  }, life.signal);

  const t0 = world.now;
  const first = await world.finish(ctrl.trigger());
  assert.equal(first.timedOut, false);
  assert.equal(first.until, new Date(t0 + 3000).toISOString());
  assert.equal(world.now - t0, 50);
  assert.equal(seen.length, 1);
  assert.equal(errors.length, 1);

  ctrl.listen(() => new Promise(() => {}), life.signal);
  const t1 = world.now;
  const secondPromise = ctrl.trigger();
  const dedupPromise = ctrl.trigger();
  assert.equal(secondPromise, dedupPromise);
  const second = await world.finish(secondPromise);
  assert.equal(second.timedOut, true);
  assert.equal(world.now - t1, 3000);
  assert.equal(seen.length, 2);

  life.abort();
  assert.equal(ctrl.count, 0);
});
