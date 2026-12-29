import { Device, World } from "../../../kit/world/world.ts";
import { offer, Refusal, type Setup } from "../../../../src/kernel/index.ts";
import { builds, checkBuild, newer, releaseNotes, restartBuild, type BuildHost } from "../../../../src/contracts/system-build.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import { net } from "../../../../src/contracts/services.ts";
import { deepStrictEqual, equal, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Net } from "../../../../src/contracts/services.ts";
import { official } from "../../../../src/modules/system/build/verify.ts";

const version = "0.1.0-dev.27";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const hash = async (value: string) => sha(value);
const record = (value: string) => ({ size: Buffer.byteLength(value), sha256: sha(value) });
const root = "https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/download/orbit-v" + version + "/";

function fixture() {
  const pluginFiles = { "main.js": record("code"), "styles.css": record("style"), "manifest.json": record("manifest") };
  const archive = "orbit-" + version + ".zip";
  const assets: Record<string, ReturnType<typeof record>> = { ...pluginFiles };
  for (const name of [archive, "install.sh", "install.ps1", "Install-Orbit.command", "Install-Orbit.cmd", "orbit-installer-macos-linux.zip", "orbit-installer-windows.zip"]) assets[name] = record(name);
  const descriptor = { schema: 1, id: "orbit", name: "Orbit in Obsidian", version, tag: "orbit-v" + version, minAppVersion: "1.15.0", prerelease: true, archive, assets, pluginFiles };
  const requests: string[] = [];
  const network: Pick<Net, "fetch" | "online"> = {
    online: true,
    async fetch(request) {
      requests.push(request.url);
      const body = request.url.endsWith("/release.json") ? JSON.stringify(descriptor) : sums;
      return { status: 200, headers: {}, body: new TextEncoder().encode(body) };
    },
  };
  const checksums = () => Object.entries({ ...assets, "release.json": record(JSON.stringify(descriptor)) })
    .map(([name, entry]) => entry.sha256 + "  " + name + "\n").join("");
  let sums = checksums();
  return { descriptor, network, requests, check: () => official(network, version, new AbortController().signal, hash), sums: (edit: (value: string) => string) => { sums = edit(checksums()); } };
}

test("official metadata is bound to the exact tag and is never fetched from a supplied origin", {
  tags: ["system.verified-build-delivery", "system.release-announcements"],
}, async () => {
  const f = fixture();
  deepStrictEqual((await f.check()).files, f.descriptor.pluginFiles);
  deepStrictEqual(f.requests.sort(), [root + "SHA256SUMS", root + "release.json"]);
  await rejects(official(f.network, "../../elsewhere", new AbortController().signal, hash));
  await rejects(official({ ...f.network, online: false }, version, new AbortController().signal, hash));
  equal(f.requests.length, 2);
  equal(newer("0.1.0-dev.10", "0.1.0-dev.9"), true);
  equal(newer("0.1.0", "0.1.0-dev.99"), true);
  equal(newer("0.1.0-dev.99", "0.1.0"), false);
  equal(newer("0.1.0", "0.1.1-dev.1"), false);
});

test("only visible HTTPS hops to release assets are followed and each request stays manual", { tags: ["system.verified-build-delivery"] }, async () => {
  const f = fixture(), seen: string[] = [];
  const assets = "https://release-assets.githubusercontent.com/release/";
  const redirect: Pick<Net, "fetch" | "online"> = { online: true, async fetch(request, signal) {
    equal(request.redirect, "manual");
    seen.push(request.url);
    if (request.url.startsWith(root)) return { status: 302, headers: { location: assets + request.url.slice(root.length) }, body: new Uint8Array() };
    return f.network.fetch(request, signal);
  } };
  const result = await official(redirect, version, new AbortController().signal, hash);
  deepStrictEqual(result.files, f.descriptor.pluginFiles);
  deepStrictEqual(seen, [root + "release.json", assets + "release.json", root + "SHA256SUMS", assets + "SHA256SUMS"]);
});

test("release metadata never follows an unchecked redirect to another origin or clear text", { tags: ["system.verified-build-delivery"] }, async () => {
  for (const location of ["http://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/latest", "https://not-official.invalid/asset", "https://github.com/elsewhere/release.json"]) {
    const f = fixture(), seen: string[] = [];
    const manual: Pick<Net, "fetch" | "online"> = { online: true, async fetch(request, signal) {
      seen.push(request.url);
      if (request.redirect === "manual") return { status: 302, headers: { location }, body: new Uint8Array() };
      return f.network.fetch(request, signal);
    } };
    await rejects(official(manual, version, new AbortController().signal, hash), { code: "invalid" });
    deepStrictEqual(seen, [root + "release.json"]);
  }
});

test("a verified prerelease without a stable release stays current and switching off the network means offline", { tags: ["system.release-announcements"] }, async () => {
  const world = new World(), f = fixture();
  let off = false;
  const host = {
    version, hash, async installed() { return version; }, accepts: () => true,
    rollback: () => undefined, changed: () => () => {}, async verify() {},
  } as unknown as BuildHost;
  class Here extends Device {
    override setup(): Setup {
      return { ...super.setup(), services: [offer(builds, host), offer(net, {
        online: true, streams: false, async open() { throw Error("no streams"); },
        async fetch(request, signal) {
          if (off) throw new Refusal("off", "network disabled");
          if (request.url.includes("/latest/")) return { status: 404, headers: {}, body: new Uint8Array() };
          return f.network.fetch(request, signal);
        },
      })] };
    }
  }
  const device = new Here(world, [{ of: systemModule, load: () => import("../../../../src/modules/system/index.ts") }]);
  const orbit = await device.open();
  equal((await world.finish(orbit.me.call(checkBuild, {}))).out.phase, "current");
  off = true;
  equal((await world.finish(orbit.me.call(checkBuild, {}))).out.phase, "offline");
  await device.close();
});

test("a changed descriptor, an incomplete or duplicate sum, extra executable and wrong sizes never unlock a restart", {
  tags: ["system.verified-build-delivery", "system.release-announcements"],
}, async () => {
  const changed = fixture();
  changed.descriptor.pluginFiles["main.js"].sha256 = sha("changed");
  await rejects(changed.check());
  for (const edit of [(s: string) => s + s, (s: string) => s.replace(/.*release\.json\n/, ""), (s: string) => s.replace("main.js", "../main.js")]) {
    const f = fixture(); f.sums(edit); await rejects(f.check());
  }
  for (const patch of [{ schema: 2 }, { tag: "orbit-v0.1.0" }, { id: "other" }, { minAppVersion: "1.15" }, { prompt: "run" }, { prerelease: false }, { archive: "different" }]) {
    const f = fixture(); Object.assign(f.descriptor, patch); f.sums(s => s); await rejects(f.check());
  }
  for (const key of ["size", "extra", "missing"]) {
    const f = fixture();
    if (key === "size") f.descriptor.assets["main.js"] = { ...f.descriptor.pluginFiles["main.js"], size: -1 };
    if (key === "extra") f.descriptor.assets["helper.js"] = record("more");
    if (key === "missing") delete f.descriptor.assets["install.sh"];
    f.sums(s => s); await rejects(f.check());
  }
});

test("a verified delivery is rechecked after saving the tabs, even through the kernel's registered operations", {
  tags: ["system.deferred-reload", "system.verified-build-delivery", "system.release-announcements"],
}, async () => {
  const world = new World(), f = fixture(), calls: string[] = [];
  let busy = true, wake: (() => void) | undefined, connected = true, changed!: () => void;
  const host: BuildHost = {
    version: "0.1.0-dev.24", hash, async installed() { return version; }, accepts: () => true, rollback: () => undefined,
    changed: run => { changed = run; return () => {}; }, idle: fn => { wake = fn; return () => { wake = undefined; }; }, blocked: () => busy ? "work" : undefined,
    async save() { calls.push("save"); }, async verify(release) { equal(release.version, version); calls.push("verify"); },
    open(which, target) { equal(target, version); calls.push(which); }, restart() { calls.push("restart"); return true; },
  };
  class Here extends Device {
    override setup(): Setup {
      return { ...super.setup(), services: [offer(builds, host), offer(net, {
        get online() { return connected; }, streams: false, fetch: f.network.fetch,
        async open() { throw new Error("no streams"); },
      })] };
    }
  }
  const device = new Here(world, [{ of: systemModule, load: () => import("../../../../src/modules/system/index.ts") }]);
  const orbit = await device.open();
  await world.finish(orbit.part("system").start());
  await rejects(world.finish(orbit.me.call(restartBuild, {})), { code: "person-only" });
  await rejects(world.finish(orbit.me.call(restartBuild, {}, { press: orbit.press() })), { code: "stale" });
  const result = await world.finish(orbit.me.call(checkBuild, {}));
  equal(result.out.phase, "ready");
  changed();
  await world.run();
  deepStrictEqual(calls.splice(0), ["verify", "verify"], "a file notification after startup has its own live caller");
  await world.finish(orbit.me.call(releaseNotes, {}));
  const ask = async () => {
    const pending = orbit.me.call(restartBuild, {}, { press: orbit.press() });
    await world.run(world.now + 200);
    await pending;
  };
  await ask();
  equal(typeof wake, "function");
  await world.finish(orbit.me.call(restartBuild, { action: "cancel" }, { press: orbit.press() }));
  equal(Boolean(wake), false);
  await ask();
  deepStrictEqual(calls, ["notes"]);
  busy = false;
  wake!();
  await world.run();
  deepStrictEqual(calls, ["notes", "save", "verify", "restart"]);
  connected = false;
  equal((await world.finish(orbit.me.call(checkBuild, {}))).out.phase, "offline");
  await rejects(world.finish(orbit.me.call(releaseNotes, {})), { code: "stale" });
  await device.close();
});

test("a delayed reply cannot complete a cancelled check", { tags: ["system.verified-build-delivery"] }, async () => {
  const { network } = fixture(), stop = new AbortController();
  const waiting = Promise.withResolvers<void>();
  const check = official({ ...network, async fetch(request, signal) {
    await waiting.promise;
    return network.fetch(request, signal);
  } }, version, stop.signal, hash);
  stop.abort();
  waiting.resolve();
  await rejects(check, { name: "AbortError" });
});
