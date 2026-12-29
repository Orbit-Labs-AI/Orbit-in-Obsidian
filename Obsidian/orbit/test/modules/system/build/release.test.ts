import { deepStrictEqual, equal, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Net } from "../../../../src/contracts/services.ts";
import { official, newer } from "../../../../src/modules/system/build/verify.ts";

const version = "0.1.0-dev.27";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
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
  return { descriptor, network, requests, check: () => official(network, version, new AbortController().signal), sums: (edit: (value: string) => string) => { sums = edit(checksums()); } };
}

test("official metadata is bound to the exact tag and is never fetched from a supplied origin", {
  tags: ["system.verified-build-delivery", "system.release-announcements"],
}, async () => {
  const f = fixture();
  deepStrictEqual((await f.check()).files, f.descriptor.pluginFiles);
  deepStrictEqual(f.requests.sort(), [root + "SHA256SUMS", root + "release.json"]);
  await rejects(official(f.network, "../../elsewhere", new AbortController().signal));
  await rejects(official({ ...f.network, online: false }, version, new AbortController().signal));
  equal(f.requests.length, 2);
  equal(newer("0.1.0-dev.10", "0.1.0-dev.9"), true);
  equal(newer("0.1.0", "0.1.0-dev.99"), true);
  equal(newer("0.1.0-dev.99", "0.1.0"), false);
  equal(newer("0.1.0", "0.1.1-dev.1"), false);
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
