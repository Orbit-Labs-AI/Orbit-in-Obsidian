import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, expressionEnd, isMemberName, isName, isPunct, literalText, placeOf, rootOf } from "./helpers/source-walk.mjs";
import { bindingOf, callsOf, chainStart, expressionStart, itemsOf, readerOf, returnedBy, traceAcross } from "./helpers/value-trace.mjs";
import { PLUGIN_FOLDERS, PLUGIN_IDS } from "../plugins.mjs";

const SHARED_MEMBERS = Object.freeze(["manifest", "onExternalSettingsChange", "hasUnsavedWork"]);
const PUBLIC_MEMBERS = new Set(["api", ...SHARED_MEMBERS]);
const ORBIT_PLUGIN_IDS = new Set([...PLUGIN_IDS, "orbit-personal", "orbit-pdf"]);
const PRIVATE_READ_RULE = `A plugin reads only the api of another Orbit plugin, and what Obsidian and the contract give every plugin (${SHARED_MEMBERS.join(", ")}): any other field can move in any build, so what another plugin needs becomes a function of the owner's api.`;
const CORE_NAMES_RULE = "orbit-core names no plugin: the plugin or the edition that uses the module hands in the api it needs, or registers it as a capability (runtime/capabilities.js).";
const VALUE_FOLLOWS = new Set(["||", "??", "&&", "?", ":"]);
const VALUE_STAYS = new Set(["||", "??", ":"]);
const VALUE_ENDS = new Set([";", ",", ")", "]", "}"]);

function holdsPlugins(model, index) {
  const { tokens } = model;
  const seen = new Set();
  let depth = 0;
  while (isName(tokens[index]) && !seen.has(index)) {
    seen.add(index);
    if (isMemberName(model, index) || (depth === 1 && isName(tokens[index], "plugins"))) {
      if (!isName(tokens[index], "plugins")) return false;
      if (++depth === 2) return true;
      index -= 2;
      continue;
    }
    const binding = bindingOf(model, index);
    if (binding?.kind !== "value") return false;
    for (let i = binding.path.length - 1; i >= 0; i--) {
      if (binding.path[i] !== "plugins") return false;
      if (++depth === 2) return true;
    }
    index = binding.range.end;
  }
  return false;
}

function lookupsOf(model) {
  const { tokens, partner } = model;
  const lookups = [];
  tokens.forEach((token, index) => {
    if (!isName(token)) return;
    const open = isPunct(tokens[index + 1], "?.") ? index + 2 : index + 1;
    const call = token.value === "getPlugin" && isMemberName(model, index) && isPunct(tokens[open], "(");
    if (!call && !(isPunct(tokens[open], "[") && holdsPlugins(model, index))) return;
    const range = { start: chainStart(model, index), end: partner[open] };
    lookups.push({ range, id: call ? itemsOf(model, open)[0] : { start: open + 1, end: range.end - 1 } });
  });
  return lookups;
}

function wholeValue(model, range) {
  const { tokens, partner } = model;
  let { start, end } = range;
  for (;;) {
    const before = isPunct(tokens[start - 1]) && VALUE_FOLLOWS.has(tokens[start - 1].value);
    const after = isPunct(tokens[end + 1]) && VALUE_STAYS.has(tokens[end + 1].value);
    if (after) end = expressionEnd(tokens, partner, end + 1);
    if (before) start = expressionStart(model, start);
    if (!isPunct(tokens[end + 1], ")") || partner[end + 1] !== start - 1 || chainStart(model, end + 1) !== start - 1) return { start, end };
    start -= 1;
    end += 1;
  }
}

function memberAfter(model, end) {
  const { tokens } = model;
  if (isName(tokens[end + 2]) && isMemberName(model, end + 2)) return end + 2;
  const open = isPunct(tokens[end + 1], "?.") ? end + 2 : end + 1;
  return isPunct(tokens[open], "[") ? open + 1 : 0;
}

class PrivateReads {
  constructor(tree, model) {
    this.tree = tree;
    this.model = model;
    this.sites = new Map();
  }

  idsOf(range) {
    return range ? traceAcross(this.tree, this.model, range).filter(leaf => leaf.kind === "text" || leaf.kind === "parameter") : [];
  }

  follow(range, ids, seen = new Set()) {
    const { model } = this;
    const { tokens, partner, functions } = model;
    const { start, end } = wholeValue(model, range);
    if (seen.has(start)) return;
    const inside = new Set(seen).add(start);
    const member = memberAfter(model, end);
    const maker = member ? null : functions.find(fn => returnedBy(model, fn).some(result => result.start === start && result.end === end));
    if (member) this.note(member, ids);
    else if (maker) this.followResult(maker, ids, inside);
    else if (isPunct(tokens[start - 1], "=") && VALUE_ENDS.has(tokens[end + 1]?.value)) {
      const target = start - 2;
      if (isPunct(tokens[target], "}")) for (const item of itemsOf(model, partner[target])) this.note(item.start, ids);
      else if (isMemberName(model, target)) this.followField(target, ids, inside);
      else {
        const held = bindingOf(model, target);
        this.followName(tokens[target].value, binding => binding === held, target, ids, inside);
      }
    }
  }

  followField(target, ids, seen) {
    const { tokens, classes } = this.model;
    const owner = classes.find(cls => target > cls.bodyStart && target < cls.bodyEnd);
    if (!owner || !isName(tokens[target - 2], "this")) return;
    for (let index = owner.bodyStart; index < owner.bodyEnd; index += 1) {
      const reads = index !== target && isName(tokens[index], tokens[target].value) && isMemberName(this.model, index) && isName(tokens[index - 2], "this");
      if (reads) this.follow({ start: index - 2, end: index }, ids, seen);
    }
  }

  followResult(maker, ids, seen) {
    const { model } = this;
    for (const call of maker.name ? callsOf(model, maker.name) : []) {
      const given = ids.flatMap(id => (id.fn === maker ? this.idsOf(call.items[id.position]) : [id]));
      this.follow({ start: chainStart(model, call.index), end: call.end }, given, seen);
    }
    if (!readerOf(model, maker)) return;
    const listEnd = model.partner[model.enclosing[maker.paramsStart]];
    for (const fn of model.functions.filter(candidate => readerOf(model, candidate)?.end === listEnd)) {
      const first = isPunct(model.tokens[fn.paramsStart], "(") ? fn.paramsStart + 1 : fn.paramsStart;
      this.followName(model.tokens[first].value, binding => binding?.fn === fn && binding.position === 0, first, ids, seen);
    }
  }

  followName(name, isHeld, declaredAt, ids, seen) {
    this.model.tokens.forEach((token, index) => {
      if (index === declaredAt || !isName(token, name) || isMemberName(this.model, index) || !isHeld(bindingOf(this.model, index))) return;
      this.follow({ start: index, end: index }, ids, seen);
    });
  }

  note(index, ids) {
    const { model, sites } = this;
    const { value } = model.tokens[index];
    const member = literalText(model.tokens[index]) ?? (isPunct(model.tokens[index - 1], "[") ? `[${value}]` : value);
    const texts = ids.flatMap(id => (id.kind === "text" ? [id.text] : []));
    const others = texts.filter(id => ORBIT_PLUGIN_IDS.has(id) && PLUGIN_FOLDERS[id] !== rootOf(model.rel));
    const known = ids.length > 0 && texts.length === ids.length;
    if (PUBLIC_MEMBERS.has(member) || (known && !others.length)) return;
    const key = `reads ${member} of ${others.join(", ") || "[id]"}`;
    const place = `${placeOf(model, index)} ${key}`;
    if (!sites.has(place)) sites.set(place, { file: model.rel, line: model.lineOf(index), key });
  }
}

export function privateReadSites(tree) {
  return tree.files.flatMap(rel => {
    const reads = new PrivateReads(tree, tree.modelOf(rel));
    for (const { range, id } of lookupsOf(reads.model)) reads.follow(range, reads.idsOf(id));
    return [...reads.sites.values()];
  });
}

function coreNameSites(tree) {
  return tree.files.filter(rel => rootOf(rel) === "orbit-core").flatMap(file => {
    const model = tree.modelOf(file);
    return model.tokens.flatMap((token, index) => {
      const text = literalText(token);
      return ORBIT_PLUGIN_IDS.has(text) ? [{ file, line: model.lineOf(index), key: `names ${text}` }] : [];
    });
  });
}

describe("what one plugin knows of another", () => {
  const keysOf = sites => sites.map(site => `${site.line} ${site.key}`);

  it("the check finds planted reads of another plugin's fields: at once, through a variable, a pattern, a helper that finds the plugin, a fallback and a list", () => {
    const sites = privateReadSites(plantedTree({
      "orbit-board/src/planted.js": [
        "const { HOST } = require(\"./names\");",
        "const root = app => app?.plugins?.plugins?.[\"orbit-identity\"]?.settings?.memberRoot;",
        "const split = (app, p) => { const view = app.plugins.plugins[\"orbit-split-explorer\"]; return view?._loaded ? view.classifier.sectionOf(p) : view?.api?.sectionOf(p); };",
        "const both = app => { const { api, access } = app.plugins.plugins[HOST] || {}; return api || access; };",
        "class Panel {",
        "  plugin(id) { return this.app.plugins?.plugins?.[id] || null; }",
        "  api() { return this.plugin(\"orbit-sync\")?.api; }",
        "  git() { return this.plugin(\"orbit-sync\")?.local.gitBinary; }",
        "  list() { return (this.app.plugins.getPlugin?.(\"orbit-notify\") ?? this.app.plugins.plugins[\"orbit-notify\"])?.feed; }",
        "}",
        "const ribbon = id => app => app.plugins?.plugins?.[id]?.ribbon || null;",
        "const awake = app => [\"orbit-comments\", \"orbit-decisions\"].map(id => app.plugins.plugins[id]).find(plugin => plugin && plugin.active);",
        "class Kept { start(on) { this.sync = on ? this.app.plugins.plugins[\"orbit-sync\"] : null; } state() { return this.sync?.[\"engine\"]; } }",
        "const table = app => { const { plugins } = app.plugins, all = app.plugins.plugins; return [plugins[\"orbit-sync\"].queue, all[\"orbit-notify\"].rows]; };",
      ],
      "orbit-board/src/names.js": "const HOST = \"orbit-identity\";\nmodule.exports = { HOST };",
    }));
    assert.deepEqual(keysOf(sites), [
      "2 reads settings of orbit-identity",
      "3 reads _loaded of orbit-split-explorer",
      "3 reads classifier of orbit-split-explorer",
      "4 reads access of orbit-identity",
      "8 reads local of orbit-sync",
      "9 reads feed of orbit-notify",
      "11 reads ribbon of [id]",
      "12 reads active of orbit-comments, orbit-decisions",
      "13 reads engine of orbit-sync",
      "14 reads queue of orbit-sync",
      "14 reads rows of orbit-notify",
    ]);
  });

  it("the check passes the api, the names of Obsidian and the contract, a question whether the plugin is there, plugins of other makers and the plugin's own instance", () => {
    assert.deepEqual(keysOf(privateReadSites(plantedTree({ "orbit-board/src/planted.js": [
      "const pluginApi = (app, id) => { try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; } };",
      "const there = app => Boolean(app.plugins.plugins[\"orbit-sync\"] || app.plugins.manifests?.[\"orbit-sync\"]);",
      "const pick = (input, key) => { const { [key]: chosen, ...rest } = input, [first, ...more] = rest.list; return [chosen[key], rest[key], first[0], more[0]]; };",
      "const mode = app => { const on = app.plugins.plugins[\"orbit-sync\"] ? { kind: 1 } : null; return on.kind; };",
      "const version = (app, id) => app.plugins.plugins[id]?.manifest?.version;",
      "const git = app => app.plugins.plugins[\"obsidian-git\"]?.settings;",
      "const own = app => app.plugins.plugins[\"orbit-board\"]?.reportOnce(\"x\");",
      "const reload = async (app, id) => { const plugin = app.plugins.plugins[id]; if (plugin?.hasUnsavedWork?.()) return; await plugin?.onExternalSettingsChange?.(); };",
    ] }))), []);
  });

  it("the check finds planted plugin names in orbit-core and passes the names of events and classes, and every other package", () => {
    const sites = coreNameSites(plantedTree({
      "orbit-core/ui/planted.js": "const host = \"orbit-identity\", other = 'orbit-personal';\nconst event = \"orbit-identity:changed\", css = \"orbit-board-card\";",
      "orbit-collab-core/planted.js": "const host = \"orbit-identity\";",
    }));
    assert.deepEqual(keysOf(sites), ["1 names orbit-identity", "1 names orbit-personal"]);
  });

  it("the plugin table keeps its boundary through nested patterns and aliases of the manager", () => {
    const sites = privateReadSites(plantedTree({ "orbit-board/src/planted.js": [
      "const { plugins: { plugins: all } } = app;",
      "const program = all['orbit-sync'].local.gitBinary;",
      "const { plugins: manager } = app, { plugins: others } = manager;",
      "const queue = others['orbit-sync']?.queue;",
      "const table = manager.plugins; const count = table['orbit-notify'].rows.length;",
      "const allowed = all['orbit-sync'].api || all['orbit-board'].private;",
      "const { plugins: { manifests } } = app; const id = manifests['orbit-sync'].id;",
    ] }));
    assert.deepEqual(keysOf(sites), ["2 reads local of orbit-sync", "4 reads queue of orbit-sync", "5 reads rows of orbit-notify"]);
  });

  it(PRIVATE_READ_RULE, t => {
    const result = checkSites(t, { check: "plugin-private-read", rule: PRIVATE_READ_RULE, sites: privateReadSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });

  it(CORE_NAMES_RULE, t => {
    const result = checkSites(t, { check: "core-names-plugin", rule: CORE_NAMES_RULE, sites: coreNameSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });
});
