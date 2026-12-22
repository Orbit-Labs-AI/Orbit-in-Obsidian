"use strict";

const { isObj } = require("./git");
const { isGone } = require("./replace-file");

const FILE = "orbit-sync/emptied.json", END_BYTES = 65536, ZEROS = 16;
const PROPERTIES = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/;
const linesOf = text => text.split(/[\r\n\0]+/).map(line => line.trim()).filter(Boolean);
const bodyOf = text => linesOf(text.replace(PROPERTIES, ""));
const isZeros = data => data.every(byte => !byte);
const endsInZeros = data => data.length > 0 && isZeros(data.subarray(-ZEROS));
const readKnown = value => (isObj(value) && value.schema === 1 && isObj(value.paths) ? new Map(Object.entries(value.paths)) : null);

function compared(now, was) {
  const [text, before] = [now, was].map(data => data.toString("utf8")), body = bodyOf(before);
  return body.length ? { left: bodyOf(text), lines: body } : { left: linesOf(text), lines: linesOf(before) };
}

function isEmptied(now, was) {
  const { left, lines } = compared(now, was);
  return lines.length > 0 && !left.length;
}

const isZeroed = (now, was) => endsInZeros(now) && !isZeros(was) && (isZeros(now) || !was.includes(0));

function isBack(now, was) {
  if (was.includes(0)) return !isEmptied(now, was);
  const { left, lines } = compared(now, was), here = new Set(left);
  return lines.filter(line => here.has(line)).length * 2 >= lines.length;
}

async function endOf(fs, file) {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat(), length = Math.min(size, END_BYTES), { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

class EmptiedFiles {
  constructor() { Object.assign(this, { known: null, unseen: null, granted: new Set() }); }

  has(p) { return Boolean(this.known?.has(p)); }
  paths() { return [...(this.known?.keys() || [])]; }
  list() { return [...(this.known || [])].map(([path, { at, here, team }]) => ({ path, at, here, team })); }

  async load(host) { return (this.known ||= (await host.openJson(FILE, readKnown)).value || new Map()); }

  async save(host, known) {
    if (known.size) await host.writeJson(FILE, { schema: 1, paths: Object.fromEntries(known) });
    else await host.fs.unlink(host._gitRel(FILE)).catch(err => { if (!isGone(err)) throw err; });
    this.known = known;
  }

  isNew(p) { return !this.unseen || this.unseen.has(p); }

  async lossAt(host, p, waits) {
    const file = host.workFile(p), isFile = await host.fs.lstat(file).then(st => st.isFile(), err => { if (isGone(err)) return false; throw err; });
    if (!isFile && !waits) return null;
    const isNew = this.isNew(p), end = isFile && !waits ? await endOf(host.fs, file) : null;
    if (end && !endsInZeros(end) && !(isNew && !bodyOf(end.toString("utf8")).length)) return null;
    const was = await host.blobAt(`HEAD:${p}`), now = isFile ? await host.fs.readFile(file) : null;
    if (!was || (now && !isZeroed(now, was) && (waits ? isBack(now, was) : !isNew || !isEmptied(now, was)))) return null;
    return { here: now ? now.length : null, team: was.length };
  }

  async hold(host, paths, later = []) {
    const known = await this.load(host), next = new Map(), unread = new Set(), unseen = later.filter(p => this.isNew(p));
    for (const p of new Set([...known.keys(), ...paths])) {
      if (this.granted.has(p)) continue;
      const waits = known.get(p);
      try {
        const loss = await this.lossAt(host, p, Boolean(waits));
        if (loss) next.set(p, { at: waits?.at ?? host.clock.now(), ...loss });
      } catch { if (waits) next.set(p, waits); else unread.add(p); }
    }
    if (JSON.stringify([...next]) !== JSON.stringify([...known])) await this.save(host, next);
    for (const p of this.granted) if (!paths.includes(p)) this.granted.delete(p);
    this.unseen = new Set([...unread, ...unseen]);
    return { fresh: this.paths().filter(p => !known.has(p)), unread };
  }

  async settle(host, paths) { await this.save(host, new Map([...await this.load(host)].filter(([p]) => !paths.includes(p)))); }

  async publish(host, paths) {
    await this.settle(host, paths);
    for (const p of paths) this.granted.add(p);
  }
}

module.exports = { EmptiedFiles };
