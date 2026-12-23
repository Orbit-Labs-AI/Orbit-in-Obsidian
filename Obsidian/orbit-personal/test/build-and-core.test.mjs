import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";

import { isAscii } from "../../orbit-core/build/ascii.mjs";
import { KIT_STYLES_PATH, evaluateBundleTranslators, extractTranslationKeys, kitRulesInStylesheet, readKitStyleRules } from "../../orbit-core/build/bundler.mjs";
import { PERSONAL_BANNED_WORDING } from "../../orbit-core/test/helpers/personal-wording.mjs";
import { BANNED as BUILD_BANNED, KITLESS_PLUGINS, PROCESS_MODULES, SHARED_COLLAB_MODULES, collabProblems, processProblems } from "../build.mjs";

const execFileAsync = promisify(execFile);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, "..");
const require = createRequire(import.meta.url);

function mockParseYaml(text) {
  const out = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    let val = line.slice(colon + 1).trim();
    if (val === "true") val = true;
    else if (val === "false") val = false;
    else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    else if (val === "[]") val = [];
    out[key] = val;
  }
  return out;
}

class MockTFile {
  constructor(p, size = 0) {
    this.path = p;
    this.name = p.split("/").pop();
    this.basename = this.name.replace(/\.md$/i, "");
    this.extension = this.name.includes(".") ? this.name.split(".").pop() : "";
    this.stat = { size, mtime: 1000, ctime: 1000 };
  }
}

const originalResolve = Module._resolveFilename;
const MOCK_OBSIDIAN = "__orbit_test_obsidian_build_core__";
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "obsidian") return MOCK_OBSIDIAN;
  return originalResolve.call(this, request, parent, isMain, options);
};
require.cache[MOCK_OBSIDIAN] = {
  id: MOCK_OBSIDIAN,
  filename: MOCK_OBSIDIAN,
  loaded: true,
  exports: {
    TFile: MockTFile,
    TFolder: class TFolder {},
    Plugin: class Plugin { constructor(app, manifest) { this.app = app; this.manifest = manifest; } register() {} registerEvent() {} },
    Modal: class Modal {},
    Notice: class Notice {},
    MarkdownRenderer: {
      render: async (_app, md, container) => {
        container.innerHTML = String(md || "");
      },
    },
    parseYaml: mockParseYaml,
    normalizePath: (p) => String(p).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, ""),
  },
};

const {
  escapeHtmlOutsideCode,
  stripUnsafeProtocols,
  renderSafePersonalMarkdown,
} = require("../core/safe-markdown.js");
const { place } = require("../core/store-layout.js");
const { WorkspaceService } = require("../plugins/orbit-personal/src/workspace.js");
const { ReplicatedState, utf8Bytes, validateStateFile } = require("../../orbit-core/storage/account-state.js");

const BANNED = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|讨论|分配|与我相关|维护者|管理员/i;

function makeMemoryVault() {
  const files = new Map();
  const events = new Map();
  const tfiles = new Map();
  const ensureFile = (p) => {
    let f = tfiles.get(p);
    const size = Buffer.byteLength(files.get(p) || "", "utf8");
    if (!f) {
      f = new MockTFile(p, size);
      tfiles.set(p, f);
    } else {
      f.stat.size = size;
      f.stat.mtime++;
    }
    return f;
  };
  return {
    files,
    vault: {
      configDir: ".obsidian",
      adapter: {
        getBasePath: () => undefined,
        exists: async (p) => files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)),
        mkdir: async () => {},
        list: async (dir) => {
          const prefix = dir ? `${dir}/` : "";
          const outFiles = [];
          const outFolders = new Set();
          for (const key of files.keys()) {
            if (!key.startsWith(prefix)) continue;
            const rest = key.slice(prefix.length);
            const slash = rest.indexOf("/");
            if (slash < 0) outFiles.push(key);
            else outFolders.add(`${prefix}${rest.slice(0, slash)}`);
          }
          return { files: outFiles, folders: [...outFolders] };
        },
        stat: async (p) => (files.has(p) ? { size: Buffer.byteLength(files.get(p), "utf8"), mtime: 1000 } : null),
        read: async (p) => {
          if (!files.has(p)) throw new Error(`Missing file: ${p}`);
          return files.get(p);
        },
        write: async (p, content) => {
          files.set(p, content);
          ensureFile(p);
        },
        remove: async (p) => {
          files.delete(p);
          tfiles.delete(p);
        },
      },
      getMarkdownFiles: () => [...files.keys()].filter((p) => p.endsWith(".md")).map(ensureFile),
      getAbstractFileByPath: (p) => tfiles.get(p) || null,
      createFolder: async () => {},
      read: async (file) => files.get(file.path),
      create: async (p, content) => {
        files.set(p, content);
        return ensureFile(p);
      },
      process: async (file, fn) => {
        const next = fn(files.get(file.path));
        files.set(file.path, next);
        ensureFile(file.path);
        return next;
      },
      delete: async (file) => {
        files.delete(file.path);
        tfiles.delete(file.path);
      },
      on: (evt, cb) => {
        events.set(evt, cb);
        return evt;
      },
    },
    workspace: {
      getLeavesOfType: () => [],
      trigger: () => {},
    },
    metadataCache: {
      on: () => () => {},
      getFileCache: () => null,
      resolvedLinks: {},
    },
  };
}

function firstArgument(source, from) {
  let depth = 0, quote = "";
  for (let at = from; at < source.length; at++) {
    const sign = source[at];
    if (quote) { if (sign === "\\") at++; else if (sign === quote) quote = ""; continue; }
    if (sign === '"' || sign === "'" || sign === "`") quote = sign;
    else if ("([{".includes(sign)) depth++;
    else if (sign === ")" && !depth) return source.slice(from, at);
    else if (")]}".includes(sign)) depth--;
    else if (sign === "," && !depth) return source.slice(from, at);
  }
  return "";
}
async function chosenTexts(id) {
  const folder = path.join(rootDir, "plugins", id, "src"), texts = new Set();
  for (const name of (await readdir(folder)).filter(file => file.endsWith(".js"))) {
    const source = await readFile(path.join(folder, name), "utf8");
    for (const { index } of source.matchAll(/(?<![\w.$])t\(/g)) {
      const argument = firstArgument(source, index + 2);
      if (/^\s*"(?:[^"\\]|\\.)*"\s*$/.test(argument)) continue;
      for (const [, text] of argument.matchAll(/[?:|]\s*("(?:[^"\\]|\\.)+")(?=\s*(?:$|[:)]))/g)) texts.add(JSON.parse(text));
    }
  }
  return [...texts];
}

describe("Orbit in Obsidian Personal build boundary & core checks", () => {
  it("allows the words comment and 评论 for the comment feature and keeps every other banned word banned, in the build and in the catalog check", () => {
    for (const banned of [BUILD_BANNED, PERSONAL_BANNED_WORDING]) {
      for (const allowed of ["Comment on the selection", "3 comments", "添加评论", "评论"]) assert.equal(banned.test(allowed), false, allowed);
      for (const refused of ["team", "member", "assignee", "owner", "author", "mention", "permission", "decision", "vote", "maintainer", "admin", "团队", "成员", "作者", "讨论", "决策"]) assert.equal(banned.test(refused), true, refused);
    }
  });

  it("lets only Orbit in Obsidian Personal's Git reader start a process, and only the listed Collab modules into a bundle", () => {
    assert.deepEqual(PROCESS_MODULES, { "orbit-personal": ["orbit-core/node/git-history.js"], "orbit-projects": ["orbit-personal/plugins/orbit-projects/src/auth.js"] });
    assert.deepEqual(processProblems("orbit-personal", [["orbit-core/node/git-history.js", "require('node:child_process')"], ["orbit-core/collab/changes.js", "require('../node/git-history')"]]), []);
    assert.deepEqual(processProblems("orbit-personal", [["orbit-core/collab/journal.js", "require('node:child_process')"]]), ["orbit-core/collab/journal.js"]);
    assert.deepEqual(processProblems("orbit-board", [["orbit-core/node/git-history.js", "require('node:child_process')"]]), ["orbit-core/node/git-history.js"]);
    assert.deepEqual(collabProblems("orbit-personal", ["orbit-core/collab/changes-view.js", "orbit-core/runtime/i18n.js"]), []);
    assert.deepEqual(collabProblems("orbit-personal", ["orbit-core/collab/journal.js", "orbit-core/locales/collab/changes.js"]), ["orbit-core/collab/journal.js", "orbit-core/locales/collab/changes.js"]);
    assert.deepEqual(collabProblems("orbit-notify", ["orbit-core/collab/changes.js"]), ["orbit-core/collab/changes.js"]);
  });

  it("builds eight one-byte bundles: six kit plugins carry the kit text once, Diagrams and Cards carry none, each needs every catalog key it uses, names only the Collab modules design.md lists as shared, and ships stylesheets with their own rules only", async () => {
    const checkRun = await execFileAsync(process.execPath, [path.join(rootDir, "build.mjs"), "--check"], { cwd: rootDir });
    assert.match(checkRun.stdout, /Verified 8 plugins/);

    const suite = JSON.parse(await readFile(path.join(rootDir, "suite.json"), "utf8"));
    const pkg = JSON.parse(await readFile(path.join(rootDir, "package.json"), "utf8"));
    assert.equal(pkg.version, suite.version);
    assert.deepEqual(suite.corePlugins, ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-diagrams", "orbit-pdf"]);
    assert.deepEqual(suite.optionalPlugins, ["orbit-projects", "orbit-tweet-card"]);
    assert.deepEqual(suite.plugins, [...suite.corePlugins, ...suite.optionalPlugins]);
    assert.deepEqual([...KITLESS_PLUGINS], ["orbit-diagrams", "orbit-tweet-card"]);
    const kitRules = await readKitStyleRules(path.join(rootDir, "..", ...KIT_STYLES_PATH.split("/")));

    const dist = await mkdtemp(path.join(os.tmpdir(), "orbit-personal-dist-"));
    try {
      await execFileAsync(process.execPath, [path.join(rootDir, "build.mjs"), "--out", dist], { cwd: rootDir });
      for (const id of suite.plugins) {
        const manifest = JSON.parse(await readFile(path.join(dist, id, "manifest.json"), "utf8"));
        assert.equal(manifest.version, suite.version);
        const bundle = await readFile(path.join(dist, id, "main.js"), "utf8");
        new vm.Script(bundle, { filename: `${id}/main.js` });
        assert.ok(isAscii(bundle), `${id}/main.js must hold only ASCII`);
        assert.equal(bundle.includes("child_process"), Boolean(PROCESS_MODULES[id]?.length), `${id} bundle names child_process only when docs/design.md lets it read Git`);
        assert.equal(bundle.includes("orbit-collab-core"), false, `${id} bundle must not import orbit-collab-core`);
        assert.deepEqual([...bundle.matchAll(/"(orbit-core\/(?:collab|locales\/collab)\/[^"]+)": \(module, exports\)/g)].map(match => match[1]).sort(), [...(SHARED_COLLAB_MODULES[id] || [])].sort(), `${id} bundles exactly the Collab modules that docs/design.md lists as shared`);
        assert.equal(bundle.split(`"${KIT_STYLES_PATH}/tokens.css": (module, exports) => {`).length - 1, KITLESS_PLUGINS.includes(id) ? 0 : 1, `${id}/main.js carries the kit tokens ${KITLESS_PLUGINS.includes(id) ? "never" : "once, as a string module"}`);
        const translators = await evaluateBundleTranslators(bundle, { instantiate: true });
        assert.deepEqual(extractTranslationKeys(bundle).filter(key => !translators.some(mod => mod.hasTranslation(key))), [], `${id}/main.js uses keys that no registered catalog holds`);
        if (translators.length) assert.deepEqual((await chosenTexts(id)).filter(key => !translators.some(mod => mod.hasTranslation(key))), [], `${id} chooses between texts of which one has no Chinese`);
        const css = await readFile(path.join(dist, id, "styles.css"), "utf8");
        assert.deepEqual(kitRulesInStylesheet(css, kitRules), [], `${id}/styles.css must hold its own rules only`);
      }
      const agentSrc = await readFile(path.join(dist, "agent.mjs"), "utf8");
      assert.match(agentSrc, /runCli\(['"]personal['"]\)/);
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });

  it("refuses a plugin stylesheet that repeats a rule of the kit", async () => {
    const kitRules = await readKitStyleRules(path.join(rootDir, "..", ...KIT_STYLES_PATH.split("/")));
    const [rule] = kitRules.keys();
    const selector = rule.slice(0, rule.indexOf("{")), body = rule.slice(rule.indexOf("{") + 1, -1);
    const { ownRulesProblem } = await import(pathToFileURL(path.join(rootDir, "build.mjs")).href);
    assert.equal(ownRulesProblem("own.css", ".orbit-personal-own { color: red; }", kitRules), null);
    assert.match(ownRulesProblem("copy.css", `${selector} { ${body} }`, kitRules) || "", /carries 1 rule/);
  });

  it("rejects any Collab-only wording inside orbit-split-explorer strings", async () => {
    const { STRINGS } = require("../plugins/orbit-split-explorer/src/personal-strings.js");
    for (const [lang, table] of Object.entries(STRINGS)) {
      const scan = (obj, trail = "") => {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === "string") {
            assert.equal(BANNED.test(v), false, `${lang}.${trail}${k} contains banned Collab word: "${v}"`);
          } else if (v && typeof v === "object") {
            scan(v, `${trail}${k}.`);
          }
        }
      };
      scan(table);
    }
  });

  it("enforces single-source orbit-core reuse with zero forked UI/stats/explorer shadows", async () => {
    const wrappers = [
      ["plugins/orbit-notify/src/stats-view.js", "orbit-core/stats/stats-view"],
      ["plugins/orbit-notify/src/stats-widgets.js", "orbit-core/stats/stats-widgets"],
      ["core/task-graph.js", "orbit-core/tasks/task-graph"],
    ];
    for (const [rel, target] of wrappers) {
      const src = await readFile(path.join(rootDir, rel), "utf8");
      const lines = src.trim().split("\n");
      assert.ok(lines.length <= 15, `${rel} must stay a thin <=15-line wrapper around ${target} (got ${lines.length} lines)`);
      assert.ok(src.includes(target), `${rel} must delegate to ${target}`);
    }

    const splitSrcDir = path.join(rootDir, "plugins/orbit-split-explorer/src");
    const splitFiles = (await readdir(splitSrcDir)).filter((f) => f.endsWith(".js")).sort();
    assert.deepEqual(splitFiles, [
      "personal-reviews.js",
      "personal-strings.js",
      "personal-suite.js",
      "plugin.js",
    ], "orbit-split-explorer/src must hold only the 4 thin Personal adapter modules");

    const pluginSrc = await readFile(path.join(splitSrcDir, "plugin.js"), "utf8");
    assert.ok(pluginSrc.includes("orbit-core/split-explorer/explorer-core"), "plugin.js must inherit SplitExplorerCorePlugin from orbit-core");
  });

  it("escapes raw HTML outside nested fences and strips disallowed protocols (V3-22)", async () => {
    const md = [
      "Intro <img src=https://evil.example/x.png> <iframe src=x>",
      "",
      "Inline `<script>alert(1)</script>` and ``<b>keep</b>`` stays raw.",
      "",
      "````markdown",
      "Inside 4-backtick outer fence:",
      "```html",
      "<img src=https://kept.example/code.png>",
      "```",
      "````",
      "",
      "After <style>body{display:none}</style>",
      "$$",
      "a < b && <span>math</span>",
      "$$",
    ].join("\n");

    const escaped = escapeHtmlOutsideCode(md).replaceAll("\u2060", "");
    assert.ok(escaped.includes("&lt;img src=https://evil.example/x.png>"));
    assert.ok(escaped.includes("&lt;iframe src=x>"));
    assert.ok(escaped.includes("`<script>alert(1)</script>`"));
    assert.ok(escaped.includes("``<b>keep</b>``"));
    assert.ok(escaped.includes("<img src=https://kept.example/code.png>"));
    assert.ok(escaped.includes("&lt;style>body{display:none}&lt;/style>"));
    assert.ok(escaped.includes("a \\lt  b && \\lt span>math\\lt /span>"), "math keeps its meaning while its raw HTML is neutralized");

    const mkAttrNode = (tagName, attrs) => {
      const map = new Map(Object.entries(attrs));
      return {
        tagName,
        get attributes() {
          return [...map.entries()].map(([name, value]) => ({ name, value }));
        },
        removeAttribute(name) { map.delete(name); },
        getAttribute(name) { return map.get(name); },
      };
    };
    const badLink = mkAttrNode("A", { href: "obsidian://open?vault=x" });
    const jsLink = mkAttrNode("A", { href: "java\nscript:alert(1)" });
    const goodLink = mkAttrNode("A", { href: "https://orbitlabs.ai/docs" });
    const dataImg = mkAttrNode("IMG", { src: "data:image/png;base64,AAAA" });
    const badHtmlData = mkAttrNode("IFRAME", { src: "data:text/html,<script>1</script>" });
    const fakeRoot = {
      querySelectorAll: () => [badLink, jsLink, goodLink, dataImg, badHtmlData],
      firstElementChild: null,
      children: [],
    };
    stripUnsafeProtocols(fakeRoot);
    assert.equal(badLink.getAttribute("href"), undefined);
    assert.equal(jsLink.getAttribute("href"), undefined);
    assert.equal(goodLink.getAttribute("href"), "https://orbitlabs.ai/docs");
    assert.equal(dataImg.getAttribute("src"), "data:image/png;base64,AAAA");
    assert.equal(badHtmlData.getAttribute("src"), undefined);

    const container = {
      innerHTML: "",
      querySelectorAll: () => [],
    };
    await renderSafePersonalMarkdown(null, "Hello <script>x</script>", container, "note.md");
    assert.ok(container.innerHTML.includes("&lt;script>x&lt;/script>"));
  });

  it("enforces UTF-8 CJK payload limits in Personal ReplicatedState without requiring login (V3-08)", async () => {
    const DEV1 = "11111111-1111-4111-8111-111111111111";
    const cjkTooBig = "汉".repeat(12000);
    assert.equal(utf8Bytes(cjkTooBig), 36000);
    assert.throws(() => validateStateFile({
      schema: 1,
      namespace: "personal",
      device: DEV1,
      entries: { "reminder.ack:abc": [cjkTooBig, 1000] },
    }, "", { requireLogin: false }));

    const app = makeMemoryVault();
    const store = new ReplicatedState(app, {
      namespace: "personal",
      folder: () => place("state"),
      device: DEV1,
      clock: () => 5000,
    });
    await store.load();
    store.set("reminder.ack:t1", 5000);
    await store.flush();
    const stateFilePath = `${place("state")}/personal--${DEV1}.json`;
    const saved = JSON.parse(await app.vault.adapter.read(stateFilePath));
    assert.equal(saved.schema, 1);
    assert.equal(Object.hasOwn(saved, "login"), false);
    assert.equal(store.get("reminder.ack:t1"), 5000);
    await store.dispose();
  });

  it("creates tasks in the structured Task DB, refuses stale heads, and keeps the record when a DB append fails (S4-11, V3-17)", async () => {
    const app = makeMemoryVault();
    const plugin = {
      app,
      disposed: false,
      manifest: { dir: ".obsidian/plugins/orbit-personal" },
      deviceId: () => "11111111-1111-4111-8111-111111111111",
      logger: { warn() {} },
      registerEvent() {},
    };
    const ws = new WorkspaceService(plugin);
    await ws.start();

    const id1 = "22222222-2222-4222-8222-222222222222";
    const created = await ws.createTask({ title: "Ship Personal 0.0.10", status: "todo" }, id1);
    assert.equal(created.id, id1);
    assert.match(created.source.path, /^Orbit\/data\/tasks\/\d{4}-\d{2}\/local--11111111-1111-4111-8111-111111111111\.jsonl$/);
    assert.ok(app.files.get(created.source.path).includes(id1));
    assert.equal(app.files.has(place("tasks")), false, "a new task never writes the legacy task list");
    assert.ok(Object.isFrozen(created) && Object.isFrozen(created.values));

    await assert.rejects(() => ws.updateTask(id1, { title: "Stale" }, { expectedHeads: ["0"] }), err => err.code === "CONFLICT");

    const origWrite = app.vault.adapter.write;
    app.vault.adapter.write = async () => { throw new Error("Simulated DB append failure"); };
    await assert.rejects(() => ws.updateTask(id1, { status: "done" }, { expectedHeads: created.heads }), error => error.cause?.message === "Simulated DB append failure");
    app.vault.adapter.write = origWrite;
    assert.equal(ws.get(id1).values.status, "todo", "a failed append leaves the task as it was");
    assert.deepEqual(ws.get(id1).heads, created.heads);

    const updated = await ws.updateTask(id1, { status: "done" }, { expectedHeads: created.heads });
    assert.equal(updated.values.status, "done");
    assert.deepEqual(updated.heads, ["2"]);

    ws.dispose();
  });
});
