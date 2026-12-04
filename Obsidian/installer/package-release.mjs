#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

import { BUILD_FILES, CHECKSUMS_FILE, CRLF_FILES, DEFAULT_EDITION, EDITIONS, EXECUTABLE_FILES, INSTALLER_BUNDLES, INSTALLER_FILES } from "./editions.mjs";

const installerDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(installerDir, "..");
const USAGE = "Usage: node package-release.mjs --out <folder> [--label <version>] [--from <folder of built plugins>] [--edition team|personal]";
const LABEL = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DOS_TIME = 0;
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
const FILE_MODE = 0o100644;
const EXECUTABLE_MODE = 0o100755;
const FOLDER_MODE = 0o040755;

function fail(message) {
  console.error(`Orbit release packaging: ${message}`);
  process.exit(1);
}

function insideWorkTree(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return at;
    if (path.dirname(at) === at) return null;
  }
}

export function zipArchive(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const folder = entry.name.endsWith("/");
    const data = folder ? Buffer.alloc(0) : Buffer.from(entry.data);
    const packed = folder ? data : deflateRawSync(data, { level: 9 });
    const method = folder ? 0 : 8;
    const checksum = folder ? 0 : crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, packed);
    const mode = folder ? FOLDER_MODE : entry.mode ?? FILE_MODE;
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(3 << 8 | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((mode << 16) | (folder ? 0x10 : 0)) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, directory, end]);
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function regularFile(file) {
  const stat = existsSync(file) ? lstatSync(file) : null;
  return Boolean(stat?.isFile()) && !stat.isSymbolicLink();
}

function pluginSource(from, id, edition) {
  for (const name of from ? [id, edition.folders[id]] : [edition.folders[id]]) {
    const folder = path.join(from || obsidianRoot, name);
    if (regularFile(path.join(folder, "manifest.json"))) return folder;
  }
  return null;
}

const DEFAULT_EDITION_LINES = Object.freeze({
  "install.sh": [/^EDITION_DEFAULT="[a-z]+"$/m, name => `EDITION_DEFAULT="${name}"`],
  "install.ps1": [/^  \[string\]\$Edition = '[a-z]+',$/m, name => `  [string]$Edition = '${name}',`],
});

function withDefaultEdition(name, text, editionName) {
  const rule = DEFAULT_EDITION_LINES[name];
  if (!rule) return text;
  const [pattern, line] = rule;
  if ((text.match(new RegExp(pattern.source, "gm")) || []).length !== 1) throw new Error(`${name} must name its default edition on exactly one line`);
  return text.replace(pattern, () => line(editionName));
}

export function installerText(name, editionName = DEFAULT_EDITION) {
  const text = withDefaultEdition(name, readFileSync(path.join(installerDir, name), "utf8").replace(/\r\n/g, "\n"), editionName);
  return CRLF_FILES.includes(name) ? text.replace(/\n/g, "\r\n") : text;
}

export function packageRelease({ out, label, from = "", edition: editionName = DEFAULT_EDITION, log = () => {} }) {
  const edition = EDITIONS[editionName];
  if (!edition) throw new Error(`unknown edition ${editionName}`);
  if (!LABEL.test(label)) throw new Error(`the label must look like 0.1.0 or 0.1.0-dev.18, not ${label}`);
  const target = path.resolve(out);
  const workTree = insideWorkTree(target);
  if (workTree) throw new Error(`${target} is inside the Git work tree ${workTree}; write release files outside any repository`);
  if (existsSync(target) && readdirSync(target).length) throw new Error(`${target} is not empty`);
  const assets = new Map();
  for (const id of edition.plugins) {
    const folder = pluginSource(from, id, edition);
    if (!folder) throw new Error(`no build of ${id} in ${from || obsidianRoot}`);
    for (const name of BUILD_FILES) if (!regularFile(path.join(folder, name))) throw new Error(`${folder} lacks ${name}`);
    const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
    if (manifest.id !== id) throw new Error(`${folder} holds the manifest of ${manifest.id}, not ${id}`);
    const entries = [{ name: `${id}/` }, ...BUILD_FILES.map(name => ({ name: `${id}/${name}`, data: readFileSync(path.join(folder, name)) }))];
    assets.set(`${id}-${label}.zip`, zipArchive(entries));
  }
  for (const name of INSTALLER_FILES) assets.set(name, Buffer.from(installerText(name, editionName), "utf8"));
  for (const [bundle, names] of Object.entries(INSTALLER_BUNDLES)) {
    assets.set(bundle, zipArchive(names.map(name => ({ name, data: Buffer.from(installerText(name, editionName), "utf8"), mode: EXECUTABLE_FILES.includes(name) ? EXECUTABLE_MODE : FILE_MODE }))));
  }
  mkdirSync(target, { recursive: true });
  const sums = [];
  for (const [name, data] of [...assets].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    writeFileSync(path.join(target, name), data, { mode: EXECUTABLE_FILES.includes(name) ? 0o755 : 0o644 });
    sums.push(`${sha256(data)}  ${name}`);
    log(`${name}  ${data.length} bytes`);
  }
  writeFileSync(path.join(target, CHECKSUMS_FILE), `${sums.join("\n")}\n`);
  return { out: target, tag: `${edition.tagPrefix}${label}`, files: [...[...assets.keys()].sort(), CHECKSUMS_FILE] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const options = { out: "", label: "", from: "", edition: DEFAULT_EDITION };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at];
    if (arg === "--help" || arg === "-h") { console.log(USAGE); process.exit(0); }
    if (!["--out", "--label", "--from", "--edition"].includes(arg) || !args[at + 1]) fail(USAGE);
    options[arg.slice(2)] = args[++at];
  }
  if (!options.out) fail(USAGE);
  options.label ||= EDITIONS[options.edition]?.version || "";
  try {
    const result = packageRelease({ ...options, log: line => console.log(line) });
    console.log(`${result.files.length} files for ${result.tag} in ${result.out}; attach them all to the release, ${CHECKSUMS_FILE} included.`);
  } catch (error) {
    fail(error.message);
  }
}
