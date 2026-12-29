import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { assertLocalBudget } from "../../kit/timing.ts";
import { openChrome } from "../../ui/kit/chrome.ts";
import type { Screen } from "../../ui/kit/screen.ts";
import { serve } from "../../ui/kit/serve.ts";
import type { RawRegisterRow } from "./harness.ts";

const registerPath = path.resolve(import.meta.dirname, "../../../scripts/settings/register.jsonl");
const RAW_ROWS: readonly RawRegisterRow[] = fs.readFileSync(registerPath, "utf8")
  .trim().split(/\r?\n/).map(line => JSON.parse(line) as RawRegisterRow);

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

  test("renders all 3 group shapes, all 5 setting types, parts, loading delay, and error isolation", async () => {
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
        const pages = groups[0].rows;
        const box = document.createElement("div");
        box.id = "cfg-stage";
        box.style.cssText = "max-width:680px;margin:0 auto;padding:16px;";
        document.body.append(box);
        Object.assign(window, { cfg: { standin, pages, box, finishSlow, stop: null as (() => void) | null } });
        (window as any).cfg.openPage = (id: string) => {
          (window as any).cfg.stop?.();
          const p = pages.find((x: any) => x.id === id);
          if (!p) throw new Error(`missing page ${id}`);
          (window as any).cfg.stop = harness.renderTabPageInto(box, p, (sub: any) => {
            (window as any).cfg.stop?.();
            (window as any).cfg.stop = harness.renderTabPageInto(box, sub);
          });
        };
        (window as any).cfg.openPage("general");
      }, RAW_ROWS);

      await screen.rest(60);

      await screen.run(() => {
        document.querySelector<HTMLElement>('[data-row-id="ui.language"] .orbit-editable-word')!.focus();
      });
      await screen.key("Enter");
      await screen.rest(60);
      assert.ok(await screen.run(() => document.querySelector(".orbit-layer .orbit-editable-word-about")?.textContent?.includes("语言")));
      await screen.key("ArrowDown");
      await screen.key("Escape");
      await screen.rest(240);
      assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=popover]")), null);
      assert.equal(await screen.run(() => document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")), "ui.language");

      await screen.key("Enter");
      await screen.rest(60);
      await screen.key("ArrowDown");
      await screen.key("Enter");
      await screen.rest(240);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["ui.language"]), "zh-CN");
      assert.equal(await screen.run(() => document.activeElement?.closest("[data-row-id]")?.getAttribute("data-row-id")), "ui.language");

      await screen.click(await screen.at('[data-row-id="layout.text-width-default"] .orbit-editable-word'));
      await screen.rest(60);
      await screen.run(() => {
        const num = document.querySelector<HTMLInputElement>('.orbit-layer .orbit-plain-field-input')!;
        num.focus();
        num.value = "900";
        num.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.key("Enter");
      await screen.rest(80);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["layout.text-width-default"]), 900);
      await screen.key("Escape");
      await screen.rest(200);

      await screen.run(() => { (window as any).cfg.openPage("notify"); });
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="notify.mentions"] .orbit-checkbox'));
      await screen.rest(60);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["notify.mentions"]), false);

      await screen.run(() => { (window as any).cfg.openPage("files"); });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector('[data-page-id="files.advanced"]')), null);
      await screen.click(await screen.at('[data-row-id="document.excluded-folders"] .orbit-editable-word'));
      await screen.rest(60);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('.orbit-layer .orbit-setting-list-editor-add input')!;
        input.focus();
        input.value = "Attachments";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.click(await screen.at('.orbit-layer .orbit-setting-list-editor-add button'));
      await screen.rest(80);
      assert.deepEqual(await screen.run(() => (window as any).cfg.standin.values()["document.excluded-folders"]), ["Templates", "Attachments"]);
      await screen.key("Escape");
      await screen.rest(200);

      await screen.run(() => { (window as any).cfg.openPage("sync"); });
      await waitForText(screen, "正在加载…");
      const syncStateMid = await screen.run(() => ({
        todo: document.querySelector(".orbit-setting-todo")?.textContent ?? "",
        item: document.querySelector(".orbit-setting-item")?.textContent ?? "",
        loading: document.body.textContent?.includes("正在加载…") ?? false,
        broken: document.body.textContent?.includes("这一部分暂时无法显示。") ?? false,
        ready: document.body.textContent?.includes("远程状态已就绪。") ?? false,
      }));
      assert.ok(syncStateMid.todo.includes("同步所有其他文件类型"));
      assert.ok(syncStateMid.item.includes("MacBook Pro"));
      assert.equal(syncStateMid.loading, true);
      assert.equal(syncStateMid.broken, true);
      assert.equal(syncStateMid.ready, false);

      await screen.run(() => { (window as any).cfg.finishSlow(); });
      await waitForText(screen, "远程状态已就绪。");
      const syncStateReady = await screen.run(() => ({
        loading: document.body.textContent?.includes("正在加载…") ?? false,
        ready: document.body.textContent?.includes("远程状态已就绪。") ?? false,
      }));
      assert.equal(syncStateReady.loading, false);
      assert.equal(syncStateReady.ready, true);

      await screen.click(await screen.at(".orbit-setting-todo button"));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as any).cfg.standin.stats.invokeCalls.length), 1);

      await screen.click(await screen.at('[data-page-id="sync.advanced"]'));
      await screen.rest(60);
      assert.ok(await screen.run(() => document.querySelector('[data-row-id="git.branch"] .orbit-setting-line-label')?.textContent?.includes("同步的分支")));
      await screen.click(await screen.at('[data-row-id="git.branch"] .orbit-editable-word'));
      await screen.rest(60);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('.orbit-layer input[type="text"]')!;
        input.focus();
        input.value = "main";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await screen.key("Enter");
      await screen.rest(80);
      assert.equal(await screen.run(() => (window as any).cfg.standin.values()["git.branch"]), "main");
      await screen.key("Escape");
      await screen.rest(200);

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
        const pages = groups[0].rows;
        const box = document.createElement("div");
        box.style.cssText = "max-width:680px;margin:0 auto;padding:16px;";
        document.body.append(box);
        let stop: (() => void) | null = null;
        const openPage = (id: string) => {
          stop?.();
          const p = pages.find((x: any) => x.id === id);
          stop = harness.renderTabPageInto(box, p, (sub: any) => {
            stop?.();
            stop = harness.renderTabPageInto(box, sub);
          });
        };
        Object.assign(window, { refTest: { standin, pages, openPage, stop: () => stop?.() } });
        openPage("general");
      }, RAW_ROWS);
      await screen.rest(60);

      await screen.click(await screen.at('[data-row-id="ui.language"] .orbit-editable-word'));
      await screen.rest(60);
      const overrideSlip = await screen.run(() => ({
        note: document.querySelector(".orbit-layer .orbit-editable-word-note")?.textContent,
        reset: document.querySelector(".orbit-layer .orbit-editable-word-foot button")?.textContent,
      }));
      assert.equal(overrideSlip.note, "团队建议：英文");
      assert.equal(overrideSlip.reset, "移除我的选择");
      await screen.click(await screen.at(".orbit-layer .orbit-editable-word-foot button"));
      await screen.rest(240);
      assert.deepEqual(await screen.run(() => (window as any).refTest.standin.stats.updateCalls.at(-1)), {
        id: "ui.language",
        value: null,
        scope: "person",
      });

      await screen.click(await screen.at('[data-row-id="ui.language"] .orbit-editable-word'));
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector(".orbit-layer .orbit-editable-word-foot button")), null);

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
      await screen.click(await screen.at(".orbit-layer [role=radio]", 0));
      await screen.rest(260);
      const afterRefusal = await screen.run(() => ({
        state: document.querySelector('[data-row-id="ui.language"] .orbit-editable-word')?.getAttribute("data-state"),
        word: document.querySelector('[data-row-id="ui.language"] .orbit-editable-word')?.textContent,
        toast: document.querySelector('.orbit-layer[data-kind="message"]')?.textContent ?? "",
      }));
      assert.equal(afterRefusal.state, "locked");
      assert.ok(afterRefusal.word?.includes("简体中文"));
      assert.ok(afterRefusal.toast.includes("维护者刚锁定了这项设置。"));

      await screen.run(() => { (window as any).refTest.standin.setRefuse(null); });
      await screen.run(() => { (window as any).refTest.openPage("team"); });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector('[data-row-id="decision.tie-breaker"] .orbit-editable-word')?.getAttribute("data-state")), "locked");

      await screen.run(() => { (window as any).refTest.openPage("sync"); });
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="sync.method"] .orbit-editable-word'));
      await screen.rest(60);
      await screen.click(await screen.at(".orbit-layer [role=radio]", 1));
      await screen.rest(80);
      const pendingSync = await screen.run(() => ({
        slipStillOpen: document.querySelector('.orbit-layer[data-kind="popover"]') !== null,
        note: document.querySelector(".orbit-layer .orbit-editable-word-note")?.textContent ?? "",
        restartBtn: document.querySelector(".orbit-layer .orbit-editable-word-notice button")?.textContent ?? "",
        sentence: document.querySelector('[data-row-id="sync.method"] .orbit-sentence-pattern')?.textContent ?? "",
        pageValue: (window as any).refTest.pages.find((p: any) => p.id === "sync").value(),
      }));
      assert.equal(pendingSync.slipStillOpen, true);
      assert.equal(pendingSync.note, "同步重新启动后生效。");
      assert.equal(pendingSync.restartBtn, "立即重新启动");
      assert.ok(pendingSync.sentence.includes("当前为 Obsidian Sync，重新启动后"));
      assert.equal(pendingSync.pageValue, "Git（重启后生效）");

      await screen.click(await screen.at(".orbit-layer .orbit-editable-word-notice button"));
      await screen.rest(240);
      const afterRestart = await screen.run(() => ({
        restarts: (window as any).refTest.standin.stats.restartCalls,
        sentence: document.querySelector('[data-row-id="sync.method"] .orbit-sentence-pattern')?.textContent ?? "",
        pageValue: (window as any).refTest.pages.find((p: any) => p.id === "sync").value(),
      }));
      assert.deepEqual(afterRestart.restarts, ["sync"]);
      assert.ok(!afterRestart.sentence.includes("重新启动后"));
      assert.equal(afterRestart.pageValue, "Git");

      await screen.click(await screen.at('[data-page-id="sync.advanced"]'));
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="git.branch"] .orbit-editable-word'));
      await screen.rest(60);
      await screen.run(() => {
        const input = document.querySelector<HTMLInputElement>('.orbit-layer input[type="text"]')!;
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
        inputVal: document.querySelector<HTMLInputElement>('.orbit-layer input[type="text"]')?.value,
        note: document.querySelector(".orbit-layer .orbit-field-frame-changed-said")?.textContent ?? "",
        actions: [...document.querySelectorAll(".orbit-layer .orbit-field-frame-changed-acts button")].map(one => one.textContent),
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
      const lockDraft = await screen.run(() => document.querySelector(".orbit-layer .orbit-editable-word-reason")?.textContent ?? "");
      assert.ok(lockDraft.includes("feature/draft-safe"));
      await screen.key("Escape");
      await screen.rest(200);

      await screen.run((rows: readonly RawRegisterRow[]) => {
        (window as any).refTest.stop();
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        const { modules } = harness.buildSettingsFromRows(rows, ["sync.method"]);
        const phone = harness.createBrowserStandin({ workspace: { kind: "solo" }, form: "phone", modules });
        const groups = harness.buildTabGroups({ host: orbit.host, stay: phone.stay, modules });
        const box = document.querySelector<HTMLElement>("div")!;
        (window as any).phoneStop = harness.renderTabPageInto(box, groups[0].rows.find((row: { id: string }) => row.id === "sync"));
      }, RAW_ROWS);
      await screen.rest(60);
      await screen.click(await screen.at('[data-row-id="sync.method"] .orbit-editable-word'));
      await screen.rest(60);
      const phoneChoices = await screen.run(() => [...document.querySelectorAll(".orbit-layer [role=radio]")].map(el => el.textContent ?? ""));
      assert.equal(phoneChoices.length, 2);
      assert.equal(phoneChoices.some(text => text.includes("Git")), false);
      await screen.key("Escape");
      await screen.rest(180);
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
        const page = groups[0].rows.find((row: { id: string }) => row.id === "writing");
        const box = document.createElement("div");
        document.body.append(box);
        const stop = configHarness.renderTabPageInto(box, page);
        Object.assign(window, { cssSetting: { standin, stop } });
      }, RAW_ROWS, id);
      await waitForText(screen, "use no CSS of your own");
      await screen.click(await screen.at(`[data-row-id="${id}"] .orbit-editable-word`));
      await screen.rest();
      await screen.run(() => document.querySelector<HTMLTextAreaElement>(".orbit-layer textarea")!.focus());
      const writes = () => screen.run(() => (window as any).cssSetting.standin.stats.updateCalls);
      await screen.type("h1 {");
      await screen.key("Enter");
      await screen.type("  color: teal }");
      assert.deepEqual(await writes(), []);
      await screen.key(`${mod}+Enter`);
      assert.deepEqual(await writes(), [{ id, value: "h1 {\n  color: teal }", scope: "person" }]);
      await waitForText(screen, "add the CSS you wrote");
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
        return { ready, disabled, reason, empty, writes: stand.stats.updateCalls.length };
      }, RAW_ROWS);
      assert.deepEqual([result.ready, result.disabled, result.writes], [null, "true", 0]);
      assert.match(result.reason, /Lin/);
      assert.match(result.empty, /No cause was found\./);
      assert.doesNotMatch(result.empty, /looked at/);
    } finally {
      await screen.close();
    }
  });

  test("Section 10 DOM cost budgets: at most 1 explain per setting on open, 1 sentence redrawn on edit, 0 listeners after close", async t => {
    const screen = await openBlank();
    try {
      const report = await screen.run(async (rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        const ids = ["comment.show-in-margin", "card.paste-as-card", "card.fetch-online", "export.replace-builtin-pdf"];
        const { modules } = harness.buildSettingsFromRows(rows, ids);
        const standin = harness.createBrowserStandin({ workspace: { kind: "solo" }, modules });

        const t0 = performance.now();
        const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules });
        const defMs = performance.now() - t0;
        const readsBeforeOpen = standin.stats.settingReads + standin.stats.explainReads;

        const box = document.createElement("div");
        document.body.append(box);
        const stop = harness.renderTabPageInto(box, groups[0].rows.find((row: { id: string }) => row.id === "writing"));
        await new Promise(done => requestAnimationFrame(() => setTimeout(done, 40)));
        const explainOnOpen = { ...standin.stats.explainById };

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

        stop();
        return {
          defMs,
          readsBeforeOpen,
          explainOnOpen,
          explainAfterEdit,
          mutatedRows: [...mutatedRows],
          listenersAfterClose: standin.stats.activeSettingListeners,
        };
      }, RAW_ROWS);

      assert.equal(report.readsBeforeOpen, 0);
      assertLocalBudget(t, report.defMs, 20, "settings definitions");
      for (const count of Object.values(report.explainOnOpen) as number[]) {
        assert.ok(count <= 1, `expected <= 1 explain on open, got ${count}`);
      }
      assert.deepEqual(report.mutatedRows, ["card.paste-as-card"]);
      assert.equal(report.explainAfterEdit["comment.show-in-margin"], 1);
      assert.equal(report.explainAfterEdit["card.fetch-online"], 1);
      assert.equal(report.explainAfterEdit["export.replace-builtin-pdf"], 1);
      assert.equal(report.listenersAfterClose, 0);
    } finally {
      await screen.close();
    }
  });

  test("holds geometry, contrast, hit targets, long paths, and narrow slips at 360, 580, and 700 px across themes, languages, and solo/team", async () => {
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
              const pages = groups[0].rows;
              for (const theme of themes) {
                orbit.wear(theme, "16");
                for (const page of pages) {
                  const stop = harness.renderTabPageInto(box, page);
                  await new Promise(done => requestAnimationFrame(() => setTimeout(done, 16)));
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

      await screen.size(360, 800, true);
      await screen.run((rows: readonly RawRegisterRow[]) => {
        const harness = (window as any).configHarness;
        const orbit = (window as any).orbit;
        orbit.wear("blue-topaz-dark", "16");
        orbit.speak("zh");
        const { modules } = harness.buildSettingsFromRows(rows, [
          "layout.text-width-default",
          "git.program",
          "document.excluded-folders",
        ]);
        const standin = harness.createBrowserStandin({
          workspace: { kind: "solo" },
          form: "computer",
          carrier: "git",
          modules,
          initial: {
            "git.program": "/opt/homebrew/Cellar/git/2.48.0/libexec/git-core/git",
            "document.excluded-folders": ["产品与研发/Orbit in Obsidian/设计稿与会议记录"],
          },
        });
        const groups = harness.buildTabGroups({ host: orbit.host, stay: standin.stay, modules });
        const box = document.querySelector<HTMLElement>("#geo-stage")!;
        box.style.cssText = "width:360px;padding:12px;box-sizing:border-box;";
        const allRows = groups[0].rows.flatMap((p: any) => p.groups.flatMap((g: any) => g.rows.flatMap((r: any) => "groups" in r ? r.groups.flatMap((sg: any) => sg.rows) : [r])));
        const flatPage = { id: "narrow-check", name: "Narrow check", desc: "", value: () => "", warns: () => false, shown: () => true, groups: [{ id: "all", rows: allRows.filter((r: any) => ["layout.text-width-default", "git.program", "document.excluded-folders"].includes(r.id)) }] };
        (window as any).narrowStop = harness.renderTabPageInto(box, flatPage);
      }, RAW_ROWS);
      await screen.rest(60);

      const tap = async (at: { x: number; y: number }) => {
        await screen.touch("touchStart", at);
        await screen.touch("touchEnd");
        await screen.rest(320);
      };
      for (const id of ["layout.text-width-default", "git.program", "document.excluded-folders"]) {
        const spot = await screen.run((rowId: string) => {
          const el = document.querySelector(`[data-row-id="${rowId}"] .orbit-editable-word`)!;
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          const rect = el.getClientRects()[0] ?? el.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }, id);
        await tap(spot);
        const box = await screen.run((rowId: string) => {
          const layer = document.querySelector<HTMLElement>('.orbit-layer[data-kind="popover"]');
          if (!layer) return { missing: true, rowId, errors: (window as any).orbit.errors };
          const rect = layer.getBoundingClientRect();
          return { missing: false, rowId, left: rect.left, right: rect.right, scrollW: layer.scrollWidth, clientW: layer.clientWidth };
        }, id);
        assert.equal(box.missing, false, `no popover opened for ${JSON.stringify(box)}`);
        assert.ok((box.left ?? 0) >= -1 && (box.right ?? 999) <= 361, `slip for ${id} out of 360px viewport: ${JSON.stringify(box)}`);
        assert.ok((box.scrollW ?? 999) <= (box.clientW ?? 0) + 2, `slip for ${id} overflows internally: ${JSON.stringify(box)}`);
        await screen.key("Escape");
        await screen.rest(320);
      }
      await screen.run(() => { (window as any).narrowStop?.(); });
    } finally {
      await screen.close();
    }
  });
});
