import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HEADER = "ORBIT-STORE v1";
const END_MARKER = "--- END FILE";
const BLOB_THRESHOLD = 32 * 1024;
const FILE_LINE = /^--- FILE path=("(?:[^"\\]|\\.)*") encoding="(utf8|base64|blob)"(?: eof="(lf|none)")?(?: blob=("(?:[^"\\]|\\.)*"))? bytes=(\d+) sha256=([0-9a-f]{64})$/;

const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");

function isPlainUtf8(buffer) {
  if (buffer.includes(0) || buffer.includes(13)) return false;
  const text = buffer.toString("utf8");
  if (Buffer.compare(Buffer.from(text, "utf8"), buffer) !== 0) return false;
  for (const line of text.split("\n")) {
    if (line === END_MARKER) return false;
    if (/[ \t]$/.test(line)) return false;
    if (/^(?:<{7}|={7}|>{7})(?: |$)/.test(line) || /^\|{7} /.test(line)) return false;
  }
  return true;
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableJson(value[key])]));
  }
  return value;
}

export function manifestHash(entries, localStorage = {}, secretStorage = {}) {
  const hash = createHash("sha256");
  const sorted = [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [filePath, buffer] of sorted) {
    hash.update(filePath);
    hash.update("\0");
    hash.update(sha256(buffer));
    hash.update("\n");
  }
  hash.update(JSON.stringify(stableJson(localStorage)));
  hash.update("\0");
  hash.update(JSON.stringify(stableJson(secretStorage)));
  return hash.digest("hex");
}

export function serializeStoreBundle({ name, meta = {}, files, localStorage = {}, secretStorage = {} }, { blobDir = null, blobRelDir = "blobs" } = {}) {
  const entries = (files instanceof Map ? [...files.entries()] : Object.entries(files))
    .map(([filePath, raw]) => [filePath, Buffer.isBuffer(raw) ? raw : Buffer.from(raw, "utf8")])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const totalHash = manifestHash(entries, localStorage, secretStorage);
  const lines = [
    HEADER,
    `store: ${name}`,
    `files: ${entries.length}`,
    `sha256: ${totalHash}`,
    `meta: ${JSON.stringify(stableJson(meta))}`,
    `localStorage: ${JSON.stringify(stableJson(localStorage))}`,
    `secretStorage: ${JSON.stringify(stableJson(secretStorage))}`,
    "",
  ];
  const blobs = new Map();
  for (const [filePath, buffer] of entries) {
    const hash = sha256(buffer);
    const jsonPath = JSON.stringify(filePath);
    if (blobDir && buffer.length >= BLOB_THRESHOLD) {
      const ext = isPlainUtf8(buffer) ? "txt" : "bin";
      const rel = `${blobRelDir}/${hash.slice(0, 16)}.${ext}`;
      blobs.set(rel, buffer);
      lines.push(`--- FILE path=${jsonPath} encoding="blob" blob=${JSON.stringify(rel)} bytes=${buffer.length} sha256=${hash}`);
      lines.push(END_MARKER);
      lines.push("");
      continue;
    }
    if (buffer.length === 0) {
      lines.push(`--- FILE path=${jsonPath} encoding="utf8" eof="none" bytes=0 sha256=${hash}`);
      lines.push(END_MARKER);
      lines.push("");
      continue;
    }
    if (isPlainUtf8(buffer)) {
      const text = buffer.toString("utf8");
      const hasLf = text.endsWith("\n");
      const body = hasLf ? text.slice(0, -1) : text;
      lines.push(`--- FILE path=${jsonPath} encoding="utf8" eof="${hasLf ? "lf" : "none"}" bytes=${buffer.length} sha256=${hash}`);
      lines.push(body);
      lines.push(END_MARKER);
      lines.push("");
    } else {
      lines.push(`--- FILE path=${jsonPath} encoding="base64" bytes=${buffer.length} sha256=${hash}`);
      const encoded = buffer.toString("base64");
      for (let i = 0; i < encoded.length; i += 100) lines.push(encoded.slice(i, i + 100));
      lines.push(END_MARKER);
      lines.push("");
    }
  }
  if (blobDir) {
    fs.mkdirSync(blobDir, { recursive: true });
    for (const [rel, buffer] of blobs) {
      const target = path.join(path.dirname(blobDir), rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buffer);
    }
  }
  return { text: `${lines.join("\n")}`, sha256: totalHash, blobs };
}

export function parseStoreBundle(text, baseDir = "") {
  const lines = String(text).split("\n");
  if (lines[0] !== HEADER) throw new Error(`Invalid store bundle header: ${lines[0]}`);
  let cursor = 1;
  const header = {};
  while (cursor < lines.length && lines[cursor] !== "") {
    const line = lines[cursor];
    const colon = line.indexOf(": ");
    if (colon < 0) throw new Error(`Invalid header line ${cursor + 1}: ${line}`);
    header[line.slice(0, colon)] = line.slice(colon + 2);
    cursor += 1;
  }
  cursor += 1;
  const files = new Map();
  while (cursor < lines.length) {
    if (lines[cursor] === "") { cursor += 1; continue; }
    const match = FILE_LINE.exec(lines[cursor]);
    if (!match) throw new Error(`Invalid file record at line ${cursor + 1}: ${lines[cursor]}`);
    const filePath = JSON.parse(match[1]);
    const encoding = match[2];
    const eof = match[3] || "";
    const blobRel = match[4] ? JSON.parse(match[4]) : "";
    const expectedBytes = Number(match[5]);
    const expectedHash = match[6];
    cursor += 1;
    const bodyLines = [];
    while (cursor < lines.length && lines[cursor] !== END_MARKER) {
      bodyLines.push(lines[cursor]);
      cursor += 1;
    }
    if (lines[cursor] !== END_MARKER) throw new Error(`Unterminated file entry: ${filePath}`);
    cursor += 1;
    let buffer;
    if (encoding === "blob") {
      if (!baseDir) throw new Error(`Blob ${blobRel} requires baseDir.`);
      buffer = fs.readFileSync(path.join(baseDir, blobRel));
    } else if (encoding === "base64") {
      buffer = Buffer.from(bodyLines.join(""), "base64");
    } else {
      const joined = bodyLines.join("\n");
      const raw = expectedBytes === 0 ? "" : (eof === "lf" ? `${joined}\n` : joined);
      buffer = Buffer.from(raw, "utf8");
    }
    if (buffer.length !== expectedBytes) {
      throw new Error(`Byte length mismatch for ${filePath}: expected ${expectedBytes}, got ${buffer.length}`);
    }
    const actualHash = sha256(buffer);
    if (actualHash !== expectedHash) {
      throw new Error(`SHA-256 mismatch for ${filePath}: expected ${expectedHash}, got ${actualHash}`);
    }
    if (files.has(filePath)) throw new Error(`Duplicate file entry in bundle: ${filePath}`);
    files.set(filePath, buffer);
  }
  const expectedCount = Number(header.files);
  if (files.size !== expectedCount) {
    throw new Error(`File count mismatch: expected ${expectedCount}, got ${files.size}`);
  }
  const meta = header.meta ? JSON.parse(header.meta) : {};
  const localStorage = header.localStorage ? JSON.parse(header.localStorage) : {};
  const secretStorage = header.secretStorage ? JSON.parse(header.secretStorage) : {};
  const computed = manifestHash([...files.entries()], localStorage, secretStorage);
  if (computed !== header.sha256) {
    throw new Error(`Bundle manifest SHA-256 mismatch: expected ${header.sha256}, got ${computed}`);
  }
  return { name: header.store, meta, files, localStorage, secretStorage, sha256: computed };
}

function existingAncestor(targetDir) {
  let cur = path.resolve(targetDir);
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur;
}

function hostCollisionKeys(targetDir, filePaths) {
  const probeParent = existingAncestor(targetDir);
  const probeDir = fs.mkdtempSync(path.join(probeParent, ".orbit-probe-"));
  const probeA = path.join(probeDir, "Case");
  const probeB = path.join(probeDir, "case");
  const probeNfc = path.join(probeDir, "caf\u00e9");
  const probeNfd = path.join(probeDir, "cafe\u0301");
  let caseInsensitive = false;
  let unicodeEquiv = false;
  try {
    fs.writeFileSync(probeA, "a");
    caseInsensitive = fs.existsSync(probeB);
    fs.writeFileSync(probeNfc, "u");
    unicodeEquiv = fs.existsSync(probeNfd);
  } finally {
    fs.rmSync(probeDir, { recursive: true, force: true });
  }
  if (!caseInsensitive && !unicodeEquiv) return [];
  const seen = new Map();
  const collisions = [];
  for (const rel of filePaths) {
    let key = rel;
    if (unicodeEquiv) key = key.normalize("NFD");
    if (caseInsensitive) key = key.toLowerCase();
    if (seen.has(key)) collisions.push([seen.get(key), rel]);
    else seen.set(key, rel);
  }
  return collisions;
}

function diskCollisionKeys(disk, filePaths) {
  if (!disk?.ignoresCase) return [];
  const foldSegment = seg => (disk.platform === "darwin"
    ? seg.normalize("NFD").toUpperCase().toLowerCase().normalize("NFD")
    : seg.toUpperCase());
  const seen = new Map();
  const collisions = [];
  for (const rel of filePaths) {
    const key = rel.split("/").map(foldSegment).join("/");
    if (seen.has(key)) collisions.push([seen.get(key), rel]);
    else seen.set(key, rel);
  }
  return collisions;
}

function collisionError(collisions, scope) {
  const pairs = collisions.map(([a, b]) => `${JSON.stringify(a)} <-> ${JSON.stringify(b)}`).join(", ");
  const error = new Error(`${scope} cannot store colliding paths simultaneously: ${pairs}. Unpack into a case-sensitive memory disk or pass allowCollision: true.`);
  error.code = "ORBIT_FS_COLLISION";
  error.collisions = collisions;
  return error;
}

export function unpackParsedStore(bundle, targetDir, { allowCollision = false, allowExisting = false } = {}) {
  if (fs.existsSync(targetDir)) {
    const stat = fs.statSync(targetDir);
    if (!stat.isDirectory()) {
      const error = new Error(`Refusing to unpack "${bundle.name}" into non-directory path "${targetDir}".`);
      error.code = "ORBIT_TARGET_NOT_EMPTY";
      throw error;
    }
    if (!allowExisting && fs.readdirSync(targetDir).length > 0) {
      const error = new Error(`Refusing to unpack "${bundle.name}" into non-empty folder "${targetDir}".`);
      error.code = "ORBIT_TARGET_NOT_EMPTY";
      throw error;
    }
  }
  const collisions = hostCollisionKeys(targetDir, [...bundle.files.keys()]);
  if (collisions.length && !allowCollision) {
    throw collisionError(collisions, "Host filesystem");
  }
  fs.mkdirSync(targetDir, { recursive: true });
  for (const [rel, buffer] of bundle.files) {
    const dest = path.join(targetDir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buffer);
  }
  if (!collisions.length) {
    for (const [rel, buffer] of bundle.files) {
      const dest = path.join(targetDir, ...rel.split("/"));
      const actual = fs.readFileSync(dest);
      if (Buffer.compare(actual, buffer) !== 0) {
        throw new Error(`Unpacked bytes differ for ${rel}`);
      }
    }
  }
  return {
    name: bundle.name,
    folder: targetDir,
    meta: bundle.meta,
    files: bundle.files,
    localStorage: bundle.localStorage,
    secretStorage: bundle.secretStorage,
    sha256: bundle.sha256,
    collisions,
  };
}

export function unpackParsedStoreToDisk(bundle, disk, { allowCollision = false } = {}) {
  const collisions = diskCollisionKeys(disk, [...bundle.files.keys()]);
  if (collisions.length && !allowCollision) {
    throw collisionError(collisions, `Memory disk (${disk.platform})`);
  }
  for (const [rel, buffer] of bundle.files) {
    disk.outside.write(rel, buffer);
  }
  if (!collisions.length) {
    for (const [rel, buffer] of bundle.files) {
      const actual = disk.bytes(rel);
      if (!actual || Buffer.compare(actual, buffer) !== 0) {
        throw new Error(`Unpacked disk bytes differ for ${rel}`);
      }
    }
  }
  return {
    name: bundle.name,
    meta: bundle.meta,
    files: bundle.files,
    localStorage: bundle.localStorage,
    secretStorage: bundle.secretStorage,
    sha256: bundle.sha256,
    collisions,
  };
}
