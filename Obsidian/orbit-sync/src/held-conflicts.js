"use strict";

const nodePath = require("node:path");
const { plain } = require("../../orbit-core/storage/open-editor");
const { ensureWrite } = require("./git");
const { GitRecords } = require("./git-records");
const { copyPath } = require("./merge");
const { joinNote, isDispute } = require("./note-merge");
const { keptFolder } = require("./protection");
const { isGone } = require("./replace-file");

const FOLDER = "orbit-sync/held-conflicts/", ITEM = /^([0-9a-f-]{36})\.json$/, OPEN = Infinity;
const isText = value => typeof value === "string", SHAPES = { json: item => isText(item?.path), texts: at => [at?.base, at?.ours, at?.other].every(isText) };
const nameOf = err => String(err?.name || "Error");
const sameDispute = item => JSON.stringify([item.path, item.kind, item.deletedBy, item.pointer, item.base, item.ours, item.theirs]);
const sameSetting = (a, b) => JSON.stringify(a.pointer) === JSON.stringify(b.pointer);
const listed = items => items.map(({ item }) => ({ path: item.path, kind: item.kind }));

class HeldConflicts {
  constructor(desk) { Object.assign(this, { desk, index: null, loading: null, unsorted: new Set(), steps: new Map(), step: 0, sent: new Map() }); }

  beginStep() { this.step++; this.sent.clear(); }
  count(p) { return this.index?.get(p)?.length || 0; }
  waits(p) { return !this.index || (this.index.get(p) || []).some(id => this.unsorted.has(id) || this.steps.get(id) === OPEN); }

  async file(id, part) { return nodePath.join(await this.desk.folder(), `${id}.${part}`); }

  async records() {
    const { desk } = this, folder = await desk.folder();
    return new GitRecords({ fs: desk.fs, at: rel => nodePath.join(folder, rel.slice(FOLDER.length)), now: () => desk.clock.now(), log: (...args) => desk.log(...args) });
  }

  async read(id, part) { return (await (await this.records()).open(`${FOLDER}${id}.${part}`, value => (SHAPES[part](value) ? value : null))).value; }
  async write(id, part, value) { await (await this.records()).write(`${FOLDER}${id}.${part}`, value); }

  load() {
    if (this.index) return Promise.resolve(this.index);
    return (this.loading ||= this.list().then(index => (this.index = index)).finally(() => { this.loading = null; }));
  }

  async list() {
    const index = new Map(), folder = await this.desk.folder();
    let names = [];
    try { names = await this.desk.fs.readdir(folder); } catch (err) { if (err?.code !== "ENOENT") throw err; }
    for (const id of names.map(name => ITEM.exec(name)?.[1]).filter(Boolean)) {
      const item = await this.read(id, "json");
      if (!item) continue;
      index.set(item.path, [...(index.get(item.path) || []), id]);
      if (names.includes(`${id}.texts`)) this.unsorted.add(id);
    }
    return index;
  }

  async add(items, step = this.step) {
    const index = await this.load();
    for (const { item, copy, texts } of items) {
      if (copy) await ensureWrite(this.desk.fs, await this.file(item.id, "copy"), copy);
      if (texts) await this.write(item.id, "texts", texts);
      await this.write(item.id, "json", item);
      if (texts) this.unsorted.add(item.id);
      this.steps.set(item.id, step);
      index.set(item.path, [...(index.get(item.path) || []), item.id]);
    }
    this.desk.changed();
  }

  async unknown(items) {
    const index = await this.load(), held = new Map();
    for (const p of new Set(items.map(({ item }) => item.path))) for (const id of index.get(p) || []) {
      const item = await this.read(id, "json"), key = item && sameDispute(item);
      if (key) held.set(key, (held.get(key) || 0) + 1);
    }
    return items.filter(({ item }) => { const key = sameDispute(item), left = held.get(key) || 0; held.set(key, left - 1); return left <= 0; });
  }

  async renew(items) {
    const index = await this.load(), outdated = [];
    for (const { item } of items.filter(({ item }) => Array.isArray(item.pointer))) {
      const held = [];
      for (const id of index.get(item.path) || []) { const was = this.unsorted.has(id) ? null : await this.read(id, "json"); if (was && sameSetting(was, item)) held.push(was); }
      if (held.length) item.base = held.sort((a, b) => a.at - b.at)[0].base;
      outdated.push(...held.filter(was => sameDispute(was) !== sameDispute(item)));
    }
    return outdated;
  }

  async keep(conflicts, at) {
    if (!conflicts.length) return;
    const described = await this.desk.describe(conflicts, at), outdated = await this.renew(described), items = await this.unknown(described);
    if (items.length) {
      await this.add(items);
      this.desk.log("info", "sync.conflict", { count: items.length, held: "kept", items: listed(items) }, { keep: true });
    }
    for (const { path: p, id } of outdated) await this.remove(p, [id]);
  }

  async open(p, disputes) {
    const at = this.desk.clock.now(), items = disputes.map(({ conflict, ...texts }) => ({ item: this.desk.itemOf(p, conflict, at), texts })), ids = items.map(({ item }) => item.id);
    try { await this.add(items, OPEN); } catch (err) { await this.remove(p, ids).catch(() => {}); throw err; }
    return ids;
  }

  async close(ids, lasting) {
    for (const id of ids) this.steps.set(id, this.step);
    for (const [p, known] of [...await this.load()]) await this.remove(p, known.filter(id => ids.includes(id) && !lasting.has(id)));
    if (lasting.size) this.desk.sortSoon(() => this.sort());
  }

  async sort() {
    try {
      const index = await this.load(), folders = new Map();
      for (const [p, ids] of [...index]) for (const id of ids) if (this.unsorted.has(id) && this.steps.get(id) !== OPEN) await this.sortOne(p, id, folders);
    } catch (err) { this.desk.log("warn", "sync.dispute-unsorted", { error: nameOf(err) }); }
  }

  async sortOne(p, id, folders) {
    const item = await this.read(id, "json"), texts = await this.read(id, "texts"), team = await this.desk.teamVersion(p);
    if (!item) { this.forget(p, [id]); return; }
    if (!texts) { await this.remove(p, [id]); return; }
    if (team !== null && joinNote(p, texts.base, texts.ours, plain(team.toString("utf8"))).conflicts.some(conflict => isDispute(conflict, item))) {
      if (await this.desk.sign(item, team)) await ensureWrite(this.desk.fs, await this.file(id, "copy"), team);
      await this.write(id, "json", item);
      await this.desk.fs.unlink(await this.file(id, "texts"));
      this.unsorted.delete(id);
      return;
    }
    const version = `${p}\0${texts.other}`, known = folders.has(version), folder = known ? folders.get(version) : keptFolder(this.desk.clock.now() + folders.size);
    if (!known) await this.desk.keepVersion(folder, p, texts.other);
    folders.set(version, folder);
    await this.remove(p, [id]);
    if (!known) this.desk.keptAside(p, `.git/${folder}`);
  }

  async remove(p, ids) {
    if (!ids.length) return;
    await this.load();
    for (const id of ids) for (const part of ["json", "copy", "texts"]) await this.desk.fs.unlink(await this.file(id, part)).catch(() => {});
    this.forget(p, ids);
  }

  forget(p, ids) {
    for (const id of ids) { this.unsorted.delete(id); this.steps.delete(id); }
    const left = (this.index.get(p) || []).filter(id => !ids.includes(id));
    if (left.length) this.index.set(p, left); else this.index.delete(p);
    this.desk.changed();
  }

  async follow(from, to, only = null) {
    const index = await this.load(), ids = only || index.get(from) || [];
    for (const id of ids) {
      const item = await this.read(id, "json");
      if (item) await this.write(id, "json", { ...item, path: to, ...(item.kind === "special" && item.ours === from ? { ours: to } : {}), ...(item.copyPath ? { copyPath: copyPath(to, item.theirsLogin, new Date(item.at)) } : {}) });
    }
    if (!ids.length) return ids;
    const left = (index.get(from) || []).filter(id => !ids.includes(id));
    index.set(to, [...(index.get(to) || []), ...ids]);
    if (left.length) index.set(from, left); else index.delete(from);
    this.desk.changed();
    return ids;
  }

  async release(going, changed) {
    const index = await this.load(), files = [], waits = new Set();
    for (const [p, ids] of [...index]) {
      if (this.waits(p) || (changed.has(p) && !going.has(p))) continue;
      if (!going.has(p)) { await this.remove(p, ids.filter(id => (this.steps.get(id) ?? 0) < this.step)); continue; }
      const items = [];
      try {
        for (const id of ids) {
          const item = await this.read(id, "json");
          if (!item) this.forget(p, [id]); else items.push({ item, copy: item.copyPath ? await this.desk.fs.readFile(await this.file(id, "copy")).catch(err => { if (isGone(err)) return null; throw err; }) : null });
        }
        const published = await this.desk.publish(items);
        this.sent.set(p, { items, files: published });
        files.push(...published);
        if (items.length) this.desk.log("info", "sync.conflict", { count: items.length, held: "released", items: listed(items) }, { keep: true });
      } catch (err) { this.desk.log("warn", "sync.access-conflict-release-failed", { path: p, error: nameOf(err) }); waits.add(p); continue; }
      await this.remove(p, items.map(({ item }) => item.id));
    }
    return { files, waits };
  }

  async takeBack(paths) {
    const back = [];
    for (const p of paths.filter(p => this.sent.get(p)?.files.length)) {
      const { items, files } = this.sent.get(p);
      try { await this.add(items); } catch (err) { this.desk.log("warn", "sync.access-conflict-release-failed", { path: p, error: nameOf(err) }); continue; }
      this.sent.delete(p);
      back.push(...files);
    }
    if (back.length) await this.desk.withdraw(back);
    return back;
  }

  async drop(paths) {
    await this.sort();
    const index = await this.load();
    for (const p of paths) await this.remove(p, (index.get(p) || []).filter(id => !this.unsorted.has(id)));
  }
}

module.exports = { HeldConflicts };
