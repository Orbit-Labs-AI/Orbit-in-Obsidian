import assert from "node:assert/strict";
import { allSettings } from "../../../scripts/settings/all.ts";
import { after, before, describe, test } from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { RawRegisterRow } from "./harness.ts";

const RAW_ROWS = allSettings() as readonly RawRegisterRow[];

describe("config settings pages in Chrome", () => {
  let files: Awaited<ReturnType<typeof serve>>;
  let chrome: Awaited<ReturnType<typeof openChrome>>;

  before(async () => {
    [files, chrome] = await Promise.all([serve(), openChrome()]);
  });

  after(() => {
    chrome?.close();
    files?.close();
  });

  const openBlank = async (): Promise<Screen> => {
    const screen = await chrome.page(`${files.url}/test/ui/gallery/index.html?bare`);
    await screen.size(700, 860);
    for (let turn = 0; turn < 100; turn += 1) {
      if (await screen.run(() => "orbit" in window).catch(() => false)) break;
      await new Promise(done => setTimeout(done, 50));
    }
    await screen.run(async (url: string) => {
      const mod = await import(`${url}/test/modules/config/harness.ts`);
      Object.assign(window, { configHarness: mod });
    }, files.url);
    return screen;
  };

  const waitForText = (screen: Screen, text: string, timeoutMs = 5000) => screen.run((needle: string, limit: number) => new Promise<void>((resolve, reject) => {
    if (document.body.textContent?.includes(needle)) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error(`timed out waiting for ${JSON.stringify(needle)}`));
    }, limit);
    const observer = new MutationObserver(() => {
      if (!document.body.textContent?.includes(needle)) return;
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  }), text, timeoutMs);

  test("renders all setting controls, parts, loading delay, fold, and error isolation", async () => {
    const screen = await openBlank();
    try {
      await screen.run((rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        orbit.wear("orbit-light", "16");
        orbit.speak("zh");
        const { modules } = harness.buildSettingsFromRows(rows, [
          "ui.language",
          "layout.text-width-default",
          "layout.status-bar-entries",
          "config.keep-own-appearance",
          "sync.method",
          "git.check-interval",
          "git.branch",
          "document.excluded-folders",
          "card.paste-as-card",
          "card.fetch-online",
          "card.show-in",
          "notify.system-banners",
          "notify.mentions",
          "notify.tasks",
        ]);
        let finishSlow!: () => void;
        const slow = new Promise<void>(done => { finishSlow = done; });
        const parts = harness.createSampleParts({ slow, broken: true });
        const standin = harness.createBrowserStandin({
          workspace: { kind: "team", name: "Coastal birds", role: "maintainer" },
          form: "computer",
          carrier: "git",
          modules,
          parts,
          initial: {
            "document.excluded-folders": ["Templates"],
          },
        });
        const groups = harness.buildTabGroups({
          host: orbit.host,
          stay: standin.stay,
          modules,
          parts,
        });
        const pages = groups.flatMap((g: any) => g.rows);
        const box = document.createElement("div");
        box.id = "cfg-stage";
        box.style.cssText = "max-width:680px;margin:0 auto;padding:16px;";
        document.body.append(box);
        Object.assign(window, { cfg: { standin, pages, box, finishSlow, stop: null as (() => void) | null } });
        (window as any).cfg.openPage = (id: string) => {
          (window as any).cfg.stop?.();
          const p = pages.find((x: any) => x.id === id);
          if (!p) throw new Error(`missing page ${id}`);
          (window as any).cfg.stop = harness.renderTabPageInto(box, p);
        };
        (window as any).cfg.openPage("general");
      }, RAW_ROWS);

      await screen.rest(60);

      await screen.run(() => {
        document.querySelector<HTMLElement>('[data-row-id="ui.language"] .orbit-setting-select')!.focus();
      });
      await screen.key("Enter");
      await screen.rest(60);
      assert.ok(await screen.run(() => document.querySelector('.orbit-layer[data-kind="menu"]') !== null));
      await screen.key("ArrowDown");
      await screen.key("Escape");
      await screen.rest(240);
      assert.equal(await screen.run(() => document.querySelector('.orbit-layer[data-kind="menu"]')), null);
      assert.equal(await screen.run(() => document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")), "ui.language");

      await screen.key("Enter");
      await screen.rest(60);
      await screen.key("ArrowDown");
      await screen.key("Enter");
      await screen.rest(240);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["ui.language"]), "zh-CN");
      assert.equal(await screen.run(() => document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")), "ui.language");

      await screen.run(() => {
        const num = document.querySelector<HTMLInputElement>('[data-row-id="layout.text-width-default"] .orbit-plain-field-input')!;
        num.focus();
        num.value = "900";
        num.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.key("Enter");
      await screen.rest(80);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["layout.text-width-default"]), 900);

      await screen.run(() => { (window as any).cfg.openPage("notify"); });
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="notify.mentions"] .orbit-switch'));
      await screen.rest(60);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["notify.mentions"]), false);

      await screen.run(() => { (window as any).cfg.openPage("files"); });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector('[data-row-id="files.advanced"]')), null);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('[data-row-id="document.excluded-folders"] .orbit-setting-list-editor-add input')!;
        input.focus();
        input.value = "Attachments";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.key("Enter");
      await screen.rest(80);
      assert.deepEqual(await screen.run(() => (window as any).cfg.standin.values()["document.excluded-folders"]), ["Templates", "Attachments"]);

      await screen.run(() => { (window as any).cfg.openPage("sync"); });
      await waitForText(screen, "正在加载…");
      const syncStateMid = await screen.run(() => ({
        todo: document.querySelector(".orbit-setting-state[data-tone=warn]")?.textContent ?? "",
        item: document.querySelector(".orbit-setting-item")?.textContent ?? "",
        loading: document.body.textContent?.includes("正在加载…") ?? false,
        broken: document.body.textContent?.includes("这一部分暂时无法显示。") ?? false,
        branchMountedBeforeFold: document.querySelector('[data-row-id="git.branch"] input') !== null,
        ready: document.body.textContent?.includes("远程状态已就绪。") ?? false,
      }));
      assert.ok(syncStateMid.todo.includes("同步所有其他文件类型"));
      assert.ok(syncStateMid.item.includes("MacBook Pro"));
      assert.equal(syncStateMid.loading, true);
      assert.equal(syncStateMid.broken, true);
      assert.equal(syncStateMid.branchMountedBeforeFold, false);
      assert.equal(syncStateMid.ready, false);

      await screen.run(() => { (window as any).cfg.finishSlow(); });
      await waitForText(screen, "远程状态已就绪。");
      const syncStateReady = await screen.run(() => ({
        loading: document.body.textContent?.includes("正在加载…") ?? false,
        ready: document.body.textContent?.includes("远程状态已就绪。") ?? false,
      }));
      assert.equal(syncStateReady.loading, false);
      assert.equal(syncStateReady.ready, true);

      await screen.click(await screen.at(".orbit-setting-state[data-tone=warn] button"));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as any).cfg.standin.stats.invokeCalls.length), 1);
      const summary = () => screen.run(() => document.querySelector<HTMLElement>('[data-row-id="sync.advanced"] .orbit-setting-fold-says')!.offsetHeight);
      assert.ok(await summary() > 0);
      await screen.click(await screen.at('[data-row-id="sync.advanced"] .orbit-setting-fold'));
      await screen.rest(60);
      assert.equal(await summary(), 0);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('[data-row-id="git.branch"] .orbit-plain-field-input')!;
        input.focus();
        input.value = "main";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.key("Enter");
      await screen.rest(80);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["git.branch"]), "main");

      await screen.run(() => { (window as any).cfg.stop?.(); });
      assert.equal(await screen.run(() => (window as any).cfg.standin.stats.activeSettingListeners), 0);
      assert.deepEqual(await screen.run(() => (window as any).orbit.errors.filter((e: string) => !e.includes("simulated part failure"))), []);
    } finally {
      await screen.close();
    }
  });

  test("proves all four refutation fixes in live DOM: overrides, draft preservation/lock recovery, phone Git, and restart copy", async () => {
    const screen = await openBlank();
    try {
      await screen.run((rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        orbit.wear("orbit-light", "16");
        orbit.speak("zh");
        const { modules } = harness.buildSettingsFromRows(rows, [
          "ui.language",
          "sync.method",
          "git.branch",
          "git.check-interval",
          "decision.tie-breaker",
        ]);
        const standin = harness.createBrowserStandin({
          workspace: { kind: "team", name: "Coastal birds", role: "member" },
          form: "computer",
          carrier: "git",
          modules,
          initial: {
            "ui.language": { value: "obsidian", from: "person" },
          },
          teamSuggested: {
            "ui.language": "en",
          },
        });
        const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules });
        const pages = groups.flatMap((g: any) => g.rows);
        const box = document.createElement("div");
        box.style.cssText = "max-width:680px;margin:0 auto;padding:16px;";
        document.body.append(box);
        let stop: (() => void) | null = null;
        const openPage = (id: string) => {
          stop?.();
          const p = pages.find((x: any) => x.id === id);
          stop = harness.renderTabPageInto(box, p);
        };
        Object.assign(window, { refTest: { standin, pages, openPage, stop: () => stop?.() } });
        openPage("general");
      }, RAW_ROWS);
      await screen.rest(60);

      const overrideRow = await screen.run(() => ({
        note: document.querySelector('[data-row-id="ui.language"] .orbit-setting-row-note')?.textContent ?? "",
        reset: document.querySelector('[data-row-id="ui.language"] .orbit-setting-row-head button')?.textContent ?? "",
      }));
      assert.ok(overrideRow.note.includes("团队建议：英文"), overrideRow.note);
      assert.ok(overrideRow.reset.includes("恢复为“英文”"), overrideRow.reset);
      await screen.click(await screen.at('[data-row-id="ui.language"] .orbit-setting-row-head button'));
      await screen.rest(120);
      assert.deepEqual(await screen.run(() => (window as any).refTest.standin.stats.updateCalls.at(-1)), {
        id: "ui.language",
        value: null,
        scope: "person",
      });
      assert.equal(await screen.run(() => document.querySelector('[data-row-id="ui.language"] .orbit-setting-row-head button')), null);

      await screen.run(() => {
        const { standin } = (window as any).refTest;
        standin.setRefuse((id: string) => {
          standin.lockOnly(id, "zh-CN", {
            act: "act:lock",
            at: Date.UTC(2026, 11, 3),
            by: { kind: "person", id: "linche", name: "林澈" },
            device: "d2",
          });
          return Object.assign(new Error("setting.locked"), { says: { zh: "维护者刚锁定了这项设置。", en: "A maintainer has just locked this setting." } });
        });
      });
      await screen.click(await screen.at('[data-row-id="ui.language"] .orbit-setting-select'));
      await screen.rest(60);
      await screen.click(await screen.at('.orbit-layer[data-kind="menu"] [role="menuitemcheckbox"]', 0));
      await screen.rest(240);
      const afterRefusal = await screen.run(() => ({
        locked: document.querySelector('[data-row-id="ui.language"] .orbit-setting-select')?.getAttribute("aria-disabled"),
        now: document.querySelector('[data-row-id="ui.language"] .orbit-setting-select-now')?.textContent ?? "",
        note: document.querySelector('[data-row-id="ui.language"] .orbit-setting-row-note')?.textContent ?? "",
        toast: document.querySelector('.orbit-layer[data-kind="message"]')?.textContent ?? "",
      }));
      assert.equal(afterRefusal.locked, "true");
      assert.ok(afterRefusal.now.includes("简体中文"), afterRefusal.now);
      assert.ok(afterRefusal.note.includes("林澈"), afterRefusal.note);
      assert.ok(afterRefusal.toast.includes("维护者刚锁定了这项设置。"), afterRefusal.toast);

      await screen.run(() => { (window as any).refTest.standin.setRefuse(null); });
      await screen.run(() => { (window as any).refTest.openPage("team"); });
      await screen.rest(60);
      const tieLocked = await screen.run(() => ({
        readOnly: document.querySelector<HTMLInputElement>('[data-row-id="decision.tie-breaker"] .orbit-plain-field-input')?.readOnly,
        note: document.querySelector('[data-row-id="decision.tie-breaker"] .orbit-setting-row-note')?.textContent ?? "",
      }));
      assert.equal(tieLocked.readOnly, true);
      assert.ok(tieLocked.note.includes("只能由维护者修改"), tieLocked.note);

      await screen.run(() => { (window as any).refTest.openPage("sync"); });
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="sync.method"] [role="radio"]', 1));
      await screen.rest(80);
      const pendingSync = await screen.run(() => ({
        note: document.querySelector('[data-row-id="sync.method"] .orbit-setting-row-note .orbit-setting-row-said')?.textContent ?? "",
        restartBtn: document.querySelector('[data-row-id="sync.method"] .orbit-setting-row-note button')?.textContent ?? "",
        pageValue: (window as any).refTest.pages.find((p: any) => p.id === "sync").value(),
      }));
      assert.equal(pendingSync.note, "同步重新启动后生效。");
      assert.equal(pendingSync.restartBtn, "立即重新启动");
      assert.equal(pendingSync.pageValue, "Git（重启后生效）");

      await screen.click(await screen.at('[data-row-id="sync.method"] .orbit-setting-row-note button'));
      await screen.rest(120);
      const afterRestart = await screen.run(() => ({
        restarts: (window as any).refTest.standin.stats.restartCalls,
        noteCount: document.querySelectorAll('[data-row-id="sync.method"] .orbit-setting-row-note').length,
        pageValue: (window as any).refTest.pages.find((p: any) => p.id === "sync").value(),
      }));
      assert.deepEqual(afterRestart.restarts, ["sync"]);
      assert.equal(afterRestart.noteCount, 0);
      assert.equal(afterRestart.pageValue, "Git");

      await screen.click(await screen.at('[data-row-id="sync.advanced"] .orbit-setting-fold'));
      await screen.rest(60);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('[data-row-id="git.branch"] .orbit-plain-field-input')!;
        input.focus();
        input.value = "feature/draft-safe";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.run(() => {
        (window as any).refTest.standin.setRemote("git.branch", "release", "device", undefined, {
          act: "a9",
          at: Date.now(),
          by: { kind: "person", id: "marta", name: "Marta" },
          device: "d9",
        });
      });
      await screen.rest(60);
      const draftCheck = await screen.run(() => ({
        inputVal: document.querySelector<HTMLInputElement>('[data-row-id="git.branch"] .orbit-plain-field-input')?.value,
        note: document.querySelector('[data-row-id="git.branch"] .orbit-field-frame-changed-said')?.textContent ?? "",
        actions: [...document.querySelectorAll('[data-row-id="git.branch"] .orbit-field-frame-changed-acts button')].map(one => one.textContent),
      }));
      assert.equal(draftCheck.inputVal, "feature/draft-safe");
      assert.equal(draftCheck.note, "Marta刚改为了： release");
      assert.deepEqual(draftCheck.actions, ["保留我的", "采用对方"]);

      await screen.run(() => {
        (window as any).refTest.standin.lockOnly("git.branch", "main", {
          act: "a10",
          at: Date.UTC(2026, 11, 4),
          by: { kind: "person", id: "linche", name: "林澈" },
          device: "d10",
        });
      });
      await screen.rest(60);
      const lockNote = await screen.run(() => document.querySelector('[data-row-id="git.branch"] .orbit-setting-row-note')?.textContent ?? "");
      assert.ok(lockNote.includes("林澈"), lockNote);

      await screen.run((rows: readonly RawRegisterRow[]) => {
        (window as any).refTest.stop();
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        const { modules } = harness.buildSettingsFromRows(rows, ["sync.method"]);
        const phone = harness.createBrowserStandin({ workspace: { kind: "solo" }, form: "phone", modules });
        const groups = harness.buildTabGroups({ host: orbit.host, stay: phone.stay, modules });
        const box = document.querySelector<HTMLElement>("div")!;
        const syncPage = groups.flatMap((g: any) => g.rows).find((row: { id: string }) => row.id === "sync");
        (window as any).phoneStop = harness.renderTabPageInto(box, syncPage);
      }, RAW_ROWS);
      await screen.rest(60);
      const phoneChoices = await screen.run(() => [...document.querySelectorAll('[data-row-id="sync.method"] [role="radio"]')].map(el => el.textContent ?? ""));
      assert.equal(phoneChoices.length, 2);
      assert.equal(phoneChoices.some(text => text.includes("Git")), false);
      await screen.run(() => { (window as any).phoneStop?.(); });
    } finally {
      await screen.close();
    }
  });

  for (const mod of ["Meta", "Control"]) test(`PDF CSS keeps Enter for new lines and saves with ${mod}+Enter without blur`, async () => {
    const screen = await openBlank();
    try {
      const id = "export.pdf-custom-css";
      await screen.run((rows: readonly RawRegisterRow[], id: string) => {
        const { configHarness, orbit } = window as any;
        orbit.speak("en");
        const { modules } = configHarness.buildSettingsFromRows(rows, [id]);
        const standin = configHarness.createBrowserStandin({ modules });
        const groups = configHarness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules });
        const page = groups.flatMap((g: any) => g.rows).find((row: { id: string }) => row.id === "writing");
        const box = document.createElement("div");
        document.body.append(box);
        const stop = configHarness.renderTabPageInto(box, page);
        Object.assign(window, { cssSetting: { standin, stop } });
      }, RAW_ROWS, id);
      await screen.rest();
      await screen.run((id: string) => document.querySelector<HTMLTextAreaElement>(`[data-row-id="${id}"] textarea`)!.focus(), id);
      const writes = () => screen.run(() => (window as any).cssSetting.standin.stats.updateCalls);
      await screen.type("h1 {");
      await screen.key("Enter");
      await screen.type("  color: teal }");
      assert.deepEqual(await writes(), []);
      await screen.key(`${mod}+Enter`);
      assert.deepEqual(await writes(), [{ id, value: "h1 {\n  color: teal }", scope: "person" }]);
      assert.equal(await screen.run(() => document.activeElement?.tagName), "TEXTAREA");
      await screen.run(() => (window as any).cssSetting.stop());
    } finally {
      await screen.close();
    }
  });

  test("a repair sees a lock that just arrived; an unavailable check leaves no empty introduction", async () => {
    const screen = await openBlank();
    try {
      const result = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const { orbit, configHarness: harness } = window as any;
        orbit.speak("en");
        const { modules } = harness.buildSettingsFromRows(rows, ["card.fetch-online", "split.section-property"]);
        const workspace = { kind: "team", role: "maintainer", name: "Research" };
        const stand = harness.createBrowserStandin({ workspace, modules, teamSuggested: { "card.fetch-online": false } });
        const now = harness.search(), box = document.body.appendChild(document.createElement("div"));
        const stop = harness.drawSearch(orbit.host, {
          stay: stand.stay, now, mod: "⌘", tab: { settle() {} }, env: () => ({ workspace, form: "computer" }),
          modules: () => modules, pages: () => new Map([["writing", ""], ["files", ""]]), commands: () => [],
        })(box);
        const frame = () => new Promise<void>(done => requestAnimationFrame(() => done()));
        now.query.value = "qxyzzqxyzz";
        await frame();
        const hint = box.querySelector<HTMLInputElement>(".orbit-setting-find-input")!.placeholder;
        const none = box.querySelector<HTMLElement>(".orbit-setting-find-results")!.innerText;
        now.query.value = "网页卡片不出来";
        await frame();
        const repair = () => box.querySelector<HTMLButtonElement>(".orbit-setting-cause button")!;
        const ready = repair().getAttribute("aria-disabled");
        stand.lockOnly("card.fetch-online", false, { by: { id: "lin", name: "Lin" }, at: 0 });
        repair().click();
        await frame();
        const disabled = repair().getAttribute("aria-disabled"), reason = box.querySelector<HTMLElement>(".orbit-setting-cause")!.innerText;
        now.query.value = "文件不见了";
        await frame();
        const empty = box.querySelector<HTMLElement>(".orbit-setting-cause")!.innerText;
        stop();
        return { ready, disabled, reason, empty, hint, none, writes: stand.stats.updateCalls.length };
      }, RAW_ROWS);
      assert.deepEqual([result.ready, result.disabled, result.writes], [null, "true", 0]);
      assert.equal(result.hint, "Search settings, or describe the problem");
      assert.equal(result.none.trim(), "No matching settings. Try another word, or describe the problem.");
      assert.match(result.reason, /Lin/);
      assert.match(result.empty, /No cause was found\./);
      assert.doesNotMatch(result.empty, /looked at/);
    } finally {
      await screen.close();
    }
  });

  test("Section 10 DOM cost budgets: at most 1 explain per main setting on open, 0 for folded advanced rows, 1 row redrawn on edit, 0 listeners after close", async t => {
    const screen = await openBlank();
    try {
      const report = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        const ids = [
          "comment.show-in-margin",
          "comment.collapse-margin",
          "card.paste-as-card",
          "card.fetch-online",
          "export.replace-builtin-pdf",
          "export.pdf-custom-css",
        ];
        const { modules } = harness.buildSettingsFromRows(rows, ids);
        const standin = harness.createBrowserStandin({ workspace: { kind: "solo" }, modules });

        const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules });
        const readsBeforeOpen = standin.stats.settingReads + standin.stats.explainReads;

        const box = document.createElement("div");
        document.body.append(box);
        const writing = groups.flatMap((g: any) => g.rows).find((row: { id: string }) => row.id === "writing");
        const stop = harness.renderTabPageInto(box, writing);
        await new Promise(done => requestAnimationFrame(() => setTimeout(done, 40)));
        const explainOnOpen = { ...standin.stats.explainById };
        const advMountedBeforeFold = box.querySelector('[data-row-id="comment.collapse-margin"] .orbit-setting-row') !== null;

        const mutatedRows = new Set<string>();
        const observer = new MutationObserver(records => {
          for (const rec of records) {
            const el = rec.target instanceof Element ? rec.target : rec.target.parentElement;
            const rowId = el?.closest("[data-row-id]")?.getAttribute("data-row-id");
            if (rowId) mutatedRows.add(rowId);
          }
        });
        observer.observe(box, { subtree: true, childList: true, characterData: true, attributes: true });
        await standin.stay.update("card.paste-as-card", false, "person");
        await new Promise(done => requestAnimationFrame(() => setTimeout(done, 40)));
        observer.disconnect();
        const explainAfterEdit = { ...standin.stats.explainById };

        box.querySelector<HTMLButtonElement>('[data-row-id="writing.advanced"] .orbit-setting-fold')!.click();
        await new Promise(done => requestAnimationFrame(() => setTimeout(done, 40)));
        const advMountedAfterFold = box.querySelector('[data-row-id="comment.collapse-margin"] .orbit-setting-row') !== null;

        stop();
        return {
          readsBeforeOpen,
          explainOnOpen,
          explainAfterEdit,
          advMountedBeforeFold,
          advMountedAfterFold,
          mutatedRows: [...mutatedRows],
          listenersAfterClose: standin.stats.activeSettingListeners,
        };
      }, RAW_ROWS);

      assert.equal(report.readsBeforeOpen, 0);
      for (const count of Object.values(report.explainOnOpen) as number[]) {
        assert.ok(count <= 1, `expected <= 1 explain on open, got ${count}`);
      }
      assert.equal(report.advMountedBeforeFold, false, "folded rows must not mount while fold is closed");
      assert.equal(report.advMountedAfterFold, true, "folded rows mount once fold opens");
      assert.equal(report.explainOnOpen["comment.show-in-margin"], 1);
      assert.equal(report.explainOnOpen["card.paste-as-card"], 1);
      assert.equal(report.explainOnOpen["card.fetch-online"], 1);
      assert.equal(report.explainOnOpen["export.replace-builtin-pdf"], 1);
      assert.deepEqual(report.mutatedRows, ["card.paste-as-card"]);
      assert.equal(report.explainAfterEdit["comment.show-in-margin"], 1);
      assert.equal(report.explainAfterEdit["card.fetch-online"], 1);
      assert.equal(report.explainAfterEdit["export.replace-builtin-pdf"], 1);
      assert.equal(report.listenersAfterClose, 0);
    } finally {
      await screen.close();
    }
  });

  for (const touch of [false, true]) test(`settings use ordinary type for instructions and paths, ink for steps and code tools only for CSS (${touch ? "touch" : "mouse"})`, async () => {
    const screen = await openBlank();
    try {
      if (touch) await screen.size(390, 850, true);
      const seen = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const { configHarness: harness, orbit } = window as any;
        const { modules } = harness.buildSettingsFromRows(rows, ["alphaino.instructions", "template.folder", "export.pdf-custom-css", "layout.text-width-default"]);
        const { stay } = harness.createBrowserStandin({ modules, initial: { "layout.text-width-default": 920 } });
        const pages = harness.buildTabGroups({ host: orbit.host, stay, modules }).flatMap((g: any) => g.rows);
        const box = document.createElement("div");
        document.body.append(box);
        const show = (id: string) => harness.renderTabPageInto(box, pages.find((page: any) => page.id === id));
        const field = (id: string, selector: string) => box.querySelector<HTMLElement>(`[data-row-id="${id}"] ${selector}`)!;
        const sameType = (id: string, selector: string) => {
          const name = getComputedStyle(field(id, ".orbit-setting-row-name")), text = getComputedStyle(field(id, selector));
          return name.fontFamily === text.fontFamily && name.fontSize === text.fontSize;
        };
        let stop = show("agents");
        const input = field("alphaino.instructions", "textarea") as HTMLTextAreaElement;
        const instructions = sameType("alphaino.instructions", "textarea");
        const buttons = box.querySelectorAll(".orbit-plain-field-code-bar button").length;
        const enter = input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        stop();
        stop = show("writing");
        const path = sameType("template.folder", "input");
        box.querySelector<HTMLButtonElement>(".orbit-setting-fold")!.click();
        await new Promise(done => requestAnimationFrame(done));
        const codeButtons = box.querySelectorAll(".orbit-plain-field-code-bar button").length;
        stop();
        stop = show("general");
        const ink = getComputedStyle(field("layout.text-width-default", ".orbit-setting-row-name")).color;
        const steps = [...box.querySelectorAll(".orbit-plain-field-step")].map(el => getComputedStyle(el).color === ink);
        stop();
        return { instructions, buttons, enter, path, codeButtons, steps };
      }, RAW_ROWS);
      assert.deepEqual(seen, { instructions: true, buttons: 0, enter: true, path: true, codeButtons: 2, steps: [true, true] });
    } finally {
      await screen.close();
    }
  });

  test("the two folder template paths have visible labels, sharing a line only when both fit", async () => {
    const screen = await openBlank();
    try {
      await screen.run((rows: readonly RawRegisterRow[]) => {
        const { orbit, configHarness: harness } = window as any;
        orbit.speak("en");
        const { modules } = harness.buildSettingsFromRows(rows, ["template.folder", "template.for-folders"]);
        const { stay } = harness.createBrowserStandin({ modules });
        const groups = harness.buildTabGroups({ host: orbit.host, stay, modules });
        const writing = groups.flatMap((g: any) => g.rows).find((row: { id: string }) => row.id === "writing");
        const box = document.body.appendChild(document.createElement("div"));
        harness.renderTabPageInto(box, writing);
        box.querySelector<HTMLButtonElement>(".orbit-setting-fold")!.click();
      }, RAW_ROWS);
      for (const width of [1100, 390]) {
        await screen.size(width, 844, width === 390);
        await screen.rest();
        const labels = await screen.run(() => [...document.querySelectorAll<HTMLElement>('[data-row-id="template.for-folders"] .orbit-field-frame-head')]
          .filter(el => el.offsetWidth > 0).map(el => ({ label: el.innerText, y: el.getBoundingClientRect().top })));
        assert.deepEqual(labels.map(item => item.label), ["Folder", "Template"]);
        assert.equal(labels[0]!.y === labels[1]!.y, width === 1100);
      }
    } finally { await screen.close(); }
  });

  test("holds geometry, contrast, hit targets, long paths, and narrow layout at 700, 580, and 360 px across themes, languages, and solo/team", async () => {
    const screen = await openBlank();
    const THEMES = ["orbit-light", "orbit-dark", "default-light", "default-dark", "blue-topaz-light", "blue-topaz-dark"];
    const WIDTHS = [700, 580, 360] as const;
    try {
      for (const width of WIDTHS) {
        const touch = width === 360;
        await screen.size(width, 900, touch);
        const wrong = await screen.run(async (rows: readonly RawRegisterRow[], themes: readonly string[], w: number, isTouch: boolean) => {
          const harness = (window as any).configHarness;
          const orbit = (window as any).orbit;
          const { modules } = harness.buildSettingsFromRows(rows, [
            "ui.language",
            "layout.text-width-default",
            "config.keep-own-appearance",
            "layout.status-bar-entries",
            "sync.method",
            "git.program",
            "git.branch",
            "document.excluded-folders",
            "card.paste-as-card",
            "card.show-in",
            "notify.mentions",
          ]);
          const issues: string[] = [];
          let box = document.querySelector<HTMLElement>("#geo-stage");
          if (!box) {
            box = document.createElement("div");
            box.id = "geo-stage";
            document.body.append(box);
          }
          box.style.cssText = `width:${w}px;padding:12px;box-sizing:border-box;`;
          for (const wsKind of ["solo", "team"] as const) {
            const standin = harness.createBrowserStandin({
              workspace: wsKind === "team" ? { kind: "team", name: "Coastal birds", role: "maintainer" } : { kind: "solo" },
              form: isTouch ? "phone" : "computer",
              carrier: "git",
              modules,
              parts: harness.createSampleParts(),
              initial: {
                "git.program": "/opt/homebrew/Cellar/git/2.48.0/libexec/git-core/git-upload-pack",
                "document.excluded-folders": ["产品与研发/Orbit in Obsidian/设计稿与会议记录/2026-Q4-超长路径测试", "Attachments"],
              },
            });
            for (const language of ["zh", "en"] as const) {
              orbit.speak(language);
              const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules, parts: harness.createSampleParts(), language });
              const pages = groups.flatMap((g: any) => g.rows);
              for (const theme of themes) {
                orbit.wear(theme, "16");
                for (const page of pages) {
                  const stop = harness.renderTabPageInto(box, page);
                  const checkCard = page.id === "writing" && w === 700 && language === "en";
                  if (checkCard) {
                    const fold = box.querySelector<HTMLButtonElement>('[data-row-id="writing.advanced"] .orbit-setting-fold')!;
                    if (fold.getAttribute("aria-expanded") !== "true") fold.click();
                  }
                  await new Promise(done => requestAnimationFrame(() => setTimeout(done, 16)));
                  if (checkCard) {
                    const value = box.querySelector<HTMLElement>('[data-row-id="card.show-in"] .orbit-setting-select-now')!;
                    if (value.textContent !== "Live Preview and Reading view" || !value.offsetWidth || value.scrollWidth > value.clientWidth) {
                      issues.push(`${wsKind} ${theme}: card.show-in "${value.textContent}" uses ${value.scrollWidth} of ${value.clientWidth}px`);
                    }
                  }
                  if (document.documentElement.scrollWidth > w + 1) {
                    issues.push(`${w} ${wsKind} ${language} ${theme} ${page.id}: horizontal overflow ${document.documentElement.scrollWidth}>${w}`);
                  }
                  const edge = box.getBoundingClientRect();
                  const pageBg = getComputedStyle(document.body).getPropertyValue("--background-primary");
                  const found = orbit.faults(box, { edge: { left: edge.left - 14, right: edge.right + 14 }, page: pageBg, few: true });
                  for (const item of found.wrong) issues.push(`${w} ${wsKind} ${language} ${theme} ${page.id}: ${item}`);
                  stop();
                }
              }
            }
          }
          return issues.slice(0, 20);
        }, RAW_ROWS, THEMES, width, touch);
        assert.deepEqual(wrong, []);
      }
    } finally {
      await screen.close();
    }
  });

  test("maintainers lock and unlock allowed settings in place; non-maintainers, device settings, and disallowed values get no lock control", { tags: ["config.team-policy"] }, async () => {
    const screen = await openBlank();
    try {
      const result = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        orbit.wear("orbit-light", "16");
        orbit.speak("en");
        const chosen = rows
          .filter(row => ["notify.system-banners", "notify.mentions", "notify.tasks", "notify.comments"].includes(row.id))
          .map(row => row.id === "notify.mentions"
            ? { ...row, locks: [true, false] }
            : row.id === "notify.tasks"
              ? { ...row, locks: [false] }
              : row.id === "notify.comments"
                ? { ...row, locks: [] }
                : row);
        const { modules } = harness.buildSettingsFromRows(chosen);

        const wait = () => new Promise<void>(done => requestAnimationFrame(() => setTimeout(done, 40)));
        const headBtn = (root: Element, id: string, label: string) =>
          [...root.querySelectorAll<HTMLButtonElement>(`[data-row-id="${id}"] .orbit-setting-row-head .orbit-unfolding-action`)].find(b => b.textContent?.includes(label)) ?? null;
        const teamBtn = (root: Element, id: string) => headBtn(root, id, "Lock for team") ?? headBtn(root, id, "Set for the team");
        const lockFor = async (id: string) => {
          const direct = headBtn(box, id, "Lock for team");
          if (direct) { direct.click(); await wait(); return; }
          headBtn(box, id, "Set for the team")!.click();
          await wait();
          document.querySelector<HTMLElement>(`[data-line="${id}.lock"]`)!.click();
          await wait();
        };
        const noteUnlockBtn = (root: Element, id: string) =>
          root.querySelector<HTMLButtonElement>(`[data-row-id="${id}"] .orbit-setting-row-note .orbit-unfolding-action`);

        const box = document.createElement("div");
        document.body.append(box);
        const maintainer = harness.createBrowserStandin({
          workspace: { kind: "team", name: "Coastal birds", role: "maintainer" },
          modules,
        });
        const mPage = harness.buildTabGroups({ host: orbit.host, stay: maintainer.stay, modules, language: "en" })
          .flatMap((g: any) => g.rows).find((r: { id: string }) => r.id === "notify");
        const stopM = harness.renderTabPageInto(box, mPage);
        await wait();

        const before = {
          deviceBtn: Boolean(teamBtn(box, "notify.system-banners")),
          mentionsBtn: teamBtn(box, "notify.mentions")?.textContent?.trim() ?? null,
          tasksWhenTrue: Boolean(teamBtn(box, "notify.tasks")),
          commentsEmptyLocks: Boolean(teamBtn(box, "notify.comments")),
        };

        await lockFor("notify.mentions");
        const afterLock = {
          calls: [...maintainer.stats.updateCalls],
          headLockGone: !teamBtn(box, "notify.mentions"),
          unlockLabel: noteUnlockBtn(box, "notify.mentions")?.textContent?.trim() ?? "",
          switchDisabled: box.querySelector('[data-row-id="notify.mentions"] [role="switch"]')?.getAttribute("aria-disabled"),
          note: box.querySelector('[data-row-id="notify.mentions"] .orbit-setting-row-note .orbit-setting-row-said')?.textContent?.trim() ?? "",
        };

        box.querySelector<HTMLButtonElement>('[data-row-id="notify.mentions"] [role="switch"]')!.click();
        await wait();
        const afterEditWhileLocked = {
          lastCall: maintainer.stats.updateCalls.at(-1),
          stillUnlockable: Boolean(noteUnlockBtn(box, "notify.mentions")),
          note: box.querySelector('[data-row-id="notify.mentions"] .orbit-setting-row-note .orbit-setting-row-said')?.textContent?.trim() ?? "",
        };

        noteUnlockBtn(box, "notify.mentions")!.click();
        await wait();
        const afterUnlock = {
          lastCall: maintainer.stats.updateCalls.at(-1),
          headLockBack: Boolean(headBtn(box, "notify.mentions", "Lock for team")),
          note: box.querySelector('[data-row-id="notify.mentions"] .orbit-setting-row-note .orbit-setting-row-said')?.textContent?.trim() ?? "",
          noteAct: noteUnlockBtn(box, "notify.mentions")?.textContent?.trim() ?? "",
        };

        box.querySelector<HTMLButtonElement>('[data-row-id="notify.tasks"] [role="switch"]')!.click();
        await wait();
        const tasksWhenFalse = Boolean(teamBtn(box, "notify.tasks"));
        await lockFor("notify.tasks");
        const tasksLockedCall = maintainer.stats.updateCalls.at(-1);
        stopM();

        const memberBox = document.createElement("div");
        document.body.append(memberBox);
        const member = harness.createBrowserStandin({
          workspace: { kind: "team", name: "Coastal birds", role: "member" },
          modules,
          initial: { "notify.mentions": { value: false, from: "team" } },
          locked: {
            "notify.mentions": {
              act: "act:l1",
              at: new Date(2026, 11, 29, 10, 0, 0).getTime(),
              by: { kind: "person", id: "linche", name: "Lin" },
              device: "d1",
            },
          },
        });
        const memPage = harness.buildTabGroups({ host: orbit.host, stay: member.stay, modules, language: "en" })
          .flatMap((g: any) => g.rows).find((r: { id: string }) => r.id === "notify");
        const stopMem = harness.renderTabPageInto(memberBox, memPage);
        await wait();
        const memberState = {
          anyLockBtn: [...memberBox.querySelectorAll('.orbit-setting-row-head .orbit-unfolding-action')].filter(b => b.textContent?.includes("Lock") || b.textContent?.includes("Set for the team")).length,
          anyUnlockBtn: memberBox.querySelectorAll('.orbit-setting-row-note .orbit-unfolding-action').length,
          mentionsDisabled: memberBox.querySelector('[data-row-id="notify.mentions"] [role="switch"]')?.getAttribute("aria-disabled"),
          mentionsChecked: memberBox.querySelector('[data-row-id="notify.mentions"] [role="switch"]')?.getAttribute("aria-checked"),
          mentionsNote: memberBox.querySelector('[data-row-id="notify.mentions"] .orbit-setting-row-note')?.textContent?.trim() ?? "",
        };
        stopMem();
        box.remove();
        memberBox.remove();

        return { before, afterLock, afterEditWhileLocked, afterUnlock, tasksWhenFalse, tasksLockedCall, memberState };
      }, RAW_ROWS);

      assert.equal(result.before.deviceBtn, false);
      assert.equal(result.before.mentionsBtn, "Set for the team");
      assert.equal(result.before.tasksWhenTrue, false);
      assert.equal(result.before.commentsEmptyLocks, false);

      assert.deepEqual(result.afterLock.calls, [{ id: "notify.mentions", value: true, scope: "team", lock: true }]);
      assert.equal(result.afterLock.headLockGone, true);
      assert.equal(result.afterLock.unlockLabel, "Unlock");
      assert.equal(result.afterLock.switchDisabled, null);
      assert.equal(result.afterLock.note, "Maintainer 林澈 locked this for the team to “On”");

      assert.deepEqual(result.afterEditWhileLocked.lastCall, { id: "notify.mentions", value: false, scope: "team", lock: true });
      assert.equal(result.afterEditWhileLocked.stillUnlockable, true);
      assert.equal(result.afterEditWhileLocked.note, "Maintainer 林澈 locked this for the team to “Off”");

      assert.deepEqual(result.afterUnlock.lastCall, { id: "notify.mentions", value: false, scope: "team", lock: false });
      assert.equal(result.afterUnlock.headLockBack, true);
      assert.equal(result.afterUnlock.note, "Set for the team to “Off”");
      assert.equal(result.afterUnlock.noteAct, "Withdraw team suggestion");

      assert.equal(result.tasksWhenFalse, true);
      assert.deepEqual(result.tasksLockedCall, { id: "notify.tasks", value: false, scope: "team", lock: true });

      assert.equal(result.memberState.anyLockBtn, 0);
      assert.equal(result.memberState.anyUnlockBtn, 0);
      assert.equal(result.memberState.mentionsDisabled, "true");
      assert.equal(result.memberState.mentionsChecked, "false");
      assert.match(result.memberState.mentionsNote, /Lin set this for the whole team on 29 Dec; ask them to change it/);
    } finally {
      await screen.close();
    }
  });

  test("a maintainer sets guard.deletion-limit for the team beside the name; a member gets no team act", { tags: ["config.team-policy", "guard.mass-deletion"] }, async () => {
    const screen = await openBlank();
    try {
      const result = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        orbit.wear("orbit-light", "16");
        orbit.speak("en");
        const id = "guard.deletion-limit";
        const { modules } = harness.buildSettingsFromRows(rows.filter(row => row.id === id));
        const wait = () => new Promise<void>(done => requestAnimationFrame(() => setTimeout(done, 40)));
        const texts = (all: NodeListOf<Element>) => [...all].map(one => one.textContent?.trim() ?? "");
        const headActs = (root: Element) => texts(root.querySelectorAll(".orbit-setting-row-head button"));
        const noteActs = (root: Element) => texts(root.querySelectorAll(".orbit-setting-row-note .orbit-unfolding-action"));
        const said = (root: Element) => root.querySelector(".orbit-setting-row-note .orbit-setting-row-said")?.textContent?.trim() ?? "";
        const teamBtn = (root: Element) => [...root.querySelectorAll<HTMLButtonElement>(".orbit-setting-row-head button")].find(one => one.textContent?.includes("Set for the team")) ?? null;
        const line = (name: string) => document.querySelector<HTMLElement>(`[data-line="${id}.${name}"]`);
        const open = async (standin: any) => {
          const box = document.createElement("div");
          document.body.append(box);
          const page = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules, language: "en" })
            .flatMap((g: any) => g.rows).find((r: { id: string }) => r.id === "sync");
          const stop = harness.renderTabPageInto(box, page);
          await wait();
          return { box, stop };
        };
        const team = { kind: "team", name: "Coastal birds" } as const;

        const maintainer = harness.createBrowserStandin({ workspace: { ...team, role: "maintainer" }, modules });
        const mine = await open(maintainer);
        const before = { said: said(mine.box), notes: noteActs(mine.box), head: headActs(mine.box) };
        teamBtn(mine.box)!.click();
        await wait();
        const offered = { suggest: line("suggest")?.textContent?.trim() ?? null, lock: line("lock")?.textContent?.trim() ?? null };
        line("suggest")!.click();
        await wait();
        const afterSuggest = { call: maintainer.stats.updateCalls.at(-1), said: said(mine.box), notes: noteActs(mine.box), head: headActs(mine.box) };
        mine.box.querySelector<HTMLButtonElement>(".orbit-setting-row-note .orbit-unfolding-action")!.click();
        await wait();
        const afterWithdraw = { call: maintainer.stats.updateCalls.at(-1), said: said(mine.box), head: headActs(mine.box) };
        mine.stop();
        mine.box.remove();

        const withTeam = harness.createBrowserStandin({
          workspace: { ...team, role: "maintainer" }, modules,
          initial: { [id]: { value: 50, from: "person" } }, teamSuggested: { [id]: 20 },
        });
        const both = await open(withTeam);
        const suggested = { said: said(both.box), notes: noteActs(both.box) };
        teamBtn(both.box)!.click();
        await wait();
        line("suggest")!.click();
        await wait();
        const replaced = { call: withTeam.stats.updateCalls.at(-1), said: said(both.box) };
        both.box.querySelector<HTMLButtonElement>(".orbit-setting-row-note .orbit-unfolding-action")!.click();
        await wait();
        const withdrawn = { call: withTeam.stats.updateCalls.at(-1), said: said(both.box), value: both.box.querySelector<HTMLInputElement>(".orbit-plain-field-input")?.value ?? "" };
        both.stop();
        both.box.remove();

        const member = harness.createBrowserStandin({
          workspace: { ...team, role: "member" }, modules,
          initial: { [id]: { value: 50, from: "person" } }, teamSuggested: { [id]: 20 },
        });
        const theirs = await open(member);
        const memberState = { said: said(theirs.box), notes: noteActs(theirs.box), head: headActs(theirs.box) };
        theirs.stop();
        theirs.box.remove();

        return { before, offered, afterSuggest, afterWithdraw, suggested, replaced, withdrawn, memberState };
      }, RAW_ROWS);

      assert.equal(result.before.said, "");
      assert.deepEqual(result.before.notes, []);
      assert.deepEqual(result.before.head, ["Set for the team"]);
      assert.deepEqual(result.offered, { suggest: "Suggest for team", lock: "Lock for team" });

      assert.deepEqual(result.afterSuggest.call, { id: "guard.deletion-limit", value: 100, scope: "team" });
      assert.match(result.afterSuggest.said, /^Set for the team to /);
      assert.deepEqual(result.afterSuggest.notes, ["Withdraw team suggestion"]);
      assert.deepEqual(result.afterSuggest.head, ["Lock for team"]);

      assert.deepEqual(result.afterWithdraw.call, { id: "guard.deletion-limit", value: null, scope: "team" });
      assert.equal(result.afterWithdraw.said, "");
      assert.deepEqual(result.afterWithdraw.head, ["Set for the team"]);

      assert.match(result.suggested.said, /^The team suggests: /);
      assert.deepEqual(result.suggested.notes, ["Withdraw team suggestion"]);
      assert.deepEqual(result.replaced.call, { id: "guard.deletion-limit", value: 50, scope: "team" });
      assert.match(result.replaced.said, /^Set for the team to /);
      assert.deepEqual(result.withdrawn.call, { id: "guard.deletion-limit", value: null, scope: "team" });
      assert.equal(result.withdrawn.said, "");
      assert.equal(result.withdrawn.value, "50");

      assert.match(result.memberState.said, /^The team suggests: /);
      assert.deepEqual(result.memberState.notes, []);
      assert.equal(result.memberState.head.some(text => text.includes("Lock") || text.includes("Set for the team")), false);
    } finally {
      await screen.close();
    }
  });
});
