"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");

const WINDOW = Symbol.for("orbit-sync.locks"), VAULT_LOCK = "orbit-sync.lock", VAULT_SILENT_MS = 60000;
const HOLD_LIMIT_MS = 120000, BEAT_MS = 20000, WATCH_STEP_MS = 5000, POLL_MS = 50, SLOW_POLL_MS = 500;
const PAUSE_WAIT_MS = 5000, PAUSE_SILENT_MS = 2000, PASSING_TRIES = 20;
const PASSING = new Set(["EPERM", "EACCES", "EBUSY"]);

const shared = () => (globalThis[WINDOW] ||= new Map());
const rest = (clock, ms) => new Promise(resolve => clock.setTimeout(resolve, ms));
const codeOf = err => String(err?.code || err?.name || "Error");

function runs(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (err) { return err?.code === "EPERM"; }
}

async function endsWithin(clock, promise, ms) {
  if (ms === Infinity) { await promise; return true; }
  let timer = null;
  const late = new Promise(resolve => { timer = clock.setTimeout(() => resolve(false), ms); });
  try { return await Promise.race([promise.then(() => true), late]); } finally { clock.clearTimeout(timer); }
}

const isTaken = key => shared().has(key);

async function takeTurn(key, clock, waitMs = Infinity) {
  const turns = shared(), before = turns.get(key) || Promise.resolve();
  let end;
  const own = new Promise(resolve => { end = resolve; }), turn = before.then(() => own);
  turns.set(key, turn);
  const done = () => {
    end();
    void before.then(() => { if (turns.get(key) === turn) turns.delete(key); });
  };
  if (await endsWithin(clock, before, waitMs)) return done;
  done();
  return null;
}

async function patiently(clock, work) {
  for (let tries = 1; ; tries++) {
    try { return await work(); }
    catch (err) { if (!PASSING.has(err?.code) || tries >= PASSING_TRIES) throw err; }
    await rest(clock, POLL_MS);
  }
}

function keepFresh({ fs, clock, file }) {
  let timer = null, over = false;
  const beat = () => {
    timer = clock.setTimeout(() => {
      const now = clock.now() / 1000;
      void fs.utimes(file, now, now).catch(() => {}).then(() => { if (!over) beat(); });
    }, BEAT_MS);
    timer?.unref?.();
  };
  beat();
  return () => { over = true; clock.clearTimeout(timer); };
}

class Watch {
  constructor(clock) { this.clock = clock; this.seen = new Map(); }
  since(key, stamp) {
    const now = this.clock.monotonic(), entry = this.seen.get(key);
    if (!entry || entry.stamp !== stamp) { this.seen.set(key, { stamp, at: now, awake: 0 }); return 0; }
    entry.awake += Math.min(Math.max(0, now - entry.at), WATCH_STEP_MS);
    entry.at = now;
    return entry.awake;
  }
}

class FileLock {
  constructor({ fs, clock, file, silentMs }) { Object.assign(this, { fs, clock, file, silentMs, watch: new Watch(clock) }); }
  async take(waitMs = Infinity) {
    const token = randomUUID(), text = JSON.stringify({ pid: process.pid, token });
    shared().set(token, true);
    try {
      for (let waited = 0, step = POLL_MS; !await patiently(this.clock, () => this.create(text)); step = Math.min(2 * step, SLOW_POLL_MS)) {
        if (await this.clearDead()) continue;
        if (waited >= waitMs) { shared().delete(token); return null; }
        await rest(this.clock, step);
        waited += step;
      }
    } catch (err) { shared().delete(token); throw err; }
    const stop = keepFresh(this);
    return async () => {
      stop();
      try { if (await this.fs.readFile(this.file, "utf8") === text) await patiently(this.clock, () => this.fs.unlink(this.file)); } catch {}
      shared().delete(token);
    };
  }
  async create(text) {
    try { await this.fs.writeFile(this.file, text, { flag: "wx" }); return true; }
    catch (err) {
      if (err?.code === "EEXIST") return false;
      if (!PASSING.has(err?.code)) await this.fs.unlink(this.file).catch(() => {});
      throw err;
    }
  }
  async clearDead() {
    try {
      const text = await this.fs.readFile(this.file, "utf8"), { mtimeMs } = await this.fs.stat(this.file);
      let owner = {};
      try { owner = JSON.parse(text) || {}; } catch {}
      const { pid, token } = owner, own = pid === process.pid;
      if (own && shared().has(token)) return false;
      const gone = own || (Number.isInteger(pid) && !runs(pid));
      if (!gone && this.watch.since(String(token || ""), mtimeMs) < this.silentMs) return false;
      if (await this.fs.readFile(this.file, "utf8") === text) await this.fs.unlink(this.file);
      return true;
    } catch (err) { return err?.code === "ENOENT"; }
  }
}

const vaultLockOf = ({ fs, clock, gitDir }) => new FileLock({ fs, clock, file: nodePath.join(gitDir, VAULT_LOCK), silentMs: VAULT_SILENT_MS });

function parsed(text) {
  let v = null;
  try { v = JSON.parse(text || "{}"); } catch {}
  if (!v || typeof v !== "object") v = {};
  const holds = Array.isArray(v.holds) ? v.holds.filter(h => typeof h?.token === "string" && h.token) : [];
  const manual = holds.length && !Object.hasOwn(v, "until") ? null : { until: Number(v.until) || 0, by: String(v.by || ""), at: Number(v.at) || 0 };
  return { manual, holds };
}

const shown = (hold, dead) => ({ reason: String(hold.reason || ""), operationId: String(hold.operationId || ""), at: Number(hold.at) || 0, dead });
const held = hold => shared().get(hold.token) === true;
const isLeft = (hold, operationId) => Boolean(operationId) && hold.operationId === operationId && !held(hold);
const without = (holds, ends) => holds.filter(h => !ends.some(({ token, operationId }) => h.token === token || isLeft(h, operationId)));

function onePerOperation(holds) {
  const found = new Map();
  for (const hold of holds) {
    const key = hold.operationId || Symbol(hold.reason), earlier = found.get(key);
    if (!earlier || earlier.dead || !hold.dead) found.set(key, hold);
  }
  return [...found.values()];
}

class PauseFile {
  constructor({ fs, clock, file, log = () => {} }) {
    Object.assign(this, { fs, clock, file, log, watch: new Watch(clock), kept: new Map(), stopBeat: null });
    this.lock = new FileLock({ fs, clock, file: `${file}.lock`, silentMs: PAUSE_SILENT_MS });
  }
  async read() {
    let text;
    try { text = await this.fs.readFile(this.file, "utf8"); }
    catch (err) { if (err?.code === "ENOENT") return { manual: null, holds: [] }; throw err; }
    const now = parsed(text);
    if (now.manual && !now.manual.at) now.manual.at = Math.floor(await this.changedAt());
    return now;
  }
  changedAt() { return this.fs.stat(this.file).then(s => s.mtimeMs, () => 0); }
  async change(edit) {
    const done = await takeTurn(this.file, this.clock);
    try {
      const free = await this.lock.take(PAUSE_WAIT_MS);
      if (!free) throw Object.assign(new Error("The pause file of Orbit Sync is in use."), { code: "EBUSY" });
      try {
        const now = await patiently(this.clock, () => this.read()), next = edit(now);
        if (JSON.stringify(next) !== JSON.stringify(now)) await this.write(next);
      } finally { await free(); }
    } finally { done(); }
  }
  async write({ manual, holds }) {
    if (!manual && !holds.length) {
      try { await patiently(this.clock, () => this.fs.unlink(this.file)); } catch (err) { if (err?.code !== "ENOENT") throw err; }
      return;
    }
    const temporary = `${this.file}.tmp`;
    try {
      await this.fs.writeFile(temporary, `${JSON.stringify({ ...manual, ...(holds.length ? { holds } : {}) })}\n`);
      await patiently(this.clock, () => this.fs.rename(temporary, this.file));
    } catch (err) { await this.fs.unlink(temporary).catch(() => {}); throw err; }
  }
  passed(manual) { return Boolean(manual?.until) && manual.until <= this.clock.now(); }
  judge(hold, changedAt) {
    if (held(hold)) return { dead: false, ends: false };
    const dead = hold.pid === process.pid || !runs(hold.pid) || this.watch.since(hold.token, changedAt) >= HOLD_LIMIT_MS;
    return { dead, ends: shared().has(hold.token) || (dead && !hold.operationId) };
  }

  async look() {
    const now = await this.read();
    if (!now.manual && !now.holds.length) return null;
    const changedAt = now.holds.some(h => h.pid !== process.pid) ? await this.changedAt() : 0, judged = new Map(now.holds.map(h => [h, this.judge(h, changedAt)]));
    const ended = now.holds.filter(h => judged.get(h).ends), ends = ended.map(h => shared().get(h.token) || { token: h.token });
    const holds = onePerOperation(without(now.holds, ends).map(h => shown(h, judged.get(h).dead)));
    const paused = this.passed(now.manual) ? null : now.manual;
    if (ended.length || paused !== now.manual) await this.clear(ended, ends);
    return paused || holds.length ? { paused, holds } : null;
  }
  async clear(ended, ends) {
    try {
      await this.change(now => ({ manual: this.passed(now.manual) ? null : now.manual, holds: without(now.holds, ends) }));
      for (const hold of ended) if (!shared().delete(hold.token)) this.log("info", "sync.hold-ended", { reason: hold.reason }, { keep: true });
      this.stuck = false;
    } catch (err) {
      if (!this.stuck) this.log("warn", "sync.pause-file-stuck", { error: codeOf(err) });
      this.stuck = true;
    }
  }

  pause(manual) { return this.change(now => ({ ...now, manual })); }
  async resume() {
    const changedAt = await this.changedAt();
    return this.change(({ manual, holds }) => ({
      manual: null, holds: manual && !this.passed(manual) ? holds : holds.filter(h => !h.operationId || !this.judge(h, changedAt).dead),
    }));
  }
  async hold({ reason, operationId = "" }) {
    const token = randomUUID(), hold = { token, reason, ...(operationId ? { operationId } : {}), pid: process.pid, at: this.clock.now() };
    shared().set(token, true);
    try {
      await this.change(now => {
        const older = now.holds.filter(h => isLeft(h, operationId)).slice(0, -1);
        return { ...now, holds: [...now.holds.filter(h => !older.includes(h)), hold] };
      });
    } catch (err) { shared().delete(token); throw err; }
    this.kept.set(token, operationId);
    this.stopBeat ||= keepFresh(this);
    return token;
  }
  leave(token) {
    shared().delete(token);
    this.kept.delete(token);
    if (this.kept.size) return;
    this.stopBeat?.();
    this.stopBeat = null;
  }
  release(token) { return this.end({ token, operationId: this.kept.get(token) }); }
  withdraw(token) { return this.end({ token }); }
  async end(ends) {
    const { token } = ends;
    if (shared().get(token) !== true) return;
    this.leave(token);
    shared().set(token, ends);
    try {
      await this.change(now => ({ ...now, holds: without(now.holds, [ends]) }));
      shared().delete(token);
    } catch (err) { this.log("warn", "sync.hold-release-failed", { error: codeOf(err) }, { keep: true }); }
  }
  releaseOperation(operationId) { return this.change(now => ({ ...now, holds: without(now.holds, [{ operationId }]) })); }
}

module.exports = { FileLock, PauseFile, isTaken, takeTurn, vaultLockOf };
