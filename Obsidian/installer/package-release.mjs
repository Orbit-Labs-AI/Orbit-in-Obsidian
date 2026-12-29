#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

import { BUILD_FILES, CHECKSUMS_FILE, CRLF_FILES, DEFAULT_EDITION, EDITIONS, EXECUTABLE_FILES, INSTALLER_FILES, LEGACY_INSTALLER_BUNDLES, NOTICES_FILE, OFFLINE_INSTALLER, RELEASE_DESCRIPTOR_FILE } from "./editions.mjs";

const installerDir = path.dirname(fileURLToPath(import.meta.url));
const obsidianRoot = path.resolve(installerDir, "..");
const USAGE = `Usage: node package-release.mjs --out <folder> [--label <version>] [--from <folder of built plugins>] [--edition ${Object.keys(EDITIONS).join("|")}]\nDefault: ${DEFAULT_EDITION} (one plugin with PDF export). Use team or personal only for legacy releases.`;
const LABEL = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
const DEFAULT_LINES = Object.freeze({
  "install.sh": [
    [/^EDITION_DEFAULT="[a-z]+"$/m, ({ edition }) => `EDITION_DEFAULT="${edition}"`],
    [/^PINNED_RELEASE=""$/m, ({ pinned }) => `PINNED_RELEASE="${pinned}"`],
    [/^BUNDLED=0$/m, ({ bundled }) => `BUNDLED=${bundled ? 1 : 0}`],
  ],
  "install.ps1": [
    [/^  \[string\]\$Edition = '[a-z]+',$/m, ({ edition }) => `  [string]$Edition = '${edition}',`],
    [/^\$PinnedRelease = ''$/m, ({ pinned }) => `$PinnedRelease = '${pinned}'`],
    [/^\$Bundled = \$false$/m, ({ bundled }) => `$Bundled = $${bundled}`],
  ],
});

function pack(size, fields) {
  const buf = Buffer.alloc(size);
  let pos = 0;
  for (const [bits, val] of fields) {
    if (bits === 32) buf.writeUInt32LE(val >>> 0, pos);
    else buf.writeUInt16LE(val & 0xffff, pos);
    pos += bits / 8;
  }
  return buf;
}

export function zipArchive(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const dir = entry.name.endsWith("/");
    const data = dir ? Buffer.alloc(0) : Buffer.from(entry.data);
    const packed = dir ? data : deflateRawSync(data, { level: 9 });
    const common = [[16, 20], [16, 0x0800], [16, dir ? 0 : 8], [16, 0], [16, DOS_DATE], [32, dir ? 0 : crc32(data)], [32, packed.length], [32, data.length], [16, name.length], [16, 0]];
    const local = pack(30, [[32, 0x04034b50], ...common]);
    const mode = dir ? 0o040755 : entry.mode ?? 0o100644;
    const central = pack(46, [[32, 0x02014b50], [16, 3 << 8 | 20], ...common, [16, 0], [16, 0], [16, 0], [32, (mode << 16) | (dir ? 0x10 : 0)], [32, offset]]);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = pack(22, [[32, 0x06054b50], [16, 0], [16, 0], [16, entries.length], [16, entries.length], [32, directory.length], [32, offset], [16, 0]]);
  return Buffer.concat([...locals, directory, end]);
}

const isRegular = f => {
  const s = existsSync(f) ? lstatSync(f) : null;
  return Boolean(s?.isFile()) && !s.isSymbolicLink();
};
const sha256Hex = data => createHash("sha256").update(data).digest("hex");

function insideWorkTree(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return at;
    if (path.dirname(at) === at) return null;
  }
}

export function installerText(name, edition = DEFAULT_EDITION, pinned = "", bundled = false) {
  let text = readFileSync(path.join(installerDir, name), "utf8").replace(/\r\n/g, "\n");
  for (const [line, written] of DEFAULT_LINES[name] ?? []) {
    if ((text.match(new RegExp(line.source, "gm")) || []).length !== 1) throw new Error(`${name} must hold a line ${line.source} exactly once`);
    text = text.replace(line, () => written({ edition, pinned, bundled }));
  }
  return CRLF_FILES.includes(name) ? text.replace(/\n/g, "\r\n") : text;
}

export function pluginArchive(id, built) {
  return zipArchive([{ name: `${id}/` }, ...BUILD_FILES.map(n => ({ name: `${id}/${n}`, data: built[n] }))]);
}

function fileRecords(entries) {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, data]) => [name, { size: data.length, sha256: sha256Hex(data) }]));
}

function addMetadata(assets, unified) {
  const records = fileRecords(assets);
  if (unified) {
    const { manifest, archive, pluginFiles } = unified;
    const descriptor = {
      schema: 1,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      tag: EDITIONS.orbit.tagPrefix + manifest.version,
      minAppVersion: manifest.minAppVersion,
      prerelease: manifest.version.includes("-"),
      archive,
      pluginFiles,
      assets: records,
    };
    assets.set(RELEASE_DESCRIPTOR_FILE, Buffer.from(`${JSON.stringify(descriptor, null, 2)}\n`));
  }
  const sums = [...assets.keys()].sort().map(name => `${records[name]?.sha256 ?? sha256Hex(assets.get(name))}  ${name}\n`);
  assets.set(CHECKSUMS_FILE, Buffer.from(sums.join("")));
}

function installerZip(files) {
  return zipArchive([...files].map(([name, data]) => ({ name, data, mode: EXECUTABLE_FILES.includes(name) ? 0o100755 : 0o100644 })));
}

export function offlineInstaller(unified, archive, notices) {
  const tag = EDITIONS.orbit.tagPrefix + unified.manifest.version;
  const files = new Map(INSTALLER_FILES.map(name => [name, Buffer.from(installerText(name, "orbit", tag, true))]));
  files.set(unified.archive, archive);
  files.set(NOTICES_FILE, notices);
  addMetadata(files, unified);
  return installerZip(files);
}

export function packageRelease({ out, label, from = "", edition: editionName = DEFAULT_EDITION, log = () => {} }) {
  const edition = EDITIONS[editionName];
  if (!edition) throw new Error(`unknown edition ${editionName}`);
  if (!LABEL.test(label)) throw new Error(`the label must look like 0.1.0 or 0.1.0-dev.24, not ${label}`);
  const target = path.resolve(out);
  const workTree = insideWorkTree(target);
  if (workTree) throw new Error(`${target} is inside the Git work tree ${workTree}; write release files outside any repository`);
  if (existsSync(target) && readdirSync(target).length) throw new Error(`${target} is not empty`);
  const assets = new Map();
  let unified = null;
  for (const id of edition.plugins) {
    const candidates = from ? (edition.plugins.length === 1 ? [id, edition.folders[id], ""] : [id, edition.folders[id]]) : [edition.folders[id]];
    const folder = candidates.map(n => path.join(from || obsidianRoot, n)).find(f => isRegular(path.join(f, "manifest.json")));
    if (!folder) throw new Error(`no build of ${id} in ${from || obsidianRoot}`);
    for (const name of BUILD_FILES) if (!isRegular(path.join(folder, name))) throw new Error(`${folder} lacks ${name}`);
    const built = Object.fromEntries(BUILD_FILES.map(n => [n, readFileSync(path.join(folder, n))]));
    const manifest = JSON.parse(built["manifest.json"].toString("utf8"));
    if (manifest.id !== id) throw new Error(`${folder} holds the manifest of ${manifest.id}, not ${id}`);
    if (editionName === "orbit") {
      if (manifest.version !== label) throw new Error(`${folder} carries version ${manifest.version}, expected ${label}`);
      if (typeof manifest.name !== "string" || !manifest.name) throw new Error(`${folder} lacks a valid manifest name`);
      if (typeof manifest.minAppVersion !== "string" || !manifest.minAppVersion) throw new Error(`${folder} lacks a valid manifest minAppVersion`);
      for (const n of BUILD_FILES) if (!built[n].length) throw new Error(`${folder} has an empty ${n}`);
    }
    const name = id === "orbit-personal" ? `${id}-${label}-plugin.zip` : `${id}-${label}.zip`;
    assets.set(name, pluginArchive(id, built));
    if (editionName === "orbit") {
      for (const n of BUILD_FILES) assets.set(n, built[n]);
      unified = {
        manifest,
        archive: name,
        pluginFiles: fileRecords(Object.entries(built)),
      };
    }
  }
  const tag = `${edition.tagPrefix}${label}`, pinned = label.includes("-") ? tag : "";
  for (const name of INSTALLER_FILES) assets.set(name, Buffer.from(installerText(name, editionName, pinned), "utf8"));
  if (unified) {
    const notices = readFileSync(path.join(obsidianRoot, "orbit", NOTICES_FILE));
    if (!notices.length) throw new Error(`Empty ${NOTICES_FILE}`);
    assets.set(NOTICES_FILE, notices);
    assets.set(OFFLINE_INSTALLER, offlineInstaller(unified, assets.get(unified.archive), notices));
  } else {
    for (const [bundle, names] of Object.entries(LEGACY_INSTALLER_BUNDLES)) {
      assets.set(bundle, installerZip(names.map(name => [name, assets.get(name)])));
    }
  }
  addMetadata(assets, unified);
  mkdirSync(target, { recursive: true });
  for (const [name, data] of assets) {
    writeFileSync(path.join(target, name), data, { flag: "wx", mode: EXECUTABLE_FILES.includes(name) ? 0o755 : 0o644 });
    log(`${name}  ${data.length} bytes`);
  }
  return { out: target, tag, files: [...assets.keys()].sort() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const options = { out: "", label: "", from: "", edition: DEFAULT_EDITION };
  const fail = msg => { console.error(`Orbit release packaging: ${msg}`); process.exit(1); };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") { console.log(USAGE); process.exit(0); }
    if (!["--out", "--label", "--from", "--edition"].includes(arg) || !args[i + 1]) fail(USAGE);
    options[arg.slice(2)] = args[++i];
  }
  if (!options.out) fail(USAGE);
  options.label ||= EDITIONS[options.edition]?.version || "";
  try {
    const res = packageRelease({ ...options, log: line => console.log(line) });
    console.log(`${res.files.length} files for ${res.tag} in ${res.out}; attach them all to the release, ${CHECKSUMS_FILE} included.`);
  } catch (err) {
    fail(err.message);
  }
}
