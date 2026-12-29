import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { collectInterfaceLabels } from "../../orbit/scripts/docs/labels.ts";
import { createSandbox } from "./load.cjs";
import { COLLAB_PLUGIN_FOLDERS, createBundleHost, drainBackground, installHostGlobals, runStartupToIdle, settle } from "./helpers/bundle-host.mjs";
import { checkDocs, documents, inlineCode, isChinese, markdown, pairOf, PROVENANCE_LEDGER_DOCS, read, repoFiles, repoPath, rowSites, tables } from "./helpers/docs.mjs";

const GUIDE_PLUGINS = {
  pages: ["orbit-identity"], files: ["split-explorer"], tasks: ["orbit-board"], decisions: ["orbit-decisions"],
  comments: ["orbit-comments"], notifications: ["orbit-notify"], sync: ["orbit-sync"], projects: ["orbit-projects"],
  "cards-and-diagrams": ["tweet-card", "diagrams"],
};
const titles = {
  en: { commands: "Commands", settings: "Settings" },
  "zh-CN": { commands: "命令", settings: "设置" },
};
const languageOf = file => isChinese(file) ? "zh-CN" : "en";
const bold = /\*\*([^*\n]+)\*\*/g;
const shortName = (name, command) => command.startsWith(`${name}: `) ? command.slice(name.length + 2) : command;
const textsIn = value => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
const catalogTexts = (catalog, language) => language === "en" ? Object.keys(catalog) : Object.values(catalog);

function privateTexts(folder, plugin, sandbox) {
  if (folder === "diagrams") return Object.values(plugin.t());
  if (folder === "tweet-card") return Object.values(sandbox.source("tweet-card/src/strings.js").lang.T);
  if (folder === "split-explorer") return textsIn(sandbox.source("orbit-core/split-explorer/strings-core.js").getT());
  return [];
}

async function registrations(folder, language, labels) {
  const host = createBundleHost({ folder });
  host.obsidian.getLanguage = host.obsidian.moment.locale = () => language;
  installHostGlobals(host);
  const overrides = Object.fromEntries(["electron", "@codemirror/state", "@codemirror/view", "@codemirror/language"].map(name => [name, host.require(name)]));
  const builtins = { ...Object.fromEntries(host.networkModules), fs: host.fs, child_process: host.childProcess, os: host.os };
  const sandbox = createSandbox(host.obsidian, { overrides, builtins });
  const lang = language === "en" ? "en" : "zh";
  host.app.vault.readPluginData = async () => {
    if (folder === "orbit-notify") return sandbox.source("orbit-core/collab/notifications.js").initialState();
    if (folder === "tweet-card") return { settings: { language: lang } };
    if (folder === "orbit-identity") return { language };
    if (folder === "split-explorer" || folder === "diagrams") return { language: lang };
    return {};
  };
  const catalogs = new Set(), i18n = sandbox.source("orbit-core/runtime/i18n.js");
  const register = i18n.registerCatalogs;
  i18n.registerCatalogs = entries => {
    for (const entry of entries) catalogs.add(entry);
    register(entries);
  };
  const Plugin = sandbox.source(`${folder}/src/plugin.js`);
  const plugin = new Plugin(host.app, host.manifest);
  host.app.plugins.plugins[host.manifest.id] = plugin;
  const wait = async promise => {
    const { state, failure } = await settle(host, promise);
    if (failure) throw failure;
    assert.equal(state, "resolved", `${folder} (${language}) did not finish loading or displaying settings`);
  };
  try {
    await wait(plugin.load());
    await wait(plugin.ready);
    const workspace = host.app.workspace;
    workspace.layoutReady = true;
    workspace.trigger("layout-ready");
    for (const callback of workspace.layoutReadyCallbacks.splice(0)) callback();
    await runStartupToIdle(host);
    const commands = Object.values(host.app.commands.commands).map(command => command.name);
    const rows = new Map();
    const prototype = host.obsidian.Setting.prototype, original = prototype.setName;
    prototype.setName = function(name) {
      if (typeof name === "string") rows.set(this, name);
      return original.call(this, name);
    };
    for (const tab of host.app.setting.pluginTabs) {
      host.document.body.appendChild(tab.containerEl);
      await wait(tab.display());
    }
    await drainBackground(host);
    const settings = new Set();
    for (const [row, name] of rows) {
      labels.add(name);
      if (row.components.length || row.controlEl.childElementCount || row.settingEl.classList.contains("setting-item-heading")) settings.add(name);
    }
    for (const entry of catalogs) {
      const catalog = typeof entry === "function" ? entry() : entry;
      for (const text of catalogTexts(catalog, language)) labels.add(text);
    }
    for (const text of privateTexts(folder, plugin, sandbox)) if (typeof text === "string") labels.add(text);
    return { name: host.manifest.name, commands, settings: [...settings] };
  } finally {
    plugin.unload();
    await drainBackground(host);
  }
}

async function surface(language) {
  const sandbox = createSandbox({}), labels = new Set(), plugins = {};
  for (const file of repoFiles.filter(file => /^Obsidian\/orbit-core\/locales\/(?:collab|shared)\/.*\.js$/.test(file))) {
    for (const text of catalogTexts(sandbox.require(repoPath(file)), language)) labels.add(text);
  }
  for (const folder of COLLAB_PLUGIN_FOLDERS) {
    const plugin = await registrations(folder, language, labels);
    plugins[folder] = plugin;
    labels.add(plugin.name);
    for (const command of plugin.commands) {
      labels.add(command);
      labels.add(shortName(plugin.name, command));
    }
  }
  for (const pair of collectInterfaceLabels(repoPath("Obsidian/orbit/src")).labels) {
    labels.add(language === "zh-CN" ? pair.zh : pair.en);
  }
  return { plugins, labels: [...labels] };
}

function labelSites(file, lines, labels) {
  const sites = [];
  for (const { text, line } of lines) {
    for (const [, label] of text.replace(inlineCode, code => code.replaceAll("*", "&#42;")).matchAll(bold)) {
      if (labels.has(label) || label.split(/\s*(?:→|、|\/)\s*/).every(part => labels.has(part))) continue;
      sites.push({ file, line, key: `bold: ${label}`, note: "not an interface label in this language" });
    }
  }
  return sites;
}

function section(lines, title) {
  const start = lines.findIndex(row => row.heading === title);
  if (start < 0) return [];
  const next = lines.findIndex((row, index) => index > start && row.depth <= lines[start].depth);
  return lines.slice(start, next < 0 ? undefined : next);
}

function guideSites(file, lines, plugins) {
  const names = titles[languageOf(file)];
  const commands = new Map();
  for (const plugin of plugins) {
    for (const command of plugin.commands) commands.set(command, shortName(plugin.name, command));
  }
  const expected = { commands: [...commands.values()], settings: plugins.flatMap(plugin => plugin.settings) };
  const sites = [];
  for (const [kind, title] of Object.entries(names)) {
    const block = section(lines, title);
    if (!block.length && expected[kind].length) sites.push({ file, line: 1, key: `missing heading: ${title}` });
    const rows = tables(block).flatMap(table => table.rows).map(({ line, cells }) => {
      const label = /^\*\*([^*]+)\*\*$/.exec(cells[0])?.[1] ?? cells[0];
      return { line, key: kind === "commands" ? commands.get(label) ?? label : label };
    });
    sites.push(...rowSites(file, title, expected[kind], rows));
  }
  return sites;
}

const LEGACY_HUMAN = "docs/archive/legacy-dev23/human-orbit-collab";
const legacyGuideFiles = () => ["en-US", "zh-CN"].flatMap(language =>
  readdirSync(repoPath(`${LEGACY_HUMAN}/${language}/orbit-collab`))
    .filter(name => name.endsWith(".md"))
    .map(name => `${LEGACY_HUMAN}/${language}/orbit-collab/${name}`));

function surfaceSites(actual) {
  const sites = [], guides = new Map();
  for (const file of [...documents, ...legacyGuideFiles()]) {
    if (file.startsWith("docs/guide/") || file.startsWith("docs/reference/") || PROVENANCE_LEDGER_DOCS.has(file)) continue;
    const lines = markdown(read(file)), language = languageOf(file);
    sites.push(...labelSites(file, lines, actual[language].labels));
    if (file.startsWith(`${LEGACY_HUMAN}/`) && file.includes("/orbit-collab/")) guides.set(file, lines);
  }
  const active = file => guides.get(file)?.some(row => row.heading === titles[languageOf(file)].commands);
  for (const [file, lines] of guides) {
    if (!active(file) && !active(pairOf(file))) continue;
    const topic = file.split("/").at(-1).replace(/\.md$/, "");
    const plugins = (GUIDE_PLUGINS[topic] ?? []).map(folder => actual[languageOf(file)].plugins[folder]);
    sites.push(...guideSites(file, lines, plugins));
  }
  return sites;
}

if (process.argv[2] === "--registered") {
  const result = {};
  for (const language of Object.keys(titles)) result[language] = await surface(language);
  process.stdout.write(JSON.stringify(result));
} else describe("the interface shown on the stub host in English and Simplified Chinese", () => {
  it("finds planted wrong, missing and duplicate entries and a label from the wrong language", () => {
    const lines = markdown([
      "## 命令", "| 命令 | 效果 |", "| --- | --- |", "| **打开** | **关闭** |", "| **打开** | 重复 |",
      "## 设置", "| 设置 | 效果 |", "| --- | --- |", "| **Show** | 英文 |", "", "`**sample**`",
    ].join("\n"));
    const file = "docs/archive/legacy-dev23/human-orbit-collab/zh-CN/orbit-collab/test.md";
    const plugins = [{ name: "Orbit", commands: ["Orbit: 打开", "Orbit: 关闭"], settings: ["显示"] }];
    assert.deepEqual(guideSites(file, lines, plugins).map(site => site.key), [
      "unexpected 命令: 打开", "missing 命令: 关闭", "unexpected 设置: Show", "missing 设置: 显示",
    ]);
    assert.deepEqual(labelSites(file, lines, new Set(["打开", "关闭", "显示"])).map(site => site.key), ["bold: Show"]);
    const valid = markdown("## 命令\n| 命令 | 效果 |\n| --- | --- |\n| **Orbit: 打开** | 弹窗 |\n| **关闭** | 退出 |\n## 设置\n| 设置 | 效果 |\n| --- | --- |\n| **显示** | 可见 |");
    assert.deepEqual(guideSites(file, valid, plugins), []);
  });

  it("accepts bilingual labels from Obsidian/orbit/src/**/*.ts without exemptions", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbit-surface-labels-"));
    try {
      mkdirSync(join(dir, "modules", "delivery"), { recursive: true });
      writeFileSync(join(dir, "modules", "delivery", "view.ts"), 'const ALLOW_ONCE = ["仅允许这一次", "Allow once"];\n');
      const collected = collectInterfaceLabels(dir).labels;
      const enLabels = new Set(collected.map(pair => pair.en));
      const zhLabels = new Set(collected.map(pair => pair.zh));
      assert.deepEqual(labelSites("Obsidian/orbit/src/modules/delivery/README.md", markdown("Press **Allow once** to proceed."), enLabels), []);
      assert.deepEqual(labelSites("Obsidian/orbit/src/modules/delivery/README.zh-CN.md", markdown("点 **仅允许这一次** 继续。"), zhLabels), []);
      assert.deepEqual(labelSites("Obsidian/orbit/src/modules/delivery/README.zh-CN.md", markdown("点 **Allow once** 继续。"), zhLabels).map(site => site.key), ["bold: Allow once"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("guide tables match registered commands and settings and bold text is a label in that language", t => {
    const actual = JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--registered"], { encoding: "utf8", maxBuffer: 8 << 20 }));
    assert.deepEqual(Object.values(GUIDE_PLUGINS).flat().sort(), [...COLLAB_PLUGIN_FOLDERS].sort());
    for (const [language, result] of Object.entries(actual)) {
      result.labels = new Set(result.labels);
      const plugins = Object.values(result.plugins);
      t.diagnostic(`${language}: ${plugins.flatMap(p => p.commands).length} commands, ${plugins.flatMap(p => p.settings).length} settings`);
      for (const [folder, plugin] of Object.entries(result.plugins)) {
        assert.ok(plugin.commands.length, `${folder} registers commands`);
        if (folder === "orbit-notify" || folder === "tweet-card") assert.ok(plugin.settings.length, `${folder} finished reading its state`);
        assert.ok(plugin.commands.some(label => /\p{Script=Han}/u.test(label) === (language === "zh-CN")), `${folder}: commands in ${language}`);
      }
    }
    checkDocs(t, "surface", surfaceSites(actual));
  });
});
