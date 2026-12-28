import assert from "node:assert/strict";
import { moves, strays } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const patterns: readonly Proof[] = [
  {
    name: "empty state names why nothing is shown, runs its exit, stays quiet when locked, and fits 360 px",
    async run({ screen }) {
      await screen.size(360, 640);
      await screen.run(() => {
        Object.assign(window, { clicks: 0 });
        orbit.stand("empty", () => [
          orbit.createElement(orbit.EmptyState, {
            kind: "filtered",
            announce: true,
            reason: ["当前筛选下没有匹配的任务。", "No tasks match these filters."],
            primary: { label: ["清除筛选", "Clear filters"], onPress: () => { (window as unknown as { clicks: number }).clicks += 1; } },
            exits: [{ label: ["包含已完成任务", "Include done tasks"], onPress: () => { (window as unknown as { clicks: number }).clicks += 10; } }],
          }),
          orbit.createElement(orbit.EmptyState, {
            kind: "locked",
            reason: ["外部抓取已停用。", "External fetching is off."],
            primary: { label: ["启用", "Enable"], blocked: ["由维护者锁定", "Locked by maintainer"], onPress: () => { (window as unknown as { clicks: number }).clicks += 100; } },
          }),
        ], "width:100%");
      });
      await screen.rest(40);
      const spill = await screen.run(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      assert.equal(spill, false);
      assert.equal(await screen.run(() => document.querySelector("#empty .orbit-empty-state")!.getAttribute("role")), "status");
      await screen.click(await screen.at("#empty .orbit-button", 0));
      await screen.click(await screen.at("#empty .orbit-button", 1));
      await screen.click(await screen.at("#empty .orbit-button", 2));
      assert.equal(await screen.run(() => (window as unknown as { clicks: number }).clicks), 11);
      await screen.run(() => { orbit.speak("en"); });
      await screen.rest(30);
      assert.equal(await screen.run(() => document.querySelector("#empty .orbit-empty-state-reason")!.textContent), "No tasks match these filters.");
    },
  },
  {
    name: "failed state hides technical details until expanded, copies them cleanly, and retries once while busy",
    async run({ screen }) {
      await screen.run(() => {
        Object.assign(window, { copiedText: "", retries: 0, release: null });
        orbit.stand("fail", () => orbit.createElement(orbit.FailedState, {
          cause: ["无法连接 GitHub，改动已安全留在本地。", "Could not reach GitHub; local edits are safe."],
          retry: {
            label: ["重试", "Retry"],
            onPress: () => {
              (window as unknown as { retries: number }).retries += 1;
              return new Promise<void>(done => { Object.assign(window, { release: done }); });
            },
          },
          details: { code: "NET_OFFLINE", module: "sync", raw: "ENOTFOUND api.github.com" },
          onCopy: text => { Object.assign(window, { copiedText: text }); },
        }), "width:360px");
      });
      await screen.rest(30);
      assert.equal(await screen.run(() => document.querySelector("#fail .orbit-failed-state-raw")), null);
      await screen.click(await screen.at("#fail .orbit-failed-state-toggle"));
      await screen.rest(30);
      assert.match(await screen.run(() => document.querySelector("#fail .orbit-failed-state-raw")!.textContent ?? ""), /NET_OFFLINE[\s\S]*ENOTFOUND/);
      await screen.click(await screen.at("#fail .orbit-failed-state-panel .orbit-unfolding-action"));
      await screen.rest(30);
      assert.match(await screen.run(() => (window as unknown as { copiedText: string }).copiedText), /module: sync/);
      const retryAt = await screen.at("#fail .orbit-failed-state-actions .orbit-button");
      await screen.click(retryAt);
      await screen.click(retryAt);
      assert.equal(await screen.run(() => (window as unknown as { retries: number }).retries), 1);
      await screen.run(() => { (window as unknown as { release(): void }).release(); });
      await screen.rest(30);
    },
  },
  {
    name: "loading state stays invisible within its grace window, reveals skeleton, shows Cancel when slow, and turns into FailedState on deadline",
    async run({ screen }) {
      await screen.run(() => {
        Object.assign(window, { canceled: 0, retried: 0, timedOut: 0 });
        orbit.stand("load", () => orbit.createElement(orbit.LoadingState, {
          kind: "skeleton",
          shape: "rows",
          count: 3,
          delay: 300,
          slowAfter: 550,
          deadline: 850,
          status: ["正在等待服务器…", "Waiting for server…"],
          onCancel: () => { (window as unknown as { canceled: number }).canceled += 1; },
          onRetry: () => { (window as unknown as { retried: number }).retried += 1; },
          onTimeout: () => { (window as unknown as { timedOut: number }).timedOut += 1; },
        }), "width:420px");
      });
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#load .orbit-loading-state-skeleton")), null);
      await screen.rest(310);
      assert.equal(await screen.run(() => document.querySelectorAll("#load .orbit-loading-state-row").length), 3);
      assert.equal(await screen.run(() => document.querySelector("#load .orbit-loading-state-slow")), null);
      await screen.rest(260);
      assert.ok(await screen.run(() => document.querySelector("#load .orbit-loading-state-slow") !== null));
      await screen.click(await screen.at("#load .orbit-loading-state-slow .orbit-button"));
      assert.equal(await screen.run(() => (window as unknown as { canceled: number }).canceled), 1);
      await screen.rest(320);
      assert.ok(await screen.run(() => document.querySelector("#load .orbit-failed-state") !== null));
      assert.equal(await screen.run(() => (window as unknown as { timedOut: number }).timedOut), 1);
      await screen.click(await screen.at("#load .orbit-failed-state .orbit-button"));
      await screen.rest(30);
      assert.equal(await screen.run(() => (window as unknown as { retried: number }).retried), 1);
      assert.equal(await screen.run(() => document.querySelector("#load .orbit-failed-state")), null);
    },
  },
  {
    name: "loading hairline keeps existing content readable, stops animations under reduced motion, and works in a popout window",
    async run({ screen, popout }) {
      assert.deepEqual(await moves(screen, async () => {
        await screen.run(() => {
          orbit.stand("line", () => orbit.createElement(orbit.LoadingState, {
            kind: "line",
            done: 24,
            total: 100,
            delay: 0,
            slowAfter: 60_000,
            deadline: 0,
          }, orbit.createElement("p", { class: "orbit" }, "已有任务列表保持可读")), "width:420px");
        });
        await screen.rest(40);
      }), []);
      assert.equal(await screen.run(() => document.querySelector("#line .orbit-loading-state-content")?.textContent), "已有任务列表保持可读");
      const other = await popout();
      assert.deepEqual(await strays(screen, async () => {
        await screen.run(() => {
          const view = (window as unknown as { other: Window }).other.document;
          orbit.stand("pop", () => orbit.createElement(orbit.EmptyState, {
            reason: ["弹出窗口里的空状态。", "Empty state inside a popout window."],
            primary: { label: ["新建", "Create"], onPress: () => {} },
          }), "padding:16px", view);
        });
        await other.rest(40);
      }), []);
      assert.equal(await other.run(() => document.querySelector("#pop .orbit-empty-state-reason")?.textContent), "弹出窗口里的空状态。");
    },
  },
  {
    name: "rail page adapts between 1100 px rail and 360 px slide-in sub-page with Back, Escape, IME guard, search marks, and Advanced auto-expand",
    async run({ screen }) {
      await screen.size(1100, 800);
      await screen.run(() => {
        const pages = orbit.stock.find(one => one.declaration.id === "rail-page")!.examples[0]!.draw;
        orbit.stand("rail", (ground, life) => pages(ground, life), "width:100%;padding:12px");
      });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-nav") !== null), true);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-page-title")?.textContent), "同步与备份");
      await screen.click(await screen.at("#rail .orbit-rail-page-advanced-head"));
      await screen.rest(40);
      assert.match(await screen.run(() => document.querySelector("#rail .orbit-rail-page-lock-note")?.textContent ?? ""), /维护者林澈/);

      await screen.run(() => document.querySelector<HTMLInputElement>("#rail .orbit-rail-page-search-input")!.focus());
      await screen.type("GitHub");
      await screen.rest(40);
      assert.ok(await screen.run(() => document.querySelectorAll("#rail .orbit-rail-page-mark").length > 0));
      await screen.click(await screen.at("#rail .orbit-rail-page-result-head .orbit-unfolding-action"));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-advanced")?.hasAttribute("data-open")), true);

      await screen.run(() => document.querySelector<HTMLInputElement>("#rail .orbit-rail-page-search-input")!.focus());
      await screen.type("量子");
      await screen.rest(40);
      assert.ok(await screen.run(() => document.querySelector("#rail .orbit-empty-state") !== null));
      await screen.click(await screen.at("#rail .orbit-empty-state .orbit-button"));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-empty-state")), null);

      await screen.size(360, 760, true);
      await screen.rest(80);
      assert.equal(await screen.run(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1), false);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-nav") !== null), true);
      await screen.click(await screen.at("#rail .orbit-rail-page-nav-item", 1));
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-back") !== null), true);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-nav")), null);

      await screen.run(() => document.querySelector<HTMLInputElement>("#rail .orbit-rail-page-search-input")!.focus());
      await screen.compose("ni");
      await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 });
      await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", windowsVirtualKeyCode: 27 });
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-back") !== null), true);
      await screen.compose("");
      await screen.run(() => { const input = document.querySelector<HTMLInputElement>("#rail .orbit-rail-page-search-input")!; input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true })); });
      await screen.key("Escape");
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector("#rail .orbit-rail-page-nav") !== null), true);
    },
  },
  {
    name: "rail page hides team-only pages in personal workspace and remembers last page per place",
    async run({ screen }) {
      await screen.run(() => {
        orbit.stand("solo-rail", () => orbit.createElement(orbit.RailPage, {
          label: ["设置", "Settings"],
          place: "settings-test",
          workspace: "personal",
          pages: [
            { id: "general", title: ["通用", "General"], summary: ["常规设置。", "General settings."], items: [] },
            { id: "sync", title: ["同步", "Sync"], summary: ["同步方式。", "Sync method."], items: [] },
            { id: "team", title: ["团队", "Team"], summary: ["成员。", "Members."], teamOnly: true, items: [] },
          ],
        }), "width:900px");
      });
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelectorAll("#solo-rail .orbit-rail-page-nav-item").length), 2);
      await screen.click(await screen.at("#solo-rail .orbit-rail-page-nav-item", 1));
      await screen.rest(30);
      assert.equal(await screen.run(() => orbit.kept.has("railPage:settings-test")), true);
    },
  },
];
