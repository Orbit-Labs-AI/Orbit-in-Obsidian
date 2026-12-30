import { gunzipSync, inflateRawSync } from "node:zlib";

/** One file of a build: its name in the folder of the build, its bytes, its mode, or the name it links to. */
export interface Entry { readonly name: string; readonly data: Uint8Array; readonly mode: number; readonly link?: string }

/** What a build of llama.cpp holds for Orbit: the programs that make vectors, their libraries and the licence, flat in one folder. */
const kept = /^(?:llama-(?:server|embedding)(?:\.exe)?|lib.*|.*\.dll|LICENSE.*)$/;
const MOST = 128 * 1024 * 1024;

const text = (bytes: Uint8Array) => { const end = bytes.indexOf(0); return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end)); };
const octal = (bytes: Uint8Array) => {
  if (bytes[0]! & 0x80) throw new Error("a number too large for this archive");
  const value = parseInt(text(bytes).trim() || "0", 8);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("a broken number in the archive");
  return value;
};

function tar(bytes: Uint8Array): readonly Entry[] {
  const out: Entry[] = [];
  for (let at = 0; at + 512 <= bytes.length;) {
    const header = bytes.subarray(at, at + 512);
    if (header.every(byte => byte === 0)) break;
    const name = text(header.subarray(0, 100)), prefix = text(header.subarray(345, 500)), size = octal(header.subarray(124, 136)), type = header[156]!, mode = octal(header.subarray(100, 108)) & 0o777;
    const from = at + 512, to = from + size;
    if (to > bytes.length) throw new Error("the archive ends within a file");
    const full = prefix ? `${prefix}/${name}` : name;
    if (type === 0x30 || type === 0) out.push({ name: full, data: bytes.subarray(from, to), mode });
    else if (type === 0x32) out.push({ name: full, data: new Uint8Array(), mode, link: text(header.subarray(157, 257)) });
    at = to + (512 - size % 512) % 512;
  }
  return out;
}

function zip(bytes: Uint8Array): readonly Entry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65_535); at--) if (view.getUint32(at, true) === 0x06054b50) { end = at; break; }
  if (end < 0) throw new Error("this is not an archive");
  const count = view.getUint16(end + 10, true), out: Entry[] = [];
  let total = 0;
  for (let at = view.getUint32(end + 16, true), seen = 0; seen < count; seen++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("a broken directory in the archive");
    const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const unix = view.getUint16(at + 4, true) >> 8 === 3, attributes = view.getUint32(at + 38, true) >>> 16, local = view.getUint32(at + 42, true);
    const name = text(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error("an archive too large for this reader");
    if (name.endsWith("/")) continue;
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error("a broken file in the archive");
    const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true), data = bytes.subarray(from, from + packed);
    if (data.length !== packed || (method !== 0 && method !== 8)) throw new Error("a file this reader cannot unpack");
    const content = method === 0 ? data : inflateRawSync(data, { maxOutputLength: MOST });
    if (content.length !== size) throw new Error("a file of the wrong length in the archive");
    total += content.length;
    if (total > MOST) throw new Error("the archive unpacks to too much");
    if (unix && (attributes & 0o170000) === 0o120000) out.push({ name, data: new Uint8Array(), mode: attributes & 0o777, link: text(content) });
    else out.push({ name, data: content, mode: unix ? attributes & 0o777 : 0o644 });
  }
  return out;
}

const outside = () => new Error("a name outside the folder of the build");

function inside(name: string): readonly string[] {
  if (!name || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.includes("\\")) throw outside();
  const parts = name.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) throw outside();
  return parts;
}

/**
 * The files of an official build (.tar.gz or .zip) that Orbit keeps, with the folder the release lies in taken off their names.
 * Every name below that folder is kept only once; a name outside it, a link out of it or a broken link refuses the whole archive.
 */
export function unpack(archive: Uint8Array): readonly Entry[] {
  const raw = archive[0] === 0x1f && archive[1] === 0x8b ? tar(gunzipSync(archive, { maxOutputLength: MOST })) : zip(archive);
  const seen = new Set<string>();
  const valid = raw.map(one => {
    const parts = inside(one.name);
    if (seen.has(one.name)) throw new Error("a name that comes twice in the archive");
    seen.add(one.name);
    return { one, parts };
  }).filter(({ parts }) => !parts.at(-1)!.startsWith("._"));
  if (!valid.length) throw outside();
  const rootFlat = valid.every(({ parts }) => parts.length === 1), top = valid[0]!.parts[0];
  if (!rootFlat && valid.some(({ parts }) => parts.length < 2 || parts[0] !== top)) throw outside();
  const entries = new Map<string, Entry>();
  for (const { one, parts } of valid) {
    const name = rootFlat ? parts[0]! : parts.slice(1).join("/");
    if (entries.has(name)) throw new Error("a name that comes twice in the archive");
    entries.set(name, { ...one, name });
  }
  const reaches = (one: Entry, chain: Set<string>): boolean => {
    if (!one.link) return true;
    if (chain.has(one.name)) return false;
    chain.add(one.name);
    const next = entries.get(inside(one.link).join("/"));
    return !!next && reaches(next, chain);
  };
  for (const one of entries.values()) if (one.link && !reaches(one, new Set())) throw new Error("a link out of the folder of the build");
  const flat = [...entries.values()].filter(one => !one.name.includes("/") && kept.test(one.name));
  const keptNames = new Map(flat.map(one => [one.name, one]));
  const complete = (one: Entry, chain: Set<string>): boolean => {
    if (!one.link) return true;
    if (chain.has(one.name)) return false;
    chain.add(one.name);
    const next = keptNames.get(one.link);
    return !!next && complete(next, chain);
  };
  if (flat.some(one => one.link && !complete(one, new Set()))) throw new Error("a link to a file that is not kept");
  return flat;
}
