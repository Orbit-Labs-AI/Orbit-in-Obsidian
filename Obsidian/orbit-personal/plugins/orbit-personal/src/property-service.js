"use strict";

const { TFile, parseYaml } = require("obsidian");
const { rewriteNote } = require("../../../../orbit-core/storage/open-editor");
const { archivedPath, hiddenPath, within, atomicWriteFile } = require("../../../../orbit-core/storage/vault-paths");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { inStore } = require("../../../core/store-layout");
const { ensureFolder } = require("./store-start");
const { MODEL, PAGE_TYPES, REFUSALS, inUse, planProperties, restoreProperties, tidy, tagKey, saidBy } = require("./property-plan");

const PAUSE_EVERY = 20, EXAMPLES = 3, NAMES_MAX = 500, RUNS_MAX = 50, NEWS_MS = 2000;
const TEXT_TAG = /(?<![^\s"'`(,:!-])#([^\s#\u2000-\u206F\u2E00-\u2E7F'!"$%&()*+,.:;<=>?@^`{|}~[\]\\]+)/gu;
const QUOTED_TAG = /["']#?([^"'\n]{1,200})["']/g;
const QUERY_BLOCK = /^[ \t>]*(?:```|~~~)[ \t]*(?:base|dataview|dataviewjs|query|tasks)\b/im;
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const trimmed = folder => folder.replace(/^\/+|\/+$/g, "");
const isNames = value => Array.isArray(value) && value.length <= NAMES_MAX && value.every(name => typeof name === "string" && name.trim());
const codeOf = error => error?.code || error?.name || "Error";
function yamlReader() {
  const known = new Map();
  return yaml => {
    if (!known.has(yaml)) {
      let values = null;
      try { values = parseYaml(yaml) ?? {}; } catch {}
      known.set(yaml, values);
    }
    const values = known.get(yaml);
    if (values === null) throw new Error("unreadable");
    return values;
  };
}
const tagsUsedIn = (text, isQuery) => [TEXT_TAG, ...(isQuery ? [QUOTED_TAG] : [])].flatMap(pattern => [...text.matchAll(pattern)].map(found => found[1]));

function templateFolders(app) {
  const folders = [];
  try { folders.push(app.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder); } catch {}
  try { const core = app.internalPlugins?.getPluginById?.("templates"); if (core?.enabled) folders.push(core.instance?.options?.folder); } catch {}
  return folders.filter(folder => typeof folder === "string").map(trimmed).filter(Boolean);
}

class PropertyService {
  constructor(plugin) { Object.assign(this, { plugin, app: plugin.app, running: false, disposed: false, agents: 0, yours: new Map() }); }
  dispose() { this.disposed = true; }
  assertActive() { if (this.disposed) throw new Error(t("Orbit in Obsidian Personal is not running. Enable the plugin and try again.")); }
  isYours(path) { return Date.now() - this.yours.get(path) < NEWS_MS; }
  covers(path, templates = templateFolders(this.app)) {
    return typeof path === "string" && /\.md$/i.test(path) && !hiddenPath(path) && !inStore(path) && !archivedPath(path, this.app) && !templates.some(folder => within(path, folder));
  }
  notes() {
    const templates = templateFolders(this.app);
    return this.app.vault.getMarkdownFiles().filter(file => this.covers(file.path, templates)).sort((a, b) => a.path.localeCompare(b.path));
  }

  async survey() {
    const rows = [], tags = new Map(), fields = new Map(), read = yamlReader();
    for (const file of this.app.vault.getFiles().filter(file => file.extension === "base" && !hiddenPath(file.path))) {
      const text = await this.textOf(file);
      for (const tag of tagsUsedIn(text || "", true)) this.seen(tags, tag).inText = true;
    }
    for (const [index, file] of this.notes().entries()) {
      if (index && index % PAUSE_EVERY === 0) await pause();
      this.assertActive();
      const text = await this.textOf(file);
      if (text === null) {
        if (this.app.vault.getAbstractFileByPath(file.path) === file) rows.push({ path: file.path, block: "", refused: "locked", kept: [] });
        continue;
      }
      const plan = planProperties(text, { read }), place = { path: file.path, types: plan.types, agents: plan.agents }, below = text.slice(plan.before.length);
      for (const { tag } of this.app.metadataCache.getFileCache(file)?.tags || []) this.seen(tags, tag).inText = true;
      for (const tag of tagsUsedIn(below, QUERY_BLOCK.test(below))) this.seen(tags, tag).inText = true;
      if (!plan.before || plan.refused === "drawing") continue;
      rows.push({ path: file.path, block: plan.before, refused: plan.refused, kept: plan.kept });
      for (const tag of plan.tags) {
        const use = this.seen(tags, tag);
        use.notes += 1;
        use.said &&= saidBy(tag, place);
      }
      for (const { name, value } of plan.others) {
        const use = fields.get(name) || fields.set(name, { field: name, notes: 0, examples: [] }).get(name);
        use.notes += 1;
        if (value && use.examples.length < EXAMPLES && !use.examples.includes(value)) use.examples.push(value);
      }
    }
    const most = (a, b) => b.notes - a.notes;
    return {
      rows, read, fields: [...fields.values()].sort(most),
      tags: [...tags.values()].filter(use => use.notes).map(({ tag, notes, said, inText }) => ({ tag, notes, redundant: said && !inText })).sort((a, b) => b.redundant - a.redundant || most(a, b)),
    };
  }
  async textOf(file) {
    try { return await this.app.vault.cachedRead(file); }
    catch (error) { this.plugin.logger?.warn?.("properties.read-failed", { error: codeOf(error) }); return null; }
  }
  seen(tags, tag) {
    const key = tagKey(tag);
    return tags.get(key) || tags.set(key, { tag, notes: 0, said: true, inText: false }).get(key);
  }
  choice(survey, { removeTags, removeFields = [] } = {}) {
    return { read: survey?.read || yamlReader(), tags: new Set(removeTags ? removeTags.map(tagKey) : survey.tags.filter(use => use.redundant).map(use => tagKey(use.tag))), fields: new Set(removeFields) };
  }
  plans(survey, options, folder = "") {
    return survey.rows.filter(row => within(row.path, folder)).map(row => ({ ...row, plan: planProperties(row.block, { read: survey.read, ...options }) }));
  }

  assertChoices({ removeTags, removeFields }) {
    if ((removeTags !== undefined && !isNames(removeTags)) || (removeFields !== undefined && !isNames(removeFields))) throw new Error(t("removeTags and removeFields are lists of names."));
    const used = (removeFields || []).find(inUse);
    if (used) throw new Error(t("Orbit or Obsidian uses the property {name}, so it stays.", { name: used }));
  }
  chosenValues(set = {}) {
    const values = {};
    for (const [field, value] of Object.entries(set && typeof set === "object" && !Array.isArray(set) ? set : { "": null })) {
      const read = MODEL.includes(field) ? tidy(field, value) : undefined;
      if (read === undefined || read === null) throw new Error(t("set takes added and updated as YYYY-MM-DD, Agent as a list such as “Pi · Opus 5.6”, and Types from this list: {types}.", { types: PAGE_TYPES.join(", ") }));
      values[field] = read;
    }
    return values;
  }

  async normalizeAll({ folder = "", dryRun = true, removeTags, removeFields } = {}) {
    if (typeof folder !== "string" || typeof dryRun !== "boolean") throw new Error(t("document.normalizeAll takes folder (a folder of the vault), dryRun (true or false), removeTags and removeFields."));
    this.assertChoices({ removeTags, removeFields });
    return this.alone(async () => {
      const survey = await this.survey(), options = this.choice(survey, { removeTags, removeFields }), rows = this.plans(survey, options, trimmed(folder));
      if (!dryRun) await this.write(rows, options);
      return this.report(survey, options, rows, { dryRun });
    });
  }
  async normalize(path, { dryRun = false, removeTags, removeFields, set } = {}) {
    if (typeof dryRun !== "boolean") throw new Error(t("document.normalize takes path, dryRun (true or false), set, removeTags and removeFields."));
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !this.covers(file.path)) throw new Error(t("Orbit keeps the properties of this file as they are: it is no note, or it is a template or archived."));
    this.assertChoices({ removeTags, removeFields });
    const values = this.chosenValues(set);
    return this.alone(async () => {
      const options = { ...this.choice(removeTags ? null : await this.survey(), { removeTags, removeFields }), set: values };
      const plan = planProperties(await this.app.vault.read(file), options), row = { path: file.path, block: plan.before, refused: plan.refused, kept: plan.kept, plan };
      if (plan.refused) throw new Error(t("The properties of {path} stay as they are: {reason}.", { path: file.path, reason: t(REFUSALS[plan.refused] || "they belong to a drawing") }));
      if (!dryRun) await this.write([row], options);
      if (row.skipped) throw new Error(t("This note changed a moment ago. Try again in a moment."));
      return { path: file.path, dryRun, changed: plan.changed, written: row.written === true, changes: plan.changes, kept: plan.kept, others: plan.others.map(other => other.name).filter(name => !options.fields.has(name)) };
    });
  }
  async alone(work) {
    this.assertActive();
    if (this.running) throw new Error(t("Orbit is already putting properties in order. Try again in a moment."));
    this.running = true;
    this.yours.clear();
    try { return await work(); } finally { this.running = false; }
  }
  async write(rows, options) {
    const changing = rows.filter(row => row.plan.changed);
    if (!changing.length) return;
    const wayBack = list => list.map(({ path, plan }) => ({ path, before: plan.before, after: plan.after }));
    const earlier = await this.remember(wayBack(changing));
    for (const [index, row] of changing.entries()) {
      if (index && index % PAUSE_EVERY === 0) await pause();
      if (this.disposed) return;
      row.written = await this.edit(row.path, text => {
        const now = planProperties(text, options);
        return now.before === row.plan.before && now.changed ? now.text : null;
      }) === "written";
      if (!row.written) row.skipped = true;
    }
    if (changing.some(row => row.skipped)) await this.keepRuns([{ notes: wayBack(changing.filter(row => row.written)) }, ...earlier]).catch(error => this.recordFailed(error));
    this.plugin.logger?.info?.("properties.normalized", { notes: changing.length, written: changing.filter(row => row.written).length });
  }
  async edit(path, change) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return "gone";
    let next = null;
    try {
      await rewriteNote(this.app, file, whole => {
        if (!this.agents) this.yours.set(path, Date.now());
        const mark = whole.startsWith("\uFEFF") ? "\uFEFF" : "";
        next = change(whole.slice(mark.length));
        return next === null ? whole : mark + next;
      });
    }
    catch (error) {
      if (error?.code !== "CONFLICT") this.plugin.logger?.warn?.("properties.write-failed", { error: codeOf(error) });
      return "failed";
    }
    return next === null ? "left" : "written";
  }
  report(survey, options, rows, { dryRun }) {
    const names = new Map();
    for (const { plan } of rows) for (const { from, to } of plan.changes.filter(change => change.what === "renamed")) names.set(`${from}\n${to}`, (names.get(`${from}\n${to}`) || 0) + 1);
    return {
      dryRun, notes: rows.length, changed: rows.filter(row => row.plan.changed).length, written: rows.filter(row => row.written).length,
      names: [...names].map(([key, notes]) => ({ from: key.split("\n")[0], to: key.split("\n")[1], notes })),
      tags: survey.tags.map(use => ({ ...use, remove: options.tags.has(tagKey(use.tag)) })),
      fields: survey.fields.map(use => ({ ...use, remove: options.fields.has(use.field) })),
      rows: rows.filter(row => row.plan.changed || row.refused || row.kept.length)
        .map(({ path, plan, refused, kept, written = false, skipped = false }) => ({ path, changes: plan.changes, kept, refused, ...(dryRun ? {} : { written, skipped }) })),
    };
  }

  recordPath() { return `${this.plugin.pluginFolder()}/properties/last-run.json`; }
  recordFailed(error) { this.plugin.logger?.warn?.("properties.record-failed", { error: codeOf(error) }); }
  async runs() {
    const { adapter } = this.app.vault, path = this.recordPath();
    const text = await adapter.exists(path) ? await adapter.read(path) : "";
    try {
      const record = JSON.parse(text);
      return record?.schema === 1 ? [record, ...(Array.isArray(record.earlier) ? record.earlier : [])].filter(run => Array.isArray(run?.notes) && run.notes.length) : [];
    } catch { return []; }
  }
  async keepRuns(runs) {
    const { adapter, configDir } = this.app.vault, path = this.recordPath(), [last, ...earlier] = runs.filter(run => run.notes.length).slice(0, RUNS_MAX);
    if (!last) { if (await adapter.exists(path)) await adapter.remove(path); return; }
    await ensureFolder(adapter, path.slice(0, path.lastIndexOf("/")));
    const runOf = ({ at, notes }) => ({ at: at || new Date().toISOString(), notes });
    await atomicWriteFile(adapter, path, `${JSON.stringify({ schema: 1, ...runOf(last), earlier: earlier.map(runOf) })}\n`, { allowHiddenRoots: [configDir] });
  }
  async remember(notes) {
    try {
      const earlier = await this.runs();
      await this.keepRuns([{ notes }, ...earlier]);
      return earlier;
    } catch (error) {
      this.recordFailed(error);
      throw new Error(t("Orbit could not save the way back, so it changed no note."));
    }
  }
  async placeOf(note, taken) {
    const file = this.app.vault.getAbstractFileByPath(note.path);
    if (file instanceof TFile) return file.path;
    const name = note.path.slice(note.path.lastIndexOf("/") + 1), found = [];
    for (const moved of this.app.vault.getMarkdownFiles().filter(other => other.name === name && !taken.has(other.path))) {
      const text = await this.textOf(moved);
      if (text !== null && restoreProperties(text, note) !== null) found.push(moved.path);
    }
    return found.length === 1 ? found[0] : note.path;
  }
  undo() {
    return this.alone(async () => {
      let runs;
      try { runs = await this.runs(); }
      catch (error) { this.recordFailed(error); throw new Error(t("Orbit could not read the way back. Try again in a moment.")); }
      const [run, ...earlier] = runs;
      if (!run) throw new Error(t("There is no change of properties to take back."));
      const restored = [], skipped = [], waiting = [], taken = new Set(run.notes.map(note => note.path));
      for (const [index, note] of run.notes.entries()) {
        if (index && index % PAUSE_EVERY === 0) await pause();
        this.assertActive();
        let untouched = false;
        const path = await this.placeOf(note, taken), done = await this.edit(path, text => {
          untouched = restoreProperties(text, { before: "", after: note.before }) !== null;
          return restoreProperties(text, note);
        });
        if (done === "written") restored.push(path);
        else if (!untouched) skipped.push(path);
        if (done === "failed") waiting.push(note);
      }
      try { await this.keepRuns([{ ...run, notes: waiting }, ...earlier]); } catch (error) { this.recordFailed(error); }
      return { restored: restored.length, skipped };
    });
  }

  async request(operation, args) {
    this.agents++;
    try { return await this.answer(operation, args); } finally { this.agents--; }
  }
  answer(operation, { path, ...args }) {
    if (operation === "document.normalize") return this.normalize(path, args);
    if (operation === "document.normalizeAll") return this.normalizeAll(args);
    if (operation === "document.undoNormalize") return this.undo();
    throw new Error(t("Unknown request operation."));
  }
}

module.exports = { PropertyService };
