import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Cdp, Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Screen } from "../../ui/kit/screen.ts";
import { serve, styles } from "../../ui/kit/serve.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REGISTER_PATH = resolve(HERE, "../../../scripts/settings/register.jsonl");
const THEMES_PATH = resolve(HERE, "../../ui/host/themes.json");
const SHOTS_DIR = process.env.ORBIT_CONFIG_SHOTS_DIR ?? "";

const RAW_ROWS = (await readFile(REGISTER_PATH, "utf8"))
  .trim()
  .split(/\r?\n/)
  .map(line => JSON.parse(line));
const THEMES = JSON.parse(await readFile(THEMES_PATH, "utf8"));

const ID = "orbit-config-e2e";
const getFreePort = () => new Promise((done, fail) => {
  const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

const MAIN = `const obsidian = require("obsidian");
const fs = require("fs");
const path = require("path");
module.exports = class extends obsidian.Plugin {
  onload() {
    const storeFile = path.join(this.app.vault.adapter.getBasePath(), ".obsidian", "plugins", "orbit-config-e2e", "settings-store.json");
    window.orbitProof = {
      app: this.app,
      obsidian,
      plugin: this,
      readStore() {
        try { return JSON.parse(fs.readFileSync(storeFile, "utf8")); } catch { return {}; }
      },
      writeStore(data) {
        fs.mkdirSync(path.dirname(storeFile), { recursive: true });
        fs.writeFileSync(storeFile, JSON.stringify(data, null, 2));
      },
    };
  }
  onunload() {
    window.orbitConfigE2E?.dispose?.();
    delete window.orbitConfigE2E;
    delete window.orbitProof;
  }
};`;

const tmpBase = process.env.ORBIT_E2E_TMP ?? tmpdir();
await mkdir(tmpBase, { recursive: true });
const root = await mkdtemp(join(tmpBase, "orbit-config-e2e-"));
const vault = join(root, "vault-config");
const userdata = join(root, "userdata");
const home = join(root, "home");
const pluginDir = `.obsidian/plugins/${ID}`;

const seed = {
  [`${pluginDir}/main.js`]: MAIN,
  [`${pluginDir}/styles.css`]: styles(),
  [`${pluginDir}/manifest.json`]: JSON.stringify({
    id: ID,
    name: "Orbit in Obsidian",
    version: "0.1.0-dev.24",
    minAppVersion: "1.15.0",
    description: "Real Obsidian settings proof",
    author: "Orbit Labs",
  }),
  ".obsidian/community-plugins.json": JSON.stringify([ID]),
  ".obsidian/app.json": JSON.stringify({ settingsPopoutWindow: false }),
  ".obsidian/appearance.json": JSON.stringify({ nativeMenus: false }),
  "Welcome.md": "# Welcome\n",
};

const files = await serve();
let host = null;
let failed = 0;

const bootObsidian = async () => {
  const port = await getFreePort();
  host = new Host({ name: "config-e2e", home, userdata, vault, port, log: join(root, "obsidian.log") }, { log: () => {} });
  await host.launch();
  await host.openVault();
  await host.enablePlugins([ID]);
  const screen = new Screen((method, params) => host.cdp.send(method, params));
  await screen.send("Page.enable");
  await screen.send("Runtime.enable");
  await screen.rest(200);
  return screen;
};

const mountRealConfig = async (screen, options = {}) => {
  return screen.run(async (url, rows, opts) => {
    window.orbitConfigE2E?.dispose?.();
    const { signal } = await import(`${url}/npm/@preact/signals`);
    const { obsidianHost } = await import(`${url}/src/ui/obsidian.ts`);
    const { createObsidianSettingsTab } = await import(`${url}/src/platform/services/settings-tab.ts`);
    const { buildSettingsFromRows, createBrowserStandin, createSampleParts, connectSettingsTab } = await import(`${url}/test/modules/config/harness.ts`);

    const { app, plugin, readStore, writeStore } = window.orbitProof;
    const language = signal(opts.language ?? "zh");
    const errors = [];
    const ac = new AbortController();
    const clock = {
      now: () => Date.now(),
      after(ms, run) {
        const id = window.setTimeout(run, ms);
        return () => window.clearTimeout(id);
      },
    };
    const hostObj = obsidianHost(app, {
      language,
      clock,
      leaving: ac.signal,
      report: error => { errors.push(error instanceof Error ? error.message : String(error)); },
    });

    const selectedIds = [
      "ui.language",
      "layout.text-width-default",
      "config.keep-own-appearance",
      "layout.status-bar-entries",
      "sync.method",
      "git.check-interval",
      "git.branch",
      "git.program",
      "document.excluded-folders",
      "lifecycle.archive-folder",
      "card.cache-limit",
      "comment.show-in-margin",
      "card.paste-as-card",
      "card.fetch-online",
      "card.show-in",
      "card.density",
      "notify.system-banners",
      "notify.mentions",
      "notify.tasks",
      "access.enforce-rules",
      "decision.tie-breaker",
    ];
    const { modules } = buildSettingsFromRows(rows, selectedIds);
    const parts = createSampleParts();
    const persisted = readStore();
    const standin = createBrowserStandin({
      workspace: opts.workspace ?? { kind: "team", name: "Coastal birds", role: "maintainer" },
      form: opts.form ?? "computer",
      carrier: "git",
      modules,
      parts,
      initial: persisted,
      teamSuggested: opts.teamSuggested ?? { "card.density": "compact" },
      onSave: data => writeStore(data),
    });

    const tabCtrl = createObsidianSettingsTab(app, plugin, { name: "Orbit in Obsidian" });
    const stopConnect = connectSettingsTab({
      host: hostObj,
      stay: standin.stay,
      tab: tabCtrl,
    });

    window.orbitConfigE2E = {
      language,
      errors,
      standin,
      tabCtrl,
      word: id => tabCtrl.tab.renderedItems.flatMap(group => group.children ?? []).find(row => row.def.id === id)?.settingEl.querySelector(".orbit-editable-word") ?? null,
      again: () => standin.setModules(modules.map(one => ({ ...one }))),
      addFolders() {
        const { settings } = buildSettingsFromRows(rows, ["document.watched-folders"]);
        standin.setModules(modules.map(one => one.id === "document" ? { ...one, settings: [...settings, ...one.settings] } : one));
      },
      without: id => standin.setModules(modules.map(one => ({ ...one, settings: one.settings.filter(setting => setting.id !== id) }))),
      refuseActs: standin.refuseActs,
      openRoot() {
        app.setting.open();
        app.setting.openTabById(plugin.manifest.id);
      },
      openPage(pathArr) {
        return tabCtrl.open(pathArr);
      },
      closeSettings() {
        app.setting.close();
      },
      dispose() {
        stopConnect();
        tabCtrl.dispose();
        ac.abort();
      },
    };
    return {
      readsAfterAttach: standin.stats.settingReads + standin.stats.explainReads,
      activeCount: tabCtrl.activeCount(),
    };
  }, files.url, RAW_ROWS, options);
};

const wearThemeInObsidian = async (screen, themeName, targetDocExpr = "document") => {
  const vars = themeName === "native-light" || themeName === "native-dark" ? null : THEMES[themeName];
  const isDark = themeName.endsWith("-dark");
  await screen.run((isDarkFlag, themeVars, docExpr) => {
    const doc = docExpr === "other" ? window.other.document : document;
    doc.body.classList.toggle("theme-dark", isDarkFlag);
    doc.body.classList.toggle("theme-light", !isDarkFlag);
    let styleEl = doc.getElementById("orbit-e2e-theme-vars");
    if (!themeVars) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = doc.createElement("style");
      styleEl.id = "orbit-e2e-theme-vars";
      doc.head.append(styleEl);
    }
    const decls = Object.entries(themeVars).map(([k, v]) => `${k}: ${v};`).join("\n");
    styleEl.textContent = `body {\n${decls}\n}`;
  }, isDark, vars, targetDocExpr);
  await screen.rest(80);
};

const saveShot = async (screen, name) => {
  if (!SHOTS_DIR) return;
  await mkdir(SHOTS_DIR, { recursive: true });
  const png = await screen.picture();
  await writeFile(join(SHOTS_DIR, name), png);
};

const check = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`✔ ${name} (${Date.now() - t0} ms)`);
  } catch (error) {
    failed += 1;
    console.log(`✖ ${name}\n    ${String(error?.stack ?? error).split("\n").slice(0, 12).join("\n    ")}`);
  }
};

try {
  for (const [name, text] of Object.entries(seed)) {
    const file = join(vault, name);
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, text);
  }
  await mkdir(home, { recursive: true });
  await prepareProfile(userdata);
  if (SHOTS_DIR) await mkdir(SHOTS_DIR, { recursive: true });

  let screen = await bootObsidian();
  console.log(await screen.run(() => navigator.userAgent.match(/obsidian\/\S+ Chrome\/\S+/)?.[0] ?? navigator.userAgent));

  await check("mounts real SettingsTab with 0 eager reads and renders native page list (team vs solo)", async () => {
    const soloBoot = await mountRealConfig(screen, { workspace: { kind: "solo" }, language: "zh" });
    assert.equal(soloBoot.readsAfterAttach, 0);
    assert.equal(soloBoot.activeCount, 0);
    await screen.run(() => { window.orbitConfigE2E.openRoot(); });
    await screen.rest(200);
    const soloList = await screen.run(() => {
      const names = [...document.querySelectorAll(".vertical-tab-content .setting-item-name")].map(el => el.textContent?.trim());
      return { names, active: window.orbitConfigE2E.tabCtrl.activeCount() };
    });
    assert.ok(soloList.names.includes("通用"), `missing General in solo list: ${soloList.names}`);
    assert.ok(soloList.names.includes("同步与备份"));
    assert.equal(soloList.names.includes("团队"), false, "Team page must stay hidden when solo");
    assert.equal(soloList.names.includes("Agent"), false, "Agents page must stay hidden for noon");
    assert.equal(soloList.active, 0, "Page list alone mounts 0 custom rows");

    await mountRealConfig(screen, { workspace: { kind: "team", name: "Coastal birds", role: "maintainer" }, language: "zh" });
    await screen.run(() => { window.orbitConfigE2E.openRoot(); });
    await screen.rest(200);
    const teamList = await screen.run(() => {
      return [...document.querySelectorAll(".vertical-tab-content .setting-item")].map(el => ({
        name: el.querySelector(".setting-item-name")?.textContent?.trim(),
        desc: el.querySelector(".setting-item-description")?.textContent?.trim(),
        val: el.querySelector(".setting-item-control")?.textContent?.trim(),
      }));
    });
    assert.ok(teamList.some(i => i.name === "团队"), `Team page should appear in team workspace: ${JSON.stringify(teamList)}`);
    await wearThemeInObsidian(screen, "orbit-light");
    await saveShot(screen, "01-obsidian-list-orbit-light-zh-team.png");
  });

  await check("setNoInfo hides duplicate Obsidian info, sentences fill width, keyboard + pointer edit works without key theft, and Escape closes slip first", async () => {
    await screen.run(() => { window.orbitConfigE2E.openPage(["general"]); });
    await screen.rest(250);
    const layout = await screen.run(() => {
      const row = document.querySelector(".vertical-tab-content .setting-item.orbit-settings-row");
      if (!row) return { missing: true };
      const info = row.querySelector(".setting-item-info");
      const ctrl = row.querySelector(".setting-item-control");
      const infoStyle = info ? getComputedStyle(info) : null;
      const rowRect = row.getBoundingClientRect();
      const ctrlRect = ctrl.getBoundingClientRect();
      const texts = [...document.querySelectorAll(".vertical-tab-content .orbit-sentence-pattern")].map(el => el.textContent);
      return {
        missing: false,
        infoHidden: !info || infoStyle.display === "none" || info.getBoundingClientRect().width === 0,
        fullWidth: ctrlRect.width >= rowRect.width * 0.85,
        texts,
      };
    });
    assert.equal(layout.missing, false);
    assert.equal(layout.infoHidden, true, "Obsidian .setting-item-info must be hidden");
    assert.equal(layout.fullWidth, true, "Sentence control must span row width");
    assert.ok(layout.texts.some(t => t.includes("Orbit 的界面使用")), `missing language sentence: ${layout.texts}`);

    await screen.run(() => {
      document.querySelector(".vertical-tab-content .orbit-editable-word").focus();
    });
    await screen.key("Enter");
    await screen.rest(140);
    const slipCheck = await screen.run(() => {
      const layer = document.querySelector(".orbit-layer[data-kind=popover]");
      if (!layer) return { open: false };
      const r = layer.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        open: true,
        aboveModal: Boolean(topEl && layer.contains(topEl)),
        about: layer.querySelector(".orbit-editable-word-about")?.textContent ?? "",
        counts: layer.querySelector(".orbit-editable-word-counts")?.textContent ?? "",
      };
    });
    assert.equal(slipCheck.open, true, "Enter must open EditableWord slip in real Obsidian");
    assert.equal(slipCheck.aboveModal, true, "Popover must paint above Obsidian modal");
    assert.ok(slipCheck.about.includes("语言"));
    assert.ok(slipCheck.counts.includes("所有设备"));

    await saveShot(screen, "02-obsidian-general-slip-orbit-light-zh.png");

    await screen.key("ArrowDown");
    await screen.rest(60);
    await screen.key("Escape");
    await screen.rest(260);
    const afterEsc = await screen.run(() => ({
      slipClosed: document.querySelector(".orbit-layer[data-kind=popover]") === null,
      stillOnGeneral: document.querySelector(".vertical-tab-content .orbit-sentence-pattern") !== null,
      modalStillOpen: document.querySelector(".modal.mod-settings") !== null,
      focusedWord: document.activeElement?.classList.contains("orbit-editable-word") ?? false,
      value: window.orbitConfigE2E.standin.values()["ui.language"] ?? "obsidian",
    }));
    assert.equal(afterEsc.slipClosed, true);
    assert.equal(afterEsc.stillOnGeneral, true, "First Escape must NOT leave the settings subpage");
    assert.equal(afterEsc.modalStillOpen, true, "First Escape must NOT close the settings modal");
    assert.equal(afterEsc.focusedWord, true, "Focus must return to EditableWord after Escape");
    assert.equal(afterEsc.value, "obsidian");

    await screen.key("Enter");
    await screen.rest(120);
    await screen.key("ArrowDown");
    await screen.key("Enter");
    await screen.rest(260);
    const afterChange = await screen.run(() => ({
      value: window.orbitConfigE2E.standin.values()["ui.language"],
      sentence: document.querySelector(".vertical-tab-content .orbit-sentence-pattern")?.textContent ?? "",
      focusedWord: document.activeElement?.classList.contains("orbit-editable-word") ?? false,
    }));
    assert.equal(afterChange.value, "zh-CN");
    assert.ok(afterChange.sentence.includes("简体中文"));
    assert.equal(afterChange.focusedWord, true);

    const widthSpot = await screen.at(".vertical-tab-content .orbit-editable-word", 1);
    await screen.click(widthSpot);
    await screen.rest(120);
    await screen.run(() => {
      const inp = document.querySelector(".orbit-layer .orbit-plain-field-input");
      inp.focus();
      inp.value = "900";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await screen.key("Enter");
    await screen.rest(120);
    await screen.key("Escape");
    await screen.rest(260);
    assert.equal(await screen.run(() => window.orbitConfigE2E.standin.values()["layout.text-width-default"]), 900);
  });

  await check("navigates into Advanced subpage, edits lines, and Obsidian settings search finds an alias", async () => {
    await screen.run(() => { window.orbitConfigE2E.openPage(["sync"]); });
    await screen.rest(250);
    await wearThemeInObsidian(screen, "blue-topaz-dark");
    await saveShot(screen, "03-obsidian-sync-blue-topaz-dark-zh.png");

    await screen.run(() => { window.orbitConfigE2E.openPage(["sync", "sync.advanced"]); });
    await screen.rest(250);
    const advInfo = await screen.run(() => ({
      labels: [...document.querySelectorAll(".vertical-tab-content .orbit-setting-line-label")].map(el => el.textContent),
    }));
    assert.ok(advInfo.labels.includes("同步的分支"), `missing Git lines labels: ${advInfo.labels}`);
    await saveShot(screen, "04-obsidian-sync-advanced-blue-topaz-dark-zh.png");

    const searchFound = await screen.run(async () => {
      const searchInput = document.querySelector(".modal.mod-settings input[type=search]");
      if (!searchInput) return { missingInput: true };
      searchInput.focus();
      searchInput.value = "branch";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(done => setTimeout(done, 300));
      const hits = [...document.querySelectorAll(".modal.mod-settings .setting-item-name, .modal.mod-settings .orbit-setting-line-label")].map(el => el.textContent?.trim());
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise(done => setTimeout(done, 120));
      return { missingInput: false, hits };
    });
    assert.equal(searchFound.missingInput, false);
    assert.ok(searchFound.hits.some(t => t && (t.includes("指定同步分支") || t.includes("同步的分支"))), `search did not match alias: ${JSON.stringify(searchFound)}`);
  });

  await check("checks responsive widths (700, 580, 360 px) across Default, Orbit look, and Blue Topaz in light/dark and zh/en", async () => {
    const matrix = [
      { width: 700, theme: "orbit-light", lang: "en", page: ["writing"] },
      { width: 580, theme: "native-light", lang: "zh", page: ["general"] },
      { width: 580, theme: "native-dark", lang: "en", page: ["writing", "writing.advanced"] },
      { width: 360, theme: "blue-topaz-light", lang: "zh", page: ["sync", "sync.advanced"] },
      { width: 360, theme: "orbit-dark", lang: "en", page: ["general"] },
    ];
    const faults = [];
    for (const item of matrix) {
      await screen.run(lang => { window.orbitConfigE2E.language.value = lang; }, item.lang);
      await wearThemeInObsidian(screen, item.theme);
      await screen.run(p => { window.orbitConfigE2E.openPage(p); }, item.page);
      await screen.rest(200);
      const checkRect = await screen.run(targetW => {
        const contents = [...document.querySelectorAll(".vertical-tab-content")].filter(el => el.getBoundingClientRect().width > 0);
        const content = contents.at(-1) ?? document.querySelector(".vertical-tab-content");
        if (!content) return { missing: true, stackLen: window.orbitProof.app.setting.pageStack?.length ?? -1 };
        content.style.maxWidth = `${targetW}px`;
        content.style.width = `${targetW}px`;
        content.style.boxSizing = "border-box";
        return new Promise(done => requestAnimationFrame(() => setTimeout(() => {
          const overflow = content.scrollWidth > content.clientWidth + 2;
          const rowCount = content.querySelectorAll(".orbit-settings-row").length;
          done({
            missing: false,
            overflow,
            scrollW: content.scrollWidth,
            clientW: content.clientWidth,
            rowCount,
            contentsCount: contents.length,
            stackLen: window.orbitProof.app.setting.pageStack?.length ?? -1,
            activeTabId: window.orbitProof.app.setting.activeTab?.id ?? null,
            errors: [...window.orbitConfigE2E.errors],
          });
        }, 80)));
      }, item.width);
      if (checkRect.missing || checkRect.overflow || checkRect.rowCount === 0) {
        faults.push({ ...item, ...checkRect });
      }
      if (item.width === 360 && item.theme === "orbit-dark") {
        await saveShot(screen, "05-obsidian-360-orbit-dark-en.png");
      }
      if (item.width === 700 && item.theme === "orbit-light") {
        await saveShot(screen, "06-obsidian-700-writing-orbit-light-en.png");
      }
      if (item.width === 580 && item.theme === "native-dark") {
        await saveShot(screen, "07-obsidian-580-default-dark-en.png");
      }
    }
    await screen.run(() => {
      for (const content of document.querySelectorAll(".vertical-tab-content")) {
        content.style.maxWidth = "";
        content.style.width = "";
      }
    });
    assert.deepEqual(faults, []);
  });

  const FIELD = ".orbit-layer[data-kind=popover] .orbit-plain-field :is(input:not([type=range]), textarea)";
  const freshPage = async (page, rowId) => {
    await screen.run(() => {
      window.orbitConfigE2E.standin.reset(["git.branch", "document.excluded-folders", "lifecycle.archive-folder"]);
      window.orbitConfigE2E.closeSettings();
    });
    await screen.run(path => {
      window.orbitConfigE2E.language.value = "zh";
      window.orbitConfigE2E.openPage(path);
    }, page);
    await screen.rest(300);
    if (!rowId) return;
    await screen.run(id => {
      window.orbitConfigE2E.word(id).scrollIntoView({ block: "center" });
      window.orbitConfigE2E.word(id).focus();
    }, rowId);
    await screen.key("Enter");
    await screen.rest(200);
  };
  const clearField = async () => {
    await screen.run(selector => { const field = document.querySelector(selector); field.focus(); field.select(); }, FIELD);
    await screen.key("Backspace");
  };
  const pressIn = async (words, root = ".orbit-layer") => {
    const spot = await screen.run((said, within) => {
      const button = [...document.querySelectorAll(`${within} :is(button, [role=button])`)].find(one => (one.getAttribute("aria-label") ?? "").includes(said) || one.textContent.includes(said));
      if (!button) return null;
      const box = button.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, words, root);
    assert.ok(spot, `no button says ${words}`);
    await screen.click(spot);
    await screen.rest(260);
  };
  const seen = rowId => screen.run((selector, id) => ({
    calls: window.orbitConfigE2E.standin.stats.updateCalls.map(({ id, value }) => [id, value]),
    word: window.orbitConfigE2E.word(id)?.innerText.trim() ?? null,
    field: document.querySelector(selector)?.value ?? null,
    slip: document.querySelector(".orbit-layer[data-kind=popover]") !== null,
    says: document.querySelector(".orbit-layer[data-kind=popover]")?.innerText ?? "",
    onField: document.activeElement !== null && document.activeElement === document.querySelector(selector),
    toast: [...document.querySelectorAll(".orbit-layer[data-kind=message]")].map(one => one.textContent).join(" "),
    errors: [...window.orbitConfigE2E.errors],
  }), FIELD, rowId);

  await check("Escape gives back what was stored, in a line of text and in a number", async () => {
    for (const [page, id, typed] of [[["sync", "sync.advanced"], "git.branch", "half"], [["general"], "layout.text-width-default", "1200"]]) {
      await freshPage(page, id);
      const before = (await seen(id)).word;
      await clearField();
      await screen.type(typed);
      await screen.key("Escape");
      await screen.rest(200);
      await screen.key("Escape");
      await screen.rest(260);
      const after = await seen(id);
      assert.deepEqual({ calls: after.calls, word: after.word, slip: after.slip }, { calls: [], word: before, slip: false }, id);
    }
  });

  await check("Take theirs takes theirs, by pointer and by keyboard, and leaving a conflict saves nothing", async () => {
    const conflict = async () => {
      await freshPage(["sync", "sync.advanced"], "git.branch");
      await screen.type("mine");
      await screen.run(() => { window.orbitConfigE2E.standin.setRemote("git.branch", "theirs", "device"); });
      await screen.rest(150);
    };
    await conflict();
    await saveShot(screen, "10-conflict.png");
    await pressIn("采用对方", ".orbit-layer[data-kind=popover]");
    let after = await seen("git.branch");
    assert.deepEqual([after.calls, after.word], [[], "theirs"]);

    await conflict();
    for (let turn = 0; turn < 8; turn += 1) {
      await screen.key("Tab");
      if (await screen.run(() => document.activeElement?.textContent.includes("采用对方"))) break;
    }
    assert.ok(await screen.run(() => document.activeElement?.textContent.includes("采用对方")), "Tab reaches Take theirs");
    await screen.key("Enter");
    await screen.rest(260);
    after = await seen("git.branch");
    assert.deepEqual([after.calls, after.word], [[], "theirs"]);

    await conflict();
    await screen.run(() => { window.orbitConfigE2E.closeSettings(); });
    await screen.rest(200);
    await screen.run(() => { window.orbitConfigE2E.openPage(["sync", "sync.advanced"]); });
    await screen.rest(300);
    after = await seen("git.branch");
    assert.deepEqual([after.calls, after.word], [[], "theirs"]);
    await screen.run(() => { window.orbitConfigE2E.word("git.branch").focus(); });
    await screen.key("Enter");
    await screen.rest(200);
    after = await seen("git.branch");
    assert.equal(after.field, "mine", "what was typed waits until the person decides");
    await pressIn("采用对方", ".orbit-layer[data-kind=popover]");
    after = await seen("git.branch");
    assert.deepEqual([after.calls, after.word, after.field], [[], "theirs", "theirs"]);
  });

  await check("a list opens where a new entry is written, Remove is never first, and a removal can be undone", async () => {
    const id = "document.excluded-folders";
    await freshPage(["files"], null);
    await screen.run(path => { window.orbitConfigE2E.openPage(path); }, ["files", "files.advanced"]);
    await screen.rest(250);
    await screen.run(row => { window.orbitConfigE2E.word(row).focus(); }, id);
    await screen.key("Enter");
    await screen.rest(200);
    assert.equal((await seen(id)).onField, true, "the first press stands in the new entry");
    await screen.key("Enter");
    await screen.rest(200);
    assert.deepEqual((await seen(id)).calls, []);
    await screen.type("Drafts");
    await screen.key("Enter");
    await screen.rest(200);
    const added = await seen(id);
    assert.equal(added.calls.length, 1);
    assert.ok(added.calls[0][1].includes("Drafts") && added.calls[0][1].includes("Templates"));
    assert.deepEqual([added.field, added.onField], ["", true]);
    await saveShot(screen, "11-list.png");
    await pressIn("移除 Templates", ".orbit-layer[data-kind=popover]");
    const removed = await seen(id);
    assert.equal(removed.calls.at(-1)[1].includes("Templates"), false);
    assert.equal(removed.onField, true, "after a removal the focus is not on the next Remove");
    await pressIn("撤销", ".orbit-layer[data-kind=message]");
    assert.deepEqual((await seen(id)).calls.at(-1)[1], added.calls[0][1]);

    const refuse = says => screen.run(says => { window.orbitConfigE2E.standin.setRefuse(says ? () => Object.assign(new Error("offline"), { says }) : null); }, says);
    const open = async () => { await screen.run(row => { window.orbitConfigE2E.word(row).focus(); }, id); await screen.key("Enter"); await screen.rest(200); };
    await refuse({ zh: "这台设备现在没有网络。", en: "This device is offline." });
    await screen.type("Later");
    await screen.click({ x: 5, y: 5 });
    await screen.rest(300);
    const left = await seen(id);
    assert.equal(left.slip, false);
    assert.match(left.toast, /这台设备现在没有网络。“.+”里输入的“Later”还没有存下/);
    await screen.run(() => { window.orbitConfigE2E.closeSettings(); });
    await screen.rest(200);
    await screen.run(path => { window.orbitConfigE2E.openPage(path); }, ["files", "files.advanced"]);
    await screen.rest(300);
    await open();
    assert.equal((await seen(id)).field, "Later", "an entry that was refused is there when the list opens again");
    await refuse(null);
    await screen.click(await screen.at(FIELD));
    await screen.key("Enter");
    await screen.rest(200);
    const taken = await seen(id);
    assert.deepEqual([taken.calls.at(-1)[1].includes("Later"), taken.field, taken.errors], [true, "", []]);
  });

  await check("a field that cannot be empty says so, saves nothing, and offers the default", async () => {
    const id = "lifecycle.archive-folder";
    await freshPage(["files", "files.advanced"], id);
    const before = (await seen(id)).word;
    await clearField();
    await screen.rest(120);
    const empty = await seen(id);
    assert.match(empty.says, /不能留空/);
    await saveShot(screen, "12-empty.png");
    await screen.key("Tab");
    await screen.rest(150);
    assert.deepEqual((await seen(id)).calls, []);
    await pressIn("恢复默认", ".orbit-layer[data-kind=popover]");
    const after = await seen(id);
    assert.deepEqual([after.calls, after.word, after.errors], [[], before, []]);
  });

  await check("modules that come and go leave the open slip, its words and the focus where they are", async () => {
    await freshPage(["sync", "sync.advanced"], "git.branch");
    await screen.type("half a bran");
    await screen.run(() => { window.orbitConfigE2E.again(); });
    await screen.rest(300);
    let now = await seen("git.branch");
    assert.deepEqual([now.slip, now.field, now.onField, now.calls], [true, "half a bran", true, []]);

    const rows = () => screen.run(() => [...document.querySelectorAll(".vertical-tab-content .orbit-settings-row")].filter(row => row.getBoundingClientRect().height > 0).length);
    const before = await rows();
    await screen.run(() => { window.orbitConfigE2E.without("git.program"); });
    await screen.rest(300);
    now = await seen("git.branch");
    assert.equal(await rows(), before);
    assert.deepEqual([now.slip, now.field, now.onField, now.calls], [true, "half a bran", true, []]);
    await screen.run(() => { window.orbitConfigE2E.without(null); });
    await screen.rest(300);
    assert.equal(await rows(), before);
    await screen.type("ch");
    await screen.key("Enter");
    await screen.rest(260);
    now = await seen("git.branch");
    assert.deepEqual([now.calls, now.word, now.errors], [[["git.branch", "half a branch"]], "half a branch", []]);
  });

  await check("a setting appearing above Archive folder waits for the unfinished path to be settled", async () => {
    const id = "lifecycle.archive-folder", added = "document.watched-folders";
    await freshPage(["files", "files.advanced"], id);
    await clearField();
    await screen.type("half a path");
    const present = () => screen.run(id => Boolean(window.orbitConfigE2E.word(id)), added);
    assert.equal(await present(), false);
    await screen.run(() => window.orbitConfigE2E.addFolders());
    await screen.rest(300);
    const editing = await seen(id);
    assert.deepEqual([editing.field, editing.onField, editing.calls], ["half a path", true, []]);
    assert.equal(await present(), false, "new rows must wait while the archive path is being typed");
    await screen.key("Escape");
    await screen.key("Escape");
    await screen.rest(300);
    const closed = await seen(id);
    assert.deepEqual([closed.slip, closed.calls, await present()], [false, [], true]);
  });

  await check("the line below the heading has no card and no stop, and an act that fails says why", async () => {
    await freshPage(["sync"], null);
    const intro = await screen.run(() => {
      const line = [...document.querySelectorAll(".vertical-tab-content .orbit-setting-intro")].find(one => one.getBoundingClientRect().height > 0), stops = [], cards = [];
      for (let at = line; at && !at.classList.contains("vertical-tab-content"); at = at.parentElement) {
        if (at.tabIndex >= 0) stops.push(at.className);
        const { backgroundColor, borderTopWidth } = getComputedStyle(at);
        if (backgroundColor !== "rgba(0, 0, 0, 0)" || parseFloat(borderTopWidth) > 0) cards.push([at.className, backgroundColor, borderTopWidth]);
      }
      return { stops, cards };
    });
    assert.deepEqual(intro, { stops: [], cards: [] });
    await screen.run(() => { window.orbitConfigE2E.refuseActs({ zh: "这台设备现在没有网络。", en: "This device is offline." }); });
    await pressIn("查看较早的版本", ".vertical-tab-content");
    assert.match((await seen("sync.method")).toast, /这台设备现在没有网络。/);
    await screen.run(() => { window.orbitConfigE2E.refuseActs(null); });
  });

  await check("closing modal and closing popout settings window leave activeCount === 0 and 0 setting listeners", async () => {
    await screen.run(() => { window.orbitConfigE2E.closeSettings(); });
    await screen.rest(200);
    const afterModalClose = await screen.run(() => ({
      active: window.orbitConfigE2E.tabCtrl.activeCount(),
      listeners: window.orbitConfigE2E.standin.stats.activeSettingListeners,
    }));
    assert.deepEqual(afterModalClose, { active: 0, listeners: 0 });

    const known = new Set((await host.targets()).map(t => t.id));
    await screen.run(() => {
      const { app } = window.orbitProof;
      app.vault.setConfig("settingsPopoutWindow", true);
      window.orbitConfigE2E.openPage(["general"]);
    });

    let popout = null;
    for (let turn = 0; turn < 60; turn += 1) {
      const target = (await host.targets()).find(t => t.type === "page" && !known.has(t.id));
      if (target) {
        const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
        popout = new Screen((m, p) => cdp.send(m, p));
        await popout.send("Runtime.enable");
        await popout.send("Page.enable");
        await popout.send("Page.bringToFront");
        await popout.rest(400);
        break;
      }
      await new Promise(done => setTimeout(done, 100));
    }
    assert.ok(popout, "Popout settings window did not open");

    try {
      const spot = await popout.run(() => new Promise(done => {
        const contents = [...document.querySelectorAll(".vertical-tab-content")].filter(el => el.getBoundingClientRect().width > 0);
        const active = contents.at(-1) ?? document;
        const word = active.querySelector(".orbit-editable-word");
        if (!word) return done(null);
        word.scrollIntoView({ block: "center", inline: "nearest" });
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const r = word.getClientRects()[0] ?? word.getBoundingClientRect();
          done({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }));
      }));
      assert.ok(spot && spot.y > 0 && spot.y < 700, `Unexpected popout EditableWord coordinates: ${JSON.stringify(spot)}`);
      await popout.click(spot);
      await popout.rest(200);
      const popoutState = await popout.run(() => {
        const layer = document.querySelector(".orbit-layer[data-kind=popover]");
        return {
          slipInPopoutBody: Boolean(layer && layer.ownerDocument === document && layer.getBoundingClientRect().width > 0),
          about: layer?.querySelector(".orbit-editable-word-about")?.textContent ?? null,
        };
      });
      assert.equal(popoutState.slipInPopoutBody, true, `Popover must stay open inside popout window: ${JSON.stringify(popoutState)}`);
      await saveShot(popout, "08-obsidian-popout-window-slip.png");
      await popout.key("Escape");
      await popout.rest(260);
      assert.equal(await popout.run(() => document.querySelector(".orbit-layer[data-kind=popover]")), null);
    } finally {
      await popout.run(() => { window.close(); }).catch(() => {});
      await screen.rest(400);
      await screen.run(() => { window.orbitProof.app.vault.setConfig("settingsPopoutWindow", false); });
      await screen.rest(200);
    }
    const afterPopoutClose = await screen.run(() => ({
      active: window.orbitConfigE2E.tabCtrl.activeCount(),
      listeners: window.orbitConfigE2E.standin.stats.activeSettingListeners,
      errors: window.orbitConfigE2E.errors,
    }));
    assert.equal(afterPopoutClose.active, 0, "Popout close must drain all row cleanups");
    assert.equal(afterPopoutClose.listeners, 0, "Popout close must leave 0 setting listeners");
    assert.deepEqual(afterPopoutClose.errors, []);
  });

  await check("changed values survive a real Obsidian restart on the same temp vault", async () => {
    const quitReport = await host.quit();
    assert.equal(quitReport.gone, true, `Obsidian did not quit cleanly: ${quitReport.how}`);
    host = null;

    screen = await bootObsidian();
    await mountRealConfig(screen, { workspace: { kind: "team", name: "Coastal birds", role: "maintainer" }, language: "zh" });
    await screen.run(() => { window.orbitConfigE2E.openPage(["general"]); });
    await screen.rest(250);
    const persisted = await screen.run(() => ({
      values: window.orbitConfigE2E.standin.values(),
      sentences: [...document.querySelectorAll(".vertical-tab-content .orbit-sentence-pattern")].map(el => el.textContent),
    }));
    assert.equal(persisted.values["ui.language"], "zh-CN");
    assert.equal(persisted.values["layout.text-width-default"], 900);
    assert.ok(persisted.sentences.some(s => s.includes("简体中文")));
    assert.ok(persisted.sentences.some(s => s.includes("900 像素")));
  });

  console.log(failed ? `${failed} failed` : "all config proofs hold in real Obsidian");
} finally {
  if (host) {
    const report = await host.quit().catch(error => ({ gone: false, how: error.message }));
    if (!report.gone) {
      failed += 1;
      console.log(`Obsidian did not end (${report.how}); its folder stays: ${root}`);
    } else {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  } else {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  files.close();
}
process.exit(failed ? 1 : 0);
