"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { flushFile } = require("../../orbit-core/storage/vault-paths");
const { blobOid, ensureWrite, lfBytes, pathKey } = require("./git");
const { FoldersOnTheWay } = require("./folders-on-the-way");
const { replaceFile, replaceAtOnce, place, move, sameFile, isGone, isThere, isHalfCopy, removeEmptyFolders } = require("./replace-file");

const FRESH = "fresh", TAKEN = "taken", SPENT = "spent", GITLINK = "160000", AGAIN_MS = 100;
const DONE = "done", MINE = "mine", WAITS = "waits";
const oidOf = entry => entry?.sha || "";
const versionsOf = f => [oidOf(f.was), oidOf(f.now), ...(f.seen || [])];
const isPlain = entry => /^100/.test(entry?.mode || "");
const isNews = f => Boolean(f.from) || new Set(versionsOf(f)).size > 1 || f.was?.mode !== f.now?.mode;
const fitsMode = (executable, entry) => process.platform === "win32" || !isPlain(entry) || executable === (entry.mode === "100755");
const deletionsFirst = files => [...files.filter(f => !f.now), ...files.filter(f => f.now)];

async function lostToZeros(fs, file, whole) {
  const [there, all] = await Promise.all([fs.readFile(file), fs.readFile(whole)]);
  return there.length === all.length && there.every((byte, i) => !byte || byte === all[i]);
}

class VaultFiles {
  constructor({ fs, git, clock, root, gitDir, inConfig = () => false }) { Object.assign(this, { fs, git, clock, root, gitDir, inConfig, unusable: new Set() }); }

  at(p) { return nodePath.join(this.root, ...p.split("/")); }

  async scratch() {
    if (!this.folder) {
      const [vault, git] = await Promise.all([this.root, this.gitDir].map(folder => this.fs.stat(folder)));
      this.folder = vault.dev === git.dev ? nodePath.join(this.gitDir, "orbit-sync", "landing") : this.at(".orbit-sync/landing");
    }
    return this.folder;
  }

  async placesOf(id, p) {
    const folder = await this.scratch(), [fresh, claim, spent] = [FRESH, TAKEN, SPENT].map(part => nodePath.join(folder, part, id, ...p.split("/")));
    return { file: this.at(p), fresh, claim, spent, discard: () => this.discard(claim, spent) };
  }

  async tidied({ file, claim, spent }) {
    if (!await isThere(this.fs, claim)) return true;
    if (!await sameFile(this.fs, claim, file) || !await this.fs.unlink(claim).then(() => true, () => false)) return false;
    await this.fs.unlink(spent).catch(() => {});
    return true;
  }

  async discard(claim, spent) {
    await this.fs.unlink(claim).catch(() => {});
    if (await isThere(this.fs, claim).catch(() => true)) await ensureWrite(this.fs, spent, "");
  }

  replace(p, was, next, options) {
    return this.swap(p, async taken => (taken === null || was === null ? taken === was : was.equals(await this.fs.readFile(taken))), next, { fresh: was === null, ...options });
  }

  async put(p, places) {
    if (!places.fresh || !this.inConfig(p)) return replaceFile(this.fs, places);
    const next = (this.clock.now() + 1) / 1000;
    await this.fs.utimes(places.fresh, next, next).catch(() => {});
    return replaceAtOnce(this.fs, places);
  }

  makeWay(p, kept, next) { return this.swap(p, async taken => taken !== null, next, { kept: this.at(kept) }); }

  async carry(from, to, oid) {
    const isFile = await this.fs.lstat(this.at(from)).then(st => st.isFile(), err => { if (isGone(err)) return false; throw err; });
    const [own, there] = isFile ? await Promise.all([from, to].map(p => this.fs.readFile(this.at(p)).catch(err => { if (isGone(err)) return null; throw err; }))) : [];
    if (!own || !there || !(own.equals(there) || ((await this.look(this.at(to), to, [oid])).oid === oid && await this.replace(to, there, own)))) return null;
    return { oid: blobOid(own, oid.length), gone: await this.replace(from, own, null).catch(() => false) };
  }

  async swap(p, holds, next, { kept = "", mode = "", fresh: isNew = false }) {
    const places = await this.placesOf(randomUUID(), p), { file, fresh } = places, { claim, discard } = kept ? await this.placesOf(randomUUID(), p) : places;
    const retire = kept ? async taken => { await this.fs.mkdir(nodePath.dirname(kept), { recursive: true }); await move(this.fs, taken, kept); } : undefined;
    try {
      if (next !== null) {
        await ensureWrite(this.fs, fresh, next);
        await flushFile(this.fs, fresh);
        const own = (await this.fs.stat(mode || isNew ? fresh : file)).mode & 0o777;
        await this.fs.chmod(fresh, mode === "100755" ? own | ((own >> 2) & 0o111) : own);
      }
      const done = await this.put(p, { file, fresh: next === null ? null : fresh, claim, holds, discard, retire });
      if (done && next === null) await removeEmptyFolders(this.fs, this.root, p);
      return done;
    } catch (err) { if (isGone(err)) return false; throw err; }
    finally { await this.fs.unlink(fresh).catch(() => {}); }
  }

  async entriesIn(folder) {
    try { return await this.fs.readdir(folder, { withFileTypes: true }); } catch (err) { if (isGone(err)) return []; throw err; }
  }

  async namesUnder(folder) {
    const found = [];
    for (const entry of await this.entriesIn(folder)) {
      if (!entry.isDirectory()) found.push(entry.name);
      else for (const name of await this.namesUnder(nodePath.join(folder, entry.name))) found.push(`${entry.name}/${name}`);
    }
    return found;
  }

  async removeHalfCopies(names) {
    for (const folder of new Set(names.map(p => nodePath.dirname(this.at(p))))) {
      for (const { name } of await this.entriesIn(folder).catch(() => [])) if (isHalfCopy(name)) await this.fs.unlink(nodePath.join(folder, name)).catch(() => {});
    }
  }

  async hasLeftovers() { return (await this.entriesIn(await this.scratch())).length > 0; }

  async returnTaken(keptIn = "") {
    const folder = await this.scratch(), at = (...parts) => nodePath.join(folder, ...parts), back = [], kept = [], left = new Set();
    for (const part of [FRESH, TAKEN]) for (const { name: id } of await this.entriesIn(at(part))) await this.removeHalfCopies(await this.namesUnder(at(part, id)));
    const clear = (...parts) => this.fs.rm(at(...parts), { recursive: true, force: true }).then(() => true, () => false);
    for (const { name: id } of await this.entriesIn(at(TAKEN))) {
      for (const p of await this.namesUnder(at(TAKEN, id))) {
        if (isHalfCopy(p)) continue;
        const { file, fresh, claim, spent, discard } = await this.placesOf(id, p), target = nodePath.join(keptIn, ...p.split("/"));
        const neverLeft = this.inConfig(p) && await isThere(this.fs, file) && await isThere(this.fs, fresh);
        if (neverLeft || await isThere(this.fs, spent) || await sameFile(this.fs, fresh, file) || await sameFile(this.fs, claim, file)) { await discard().catch(() => {}); continue; }
        if (await place(this.fs, claim, file, discard).then(() => true, () => false)) { back.push(p); continue; }
        if (!keptIn) { left.add(id); continue; }
        await this.fs.mkdir(nodePath.dirname(target), { recursive: true });
        if (await move(this.fs, claim, target).then(() => true, () => false)) kept.push(p); else left.add(id);
      }
      if (!left.has(id) && !await clear(TAKEN, id)) left.add(id);
    }
    if (!keptIn) return { back, kept };
    for (const part of [FRESH, SPENT]) for (const { name: id } of await this.entriesIn(at(part))) if (!left.has(id)) await clear(part, id);
    if (!left.size) await clear();
    return { back, kept };
  }

  async look(file, p, oids) {
    let st, data;
    try {
      st = await this.fs.lstat(file);
      if (st.isDirectory()) return { folder: true };
      data = st.isSymbolicLink() ? Buffer.from(await this.fs.readlink(file)) : await this.fs.readFile(file);
    } catch (err) { if (isGone(err)) return { oid: "" }; throw err; }
    const length = oids.find(Boolean)?.length, [raw, plain] = [data, ...(data.includes(13) ? [lfBytes(data)] : [])].map(bytes => blobOid(bytes, length));
    let oid = oids.find(known => known === raw || known === plain);
    if (!oid && !st.isSymbolicLink()) {
      const filtered = await this.git.trimmed(["hash-object", `--path=${p}`, "--", file]);
      oid = oids.find(known => known === filtered);
    }
    return { oid: oid || null, raw, executable: Boolean(st.mode & 0o100) };
  }

  async pairNames(files, isElsewhere = async () => false) {
    const gone = new Map(files.filter(f => !f.now).map(f => [pathKey(f.path), f])), out = new Map(files.map(f => [f.path, f]));
    for (const f of files) {
      const old = f.now && !f.was ? gone.get(pathKey(f.path)) : null;
      if (old && (await sameFile(this.fs, this.at(f.path), this.at(old.path)) || await isElsewhere(old.path))) { out.delete(old.path); out.set(f.path, { ...f, was: old.was, from: old.path }); }
    }
    return [...out.values()];
  }

  async otherNames(files) { return new Map((await this.pairNames(files)).filter(f => f.from).flatMap(({ path, from }) => [[path, from], [from, path]])); }

  async respell(from, to) {
    const old = from.split("/"), parts = to.split("/");
    for (const [i, part] of parts.entries()) {
      const at = name => this.at([...parts.slice(0, i), name].join("/"));
      if (old[i] !== part) await this.fs.rename(at(old[i]), at(part)).catch(() => {});
    }
  }

  async isOutOfReach(p, { path }) {
    return await isThere(this.fs, this.at(p)) || !await this.fs.stat(this.at(path)).then(() => true, () => false);
  }

  async changed(files) {
    const found = new Map(), folders = new FoldersOnTheWay(this), going = new Set(files.filter(f => !f.now).map(f => f.path));
    for (const f of await this.pairNames(files)) {
      if ([f.was, f.now].some(e => e?.mode === GITLINK)) continue;
      const there = await this.look(this.at(f.path), f.path, versionsOf(f)).catch(() => ({})), other = f.now ? await folders.obstacle(f.path).catch(() => null) : null;
      if (there.oid === null) found.set(f.path, there.raw);
      if (there.folder && f.now && (await this.namesUnder(this.at(f.path)).catch(() => [])).some(name => !going.has(`${f.path}/${name}`))) found.set(f.path, "");
      if (other && !going.has(other.path)) found.set(other.path, "");
    }
    return found;
  }

  async gone(files) {
    const found = [];
    for (const f of files) if (isPlain(f.was) && !await isThere(this.fs, this.at(f.path))) found.push(f.path);
    return found;
  }

  async stage(id, index, files) {
    if (!files.length) return;
    const folder = nodePath.join(await this.scratch(), FRESH, id);
    await this.fs.mkdir(folder, { recursive: true });
    const { code } = await this.git.run(["checkout-index", "-q", "-z", "--stdin"], {
      env: { GIT_INDEX_FILE: index, GIT_WORK_TREE: folder }, config: ["core.longpaths=true"], ok: [0, 1], input: Buffer.from(files.map(f => `${f.path}\0`).join(""), "utf8"),
    });
    for (const f of files.filter(i => isPlain(i.now))) {
      const { fresh } = await this.placesOf(id, f.path), isWhole = code === 0 || await this.look(fresh, f.path, [f.now.sha]).then(({ oid }) => oid === f.now.sha, () => false);
      if (isWhole && await flushFile(this.fs, fresh).then(() => true, () => false)) continue;
      this.unusable.add(fresh);
      await this.fs.unlink(fresh).catch(() => {});
    }
  }

  async landOne(id, f, { again, cut, folders, lends, lent, isElsewhere }) {
    const { path: p, was, now } = f, places = await this.placesOf(id, p), { file, fresh, claim, discard } = places, versions = versionsOf(f);
    if (again && !await this.tidied(places)) return WAITS;
    if (f.from) await this.respell(f.from, p);
    const other = await folders.obstacle(p);
    if (!now && other) return await this.isOutOfReach(p, other) ? WAITS : DONE;
    const there = await this.look(file, p, versions), hasLeft = async () => isPlain(was) && (!now || isPlain(now)) && isNews(f) && await isElsewhere(p);
    if (!there.folder && !there.oid && await hasLeft()) return MINE;
    if (there.folder) {
      if (now?.mode === GITLINK || (!now && was?.mode !== GITLINK)) return DONE;
      const empty = await this.fs.rmdir(file).then(() => true, () => false);
      if (!now) return DONE;
      if (!empty) return isPlain(now) && now.sha !== oidOf(was) ? MINE : WAITS;
    } else if (there.oid === oidOf(now) && fitsMode(there.executable, now)) {
      if (!now) await removeEmptyFolders(this.fs, this.root, p);
      return DONE;
    }
    const isLent = there.oid === null && lends.get(p) === there.raw;
    if (there.oid === null && !isLent && !cut) return MINE;
    if (now && (other || this.unusable.has(fresh) || !await isThere(this.fs, fresh))) return WAITS;
    const holds = async taken => {
      if (taken === null) return !await hasLeft();
      const { oid = null, raw } = await this.look(taken, p, versions);
      return oid !== null || (isLent && raw === there.raw) || Boolean(cut && now && await lostToZeros(this.fs, taken, fresh));
    };
    if (!await this.put(p, { file, fresh: now ? fresh : null, claim, holds, discard })) return MINE;
    if (isLent) lent.push(p);
    if (!now) await removeEmptyFolders(this.fs, this.root, p);
    return DONE;
  }

  async land(id, files, { cut = false, lends = new Map(), isElsewhere = async () => false } = {}) {
    const mine = [], lent = [], codes = new Set();
    let waits = deletionsFirst(await this.pairNames(files, isElsewhere));
    for (const again of [false, true]) {
      const folders = new FoldersOnTheWay(this), left = [];
      if (again) await new Promise(resolve => this.clock.setTimeout(resolve, AGAIN_MS));
      for (const f of waits) {
        let state = WAITS;
        try { state = await this.landOne(id, f, { again, cut, folders, lends, lent, isElsewhere }); } catch (err) { codes.add(String(err?.code || err?.name || "Error")); }
        if (state === MINE) mine.push(f); else if (state === WAITS) left.push(f);
      }
      waits = left;
      if (!waits.length) break;
    }
    return { mine, waits, lent, codes: waits.length ? [...codes] : [] };
  }
}

module.exports = { VaultFiles, oidOf, deletionsFirst };
