"use strict";

const { isObj, pathKey } = require("./git");

const FILE = "orbit-sync/disk-names.json";
const nfc = name => name.normalize("NFC"), nameOf = path => path.slice(path.lastIndexOf("/") + 1), folderOf = path => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const placesOn = path => path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")), named = (place, name) => [...place.split("/").slice(0, -1), name].join("/");
const readFollowing = value => (isObj(value) && value.schema === 1 && Array.isArray(value.following) && value.following.every(key => typeof key === "string") ? value.following : null);
const patternOf = place => `:(icase,glob)${nfc(place).replace(/[^\x20-\x7e]+/g, "*").replace(/[[\]\\]/g, "?")}`;

function namesOnDisk(engine) {
  const folders = new Map(), read = async folder => {
    const found = new Map();
    for (const name of await engine.fs.readdir(engine.workFile(folder)).catch(() => [])) found.set(pathKey(name), found.has(pathKey(name)) ? "" : nfc(name));
    return found;
  };
  return async path => {
    const folder = folderOf(path);
    if (!folders.has(folder)) folders.set(folder, read(folder));
    return (await folders.get(folder)).get(pathKey(nameOf(path))) || "";
  };
}

async function hadName(git, range, place) {
  const key = pathKey(place), depth = place.split("/").length, name = nfc(nameOf(place));
  const added = await git.fields(["log", "--full-history", "-m", "--no-renames", "--diff-filter=A", "--format=", "--name-only", "-z", range, "--", patternOf(place), `${patternOf(place)}/**`], { literal: false, config: ["log.showRoot=true", "log.showSignature=false"] });
  return added.some(path => { const parts = path.replace(/^\n+/, "").split("/").slice(0, depth); return pathKey(parts.join("/")) === key && nfc(parts.at(-1)) === name; });
}

class DiskNames {
  constructor() { Object.assign(this, { reported: null, differing: new Set(), following: new Set(), isFirst: true, unknownTo: new Map(), loading: null }); }

  get isDue() { return !this.reported || this.reported.size > 0 || this.differing.size > 0; }

  note(path) { this.reported?.add(path); }

  load(engine) { return (this.loading ||= engine.openJson(FILE, readFollowing).then(({ value }) => { this.following = new Set(value || []); this.isFirst = !value; }).catch(err => { this.loading = null; throw err; })); }

  async follow(engine, keys) {
    const [now, before] = [keys, this.following].map(set => [...set].sort());
    this.following = new Set(now);
    if (!this.isFirst && now.join("\0") === before.join("\0")) return;
    await engine.writeJson(FILE, { schema: 1, following: now });
  }

  toCheck(tracked) {
    const { reported } = this;
    this.reported = new Set();
    return reported && new Set([...this.differing, ...[...reported].filter(path => !tracked.has(path)).flatMap(placesOn).map(pathKey)]);
  }

  async differences(engine, tracked) {
    const keys = this.toCheck(tracked), places = new Map(), seen = new Set(), nameOn = namesOnDisk(engine), found = new Map();
    if (keys && !keys.size) return found;
    for (const path of tracked) if (!engine.isOwnFile(path)) for (const place of placesOn(path)) if (!seen.has(place)) {
      seen.add(place);
      const key = pathKey(place);
      if (!keys || keys.has(key)) places.set(key, places.has(key) ? "" : place);
    }
    for (const [key, place] of places) if (place) {
      const name = await nameOn(place), here = named(place, name);
      if (name && name !== nfc(nameOf(place)) && await engine.sameFile(place, here)) found.set(key, { from: place, to: here });
    }
    return found;
  }

  async isNews(engine, head, key, { to }) {
    const id = `${key}\0${nameOf(to)}`, known = this.unknownTo.get(id);
    this.unknownTo.delete(id);
    if (known !== head && await hadName(engine.git, known ? `${known}..${head}` : head, to)) return false;
    this.unknownTo.set(id, head);
    return true;
  }

  async putRight(engine, { from, to }) {
    return engine.inFileQueue(async () => {
      if (await namesOnDisk(engine)(from) === nameOf(to) && !engine.renames.reaches(from)) await engine.vaultFiles.respell(to, from);
      return await namesOnDisk(engine)(from) !== nameOf(to);
    });
  }

  async look(engine, names) {
    try { return await this.settle(engine, names); }
    catch (err) { this.reported = null; throw err; }
  }

  async settle(engine, { head, tracked }) {
    await this.load(engine);
    const found = await this.differences(engine, tracked), news = [], stuck = [];
    const known = this.differing, following = new Set([...found].filter(([key, { from }]) => this.following.has(key) || (this.isFirst && !tracked.has(from))).map(([key]) => key));
    this.differing = new Set(found.keys());
    for (const [key, pair] of found) {
      if (engine.renames.reaches(pair.from)) { if (!known.has(key)) engine.dirty = true; continue; }
      if (!following.has(key) && await this.isNews(engine, head, key, pair)) news.push(pair);
      else if (await this.putRight(engine, pair)) this.differing.delete(key);
      else stuck.push(pair.from);
    }
    await this.follow(engine, [...following].filter(key => this.differing.has(key)));
    this.isFirst = false;
    return { news, stuck };
  }

  async landed(engine, files) {
    const fresh = [...new Set(files.filter(f => f.now && !f.was && !engine.isOwnFile(f.path)).flatMap(f => placesOn(f.path)))];
    if (!fresh.length) return;
    const { tracked } = await engine.trackedFiles(engine.repo), known = new Set([...new Set([...tracked].flatMap(placesOn))].map(pathKey)), nameOn = namesOnDisk(engine), stuck = [];
    for (const place of fresh) this.differing.add(pathKey(place));
    for (const place of fresh.filter(path => !known.has(pathKey(path)))) {
      const name = await nameOn(place), here = named(place, name);
      if (name && name !== nfc(nameOf(place)) && await engine.sameFile(place, here) && !await this.putRight(engine, { from: place, to: here })) stuck.push(pathKey(place));
    }
    if (!stuck.length) return;
    await this.load(engine);
    await this.follow(engine, [...this.following, ...stuck]);
  }
}

module.exports = { DiskNames, folderOf, nameOf, namesOnDisk, nfc, placesOn };
