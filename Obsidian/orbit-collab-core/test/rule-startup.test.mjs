import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { COLLAB_PLUGINS, checkSites, classIndex, isMemberName, isName, isPunct, javaScriptOf, placeOf, sourceFiles } from "./helpers/source-walk.mjs";

const REGISTER_FIRST_RULE = "A plugin's onload registers its views, commands and ribbon items before it awaits anything (Obsidian loads plugins one after another).";
const OPEN_WITHOUT_AWAIT_RULE = "A view never awaits in onOpen: it paints its snapshot or a skeleton and loads through a load state.";
const MERMAID_RULE = "onload never awaits loadMermaid(): Mermaid loads when a diagram first needs it.";
const LAYOUT_READY_RULE = "Work after layout-ready goes through the startup scheduler: onLayoutReady( appears only where the allow-list names it.";
const REGISTRATIONS = new Set(["registerView", "addCommand", "addRibbonIcon"]);
const VIEW_BASES = new Set(["ItemView", "View", "FileView", "TextFileView", "EditableFileView", "MarkdownView"]);
const PLUGIN_BASES = new Set(["Plugin"]);
const STARTUP_SCHEDULER = "orbit-core/runtime/startup.js";

const ownTokens = (model, fn) => {
  const found = [];
  for (let index = fn.bodyStart; index <= fn.bodyEnd; index += 1) if (model.functionOf(index) === fn) found.push(index);
  return found;
};

function awaitedChain(model, index) {
  const { tokens } = model;
  const parts = [];
  let cursor = index + 1;
  while (isPunct(tokens[cursor], "(") && cursor < index + 3) cursor += 1;
  while (tokens[cursor] && (tokens[cursor].type === "name" || isPunct(tokens[cursor], ".") || isPunct(tokens[cursor], "?."))) {
    parts.push(tokens[cursor].value);
    cursor += 1;
  }
  return parts.join("") || "…";
}

function moduleFunctions(model) {
  const byName = new Map();
  for (const fn of model.functions) if (fn.name && !model.functionOf(fn.paramsStart - 1) && !byName.has(fn.name)) byName.set(fn.name, fn);
  return byName;
}

function calleeOf(model, cls, modules, index) {
  const { tokens } = model;
  if (!isPunct(tokens[index + 1], "(") || tokens[index].type !== "name") return null;
  if (isMemberName(model, index)) {
    return isName(tokens[index - 2], "this") && !isMemberName(model, index - 2) ? cls.methods.get(tokens[index].value)?.[0] ?? null : null;
  }
  return modules.get(tokens[index].value) ?? null;
}

function registers(model, cls, modules, fn, seen = new Set()) {
  if (seen.has(fn)) return false;
  seen.add(fn);
  return ownTokens(model, fn).some(index => {
    const token = model.tokens[index];
    if (token.type === "name" && REGISTRATIONS.has(token.value) && isMemberName(model, index) && isPunct(model.tokens[index + 1], "(")) return true;
    const callee = calleeOf(model, cls, modules, index);
    return callee ? registers(model, cls, modules, callee, seen) : false;
  });
}

function awaitsMermaid(model, cls, modules, fn, seen = new Set()) {
  if (seen.has(fn)) return false;
  seen.add(fn);
  const { tokens } = model;
  return ownTokens(model, fn).some(index => {
    if (!isName(tokens[index], "await")) return false;
    for (let cursor = index + 1; cursor < tokens.length && !isPunct(tokens[cursor], ";"); cursor += 1) {
      if (isName(tokens[cursor], "loadMermaid") && isPunct(tokens[cursor + 1], "(")) return true;
      const callee = calleeOf(model, cls, modules, cursor);
      if (callee && awaitsMermaid(model, cls, modules, callee, seen)) return true;
      if (isPunct(tokens[cursor], "}") || isPunct(tokens[cursor], "{")) break;
    }
    return false;
  });
}

function startupSites(model, { isPlugin, isView }) {
  const { tokens } = model;
  const modules = moduleFunctions(model);
  const sites = { registerFirst: [], openWithoutAwait: [], mermaid: [] };
  for (const cls of model.classes) {
    if (isPlugin(cls)) {
      for (const onload of cls.methods.get("onload") ?? []) {
        const own = ownTokens(model, onload);
        const registrations = own.filter(index => {
          const token = tokens[index];
          if (token.type === "name" && REGISTRATIONS.has(token.value) && isMemberName(model, index) && isPunct(tokens[index + 1], "(")) return true;
          const callee = calleeOf(model, cls, modules, index);
          return callee ? registers(model, cls, modules, callee) : false;
        });
        const lastRegistration = registrations.length ? registrations[registrations.length - 1] : -1;
        for (const index of own.filter(at => isName(tokens[at], "await"))) {
          const site = { file: model.rel, line: model.lineOf(index), key: `${cls.name}.onload: await ${awaitedChain(model, index)}` };
          if (index < lastRegistration) sites.registerFirst.push(site);
          const statementEnd = tokens.findIndex((token, at) => at > index && isPunct(token, ";"));
          const statement = tokens.slice(index, statementEnd < 0 ? tokens.length : statementEnd);
          const direct = statement.some((token, at) => isName(token, "loadMermaid") && isPunct(statement[at + 1], "("));
          const nested = !direct && statement.some((token, at) => {
            const callee = calleeOf(model, cls, modules, index + at);
            return callee ? awaitsMermaid(model, cls, modules, callee) : false;
          });
          if (direct || nested) sites.mermaid.push({ ...site, key: `${cls.name}.onload: await ${direct ? "loadMermaid" : awaitedChain(model, index)}` });
        }
      }
    }
    if (isView(cls)) {
      for (const onOpen of cls.methods.get("onOpen") ?? []) {
        for (const index of ownTokens(model, onOpen).filter(at => isName(tokens[at], "await"))) {
          sites.openWithoutAwait.push({ file: model.rel, line: model.lineOf(index), key: `${cls.name}.onOpen: await ${awaitedChain(model, index)}` });
        }
      }
    }
  }
  return sites;
}

function layoutReadySites(model) {
  const sites = [];
  model.tokens.forEach((token, index) => {
    if (isName(token, "onLayoutReady") && isMemberName(model, index) && isPunct(model.tokens[index + 1], "(")) {
      sites.push({ file: model.rel, line: model.lineOf(index), key: `${placeOf(model, index)}: onLayoutReady(` });
    }
  });
  return sites;
}

describe("startup: onload only registers, views paint first", () => {
  const planted = javaScriptOf("orbit-board/src/planted.js", [
    "function addCommands(plugin) { plugin.addCommand({ id: \"x\", callback: async () => { await plugin.open(); } }); }",
    "class PlantedPlugin extends Plugin {",
    "  async onload() {",
    "    this.settings = await this.loadData();",
    "    this.registerView(\"planted\", leaf => new PlantedView(leaf));",
    "    this.registerRibbon();",
    "    addCommands(this);",
    "    this.mermaid = await loadMermaid();",
    "    this.app.workspace.onLayoutReady(() => this.start());",
    "  }",
    "  registerRibbon() { this.addRibbonIcon(\"x\", \"X\", async () => { await this.open(); }); }",
    "}",
    "class PlantedView extends ItemView {",
    "  async onOpen() { const rows = await this.plugin.load(); this.draw(rows); }",
    "  async refresh() { await this.plugin.load(); }",
    "}",
  ].join("\n"));
  const isPlugin = cls => PLUGIN_BASES.has(cls.superName);
  const isView = cls => VIEW_BASES.has(cls.superName);

  it("the checks find planted awaits, a blocking Mermaid load and a layout-ready call", () => {
    const sites = startupSites(planted, { isPlugin, isView });
    assert.deepEqual(sites.registerFirst.map(site => site.key), ["PlantedPlugin.onload: await this.loadData"]);
    assert.deepEqual(sites.mermaid.map(site => site.key), ["PlantedPlugin.onload: await loadMermaid"]);
    assert.deepEqual(sites.openWithoutAwait.map(site => site.key), ["PlantedView.onOpen: await this.plugin.load"]);
    assert.deepEqual(layoutReadySites(planted).map(site => site.key), ["PlantedPlugin.onload: onLayoutReady("]);
  });

  const files = sourceFiles();
  const index = classIndex(files);
  const roles = { isPlugin: cls => index.inherits(cls, PLUGIN_BASES), isView: cls => index.inherits(cls, VIEW_BASES) };
  const all = files.map(rel => startupSites(javaScriptOf(rel), roles));

  it(REGISTER_FIRST_RULE, t => {
    const result = checkSites(t, { check: "onload-await-before-registration", rule: REGISTER_FIRST_RULE, sites: all.flatMap(sites => sites.registerFirst) });
    assert.ok(result.ok, result.message);
  });

  it(OPEN_WITHOUT_AWAIT_RULE, t => {
    const result = checkSites(t, { check: "view-onopen-await", rule: OPEN_WITHOUT_AWAIT_RULE, sites: all.flatMap(sites => sites.openWithoutAwait) });
    assert.ok(result.ok, result.message);
  });

  it(MERMAID_RULE, t => {
    const result = checkSites(t, { check: "onload-await-mermaid", rule: MERMAID_RULE, sites: all.flatMap(sites => sites.mermaid) });
    assert.ok(result.ok, result.message);
  });

  it(LAYOUT_READY_RULE, t => {
    const sites = files.filter(rel => rel !== STARTUP_SCHEDULER).flatMap(rel => layoutReadySites(javaScriptOf(rel)));
    const result = checkSites(t, { check: "layout-ready-call", rule: LAYOUT_READY_RULE, sites });
    assert.ok(result.ok, result.message);
  });

  it("the startup scheduler is the one module that reads layout-ready without an allow-list entry", () => {
    assert.ok(files.includes(STARTUP_SCHEDULER), `${STARTUP_SCHEDULER} is a source file`);
    assert.ok(javaScriptOf(STARTUP_SCHEDULER).tokens.some(token => isName(token, "onLayoutReady")), "the scheduler signals the layout milestone");
  });

  it("every plugin's entry class reaches an onload that the check reads", () => {
    for (const plugin of COLLAB_PLUGINS) {
      const entry = `${plugin}/src/plugin.js`;
      const lineage = [];
      let current = javaScriptOf(entry).classes.find(cls => roles.isPlugin(cls));
      while (current && !lineage.includes(current)) {
        lineage.push(current);
        current = index.byName.get(current.superName)?.[0]?.cls;
      }
      assert.ok(lineage.some(cls => cls.methods.has("onload")), `${entry} defines a plugin class whose lineage has onload`);
    }
  });
});
