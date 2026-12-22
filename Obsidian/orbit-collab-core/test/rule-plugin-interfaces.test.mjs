import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { plantedTree, sourceTree } from "./helpers/import-graph.mjs";
import { checkSites, expressionEnd, isMemberName, isName, isPunct, literalText, placeOf, rootOf } from "./helpers/source-walk.mjs";
import { bindingOf, callsOf, chainStart, itemsOf, readerOf, returnedBy, traceAcross } from "./helpers/value-trace.mjs";
import { PLUGIN_FOLDERS, PLUGIN_IDS } from "../plugins.mjs";

const SHARED_MEMBERS = Object.freeze(["manifest", "onExternalSettingsChange", "hasUnsavedWork"]);
const PUBLIC_MEMBERS = new Set(["api", ...SHARED_MEMBERS]);
const ORBIT_PLUGIN_IDS = new Set([...PLUGIN_IDS, "orbit-personal", "orbit-pdf"]);
const PRIVATE_READ_RULE = `A plugin reads only the api of another Orbit plugin, and what Obsidian and the contract give every plugin (${SHARED_MEMBERS.join(", ")}): any other field can move in any build, so what another plugin needs becomes a function of the owner's api.`;
const CORE_NAMES_RULE = "orbit-core names no plugin: the plugin or the edition that uses the module hands in the api it needs, or registers it as a capability (runtime/capabilities.js).";
const FALLBACKS = new Set(["||", "??"]);

const isFallback = token => isPunct(token) && FALLBACKS.has(token.value);

function lookupsOf(model) {
  const { tokens, partner } = model;
  return tokens.flatMap((token, index) => {
    if (!isName(token) || !isMemberName(model, index)) return [];
    const open = isPunct(tokens[index + 1], "?.") ? index + 2 : index + 1;
    const range = { start: chainStart(model, index), end: partner[open] };
    if (token.value === "getPlugin" && isPunct(tokens[open], "(")) return [{ range, id: itemsOf(model, open)[0] }];
    if (token.value === "plugins" && isName(tokens[index - 2], "plugins") && isPunct(tokens[open], "[")) return [{ range, id: { start: open + 1, end: partner[open] - 1 } }];
    return [];
  });
}

function wholeValue(model, range) {
  const { tokens, partner } = model;
  let { start, end } = range;
  for (;;) {
    while (isFallback(tokens[start - 1])) start = chainStart(model, start - 2);
    if (isFallback(tokens[end + 1])) end = expressionEnd(tokens, partner, end + 1);
    if (!isPunct(tokens[end + 1], ")") || partner[end + 1] !== start - 1 || chainStart(model, end + 1) !== start - 1) return { start, end };
    start -= 1;
    end += 1;
  }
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
    if (isMemberName(model, end + 2) && isName(tokens[end + 2])) {
      this.note(end + 2, ids);
      return;
    }
    const maker = functions.find(fn => returnedBy(model, fn).some(result => result.start === start && result.end === end));
    if (maker) this.followResult(maker, ids, inside);
    else if (isPunct(tokens[start - 1], "=") && isPunct(tokens[start - 2], "}")) {
      for (const item of itemsOf(model, partner[start - 2])) this.note(item.start, ids);
    } else if (isPunct(tokens[start - 1], "=") && isName(tokens[start - 2]) && !isMemberName(model, start - 2)) {
      const held = bindingOf(model, start - 2);
      this.followName(tokens[start - 2].value, binding => binding === held, start - 2, ids, inside);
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
    const member = literalText(model.tokens[index]) ?? model.tokens[index].value;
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
    ]);
  });

  it("the check passes the api, the names of Obsidian and the contract, a question whether the plugin is there, plugins of other makers and the plugin's own instance", () => {
    assert.deepEqual(keysOf(privateReadSites(plantedTree({ "orbit-board/src/planted.js": [
      "const pluginApi = (app, id) => { try { return app?.plugins?.plugins?.[id]?.api || null; } catch { return null; } };",
      "const there = app => Boolean(app.plugins.plugins[\"orbit-sync\"] || app.plugins.manifests?.[\"orbit-sync\"]);",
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

  it(PRIVATE_READ_RULE, t => {
    const result = checkSites(t, { check: "plugin-private-read", rule: PRIVATE_READ_RULE, sites: privateReadSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });

  it(CORE_NAMES_RULE, t => {
    const result = checkSites(t, { check: "core-names-plugin", rule: CORE_NAMES_RULE, sites: coreNameSites(sourceTree()) });
    assert.ok(result.ok, result.message);
  });
});
