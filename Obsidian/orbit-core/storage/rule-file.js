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
    Object.assign(this, { read, parse, keep, kept, older, last: null, damaged: null, keptText: undefined, turn: Promise.resolve() });
  }
  load(read = this.read) {
    const run = this.turn.then(() => this.loadNow(read));
    this.turn = run.catch(() => {});
    return run;
  }
  async loadNow(look) {
    const read = await look(this.parse, Boolean(this.last?.value));
    if (read.state === "unusable") {
      if (read.text !== null && read.text !== this.damaged) {
        const history = await this.askHistory();
        if (history) { this.damaged = read.text; this.last = history.last || this.last; }
      }
      const last = await this.lastKnown();
      return { ...read, value: last?.value ?? null, known: Boolean(last) };
    }
    this.damaged = null;
    this.last = { value: read.value };
    if (this.keptText !== read.text) { try { if (await this.keep?.(read.text) !== false) this.keptText = read.text; } catch {} }
    return { ...read, known: true };
  }
  async lastKnown() { return (this.last ||= await this.recall()); }
  async recall() {
    let copy = null;
    try { copy = await this.kept?.(); } catch {}
    const read = copy ? await readRules(() => copy.text, this.parse) : null;
    return read && read.state !== "unusable" ? { value: read.value } : (await this.askHistory())?.last || null;
  }
  async askHistory() {
    try {
      const value = await this.older?.(this.parse);
      return { last: value === undefined ? null : { value } };
    } catch { return null; }
  }
}

module.exports = { LOOK_AGAIN_MS, fileText, readRules, readRuleFile, RuleFile };
