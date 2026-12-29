import { buildFiles, releaseRoot, versionPattern, type BuildFile, type Release } from "../../../contracts/system-build.ts";
import type { Net } from "../../../contracts/services.ts";
import { Refusal } from "../../../kernel/index.ts";

export { newer } from "../../../contracts/system-build.ts";

const installers = ["install.sh", "install.ps1", "Install-Orbit.command", "Install-Orbit.cmd", "orbit-installer-macos-linux.zip", "orbit-installer-windows.zip"];
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function check(ok: unknown): asserts ok {
  if (!ok) throw new Refusal("invalid", { zh: "无法核实该版本。", en: "This release could not be verified." });
}
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

export async function official(net: Pick<Net, "fetch" | "online">, version: string | undefined, signal: AbortSignal): Promise<Release> {
  check(net.online && (version === undefined || versionPattern.test(version)));
  async function get(path: string) {
    signal.throwIfAborted();
    const response = await net.fetch({ url: releaseRoot + "/" + path, most: 32_768, why: "system.check-build" }, signal);
    signal.throwIfAborted();
    check(response.status === 200 && response.body.byteLength <= 32_768);
    return decoder.decode(response.body);
  }
  const raw = await get(version ? "download/orbit-v" + version + "/release.json" : "latest/download/release.json");
  const d: unknown = JSON.parse(raw);
  exact(d, ["schema", "id", "name", "version", "tag", "minAppVersion", "prerelease", "archive", "pluginFiles", "assets"]);
  check(d.schema === 1 && d.id === "orbit" && d.name === "Orbit in Obsidian");
  check(typeof d.version === "string" && versionPattern.test(d.version) && (!version || version === d.version));
  check(d.tag === "orbit-v" + d.version && d.prerelease === d.version.includes("-") && (version || !d.prerelease));
  check(typeof d.minAppVersion === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(d.minAppVersion));
  const archive = "orbit-" + d.version + ".zip";
  check(d.archive === archive);
  const names = [...buildFiles, ...installers, archive];
  exact(d.assets, names);
  exact(d.pluginFiles, buildFiles);
  const sums = new Map<string, string>();
  for (const line of (await get("download/" + d.tag + "/SHA256SUMS")).replace(/\r?\n$/, "").split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})  ([^\s/]+)$/.exec(line);
    check(match && !sums.has(match[2]!));
    sums.set(match[2]!, match[1]!);
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  check(sums.size === names.length + 1 && sums.get("release.json") === Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""));
  const files = {} as Record<BuildFile, Release["files"][BuildFile]>;
  for (const name of names) {
    const file = d.assets[name];
    exact(file, ["sha256", "size"]);
    check(typeof file.size === "number" && Number.isSafeInteger(file.size) && file.size > 0 && typeof file.sha256 === "string" && sums.get(name) === file.sha256);
  }
  for (const name of buildFiles) {
    const file = d.pluginFiles[name], asset = d.assets[name] as Record<string, unknown>;
    exact(file, ["sha256", "size"]);
    check(typeof file.size === "number" && typeof file.sha256 === "string" && file.size === asset.size && file.sha256 === asset.sha256);
    files[name] = { size: file.size, sha256: file.sha256 };
  }
  return { version: d.version, minAppVersion: d.minAppVersion, files };
}
