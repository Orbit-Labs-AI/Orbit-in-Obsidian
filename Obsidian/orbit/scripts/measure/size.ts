import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { PLUGIN_FOLDERS } from "../../../orbit-collab-core/plugins.mjs";
import { compileBundle } from "../build.ts";

export const dev23 = "55255dcbc7a34bf15806d37b18648c842fe59ce5";
const installedHash = "ee0b69ae763c0aad34b2a9accd56009cf29bb885080eb1e1030f5fa5e1f94d1e";
const source = resolve(import.meta.dirname, "../../..");
const folders = Object.values(PLUGIN_FOLDERS).sort();

export function productSource(path: string) {
  if (!/\.(?:[cm]?js|ts|css)$/.test(path) || /\/(?:test|tests|e2e|build|node_modules)\//.test(path)) return false;
  const [folder, part] = path.split("/");
  if (folder === "orbit") return part === "src";
  if (folder === "orbit-core" || folder === "orbit-collab-core") return !path.endsWith(".mjs");
  return folders.includes(folder!) && (part === "src" || part === "styles" ||
    part === "styles.css" && !["orbit-board", "orbit-comments"].includes(folder!));
}

export const sourceLines = (text: string) => text.length ? text.split("\n").length - Number(text.endsWith("\n")) : 0;

function lines(root: string, packages: string[]) {
  let total = 0;
  for (const file of globSync(packages.map(name => name + "/**/*"), { cwd: root })) {
    if (productSource(file.split(sep).join("/"))) total += sourceLines(readFileSync(join(root, file), "utf8"));
  }
  return total;
}

function size(plugins: Map<string, Map<string, Buffer>>, lines: number) {
  const hash = createHash("sha256");
  const bytes = { "main.js": 0, "manifest.json": 0, "styles.css": 0 };
  for (const files of plugins.values()) for (const key of Object.keys(bytes) as (keyof typeof bytes)[]) {
    const value = files.get(key);
    if (value) { bytes[key] += value.byteLength; hash.update(value); }
  }
  return { plugins: plugins.size, files: bytes, bytes: Object.values(bytes).reduce((a, b) => a + b), lines, sha256: hash.digest("hex") };
}

export function largestInputs(metafiles: Awaited<ReturnType<typeof compileBundle>>["metafiles"]) {
  const sources: { path: string; bytes: number }[] = [];
  for (const [file, output] of Object.entries(metafiles[0]!.outputs)) {
    if (!file.endsWith(".js")) continue;
    for (const [path, input] of Object.entries(output.inputs)) {
      if (input.bytesInOutput) sources.push({ path: path.replace(/^.*\/node_modules\//, "node_modules/"), bytes: input.bytesInOutput });
    }
  }
  return sources.sort((a, b) => b.bytes - a.bytes).slice(0, 15);
}

export async function packages(old: string) {
  const team = new Map<string, Map<string, Buffer>>();
  for (const folder of folders) {
    const files = new Map(["main.js", "manifest.json", "styles.css"].map(file => [file, readFileSync(join(old, folder, file))]));
    team.set(JSON.parse(files.get("manifest.json")!.toString()).id, files);
  }
  const legacy = size(team, lines(old, [...folders, "orbit-core", "orbit-collab-core"]));
  if (legacy.sha256 !== installedHash) throw new Error("Installed files differ from dev.23 " + dev23);
  const { files: production, metafiles } = await compileBundle();
  const current = new Map([["orbit", production]]);
  const candidate = { ...size(current, lines(source, ["orbit/src"])), largest: largestInputs(metafiles) };
  return { team, current, sizes: { legacy, candidate, bare: size(new Map(), 0) } };
}
