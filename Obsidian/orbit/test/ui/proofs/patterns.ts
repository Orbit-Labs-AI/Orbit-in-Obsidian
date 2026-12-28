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
          delay: 120,
          slowAfter: 240,
          deadline: 420,
          status: ["正在等待服务器…", "Waiting for server…"],
          onCancel: () => { (window as unknown as { canceled: number }).canceled += 1; },
          onRetry: () => { (window as unknown as { retried: number }).retried += 1; },
          onTimeout: () => { (window as unknown as { timedOut: number }).timedOut += 1; },
        }), "width:420px");
      });
      await screen.rest(30);
      assert.equal(await screen.run(() => document.querySelector("#load .orbit-loading-state-skeleton")), null);
      await screen.rest(130);
      assert.equal(await screen.run(() => document.querySelectorAll("#load .orbit-loading-state-row").length), 3);
      assert.equal(await screen.run(() => document.querySelector("#load .orbit-loading-state-slow")), null);
      await screen.rest(130);
      assert.ok(await screen.run(() => document.querySelector("#load .orbit-loading-state-slow") !== null));
      await screen.click(await screen.at("#load .orbit-loading-state-slow .orbit-button"));
      assert.equal(await screen.run(() => (window as unknown as { canceled: number }).canceled), 1);
      await screen.rest(220);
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
];
