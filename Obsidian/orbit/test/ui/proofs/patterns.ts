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
  {
    name: "composer uses base Draft, @ menu never chooses on Space or starts before Send, confirms remote agent, and swaps Send to Stop while streaming",
    async run({ screen }) {
      await screen.run(() => {
        const streaming = orbit.state(false), sent: unknown[] = [], stopped = { n: 0 };
        Object.assign(window, { comp: { streaming, sent, stopped } });
        const draw = () => orbit.createElement(orbit.Composer, {
          label: ["回复", "Reply"],
          draftKey: "thread:T-102",
          streaming: streaming.value,
          mentions: [
            { id: "a1", name: "AlphainO", kind: "agent" },
            { id: "a2", name: "YiningAgent", kind: "agent", behalf: "沈以宁", remote: true },
            { id: "p1", name: "沈以宁", kind: "person" },
          ],
          onSend: payload => { sent.push(payload); },
          onStop: () => { stopped.n += 1; },
        });
        orbit.stand("comp", draw, "width:540px;padding:12px");
      });
      await screen.rest(40);
      await screen.run(() => document.querySelector<HTMLTextAreaElement>("#comp .orbit-composer-input")!.focus());
      await screen.type("@Yining");
      await screen.rest(50);
      assert.equal(await screen.run(() => document.querySelectorAll(".orbit-composer-mention-item").length), 1);
      await screen.key(" ");
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector(".orbit-composer-mention-list")), null);
      assert.equal(await screen.run(() => (window as unknown as { comp: { sent: unknown[] } }).comp.sent.length), 0);
      assert.equal(await screen.run(() => document.querySelector<HTMLTextAreaElement>("#comp .orbit-composer-input")!.value), "@Yining ");

      await screen.run(() => {
        const input = document.querySelector<HTMLTextAreaElement>("#comp .orbit-composer-input")!;
        input.value = "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
      await screen.type("@Yining");
      await screen.rest(50);
      await screen.key("Enter");
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { comp: { sent: unknown[] } }).comp.sent.length), 0);
      assert.equal(await screen.run(() => document.querySelector<HTMLTextAreaElement>("#comp .orbit-composer-input")!.value), "@YiningAgent ");
      await screen.type("请核对数据");
      await screen.rest(460);
      assert.equal(await screen.run(() => orbit.kept.has("draft:thread:T-102")), true);

      await screen.key("Meta+Enter");
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#comp .orbit-composer-confirm") !== null), true);
      assert.equal(await screen.run(() => (window as unknown as { comp: { sent: unknown[] } }).comp.sent.length), 0);
      await screen.click(await screen.at("#comp .orbit-composer-confirm .orbit-button", 0));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { comp: { sent: unknown[] } }).comp.sent.length), 1);
      assert.equal(await screen.run(() => orbit.kept.has("draft:thread:T-102")), false);

      await screen.run(() => { (window as unknown as { comp: { streaming: { value: boolean } } }).comp.streaming.value = true; });
      await screen.rest(40);
      await screen.click(await screen.at("#comp .orbit-composer-commit .orbit-button"));
      assert.equal(await screen.run(() => (window as unknown as { comp: { stopped: { n: number } } }).comp.stopped.n), 1);
    },
  },
  {
    name: "thread distinguishes people and agents, windows 45 entries, keeps scrolled reading steady while streaming, and unfolds agent steps",
    async run({ screen }) {
      await screen.run(() => {
        const list = orbit.state(Array.from({ length: 45 }, (_, i) => ({
          id: `e-${i + 1}`,
          author: i === 44 ? { name: "AlphainO", kind: "agent" as const, model: "Opus" } : { name: "沈以宁", kind: "person" as const },
          at: "2026-12-28T16:20:00+08:00",
          streaming: i === 44,
          steps: i === 44 ? { summary: ["读取了 3 篇笔记 · 2.1 s", "Read 3 notes · 2.1 s"] as const, items: [{ title: ["读取规范", "Read guide"] as const, detail: "环志记录规范.md" }] } : undefined,
          body: `条目 ${i + 1}：核对鸻鹬类环志样本。`,
        })));
        Object.assign(window, { thr: list });
        orbit.stand("thr", () => orbit.createElement("div", { class: "orbit", style: { display: "flex", height: "420px" } },
          orbit.createElement(orbit.Thread, {
            label: ["长讨论", "Long thread"],
            entries: list.value,
            footer: orbit.createElement(orbit.Composer, { label: ["回复", "Reply"], streaming: true, onSend: () => {} }),
          })), "width:540px");
      });
      await screen.rest(80);
      const rendered = await screen.run(() => document.querySelectorAll("#thr [data-entry]").length);
      assert.ok(rendered > 0 && rendered < 30, `rendered ${rendered}`);

      await screen.run(() => {
        const stream = document.querySelector<HTMLElement>("#thr .orbit-thread-stream")!;
        stream.scrollTop = 120;
        stream.dispatchEvent(new Event("scroll"));
      });
      await screen.rest(60);
      const beforeTop = await screen.run(() => document.querySelector<HTMLElement>("#thr .orbit-thread-stream")!.scrollTop);
      await screen.run(() => {
        const sig = (window as unknown as { thr: { value: { id: string; body: string }[] } }).thr;
        sig.value = sig.value.map((item, idx) => idx === 44 ? { ...item, body: item.body + "\n\n补充一行流式输出：大滨鹬 146.7 g。" } : item);
      });
      await screen.rest(60);
      const afterTop = await screen.run(() => document.querySelector<HTMLElement>("#thr .orbit-thread-stream")!.scrollTop);
      assert.ok(Math.abs(afterTop - beforeTop) <= 2, `scroll jumped from ${beforeTop} to ${afterTop}`);
      assert.equal(await screen.run(() => document.querySelector("#thr .orbit-thread-latest-wrap .orbit-button") !== null), true);

      await screen.click(await screen.at("#thr .orbit-thread-latest-wrap .orbit-button"));
      await screen.rest(80);
      assert.equal(await screen.run(() => document.querySelector("#thr .orbit-thread-latest-wrap")), null);
      assert.equal(await screen.run(() => document.querySelector("#thr .orbit-thread-entry[data-author='agent']") !== null), true);
      await screen.click(await screen.at("#thr .orbit-thread-steps-head"));
      await screen.rest(40);
      assert.match(await screen.run(() => document.querySelector("#thr .orbit-thread-steps-list")?.textContent ?? ""), /环志记录规范/);
    },
  },
];
