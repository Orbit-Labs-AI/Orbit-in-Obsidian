"use strict";

const LOOK_AGAIN_MS = 200;

const pause = () => new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS));
const unusable = (text, error) => ({ state: "unusable", value: null, text: typeof text === "string" ? text : null, error });

async function fileText(adapter, path) {
  try { return await adapter.read(path); }
  catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR" || (!error?.code && !await adapter.exists(path))) return null;
    throw error;
  }
}

async function readRules(read, parse) {
  let text = null;
  try {
    text = await read();
    if (text === null) return { state: "missing", value: null, text, error: null };
    const value = text.trim() ? await parse(text) : null;
    return value ? { state: "ok", value, text, error: null } : unusable(text, new Error("The file holds no rules that this build can use."));
  } catch (error) { return unusable(text, error); }
}

async function readRuleFile(adapter, path, parse, { had = false } = {}) {
  const look = () => readRules(() => fileText(adapter, path), parse);
  const read = await look();
  if (read.state === "ok" || (read.state === "missing" && !had)) return read;
  await pause();
  return look();
}

class RuleFile {
  constructor({ read, parse, keep, kept, older }) {
    Object.assign(this, { read, parse, keep, kept, older, last: null, keptText: undefined, turn: Promise.resolve() });
  }
  load() {
    const run = this.turn.then(() => this.loadNow());
    this.turn = run.catch(() => {});
    return run;
  }
  async loadNow() {
    const read = await this.read(this.parse, Boolean(this.last?.value));
    if (read.state === "unusable") {
      const last = await this.lastKnown();
      return { ...read, value: last?.value ?? null, known: Boolean(last) };
    }
    this.last = { value: read.value };
    if (this.keptText !== read.text) { try { await this.keep?.(read.text); this.keptText = read.text; } catch {} }
    return { ...read, known: true };
  }
  async lastKnown() { return (this.last ||= await this.recall()); }
  async recall() {
    let copy = null;
    try { copy = await this.kept?.(); } catch {}
    const read = copy ? await readRules(() => copy.text, this.parse) : null;
    if (read && read.state !== "unusable") return { value: read.value };
    try { return { value: await this.older?.(this.parse) ?? null }; } catch { return null; }
  }
}

module.exports = { LOOK_AGAIN_MS, readRules, readRuleFile, RuleFile };
