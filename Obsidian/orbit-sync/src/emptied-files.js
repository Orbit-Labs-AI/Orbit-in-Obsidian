"use strict";

const { isObj } = require("./git");
const { bodyOf, holdsMostOf, holdsNewLines, linesLeft } = require("./page-lines");
const { isGone } = require("./replace-file");

const FILE = "orbit-sync/emptied.json", END_BYTES = 65536, ZEROS = 16;
const isZeros = data => data.every(byte => !byte);
const endsInZeros = data => data.length > 0 && isZeros(data.subarray(-ZEROS));
const readKnown = value => (isObj(value) && value.schema === 1 && isObj(value.paths) && Object.values(value.paths).every(isObj) ? new Map(Object.entries(value.paths)) : null);

function isEmptied(now, was) {
  const { left, lines } = linesLeft(now, was);
  return lines.length > 0 && !left.length;
}

const isZeroed = (now, was) => endsInZeros(now) && !isZeros(was) && (isZeros(now) || !was.includes(0));
const isBack = (now, was) => (was.includes(0) ? !isEmptied(now, was) : !now.includes(0) && holdsMostOf(now, was));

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
  teamNameOf(p) { return this.known?.get(p)?.from || p; }
  concerns(p) { return this.has(p) || this.paths().some(waiting => this.teamNameOf(waiting) === p); }
  paths() { return [...(this.known?.keys() || [])]; }
  list() { return [...(this.known || [])].map(([path, { at, here, team }]) => ({ path, at, here, team })); }

  async load(host) { return (this.known ||= (await host.openJson(FILE, readKnown)).value || new Map()); }

  async save(host, known) {
    if (known.size) await host.writeJson(FILE, { schema: 1, paths: Object.fromEntries(known) });
    else await host.fs.unlink(host._gitRel(FILE)).catch(err => { if (!isGone(err)) throw err; });
    this.known = known;
  }

  isNew(p) { return !this.unseen || this.unseen.has(p); }

  async isWrittenIn(host, p) {
    const now = await host.fs.readFile(host.workFile(p)).catch(err => { if (isGone(err)) return null; throw err; }), was = now && await host.blobAt(`HEAD:${this.teamNameOf(p)}`);
    return Boolean(was) && holdsNewLines(now, was);
  }

  async lossAt(host, p, from, waits) {
    const isAt = name => host.fs.lstat(host.workFile(name)).then(st => st.isFile(), err => { if (isGone(err)) return false; throw err; });
    const file = host.workFile(p), isFile = await isAt(p), isRenamed = from !== p;
    if (!isFile && !waits) return null;
    const isNew = isRenamed || this.isNew(p), end = isFile && !waits ? await endOf(host.fs, file) : null;
    if (end && !endsInZeros(end) && !(isNew && !bodyOf(end).length)) return null;
    const was = await host.blobAt(`HEAD:${from}`), now = isFile ? await host.fs.readFile(file) : null;
    if (!was || (isRenamed && await isAt(from) && isBack(await host.fs.readFile(host.workFile(from)), was)) || (now && !isZeroed(now, was) && (waits ? isBack(now, was) : !isNew || !isEmptied(now, was)))) return null;
    return { here: now ? now.length : null, team: was.length };
  }

  async isBlank(host, p) {
    const now = await host.fs.readFile(host.workFile(p)).catch(err => { if (isGone(err)) return null; throw err; });
    return Boolean(now) && !bodyOf(now).length;
  }

  waitingAt(pages) {
    const places = new Map([...pages].map(([p, from]) => [from, p]));
    return new Map([...this.known].map(([p, item]) => { const from = item.from || p; return [places.get(from) || p, { ...item, from }]; }));
  }

  async hold(host, paths, { later = [], pages = new Map() } = {}) {
    const known = await this.load(host), waiting = this.waitingAt(pages), next = new Map(), unread = new Set(), left = [], unseen = later.filter(p => this.isNew(p));
    const earlier = new Set([...[...waiting].map(([p, item]) => [p, item.from]), ...pages].filter(([p, from]) => p !== from).map(([, from]) => from));
    for (const p of new Set([...waiting.keys(), ...paths])) {
      const waits = waiting.get(p), from = waits?.from || pages.get(p) || p;
      if (this.granted.has(p) || (!waits && from === p && earlier.has(p))) continue;
      const renamed = from === p ? {} : { from };
      try {
        const loss = await this.lossAt(host, p, from, Boolean(waits));
        if (loss) next.set(p, { at: waits?.at ?? host.clock.now(), ...loss, ...renamed });
        else if (waits && from !== p && await this.isBlank(host, p)) left.push(p);
      } catch { if (waits) next.set(p, { at: waits.at, here: waits.here, team: waits.team, ...renamed }); else unread.add(p); }
    }
    if (JSON.stringify([...next]) !== JSON.stringify([...known])) await this.save(host, next);
    for (const p of this.granted) if (!paths.includes(p)) this.granted.delete(p);
    this.unseen = new Set([...unread, ...unseen]);
    return { fresh: this.paths().filter(p => !waiting.has(p)), unread, left };
  }

  async settle(host, paths) { await this.save(host, new Map([...await this.load(host)].filter(([p]) => !paths.includes(p)))); }

  async publish(host, paths) {
    await this.settle(host, paths);
    for (const p of paths) this.granted.add(p);
  }
}

module.exports = { EmptiedFiles, EMPTIED: FILE };
