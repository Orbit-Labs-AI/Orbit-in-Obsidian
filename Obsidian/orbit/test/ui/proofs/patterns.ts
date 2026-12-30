import assert from "node:assert/strict";
import { moves, strays } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

/** What was drawn before keeps the height that the list reckons with, whichever row happens to be the first one in the page. */
const late = (look: "talk" | "exchange"): readonly Proof[] => [
  {
    name: `${look}: a thread whose words are drawn a moment after their place comes to rest while fifteen entries arrive in a row`,
    async run({ screen }) {
      await screen.run(look => {
        const stats = { draws: 0 }, list = orbit.state<readonly { readonly id: string; readonly body: { readonly key: string; draw(el: HTMLElement, life: { own(end: () => void): void }): void } }[]>([]);
        const make = (i: number) => ({
          id: `l${i}`, author: { name: "我", kind: "me" as const },
          body: { key: String(i), draw(el: HTMLElement, life: { own(end: () => void): void }) {
            stats.draws += 1;
            if (stats.draws > 800) list.value = [];
            const id = requestAnimationFrame(() => { el.textContent = `第 ${i} 条。` + "核对鸻鹬类物种页的翅长与体重标注。".repeat(4 + i % 5); });
            life.own(() => { cancelAnimationFrame(id); el.replaceChildren(); });
          } },
        });
        list.value = Array.from({ length: 5 }, (_, i) => make(i));
        Object.assign(window, { thrLate: { list, make, stats } });
        const composer = { mount(el: HTMLElement) { el.append(el.ownerDocument.createElement("textarea")); } };
        orbit.stand("thr-late", () => orbit.h(orbit.Thread, { label: ["迟一步的对话", "Late chat"], look, entries: list.value, composer }), "width:320px;height:420px;overflow:auto");
      }, look);
      await screen.rest(120);
      const { draws, last } = await screen.run(async () => {
        const { list, make, stats } = (window as unknown as { thrLate: { list: { value: unknown[] }; make(i: number): unknown; stats: { draws: number } } }).thrLate, before = stats.draws;
        for (let i = 5; i < 20; i += 1) { list.value = [...list.value, make(i)]; await Promise.resolve(); }
        await new Promise(done => setTimeout(done, 400));
        return { draws: stats.draws - before, last: document.querySelector("#thr-late [data-entry='l19']")?.textContent?.includes("第 19 条") ?? false };
      });
      assert.ok(draws <= 60, `fifteen new entries were drawn ${draws} times`);
      assert.equal(last, true, "the newest one is in sight");
    },
  },
  {
    name: `${look}: a thread on a page, whose words come some frames after their place, stands still once they are there`,
    async run({ screen }) {
      const { early, idle, drawn, last } = await screen.run(async look => {
        const stats = { draws: 0 }, list = orbit.state<readonly { readonly id: string; readonly body: { readonly key: string; draw(el: HTMLElement, life: { readonly ended: boolean }): Promise<void> } }[]>([]), frames = async (count: number) => { for (let i = 0; i < count; i += 1) await new Promise(done => requestAnimationFrame(done)); };
        const make = (i: number) => ({
          id: `f${i}`, author: { name: "我", kind: "me" as const },
          body: { key: String(i), async draw(el: HTMLElement, life: { readonly ended: boolean }) {
            stats.draws += 1;
            if (stats.draws > 800) list.value = [];
            await frames(4);
            if (!life.ended) el.textContent = `第 ${i} 条。` + "核对鸻鹬类物种页的翅长与体重标注。".repeat(4 + i % 5);
          } },
        });
        list.value = Array.from({ length: 30 }, (_, i) => make(i));
        const composer = { mount(el: HTMLElement) { el.append(el.ownerDocument.createElement("textarea")); } };
        orbit.stand("thr-frames", () => orbit.h(orbit.Page, { title: ["慢几帧的对话", "Slow chat"] }, orbit.h(orbit.Thread, { label: ["慢几帧的对话", "Slow chat"], look, entries: list.value, composer })), "width:320px;height:520px;display:grid");
        await frames(40);
        for (let i = 30; i < 45; i += 1) { list.value = [...list.value, make(i)]; await frames(2); }
        await frames(30);
        const early = stats.draws;
        await frames(60);
        return { early, idle: stats.draws - early, drawn: document.querySelectorAll("#thr-frames [data-entry]").length, last: document.querySelector("#thr-frames [data-entry='f44']")?.textContent?.includes("第 44 条") ?? false };
      }, look);
      assert.deepEqual([idle, last], [0, true], `${early} draws, then ${idle} more while nothing happened`);
      assert.ok(early <= 140 && drawn <= 30, `${early} draws for 45 entries, ${drawn} in the page`);
    },
  },
];

export const patterns: readonly Proof[] = [
  { name: "the only action on a switched-off page lines up with its explanation at reading width", async run({ screen }) {
    const layout = await screen.run(() => {
      orbit.stand("off", () => orbit.h(orbit.EmptyState, {
        kind: "off", reason: ["需要 Git 同步", "Git sync required"],
        detail: ["建立团队空间之前，请先设置 Git 同步。", "Set up Git sync before you create a team workspace."],
        primary: { label: ["设置 Git 同步", "Set up Git sync"], onPress: () => {} },
      }), "width:960px");
      const reason = document.querySelector("#off .orbit-empty-state-reason")!;
      const button = document.querySelector("#off button")!;
      const detail = document.querySelector("#off .orbit-empty-state-detail")!;
      return { width: reason.parentElement!.clientWidth, wrap: getComputedStyle(detail).textWrapStyle,
        offset: button.getBoundingClientRect().left - reason.getBoundingClientRect().left, tone: button.getAttribute("data-tone") };
    });
    assert.equal(layout.offset, 0);
    assert.equal(layout.tone, "main");
    assert.equal(layout.wrap, "pretty");
    assert.ok(layout.width > 500 && layout.width <= 720, `reading width: ${layout.width}`);
  } },
  {
    name: "empty state names why nothing is shown, runs its exit, stays quiet when locked, and fits 360 px",
    async run({ screen }) {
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
        ], "width:360px");
      });
      await screen.rest(40);
      const spill = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#empty")!;
        return box.scrollWidth > box.clientWidth + 1;
      });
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
      await screen.run(() => {
        orbit.clear();
        orbit.stand("fail-deny", () => orbit.createElement(orbit.FailedState, {
          cause: ["读不到", "No"],
          detailsOpen: true,
          details: { raw: "x" },
          onCopy: () => Promise.reject(new Error("denied")),
        }), "width:360px");
      });
      await screen.rest(30);
      await screen.click(await screen.at("#fail-deny .orbit-failed-state-copy button"));
      await screen.rest(50);
      assert.match(await screen.run(() => document.querySelector("#fail-deny .orbit-failed-state-copy")?.textContent ?? ""), /复制失败/);
      assert.equal(await screen.run(() => (document.querySelector("#fail-deny .orbit-failed-state-copy")?.textContent ?? "").includes("已复制")), false);
    },
  },
  {
    name: "loading state stays invisible within its grace window, reveals skeleton, shows Cancel when slow, and turns into FailedState on deadline",
    async run({ screen }) {
      const stages = await screen.run(async () => {
        Object.assign(window, { canceled: 0, retried: 0, timedOut: 0 });
        orbit.stand("load", () => orbit.createElement(orbit.LoadingState, {
          kind: "skeleton",
          shape: "rows",
          count: 3,
          delay: 120,
          slowAfter: 360,
          deadline: 0,
          status: ["正在等待服务器…", "Waiting for server…"],
          onCancel: () => { (window as unknown as { canceled: number }).canceled += 1; },
        }), "width:420px");
        const box = document.querySelector("#load")!;
        const graceSkeleton = box.querySelector(".orbit-loading-state-skeleton") !== null;
        const graceStage = box.querySelector(".orbit-loading-state")?.getAttribute("data-stage") ?? null;
        let activeRows = 0;
        let slowDuringActive = false;
        let sawSlow = false;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error(`stages stalled: activeRows=${activeRows} sawSlow=${sawSlow}`)), 5000);
          const inspect = () => {
            const stage = box.querySelector(".orbit-loading-state")?.getAttribute("data-stage");
            if (stage === "active" && activeRows === 0) {
              activeRows = box.querySelectorAll(".orbit-loading-state-row").length;
              slowDuringActive = box.querySelector(".orbit-loading-state-slow") !== null;
            }
            if (stage === "slow" && box.querySelector(".orbit-loading-state-slow .orbit-button")) {
              sawSlow = true;
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(inspect);
          obs.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-stage"] });
          inspect();
        });
        return { graceStage, graceSkeleton, activeRows, slowDuringActive, sawSlow };
      });
      assert.deepEqual(stages, { graceStage: "grace", graceSkeleton: false, activeRows: 3, slowDuringActive: false, sawSlow: true });
      await screen.click(await screen.at("#load .orbit-loading-state-slow .orbit-button"));
      assert.equal(await screen.run(() => (window as unknown as { canceled: number }).canceled), 1);

      await screen.run(async () => {
        orbit.clear();
        orbit.stand("load-to", () => orbit.createElement(orbit.LoadingState, {
          kind: "skeleton",
          shape: "rows",
          count: 3,
          delay: 0,
          slowAfter: 80,
          deadline: 200,
          status: ["正在等待服务器…", "Waiting for server…"],
          onRetry: () => { (window as unknown as { retried: number }).retried += 1; },
          onTimeout: () => { (window as unknown as { timedOut: number }).timedOut += 1; },
        }), "width:420px");
        const box = document.querySelector("#load-to")!;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error("timed-out did not arrive")), 5000);
          const check = () => {
            if (box.querySelector(".orbit-failed-state .orbit-button")) {
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(check);
          obs.observe(box, { subtree: true, childList: true, attributes: true });
          check();
        });
      });
      assert.equal(await screen.run(() => (window as unknown as { timedOut: number }).timedOut), 1);
      await screen.click(await screen.at("#load-to .orbit-failed-state .orbit-button"));
      await screen.run(async () => {
        const box = document.querySelector("#load-to")!;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error("failed state did not clear on Retry")), 5000);
          const check = () => {
            if (!box.querySelector(".orbit-failed-state")) {
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(check);
          obs.observe(box, { subtree: true, childList: true, attributes: true });
          check();
        });
      });
      assert.equal(await screen.run(() => (window as unknown as { retried: number }).retried), 1);

      const prog = await screen.run(async () => {
        orbit.clear();
        const n = orbit.state(0);
        orbit.stand("load-prog", () => orbit.h(orbit.LoadingState, {
          kind: "line",
          delay: 140,
          slowAfter: 360,
          deadline: 0,
          done: n.value,
          total: 100,
          status: ["正在建立索引", "Indexing"],
          onCancel: () => {},
        }), "width:400px");
        let barShown = 0;
        let cancelShown = 0;
        const start = performance.now();
        while (performance.now() - start < 5000 && !(barShown > 0 && cancelShown > 0)) {
          await new Promise(r => setTimeout(r, 50));
          n.value += 1;
          await new Promise(requestAnimationFrame);
          if (document.querySelector("#load-prog [role='progressbar']")) barShown += 1;
          if (document.querySelector("#load-prog .orbit-loading-state-slow button")) cancelShown += 1;
        }
        return { barShown, cancelShown };
      });
      assert.ok(prog.barShown > 0 && prog.cancelShown > 0, `clock reset on progress: ${JSON.stringify(prog)}`);

      const steady = await screen.run(async () => {
        orbit.clear();
        const tick = orbit.state(0);
        orbit.stand("load-redraw", () => {
          tick.value;
          return orbit.h(orbit.LoadingState, { delay: 120, slowAfter: 60_000, deadline: 0, count: 4 });
        }, "width:400px");
        const box = document.querySelector("#load-redraw")!;
        const rows = () => box.querySelectorAll(".orbit-loading-state-row").length;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error("skeleton rows did not appear")), 5000);
          const check = () => {
            if (rows() === 4) {
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(check);
          obs.observe(box, { subtree: true, childList: true });
          check();
        });
        const before = rows();
        tick.value += 1;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const after = rows();
        return { before, after };
      });
      assert.deepEqual(steady, { before: 4, after: 4 }, "parent redraw must not restart skeleton grace timer");

      await screen.run(() => {
        orbit.clear();
        const draft = orbit.state("");
        Object.assign(window, { loadDraft: draft });
        orbit.stand("load-ref", () => orbit.h(orbit.LoadingState, {
          kind: "line",
          delay: 0,
          slowAfter: 120,
          deadline: 400,
        }, orbit.h(orbit.TextField, { label: ["回复", "Reply"], value: draft })), "width:400px");
        Object.assign(window, { loadInputNode: document.querySelector("#load-ref input") });
      });
      await screen.click(await screen.at("#load-ref input"));
      await screen.type("写了一半的回复");
      const atTimeout = await screen.run(async () => {
        const box = document.querySelector("#load-ref")!;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error("refresh deadline did not trigger")), 5000);
          const check = () => {
            if (box.querySelector(".orbit-failed-state")) {
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(check);
          obs.observe(box, { subtree: true, childList: true });
          check();
        });
        const input = document.querySelector<HTMLInputElement>("#load-ref input");
        const failed = document.querySelector("#load-ref .orbit-failed-state");
        const content = document.querySelector("#load-ref .orbit-loading-state-content");
        return {
          sameNode: input === (window as unknown as { loadInputNode: Element | null }).loadInputNode,
          value: input?.value,
          hasFailed: failed !== null,
          failedAbove: Boolean(failed && content && failed.getBoundingClientRect().bottom <= content.getBoundingClientRect().top + 4),
        };
      });
      assert.deepEqual(atTimeout, { sameNode: true, value: "写了一半的回复", hasFailed: true, failedAbove: true });
      await screen.click(await screen.at("#load-ref .orbit-failed-state button"));
      const afterRetry = await screen.run(async () => {
        const box = document.querySelector("#load-ref")!;
        await new Promise<void>((resolve, reject) => {
          const limit = setTimeout(() => reject(new Error("refresh retry did not clear failure")), 5000);
          const check = () => {
            if (!box.querySelector(".orbit-failed-state")) {
              clearTimeout(limit);
              obs.disconnect();
              resolve();
            }
          };
          const obs = new MutationObserver(check);
          obs.observe(box, { subtree: true, childList: true });
          check();
        });
        return {
          value: document.querySelector<HTMLInputElement>("#load-ref input")?.value,
          sameNode: document.querySelector("#load-ref input") === (window as unknown as { loadInputNode: Element | null }).loadInputNode,
          active: document.activeElement?.tagName,
        };
      });
      assert.equal(afterRetry.value, "写了一半的回复");
      assert.equal(afterRetry.sameNode, true);
      assert.notEqual(afterRetry.active, "BODY", "focus stays inside after Retry");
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
    name: "thread scrolls with a 520 px block or flex view, virtualizes entries, and keeps composer mounted across redraws",
    async run({ screen }) {
      for (const box of ["width:420px;height:520px;overflow:auto", "width:420px;height:520px;overflow:auto;display:flex;flex-direction:column;padding-top:32px"]) {
        await screen.run(box => {
          const stats = { composerMounts: 0, composerEnds: 0, focusCalls: 0, bodyDraws: new Map<string, number>(), bodyEnds: new Map<string, number>() };
          const make = (i: number, text?: string) => {
            const id = `m${i}`;
            const bodyText = text ?? `第 ${i} 条：核对鸻鹬类物种页的翅长与体重标注。`;
            return {
              id,
              author: i % 3 === 0 ? { name: "AlphainO", kind: "agent" as const, model: "Opus" } : { name: "林澈", kind: "person" as const },
              at: "2026-12-28T16:20:00+08:00",
              body: {
                key: bodyText,
                draw(el: HTMLElement, life: { own(end: () => void): void }) {
                  stats.bodyDraws.set(id, (stats.bodyDraws.get(id) ?? 0) + 1);
                  const strong = el.ownerDocument.createElement("strong");
                  strong.textContent = `#${i} `;
                  const span = el.ownerDocument.createElement("span");
                  span.textContent = bodyText;
                  el.append(strong, span);
                  life.own(() => { stats.bodyEnds.set(id, (stats.bodyEnds.get(id) ?? 0) + 1); el.replaceChildren(); });
                },
              },
            };
          };
          const list = orbit.state(Array.from({ length: 42 }, (_, i) => make(i)));
          Object.assign(window, { thrBox: { list, stats, make } });
          orbit.stand("thr-h", () => orbit.h(orbit.Thread, {
            label: ["长讨论", "Long thread"], says: orbit.sentence(["整篇笔记", "Whole note"], {}),
            entries: list.value,
            composer: {
              mount(el, life) {
                stats.composerMounts += 1;
                const ta = el.ownerDocument.createElement("textarea");
                ta.className = "orbit";
                ta.rows = 2;
                el.append(ta);
                life.own(() => { stats.composerEnds += 1; el.replaceChildren(); });
                return () => { stats.focusCalls += 1; ta.focus(); };
              },
            },
          }), box);
        }, box);
        await screen.rest(120);
        const geo = await screen.run(() => {
          const b = document.querySelector<HTMLElement>("#thr-h")!.getBoundingClientRect();
          const t = document.querySelector<HTMLElement>("#thr-h .orbit-thread")!.getBoundingClientRect();
          const f = document.querySelector<HTMLElement>("#thr-h .orbit-thread-foot")!.getBoundingClientRect();
          const s = document.querySelector<HTMLElement>("#thr-h")!;
          const seen = [...s.querySelectorAll<HTMLElement>("[data-entry]")].map(x => x.dataset.entry);
          return {
            boxH: Math.round(b.height),
            head: Math.round(s.querySelector(".orbit-thread-head")!.getBoundingClientRect().top - b.top),
            threadH: Math.round(t.height),
            footInside: f.bottom <= b.bottom + 2 && f.top >= b.top,
            drawn: seen.length,
            hasLast: seen.includes("m41"),
            nearEnd: s.scrollHeight - (s.scrollTop + s.clientHeight) <= 48,
          };
        });
        assert.ok(geo.threadH > geo.boxH, `thread height ${geo.threadH} must exceed box ${geo.boxH} in ${box}`);
        assert.equal(geo.head, 0, `no scrolled text above the thread heading in ${box}`);
        assert.equal(geo.footInside, true, `composer must stand inside 520 px view in ${box}`);
        assert.ok(geo.drawn > 0 && geo.drawn < 28, `virtualized drawn count ${geo.drawn}`);
        assert.equal(geo.hasLast, true, "opens at the end by default");
        assert.equal(geo.nearEnd, true, "really near bottom at open");

        await screen.run(() => {
          const ta = document.querySelector<HTMLTextAreaElement>("#thr-h textarea")!;
          ta.value = "草稿不丢";
          const st = (window as unknown as { thrBox: { list: { value: unknown[]; peek(): unknown[] }; make: (i: number, text?: string) => unknown } }).thrBox;
          st.list.value = [...st.list.peek(), st.make(42, "新到达的一条消息")];
        });
        await screen.rest(80);
        const after = await screen.run(() => {
          const s = document.querySelector<HTMLElement>("#thr-h")!;
          const ta = document.querySelector<HTMLTextAreaElement>("#thr-h textarea")!;
          const st = (window as unknown as { thrBox: { stats: { composerMounts: number; bodyDraws: Map<string, number> } } }).thrBox.stats;
          return {
            taVal: ta.value,
            mounts: st.composerMounts,
            m41Draws: st.bodyDraws.get("m41") ?? 0,
            hasM42: !!s.querySelector("[data-entry='m42']"),
            nearEnd: s.scrollHeight - (s.scrollTop + s.clientHeight) <= 48,
          };
        });
        assert.deepEqual(after, { taVal: "草稿不丢", mounts: 1, m41Draws: 1, hasM42: true, nearEnd: true });

        await screen.run(() => {
          const st = (window as unknown as { thrBox: { list: { value: { id: string }[]; peek(): { id: string }[] }; make: (i: number, text?: string) => { id: string } } }).thrBox;
          st.list.value = st.list.peek().map(item => item.id === "m42" ? st.make(42, "修改后的消息正文") : item);
        });
        await screen.rest(60);
        const edited = await screen.run(() => {
          const st = (window as unknown as { thrBox: { stats: { composerMounts: number; bodyDraws: Map<string, number>; bodyEnds: Map<string, number> } } }).thrBox.stats;
          return {
            mounts: st.composerMounts,
            m41Draws: st.bodyDraws.get("m41") ?? 0,
            m42Draws: st.bodyDraws.get("m42") ?? 0,
            m42Ends: st.bodyEnds.get("m42") ?? 0,
            m42Text: document.querySelector("#thr-h [data-entry='m42'] .orbit-thread-entry-body")?.textContent ?? "",
          };
        });
        assert.deepEqual(edited, { mounts: 1, m41Draws: 1, m42Draws: 2, m42Ends: 1, m42Text: "#42 修改后的消息正文" });

        await screen.run(() => document.querySelector<HTMLElement>("#thr-h [data-entry]")!.focus());
        await screen.key("r");
        await screen.rest(30);
        assert.equal(await screen.run(() => (window as unknown as { thrBox: { stats: { focusCalls: number } } }).thrBox.stats.focusCalls), 1);
        assert.equal(await screen.run(() => document.activeElement?.tagName), "TEXTAREA");
        await screen.run(() => { orbit.clear(); });
        assert.equal(await screen.run(() => (window as unknown as { thrBox: { stats: { composerEnds: number } } }).thrBox.stats.composerEnds), 1);
      }

      await screen.run(() => {
        const body = (text: string) => ({ key: text, draw(el: HTMLElement, life: { own(end: () => void): void }) { const p = el.ownerDocument.createElement("p"); p.className = "orbit"; p.textContent = text; el.append(p); life.own(() => el.replaceChildren()); } });
        const entries = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, author: { name: "林澈", kind: "person" as const }, at: "2026-12-28T16:20:00+08:00", body: body(`第 ${i} 条`) }));
        orbit.stand("thr-sib", () => [
          orbit.h(orbit.Button, { label: ["返回", "Back"], tone: "quiet", onPress: () => {} }),
          orbit.h(orbit.AlertBar, { text: ["讨论已解决", "Thread resolved"], exits: [{ label: ["重新打开", "Reopen"], onPress: () => {} }] }),
          orbit.h(orbit.Thread, {
            label: ["带顶部条的讨论", "Thread with siblings"],
            entries,
            composer: { mount(el, life) { const ta = el.ownerDocument.createElement("textarea"); ta.className = "orbit"; ta.rows = 2; el.append(ta); life.own(() => el.replaceChildren()); } },
          }),
        ], "width:420px;height:385px;overflow:auto");
      });
      await screen.rest(100);
      const sib = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#thr-sib")!.getBoundingClientRect();
        const back = document.querySelector<HTMLElement>("#thr-sib > .orbit-root > .orbit-button")!.getBoundingClientRect();
        const foot = document.querySelector<HTMLElement>("#thr-sib .orbit-thread-foot")!.getBoundingClientRect();
        const thr = document.querySelector<HTMLElement>("#thr-sib .orbit-thread")!.getBoundingClientRect();
        return {
          boxH: Math.round(box.height),
          thrFits: thr.height > box.height && foot.bottom <= box.bottom + 2,
          backCompact: back.width < 160,
        };
      });
      assert.deepEqual(sib, { boxH: 385, thrFits: true, backCompact: true });
    },
  },
  {
    name: "the last line of a wrapped comment proof clears the sticky thread heading and its shadow",
    tags: ["comment.side-view"],
    async run({ screen }) {
      await screen.run(() => {
        orbit.speak("zh");
        const proof = { state: "unproven", why: "unsigned", device: "d", deviceName: null, signer: null, person: null } as const;
        orbit.stand("proof-thread", () => orbit.h(orbit.Page, { title: ["春季预算", "Spring budget"] }, [
          orbit.h(orbit.ProofMark, { mode: "line", proof }),
          orbit.h(orbit.Native, { mount(el) { el.hidden = true; el.parentElement!.classList.add("orbit-comment-drawer"); } }),
          orbit.h(orbit.Thread, {
            label: ["评论", "Comments"], says: orbit.sentence(["1 条评论", "1 comment"], {}),
            entries: [{ id: "first", author: { name: "尚未识别的人", kind: "person", mark: orbit.h(orbit.ProofMark, { mode: "badge", proof }) },
              body: { key: "fee", draw(el) { el.textContent = "请核对预算。"; } } }],
          }),
        ]), "width:280px;height:520px;display:grid");
      });
      await screen.rest();
      const { lines, bottom, paintTop, offset } = await screen.run(() => {
        const text = document.createRange(), head = document.querySelector<HTMLElement>("#proof-thread .orbit-thread-head")!;
        text.selectNodeContents(document.querySelector("#proof-thread .orbit-proof-mark .orbit-chip > span:last-child")!);
        const shadowY = getComputedStyle(head).boxShadow.match(/-?[\d.]+px/g)?.[1];
        const middle = (selector: string) => {
          const rect = document.querySelector("#proof-thread .orbit-thread-who " + selector)!.getBoundingClientRect();
          return rect.top + rect.height / 2;
        };
        const offset = middle(".orbit-proof-mark .orbit-chip") - middle(".orbit-person-mark-name");
        return { lines: text.getClientRects().length, bottom: text.getBoundingClientRect().bottom, paintTop: head.getBoundingClientRect().top + parseFloat(shadowY ?? "0"), offset };
      });
      assert.ok(lines > 1);
      assert.ok(bottom <= paintTop, `heading starts painting at ${paintTop}, before the text ends at ${bottom}`);
      assert.ok(Math.abs(offset) <= 1, `the badge sits ${offset}px away from the author’s center`);
    },
  },
  ...late("talk"), ...late("exchange"),
  {
    name: "thread opens at firstUnread without jumping on new replies, keeps wheel scrolling steady over 200 entries, and announces every finished answer",
    async run({ screen }) {
      await screen.run(() => {
        const make = (i: number, more: { text?: string; streaming?: boolean; summary?: boolean } = {}) => {
          const text = more.text ?? `第 ${i} 条：核对鸻鹬类物种页的翅长与体重标注。` + "长句子".repeat((i % 7) * 4);
          return {
            id: `m${i}`,
            author: i % 3 === 0 ? { name: "AlphainO", kind: "agent" as const, model: "Opus" } : { name: "沈以宁", kind: "person" as const },
            at: "2026-12-28T16:20:00+08:00",
            streaming: more.streaming,
            summary: more.summary && i === 12 ? { label: ["更早的 12 条已摘要", "Earlier 12 summarized"] as const, body: "已统一口径。" } : undefined,
            body: {
              key: text,
              draw(el: HTMLElement, life: { own(end: () => void): void }) {
                const p = el.ownerDocument.createElement("p");
                p.className = "orbit";
                p.textContent = text;
                el.append(p);
                life.own(() => el.replaceChildren());
              },
            },
          };
        };
        const list = orbit.state(Array.from({ length: 42 }, (_, i) => make(i)));
        Object.assign(window, { thrU: { list, make } });
        orbit.stand("thr-u", () => orbit.h(orbit.Thread, {
          label: ["未读讨论", "Unread thread"],
          entries: list.value,
          firstUnread: "m10",
        }), "width:420px;height:520px;overflow:auto");
      });
      await screen.rest(120);
      const opened = await screen.run(() => {
        const s = document.querySelector<HTMLElement>("#thr-u")!;
        const box = s.getBoundingClientRect();
        const item = s.querySelector<HTMLElement>("[data-id='m10']");
        const r = item?.getBoundingClientRect();
        return {
          m10Visible: Boolean(r && r.top >= box.top - 8 && r.top < box.bottom),
          unreadBar: !!s.querySelector(".orbit-thread-unread"),
          top: Math.round(s.scrollTop),
        };
      });
      assert.equal(opened.m10Visible, true, "firstUnread entry must be visible at open");
      assert.equal(opened.unreadBar, true, "unread divider rendered above firstUnread");

      await screen.run(() => {
        const st = (window as unknown as { thrU: { list: { value: unknown[]; peek(): unknown[] }; make: (i: number, m?: unknown) => unknown } }).thrU;
        st.list.value = [...st.list.peek(), st.make(42)];
      });
      await screen.rest(100);
      const stayed = await screen.run(() => {
        const s = document.querySelector<HTMLElement>("#thr-u")!;
        return { top: Math.round(s.scrollTop), latest: !!document.querySelector("#thr-u .orbit-thread-latest-wrap") };
      });
      assert.ok(Math.abs(stayed.top - opened.top) <= 2, `unread reader jumped from ${opened.top} to ${stayed.top}`);
      assert.equal(stayed.latest, true, "Jump to latest appears when new entry arrives below");

      await screen.click(await screen.at("#thr-u .orbit-thread-latest-wrap .orbit-button"));
      await screen.rest(80);
      assert.equal(await screen.run(() => document.querySelector("#thr-u .orbit-thread-latest-wrap")), null);
      assert.notEqual(await screen.run(() => document.activeElement?.tagName), "BODY");

      const announcements: number[] = [];
      for (const n of [43, 44]) {
        await screen.run(n => {
          const st = (window as unknown as { thrU: { list: { value: unknown[]; peek(): unknown[] }; make: (i: number, m?: unknown) => unknown } }).thrU;
          st.list.value = [...st.list.peek(), st.make(n, { streaming: true, text: `回答 ${n}` })];
        }, n);
        await screen.rest(40);
        announcements.push(await screen.run(async () => {
          let count = 0;
          const live = document.querySelector("#thr-u .orbit-thread > [role='status']")!;
          const obs = new MutationObserver(ms => { count += ms.length; });
          obs.observe(live, { subtree: true, childList: true, characterData: true });
          const st = (window as unknown as { thrU: { list: { value: { streaming?: boolean }[]; peek(): { streaming?: boolean }[] } } }).thrU;
          st.list.value = st.list.peek().map(e => ({ ...e, streaming: false }));
          await new Promise(r => setTimeout(r, 80));
          obs.disconnect();
          return count;
        }));
      }
      assert.ok(announcements[0]! > 0 && announcements[1]! > 0, `both finished answers must announce: ${JSON.stringify(announcements)}`);

      await screen.run(() => {
        orbit.clear();
        const make = (window as unknown as { thrU: { make: (i: number, m?: unknown) => Record<string, unknown> } }).thrU.make;
        const list = orbit.state(Array.from({ length: 12 }, (_, i) => make(i, { streaming: i === 11 })));
        const outcome = orbit.state<readonly [string, string] | undefined>(undefined);
        Object.assign(window, { thrA: { list, outcome } });
        orbit.stand("thr-a", () => orbit.h(orbit.Thread, {
          label: ["批准讨论", "Approval thread"],
          entries: list.value as never,
          announce: outcome.value,
        }), "width:360px;height:360px;overflow:auto");
      });
      await screen.rest(80);
      await screen.run(() => {
        const st = (window as unknown as { thrA: { list: { value: Record<string, unknown>[]; peek(): Record<string, unknown>[] }; outcome: { value: readonly [string, string] | undefined } } }).thrA;
        st.outcome.value = ["等待批准。", "Waiting approval."];
        st.list.value = st.list.peek().map((item, idx) => idx === 11 ? {
          ...item,
          streaming: false,
          block: orbit.h(orbit.InteractiveBlock, {
            kind: "approval",
            title: ["批准修改", "Approve edit"],
            state: "waiting",
            by: { name: "AlphainO", kind: "agent", model: "Opus" },
            primary: { label: ["批准", "Apply"], onPress: () => {} },
            secondary: [{ label: ["拒绝", "Reject"], onPress: () => {} }],
          }),
        } : item);
      });
      await screen.rest(100);
      const approvalSeen = await screen.run(() => {
        const s = document.querySelector<HTMLElement>("#thr-a")!;
        const blk = document.querySelector<HTMLElement>("#thr-a .orbit-interactive-block")!;
        const live = document.querySelector<HTMLElement>("#thr-a .orbit-thread > [role='status']")!;
        const sr = s.getBoundingClientRect();
        const br = blk.getBoundingClientRect();
        return {
          announced: live.textContent,
          blockVisible: br.bottom <= sr.bottom + 8 && br.top >= sr.top - 8,
        };
      });
      assert.deepEqual(approvalSeen, { announced: "等待批准。", blockVisible: true });

      await screen.run(() => { orbit.clear(); });

      await screen.run(() => {
        const make = (window as unknown as { thrU: { make: (i: number, m?: unknown) => unknown } }).thrU.make;
        orbit.stand("thr-w", () => orbit.h(orbit.Thread, {
          label: ["二百条讨论", "200 entries"],
          entries: Array.from({ length: 200 }, (_, i) => make(i, { summary: true })) as never,
        }), "width:420px;height:520px;overflow:auto");
      });
      await screen.rest(120);
      const slips = await screen.run(async () => {
        const e = document.querySelector<HTMLElement>("#thr-w")!;
        const bad: number[] = [];
        const pos = () => new Map([...e.querySelectorAll<HTMLElement>("[data-entry]")].map(x => [x.dataset.entry!, x.getBoundingClientRect().top]));
        const wait = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        e.scrollTop = 0;
        await wait();
        for (let i = 0; i < 120; i += 1) {
          const before = pos();
          const prevTop = e.scrollTop;
          e.scrollTop += 150;
          const movedBy = e.scrollTop - prevTop;
          await wait();
          if (movedBy < 150) break;
          const after = pos();
          for (const [id, y] of after) {
            if (before.has(id)) {
              const d = Math.round(before.get(id)! - y);
              if (Math.abs(d - movedBy) > 12) bad.push(d);
              break;
            }
          }
        }
        return bad;
      });
      assert.deepEqual(slips, [], `scroll slipped on steps: ${JSON.stringify(slips.slice(0, 8))}`);

      const reading = await screen.run(async () => {
        const e = document.querySelector<HTMLElement>("#thr-w")!;
        e.scrollTop = 1800;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const before = Math.round(e.scrollTop);
        const make = (window as unknown as { thrU: { make: (i: number, m?: unknown) => unknown } }).thrU.make;
        e.scrollTop = e.scrollHeight;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const atEnd = e.scrollHeight - (e.scrollTop + e.clientHeight) <= 48;
        return { before, atEnd, hasM199: !!e.querySelector("[data-entry='m199']") && Boolean(make) };
      });
      assert.equal(reading.atEnd, true);
      assert.equal(reading.hasM199, true);

      await screen.run(() => {
        orbit.clear();
        const make = (window as unknown as { thrU: { make: (i: number, m?: unknown) => unknown } }).thrU.make;
        orbit.stand("thr-at", () => orbit.h(orbit.Thread, {
          label: ["定位讨论", "Jump thread"],
          entries: Array.from({ length: 60 }, (_, i) => make(i)) as never,
          at: "m5",
        }), "width:420px;height:520px;overflow:auto");
      });
      await screen.rest(100);
      assert.deepEqual(await screen.run(() => ({
        focused: (document.activeElement as HTMLElement | null)?.dataset.entry ?? null,
        unreadBar: !!document.querySelector("#thr-at .orbit-thread-unread"),
      })), { focused: "m5", unreadBar: false });
    },
  },
  {
    name: "dragging over part of a comment selects just those words in a non-selectable host",
    async run({ screen }) {
      await screen.run(() => {
        const body = { key: "survey", draw(el: HTMLElement) { el.textContent = "Select these words here"; el.id = "comment"; } };
        orbit.stand("thread", () => orbit.h(orbit.Thread, {
          label: ["讨论", "Discussion"], entries: [{ id: "1", at: "2026-12-28T16:20:00+08:00", author: { kind: "me", name: "Me" }, body }],
        }), "width:420px;height:300px;overflow:auto;user-select:none");
      });
      await screen.rest();
      const { from, to } = await screen.run(() => {
        const text = document.querySelector("#comment")!.firstChild!, range = document.createRange();
        range.setStart(text, 7);
        range.setEnd(text, 18);
        const { left, top, right, height } = range.getBoundingClientRect(), y = top + height / 2;
        return { from: { x: left, y }, to: { x: right, y } };
      });
      await screen.drag(from, to);
      assert.equal(await screen.run(() => window.getSelection()?.toString()), "these words");
    },
  },
  {
    name: "thread leaves a partly visible link under the pointer between press and release",
    async run({ screen }) {
      await screen.run(() => {
        const body = { key: "survey", draw(el: HTMLElement) {
          const link = document.createElement("a");
          link.textContent = "Birds";
          link.href = "#birds";
          link.onclick = event => { event.preventDefault(); link.textContent = "Opened"; };
          el.style.height = "1200px";
          link.style.display = "block";
          link.style.marginTop = "400px";
          el.append(link);
        } };
        orbit.stand("pointer", () => orbit.h(orbit.Thread, {
          label: ["讨论", "Discussion"], entries: [{ id: "1", at: "2026-12-28T16:20:00+08:00", author: { kind: "me", name: "Me" }, body }],
        }), "width:420px;height:300px;overflow:auto");
      });
      await screen.rest(90);
      await screen.run(() => { document.querySelector("#pointer")!.scrollTop = 350; });
      await screen.rest(90);
      const link = await screen.at("#pointer a");
      await screen.move(link);
      await screen.mouse("mousePressed", link);
      await screen.rest(90);
      await screen.mouse("mouseReleased", link);
      assert.deepEqual(await screen.run(() => [document.querySelector("#pointer")!.scrollTop, document.querySelector("#pointer a")!.textContent]), [350, "Opened"]);
    },
  },
  {
    name: "thread pauses a linked or following answer when the description is used and resumes after returning to the end",
    async run({ screen }) {
      for (const linked of [false, true]) {
        const result = await screen.run(async linked => {
          orbit.clear();
          const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const make = (id: string) => ({ id, at: "2026-12-28T16:20:00+08:00", author: { kind: "agent" as const, name: "Agent" },
            body: { key: id, draw(el: HTMLElement) { el.textContent = id; } } });
          const entries = orbit.state([make("first"), make("second")]);
          orbit.stand("editing", () => [
            orbit.createElement("textarea", { id: "description" }),
            orbit.h(orbit.Thread, { label: ["讨论", "Discussion"], entries: entries.value, ...linked ? { at: "second" } : {} }),
          ], "width:420px;height:360px;overflow:auto");
          await frame();
          const page = document.querySelector<HTMLElement>("#editing")!;
          const input = page.querySelector("textarea")!;
          if (linked) input.focus(); else input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
          const before = input.getBoundingClientRect().top;
          page.querySelector<HTMLElement>('[data-entry="second"] .orbit-native')!.style.height = "600px";
          await frame();
          const during = input.getBoundingClientRect().top;
          entries.value = [...entries.peek(), make("third")];
          await frame();
          const after = input.getBoundingClientRect().top;
          page.scrollTop = page.scrollHeight;
          await frame();
          entries.value = [...entries.peek(), make("fourth")];
          await frame();
          return { stayed: before === during && during === after, followed: page.scrollHeight - page.clientHeight - page.scrollTop < 2 };
        }, linked);
        assert.deepEqual(result, { stayed: true, followed: true }, linked ? "linked" : "following");
      }
    },
  },
  {
    name: "thread keeps keyboard reading inside the feed and pages by what is clear of Reply",
    async run({ screen }) {
      await screen.run(() => {
        const entries = Array.from({ length: 200 }, (_, i) => ({
          id: String(i), at: "2026-12-28T16:20:00+08:00", author: { kind: "me" as const, name: "Me" },
          body: { key: String(i), draw(el: HTMLElement) { el.textContent = "Entry " + i; } },
        }));
        orbit.stand("paging", () => orbit.h(orbit.Thread, {
          label: ["讨论", "Discussion"], entries, at: "61",
          composer: { mount(el: HTMLElement) { el.append(document.createElement("textarea")); el.style.height = "140px"; } },
        }), "width:420px;height:480px;overflow:auto;padding-bottom:20px;box-sizing:border-box");
      });
      await screen.rest(100);
      const position = () => screen.run(() => {
        const view = document.querySelector<HTMLElement>("#paging")!, foot = view.querySelector(".orbit-thread-foot")!.getBoundingClientRect();
        return { y: view.scrollTop, inside: view.contains(document.activeElement), free: foot.top - view.getBoundingClientRect().top };
      });
      let before = await position();
      for (const key of ["PageDown", "PageDown", " ", " ", "PageUp"]) {
        await screen.key(key);
        await screen.rest(450);
        const now = await position(), distance = (now.y - before.y) * (key === "PageUp" ? -1 : 1);
        assert.ok(now.inside && distance > 0 && distance <= before.free - 30, JSON.stringify({ key, before, now }));
        before = now;
      }
      await screen.key("Home");
      await screen.rest(600);
      assert.equal((await position()).y, 0);
      await screen.key("r");
      assert.equal(await screen.run(() => document.querySelector<HTMLElement>("#paging")!.style.scrollPaddingBottom), "");
    },
  },
  {
    name: "a new reply in full view needs no jump to latest even when the thread opened on its first comment",
    async run({ screen }) {
      const result = await screen.run(async () => {
        const comment = (id: string) => ({
          id, author: { name: "Alexandra Konstantinopoulou-Weatherington", kind: "person" as const },
          body: { key: id, draw(el: HTMLElement) { el.textContent = id; } },
        });
        const one = comment("First comment"), replies = orbit.state([one]);
        orbit.stand("in-view", () => orbit.h(orbit.Thread, {
          label: ["评论", "Comments"], entries: replies.value, at: one.id,
        }), "width:280px;height:540px;overflow:auto");
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await frame();
        replies.value = [one, comment("Both comments fit")];
        await frame();
        const page = document.querySelector<HTMLElement>("#in-view")!;
        return { text: page.querySelectorAll("[data-entry]").length, fits: page.scrollHeight === page.clientHeight, jump: !!page.querySelector(".orbit-thread-latest-wrap") };
      });
      assert.deepEqual(result, { text: 2, fits: true, jump: false });
    },
  },
  {
    name: "thread follows a growing answer after scrolling back to the exact end but not while reading higher up",
    async run({ screen }) {
      const result = await screen.run(async () => {
        const entries = Array.from({ length: 5 }, (_, i) => ({
          id: String(i), at: "2026-12-28T16:20:00+08:00", author: { kind: "agent" as const, name: "AlphainO" },
          streaming: i === 4, body: { key: String(i), draw(el: HTMLElement) { el.textContent = "Answer"; el.style.height = "120px"; } },
        }));
        orbit.stand("growing", () => orbit.h(orbit.Thread, { label: ["回答", "Answer"], entries }), "width:360px;height:300px;overflow:auto");
        const view = document.querySelector<HTMLElement>("#growing")!;
        const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await frame();
        const end = view.scrollTop;
        view.scrollTop -= 200;
        await frame();
        view.scrollTop = end;
        await frame();
        const answer = view.querySelector<HTMLElement>('[data-entry="4"] .orbit-native')!;
        answer.style.height = "240px";
        await frame();
        const followed = view.scrollHeight - view.scrollTop - view.clientHeight < 2;
        view.scrollTop -= 200;
        await frame();
        const before = view.scrollTop;
        answer.style.height = "400px";
        await frame();
        const stayed = Math.abs(view.scrollTop - before) < 2;
        orbit.clear();
        const replies = orbit.state(entries);
        orbit.stand("reply-at-end", () => orbit.h(orbit.Thread, {
          label: ["回答", "Answer"], entries: replies.value, at: "4",
          composer: { mount(el: HTMLElement) { el.append(document.createElement("textarea")); } },
        }), "width:360px;height:300px;overflow:auto");
        await frame();
        const page = document.querySelector<HTMLElement>("#reply-at-end")!;
        page.querySelector("textarea")!.dispatchEvent(new InputEvent("input", { bubbles: true }));
        replies.value = [...entries, { ...entries[0]!, id: "reply", streaming: false }];
        await frame();
        const reply = page.querySelector('[data-entry="reply"]')!.getBoundingClientRect();
        const sent = reply.bottom <= page.querySelector(".orbit-thread-foot")!.getBoundingClientRect().top + 1;
        page.scrollTop = 0;
        await frame();
        replies.value = [...replies.peek(), { ...entries[0]!, id: "other-device", streaming: false }];
        await frame();
        const remote = page.scrollTop === 0 && !!page.querySelector(".orbit-thread-latest-wrap");
        page.querySelector("textarea")!.dispatchEvent(new Event("orbit-sent", { bubbles: true }));
        await frame();
        const local = page.scrollHeight - page.scrollTop - page.clientHeight < 2 && !page.querySelector(".orbit-thread-latest-wrap");
        return { followed, stayed, sent, remote, local };
      });
      assert.deepEqual(result, { followed: true, stayed: true, sent: true, remote: true, local: true });
    },
  },
  {
    name: "thread finds a late link, keeps keyboard focus above Reply and lines up touch actions with the author",
    async run({ screen }) {
      await screen.size(360, 420, true);
      const result = await screen.run(async () => {
        const action = { id: "copy", icon: "copy", label: ["复制评论", "Copy comment"] as const, onPress() {} };
        const make = (i: number) => ({
          id: `m${i}`, at: "2026-12-28T16:20:00+08:00",
          author: i === 48 ? undefined : { name: "林澈", kind: "person" as const },
          actions: i === 48 ? [{ ...action, id: "restore" }] : [action, { ...action, id: "delete" }],
          body: { key: String(i), draw(el: HTMLElement) { el.textContent = i === 48 ? "已删除" : `Entry ${i}`; } },
        });
        const entries = orbit.state([make(0), make(1)]);
        orbit.stand("late-link", () => orbit.h(orbit.Thread, {
          label: ["讨论", "Discussion"], entries: entries.value, at: "m47",
          composer: { mount(el: HTMLElement) { el.append(document.createElement("textarea")); } },
        }), "width:340px;height:300px;overflow:auto");
        const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await frame();
        entries.value = Array.from({ length: 100 }, (_, i) => make(i));
        await frame();
        const view = document.querySelector<HTMLElement>("#late-link")!;
        const linked = view.querySelector<HTMLElement>('[data-entry="m47"]')!;
        const name = linked.querySelector(".orbit-thread-who")!.getBoundingClientRect();
        const actions = linked.querySelector(".orbit-thread-entry-actions")!.getBoundingClientRect();
        const status = view.querySelector<HTMLElement>('[data-entry="m48"]')!;
        const inView = (el: Element) => {
          const box = el.getBoundingClientRect();
          return box.top >= view.getBoundingClientRect().top - 1 && box.bottom <= view.querySelector(".orbit-thread-foot")!.getBoundingClientRect().top + 1;
        };
        const opened = document.activeElement === linked && inView(linked);
        const plain = !status.querySelector("header, .orbit-person-mark") && status.querySelectorAll("button").length === 1;
        const next = view.querySelector<HTMLElement>('[data-entry="m51"]')!;
        next.focus({ preventScroll: true });
        await frame();
        return { opened, plain, aligned: actions.top < name.bottom && actions.right <= view.getBoundingClientRect().right, focused: document.activeElement === next && inView(next) };
      });
      await screen.size(1100, 800, false);
      assert.deepEqual(result, { opened: true, plain: true, aligned: true, focused: true });
    },
  },
  {
    name: "thread unfolds resolved entries without reopening, keeps focus after Resolve and Stop, shows entry actions in one line under a pointer and in Menu under a finger, and shows detached AlertBar",
    async run({ screen }) {
      await screen.run(() => {
        const status = orbit.state<"open" | "working" | "resolved">("working");
        const counts = { reopened: 0, stopped: 0, menuAct: 0, reattached: 0 };
        const place = orbit.state("thread:a");
        const entry = (id: string, text: string) => ({
          id,
          author: { name: "周牧远", kind: "person" as const },
          at: "2026-12-28T16:20:00+08:00",
          steps: { summary: ["读取了 2 篇笔记", "Read 2 notes"] as const, items: [{ title: ["读取", "Read"] as const, detail: "规范.md" }] },
          body: {
            key: text,
            draw(el: HTMLElement, life: { own(end: () => void): void }) {
              const p = el.ownerDocument.createElement("p");
              p.className = "orbit";
              p.textContent = text;
              el.append(p);
              life.own(() => el.replaceChildren());
            },
          },
          actions: [
            { id: "copy", icon: "copy", label: ["复制", "Copy"] as const, onPress: () => {} },
            { id: "edit", icon: "pencil", label: ["编辑", "Edit"] as const, onPress: () => { counts.menuAct += 1; } },
            { id: "del", icon: "undo-2", label: ["撤回", "Withdraw"] as const, danger: true, onPress: () => {} },
          ],
        });
        Object.assign(window, { thrR: { status, counts, place } });
        orbit.stand("thr-r", () => orbit.h(orbit.Thread, {
          label: ["状态讨论", "Status thread"],
          place: place.value,
          status: status.value,
          passages: [{ key: "a1", text: "旧段落", lost: true, onChoose: () => { counts.reattached += 1; } }],
          entries: [entry("e1", "第一条记录：秋季环志口径")],
          onStop: () => { counts.stopped += 1; status.value = "open"; },
          onResolve: () => { status.value = "resolved"; },
          onReopen: () => { counts.reopened += 1; status.value = "open"; },
          composer: {
            mount(el, life) {
              const ta = el.ownerDocument.createElement("textarea");
              ta.className = "orbit";
              ta.dataset.place = place.peek();
              el.append(ta);
              life.own(() => el.replaceChildren());
              return () => ta.focus();
            },
          },
        }), "width:420px");
      });
      await screen.rest(60);

      assert.equal(await screen.run(() => document.querySelector("#thr-r .orbit-thread-passage-note .orbit-state-mark")?.textContent), "未找到原文", "a lost passage says so in words");
      assert.equal(await screen.run(() => document.querySelectorAll("#thr-r .orbit-thread-entry-actions button").length), 4, "every action as a sign, then More");

      await screen.run(() => { document.querySelector<HTMLElement>('#thr-r [data-entry="e1"]')!.focus({ preventScroll: true }); });
      await screen.click(await screen.at("#thr-r .orbit-thread-entry-actions button", 1));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { thrR: { counts: { menuAct: number } } }).thrR.counts.menuAct), 1, "desktop toolbar runs the action directly");

      await screen.size(360, 760, true);
      await screen.run(() => { (window as unknown as { thrR: { place: { value: string } } }).thrR.place.value = "thread:touch"; });
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelectorAll("#thr-r .orbit-thread-entry-actions button").length), 1, "under a finger quiet actions fold behind More");
      await screen.click(await screen.at("#thr-r .orbit-thread-entry-actions button", 0));
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector(".orbit-menu") !== null), true, "touch More opens Menu");
      await screen.click(await screen.at(".orbit-menu [role='menuitem']", 1));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { thrR: { counts: { menuAct: number } } }).thrR.counts.menuAct), 2, "touch Menu runs the action");
      await screen.size(1100, 800, false);
      await screen.run(() => { (window as unknown as { thrR: { place: { value: string } } }).thrR.place.value = "thread:a"; });
      await screen.rest(60);

      await screen.click(await screen.at("#thr-r .orbit-thread-steps-head"));
      await screen.rest(30);
      assert.equal(await screen.run(() => document.querySelector("#thr-r .orbit-thread-steps-list") !== null), true);
      await screen.run(() => { (window as unknown as { thrR: { place: { value: string } } }).thrR.place.value = "thread:b"; });
      await screen.rest(50);
      assert.equal(await screen.run(() => document.querySelector("#thr-r .orbit-thread-steps-list")), null, "switching place reloads step state");
      assert.equal(await screen.run(() => document.querySelector<HTMLElement>("#thr-r textarea")?.dataset.place), "thread:b", "switching place remounts composer");

      await screen.run(() => {
        const stopBtn = [...document.querySelectorAll<HTMLButtonElement>("#thr-r .orbit-thread-head-tools button")].find(b => b.textContent?.includes("停止"))!;
        stopBtn.focus();
      });
      await screen.key("Enter");
      await screen.rest(60);
      assert.equal(await screen.run(() => document.activeElement?.tagName), "TEXTAREA", "focus returns to composer after Stop");

      await screen.run(() => {
        const resBtn = document.querySelector<HTMLButtonElement>("#thr-r .orbit-thread-head-tools button")!;
        resBtn.focus();
      });
      await screen.key("Enter");
      await screen.rest(60);
      assert.equal(await screen.run(() => document.activeElement?.tagName), "BUTTON", "focus stays on Reopen after Resolve");
      assert.match(await screen.run(() => document.activeElement?.textContent ?? ""), /重新打开/);
      assert.equal(await screen.run(() => document.querySelectorAll("#thr-r [data-entry]").length), 0, "collapsed by default when resolved");

      await screen.click(await screen.at("#thr-r .orbit-thread-resolved-toggle"));
      await screen.rest(50);
      assert.equal(await screen.run(() => document.querySelectorAll("#thr-r [data-entry]").length), 1, "unfolded resolved thread is readable");
      assert.match(await screen.run(() => document.querySelector("#thr-r [data-entry]")?.textContent ?? ""), /秋季环志口径/);
      assert.equal(await screen.run(() => (window as unknown as { thrR: { counts: { reopened: number } } }).thrR.counts.reopened), 0, "reading resolved thread never reopens it");
    },
  },
  {
    name: "interactive block frames approval/apply/undo, streaming Stop, error fallback, and frozen export with zero interactive controls",
    async run({ screen }) {
      await screen.run(() => {
        const mode = orbit.state<"waiting" | "applied" | "frozen">("waiting"), undone = { n: 0 };
        Object.assign(window, { blk: { mode, undone } });
        orbit.stand("blk", () => orbit.createElement(orbit.InteractiveBlock, {
          kind: "approval",
          title: ["更新物种体重", "Update species weight"],
          state: mode.value,
          by: { name: "AlphainO", kind: "agent", model: "Opus" },
          actions: [
            { id: "open", icon: "external-link", label: ["在弹窗打开", "Open in dialog"], onPress: () => {} },
            { id: "src", icon: "pencil", label: ["编辑源码", "Edit source"], onPress: () => {} },
          ],
          primary: { label: ["批准并应用", "Apply"], onPress: () => { mode.value = "applied"; } },
          onUndo: () => { undone.n += 1; mode.value = "waiting"; },
          frozenNote: ["导出快照", "Frozen snapshot"],
        }, orbit.createElement("p", { class: "orbit" }, "148.0 g -> 146.7 g")), "width:420px;padding:12px");
      });
      await screen.rest(40);
      const frame = await screen.run(() => {
        const cs = getComputedStyle(document.querySelector("#blk .orbit-interactive-block")!);
        return { left: cs.borderLeftWidth, right: cs.borderRightWidth, top: cs.borderTopWidth, bottom: cs.borderBottomWidth, radius: cs.borderRadius };
      });
      assert.deepEqual(frame, { left: "0px", right: "0px", top: "1px", bottom: "1px", radius: "0px" });
      assert.equal(await screen.run(() => document.querySelector("#blk .orbit-interactive-block-head .orbit-toolbar") !== null), true);
      assert.equal(await screen.run(() => {
        const icon = document.querySelector("#blk .orbit-interactive-block-icon")!.getBoundingClientRect();
        const title = document.querySelector("#blk .orbit-interactive-block-title")!.getBoundingClientRect();
        return title.left > icon.right && Math.abs(icon.top - title.top) < 10;
      }), true);
      await screen.click(await screen.at("#blk .orbit-interactive-block-foot .orbit-button"));
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelector("#blk .orbit-interactive-block")?.getAttribute("data-state")), "applied");
      await screen.click(await screen.at("#blk .orbit-interactive-block-foot .orbit-button"));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { blk: { undone: { n: number } } }).blk.undone.n), 1);
      await screen.run(() => { (window as unknown as { blk: { mode: { value: string } } }).blk.mode.value = "frozen"; });
      await screen.rest(40);
      assert.equal(await screen.run(() => document.querySelectorAll("#blk button").length), 0);
      assert.equal(await screen.run(() => getComputedStyle(document.querySelector("#blk .orbit-interactive-block")!).borderTopStyle), "dashed");
    },
  },
  {
    name: "thread holds its opening place across delayed bodies, late images, and incoming replies until the person scrolls, writes, or presses",
    async run({ screen }) {
      const delayed = await screen.run(async () => {
        const text = "核对鸻鹬类物种页的翅长与体重标注。".repeat(6);
        const results: { name: string; inView: boolean; first: string | null; focus: string | null }[] = [];
        const cases: readonly (readonly [string, number, string, "at" | "firstUnread"])[] = [
          ["microtask", 5, "m1", "at"],
          ["microtask", 5, "m1", "firstUnread"],
          ["microtask", 42, "m36", "at"],
          ["microtask", 42, "m36", "firstUnread"],
          ["frame", 5, "m1", "at"],
          ["frame", 42, "m36", "at"],
          ["60ms", 12, "m3", "at"],
          ["60ms", 42, "m36", "firstUnread"],
          ["2s", 42, "m36", "at"],
        ];
        for (const [how, n, target, prop] of cases) {
          orbit.clear();
          const list = orbit.state(Array.from({ length: n }, (_, i) => ({
            id: `m${i}`,
            author: { name: i % 3 ? "林澈" : "AlphainO", kind: (i % 3 ? "person" : "agent") as "person" | "agent" },
            at: "2026-12-28T16:20:00+08:00",
            body: {
              key: `r${i}`,
              draw(el: HTMLElement, life: { after(ms: number, run: () => void): void; frame(run: () => void): void; own(end: () => void): void }) {
                const put = () => {
                  const p = el.ownerDocument.createElement("p");
                  p.className = "orbit";
                  p.textContent = `#${i} ${text}`;
                  el.replaceChildren(p);
                };
                if (how === "microtask") Promise.resolve().then(put);
                else if (how === "frame") life.frame(put);
                else if (how === "60ms") life.after(60, put);
                else life.after(2000, put);
                life.own(() => el.replaceChildren());
              },
            },
          })));
          orbit.stand("thr-late", () => orbit.h(orbit.Thread, {
            label: ["延迟讨论", "Delayed thread"],
            entries: list.value,
            ...(prop === "at" ? { at: target } : { firstUnread: target }),
          }), "width:420px;height:385px;overflow:auto");
          const waitMs = how === "2s" ? 2180 : how === "60ms" ? 180 : 100;
          await new Promise(r => setTimeout(r, waitMs));
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const s = document.querySelector<HTMLElement>("#thr-late")!;
          const b = s.getBoundingClientRect();
          const node = s.querySelector<HTMLElement>(`[data-id="${target}"]`);
          const r = node?.getBoundingClientRect();
          const vis = [...s.querySelectorAll<HTMLElement>("[data-entry]")].filter(x => {
            const xr = x.getBoundingClientRect();
            return xr.bottom > b.top + 5 && xr.top < b.bottom - 5;
          });
          results.push({
            name: `${how}_${n}_${target}_${prop}`,
            inView: Boolean(r && r.bottom > b.top + 5 && r.top < b.bottom - 5),
            first: vis[0]?.dataset.entry ?? null,
            focus: (document.activeElement as HTMLElement | null)?.dataset.entry ?? null,
          });
        }
        return results;
      });
      for (const r of delayed) {
        assert.equal(r.inView, true, `missed opening target in ${r.name}: ${JSON.stringify(r)}`);
        if (r.name.endsWith("_at")) {
          const wanted = r.name.split("_")[2];
          assert.equal(r.focus, wanted, `lost focus in ${r.name}: ${JSON.stringify(r)}`);
        }
      }

      const lateImageAndReply = await screen.run(async () => {
        orbit.clear();
        const svg = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220"><rect width="320" height="220" fill="#888"/></svg>');
        const make = (i: number, withImage = false) => ({
          id: `m${i}`,
          author: { name: "林澈", kind: "person" as const },
          at: "2026-12-28T16:20:00+08:00",
          body: {
            key: `b${i}`,
            draw(el: HTMLElement, life: { after(ms: number, run: () => void): void; own(end: () => void): void }) {
              const p = el.ownerDocument.createElement("p");
              p.className = "orbit";
              p.textContent = `第 ${i} 条：核对鸻鹬类物种页的翅长与体重标注。`.repeat(3);
              el.append(p);
              if (withImage) {
                const img = el.ownerDocument.createElement("img");
                img.alt = "样图";
                el.append(img);
                life.after(80, () => { img.src = svg; });
              }
              life.own(() => el.replaceChildren());
            },
          },
        });
        const list = orbit.state(Array.from({ length: 12 }, (_, i) => make(i, i === 2)));
        orbit.stand("thr-img", () => orbit.h(orbit.Thread, {
          label: ["图片与插话", "Late image and reply"],
          entries: list.value,
          at: "m4",
        }), "width:420px;height:385px;overflow:auto");
        await new Promise(r => setTimeout(r, 40));
        list.value = [...list.peek(), make(12)];
        await new Promise(r => setTimeout(r, 180));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const s = document.querySelector<HTMLElement>("#thr-img")!;
        const b = s.getBoundingClientRect();
        const m4 = s.querySelector<HTMLElement>('[data-id="m4"]')!.getBoundingClientRect();
        const imgH = s.querySelector<HTMLImageElement>('[data-id="m2"] img')!.getBoundingClientRect().height;
        const holdOk = m4.bottom > b.top + 5 && m4.top < b.bottom - 5 && Math.abs(m4.top - b.top) < 12;
        const latestShown = document.querySelector("#thr-img .orbit-thread-latest-wrap") !== null;

        const m3Top = s.scrollTop + (s.querySelector<HTMLElement>('[data-id="m3"]')!.getBoundingClientRect().top - b.top);
        s.scrollTop = m3Top;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const m3Before = Math.round(s.querySelector<HTMLElement>('[data-id="m3"]')!.getBoundingClientRect().top - b.top);
        list.value = [...list.peek(), make(13)];
        const above = s.querySelector<HTMLElement>('[data-id="m1"] .orbit-thread-entry-body')!;
        const aboveBlock = document.createElement("div");
        aboveBlock.style.height = "180px";
        above.append(aboveBlock);
        const below = s.querySelector<HTMLElement>('[data-id="m7"] .orbit-thread-entry-body')!;
        const belowBlock = document.createElement("div");
        belowBlock.style.height = "180px";
        below.append(belowBlock);
        await new Promise(r => setTimeout(r, 120));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const m3After = Math.round(s.querySelector<HTMLElement>('[data-id="m3"]')!.getBoundingClientRect().top - b.top);
        return { imgH: Math.round(imgH), holdOk, latestShown, m3Before, m3After, offset: m4.top - b.top, view: [innerWidth, innerHeight] };
      });
      assert.ok(lateImageAndReply.imgH >= 200, `late image did not load: ${JSON.stringify(lateImageAndReply)}`);
      assert.equal(lateImageAndReply.holdOk, true, `lost m4 after late image and incoming reply: ${JSON.stringify(lateImageAndReply)}`);
      assert.equal(lateImageAndReply.latestShown, true);
      assert.ok(Math.abs(lateImageAndReply.m3After - lateImageAndReply.m3Before) <= 2, `scrolled-up reader moved: ${JSON.stringify(lateImageAndReply)}`);

      await screen.run(() => {
        orbit.clear();
        const text = "核对鸻鹬类物种页的翅长与体重标注。".repeat(6);
        const late = new Map<string, () => void>();
        const list = orbit.state(Array.from({ length: 5 }, (_, i) => ({
          id: `m${i}`,
          author: { name: "林澈", kind: "person" as const },
          at: "2026-12-28T16:20:00+08:00",
          body: {
            key: `w${i}`,
            draw(el: HTMLElement, life: { own(end: () => void): void }) {
              late.set(`m${i}`, () => {
                const p = el.ownerDocument.createElement("p");
                p.className = "orbit";
                p.textContent = `#${i} ${text}`;
                el.replaceChildren(p);
              });
              life.own(() => { late.delete(`m${i}`); el.replaceChildren(); });
            },
          },
        })));
        const stand = (id: string) => orbit.stand(id, () => orbit.h(orbit.Thread, {
          label: ["输入释放", "Write releases hold"],
          entries: list.value,
          at: "m1",
          composer: {
            mount(el, life) {
              const ta = el.ownerDocument.createElement("textarea");
              ta.className = "orbit";
              ta.rows = 2;
              el.append(ta);
              life.own(() => el.replaceChildren());
              return () => ta.focus();
            },
          },
        }), "width:420px;height:385px;overflow:auto");
        Object.assign(window, { thrWrite: { late, stand } });
        stand("thr-write");
      });
      await screen.click(await screen.at("#thr-write textarea"));
      await screen.type("正在回复");
      const afterWrite = await screen.run(async () => {
        const { late } = (window as unknown as { thrWrite: { late: Map<string, () => void> } }).thrWrite;
        const s = document.querySelector<HTMLElement>("#thr-write")!, before = s.scrollHeight - s.clientHeight;
        for (const put of [...late.values()]) put();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { top: Math.round(s.scrollTop), before, max: s.scrollHeight - s.clientHeight, bodies: [...s.querySelectorAll<HTMLElement>(".orbit-thread-entry-body")].map(body => body.textContent?.length ?? 0), text: document.querySelector<HTMLTextAreaElement>("#thr-write textarea")!.value };
      });
      assert.equal(afterWrite.text, "正在回复");
      assert.ok(afterWrite.bodies.length === 5 && afterWrite.bodies.every(length => length > 100), `late bodies did not fill: ${JSON.stringify(afterWrite)}`);
      assert.ok(afterWrite.max > afterWrite.before + 100, `late bodies did not expand: ${JSON.stringify(afterWrite)}`);
      assert.equal(afterWrite.top, 0, `writing in composer must release opening hold: ${JSON.stringify(afterWrite)}`);

      const opened = await screen.run(async () => {
        const { late, stand } = (window as unknown as { thrWrite: { late: Map<string, () => void>; stand(id: string): void } }).thrWrite;
        orbit.clear();
        stand("thr-wrote");
        for (const put of [...late.values()]) put();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const s = document.querySelector<HTMLElement>("#thr-wrote")!, entry = s.querySelector<HTMLElement>('[data-id="m1"]')!.getBoundingClientRect(), frame = s.getBoundingClientRect();
        return { top: Math.round(s.scrollTop), offset: Math.round(entry.top - frame.top) };
      });
      const where = await screen.run(() => {
        const box = document.querySelector<HTMLElement>("#thr-wrote textarea")!.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      });
      await screen.click(where);
      await screen.type("正在回复");
      const afterWrote = await screen.run(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return Math.round(document.querySelector<HTMLElement>("#thr-wrote")!.scrollTop);
      });
      assert.ok(opened.top > 0 && Math.abs(opened.offset) <= 2, `the hold did not keep the opening place once the bodies came: ${JSON.stringify(opened)}`);
      assert.equal(afterWrote, opened.top, `writing after the bodies came must leave the view where it was: ${afterWrote} instead of ${opened.top}`);
    },
  },
  {
    name: "thread of 40 comments whose texts come late opens at its end or at the linked comment, and leaves the focus where the person put it",
    async run({ screen }) {
      const open = (at: string, late: number) => screen.run(async (at: string, late: number) => {
        orbit.clear();
        const text = "核对鸻鹬类物种页的翅长与体重标注。".repeat(6);
        const make = (i: number) => ({
          id: `m${i}`,
          author: { name: "林澈", kind: "person" as const },
          at: "2026-12-28T16:20:00+08:00",
          body: {
            key: `k${i}`,
            draw(el: HTMLElement, life: { after(ms: number, run: () => void): void; own(end: () => void): void }) {
              life.after(late + i * 7 % 40, () => {
                const p = el.ownerDocument.createElement("p");
                p.className = "orbit";
                p.textContent = `#${i} ${text}`;
                el.replaceChildren(p);
              });
              life.own(() => el.replaceChildren());
            },
          },
        });
        const list = orbit.state(Array.from({ length: 40 }, (_, i) => make(i)));
        Object.assign(window, { reply: () => { list.value = [...list.peek(), make(list.peek().length)]; } });
        orbit.stand("thr-long", () => orbit.h(orbit.Thread, { label: ["长讨论", "Long talk"], entries: list.value, ...(at ? { at } : {}) }), "width:420px;height:385px;overflow:auto");
        await new Promise(r => setTimeout(r, late + 400));
        const s = document.querySelector<HTMLElement>("#thr-long")!, b = s.getBoundingClientRect();
        const r = s.querySelector<HTMLElement>(`[data-id="${at}"]`)?.getBoundingClientRect();
        const there = at ? Boolean(r && r.bottom > b.top + 5 && r.top < b.bottom - 5) : s.scrollHeight - s.clientHeight - s.scrollTop < 3;
        return there ? "" : `${at || "end"} after ${late} ms`;
      }, at, late);
      const missed: string[] = [];
      for (const at of ["", "m36"]) for (const late of [0, 16, 16, 40, 60, 60]) missed.push(await open(at, late));
      assert.deepEqual(missed.filter(Boolean), []);

      const focus = () => screen.run(() => (document.activeElement as HTMLElement | null)?.dataset.entry ?? document.activeElement?.tagName);
      await open("m20", 60);
      assert.equal(await focus(), "m20");
      await screen.click({ x: 900, y: 600 });
      assert.equal(await focus(), "BODY");
      await screen.run(() => { (window as unknown as { reply(): void }).reply(); });
      await screen.rest(300);
      assert.equal(await focus(), "BODY", "a reply took the focus back");
      await screen.run(() => { delete (window as unknown as { reply?: unknown }).reply; });
    },
  },
  {
    name: "deleting a comment above keeps the visible entry anchored without offering Jump to latest, and late entries still open at firstUnread",
    async run({ screen }) {
      const result = await screen.run(async () => {
        const make = (i: number) => ({
          id: `m${i}`,
          at: `2026-10-08T09:${String(i % 60).padStart(2, "0")}:00Z`,
          author: { name: "林澈", kind: "person" as const },
          body: {
            key: `b${i}`,
            draw: (el: HTMLElement, life: { own(end: () => void): void }) => {
              const p = el.ownerDocument.createElement("p");
              p.className = "orbit";
              p.textContent = `Entry ${i}: paragraph text for anchoring stability across deletions above the viewport.`;
              el.replaceChildren(p);
              life.own(() => el.replaceChildren());
            },
          },
        });
        const wait = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const late = orbit.state<readonly ReturnType<typeof make>[]>([make(0), make(1)]);
        orbit.stand("thr-late-u", () => orbit.h(orbit.Thread, {
          label: ["延迟到达", "Late arrival"],
          entries: late.value,
          firstUnread: "m10",
        }), "width:420px;height:360px;overflow:auto");
        await wait();
        late.value = Array.from({ length: 42 }, (_, i) => make(i));
        await new Promise(r => setTimeout(r, 120));
        await wait();
        const lateStream = document.querySelector<HTMLElement>("#thr-late-u")!;
        const lateBox = lateStream.getBoundingClientRect();
        const m10Rect = lateStream.querySelector<HTMLElement>('[data-id="m10"]')?.getBoundingClientRect();
        const lateOpenedAtUnread = Boolean(m10Rect && Math.abs(m10Rect.top - lateBox.top) <= 0.5);
        const lateShowLatestBefore = document.querySelector("#thr-late-u .orbit-thread-latest-wrap") !== null;

        late.value = late.peek().filter(e => e.id !== "m10");
        await new Promise(r => setTimeout(r, 80));
        await wait();
        const latestAfterFirstUnreadDeleted = document.querySelector("#thr-late-u .orbit-thread-latest-wrap") !== null;
        orbit.clear();

        const list = orbit.state(Array.from({ length: 24 }, (_, i) => make(i)));
        orbit.stand("thr-del", () => orbit.h(orbit.Thread, {
          label: ["删除锚定", "Delete anchor"],
          entries: list.value, at: "m12",
        }), "width:420px;height:360px;overflow:auto");
        await new Promise(r => setTimeout(r, 80));
        await wait();
        const s = document.querySelector<HTMLElement>("#thr-del")!;
        s.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
        const targetItem = s.querySelector<HTMLElement>('[data-id="m12"]')!;
        s.scrollTop += targetItem.getBoundingClientRect().top - s.getBoundingClientRect().top - 90;
        await wait();
        const beforeTop = Math.round(s.querySelector<HTMLElement>('[data-id="m12"]')!.getBoundingClientRect().top - s.getBoundingClientRect().top);

        list.value = list.peek().filter(e => e.id !== "m2" && e.id !== "m3");
        await new Promise(r => setTimeout(r, 80));
        await wait();
        const afterTop = Math.round(s.querySelector<HTMLElement>('[data-id="m12"]')!.getBoundingClientRect().top - s.getBoundingClientRect().top);
        const latestAfterDeleteAbove = document.querySelector("#thr-del .orbit-thread-latest-wrap") !== null;

        list.value = list.peek().slice(0, -1);
        await new Promise(r => setTimeout(r, 80));
        await wait();
        const latestAfterDeleteLast = document.querySelector("#thr-del .orbit-thread-latest-wrap") !== null;

        list.value = [...list.peek(), make(99)];
        await new Promise(r => setTimeout(r, 80));
        await wait();
        const latestAfterNewAppend = document.querySelector("#thr-del .orbit-thread-latest-wrap") !== null;

        return {
          lateOpenedAtUnread,
          lateShowLatestBefore,
          latestAfterFirstUnreadDeleted,
          beforeTop,
          afterTop,
          drift: Math.abs(afterTop - beforeTop),
          latestAfterDeleteAbove,
          latestAfterDeleteLast,
          latestAfterNewAppend,
        };
      });
      assert.equal(result.lateOpenedAtUnread, true, `ui-33 late entries must open at firstUnread: ${JSON.stringify(result)}`);
      assert.equal(result.lateShowLatestBefore, false, `no latest before arrival: ${JSON.stringify(result)}`);
      assert.equal(result.latestAfterFirstUnreadDeleted, false, `deleting firstUnread must not show Jump to latest: ${JSON.stringify(result)}`);
      assert.ok(result.drift <= 2, `deleting above must keep reading anchor steady (drift ${result.drift}): ${JSON.stringify(result)}`);
      assert.equal(result.latestAfterDeleteAbove, false, `deleting above must not show Jump to latest: ${JSON.stringify(result)}`);
      assert.equal(result.latestAfterDeleteLast, false, `deleting last entry must not show Jump to latest: ${JSON.stringify(result)}`);
      assert.equal(result.latestAfterNewAppend, true, `real new entry must still show Jump to latest: ${JSON.stringify(result)}`);
    },
  },
  {
    name: "an interactive block keeps its distance from the text around it and from the next block",
    async run({ screen }) {
      await screen.run(() => {
        const block = () => orbit.createElement(orbit.InteractiveBlock, { kind: "form", title: ["表单", "Form"] });
        orbit.stand("blk-gap", () => [orbit.createElement("p", { class: "orbit" }, "before"), block(), block(), orbit.createElement("p", { class: "orbit" }, "after")], "width:420px;padding:12px");
      });
      await screen.rest(40);
      const gaps = await screen.run(() => {
        const [before, first, second, after] = [...document.querySelectorAll<HTMLElement>("#blk-gap > .orbit-root > *")].map(one => one.getBoundingClientRect());
        return [first!.top - before!.bottom, second!.top - first!.bottom, after!.top - second!.bottom].map(Math.round);
      });
      assert.ok(gaps.every(gap => gap >= 4), "the distances around the blocks: " + gaps);
    },
  },
  {
    name: "an entry whose text cannot be drawn says so in one line, and the other entries stay",
    async run({ screen }) {
      await screen.run(() => {
        const body = (text: string) => ({ key: text, draw(el: HTMLElement) { el.textContent = text; } }), person = { name: "林澈", kind: "person" as const };
        orbit.stand("thr-undrawn", () => orbit.h(orbit.Thread, { label: ["讨论", "Thread"], entries: [
          { id: "e1", author: person, body: body("第一条") },
          { id: "e2", author: person, body: { key: "bad", draw() { throw new Error("draw failed"); } } },
          { id: "e3", author: person, body: body("第三条") },
        ] }), "width:420px;height:420px;overflow:auto");
      });
      await screen.rest(60);
      const seen = await screen.run(() => ({ bodies: [...document.querySelectorAll("#thr-undrawn .orbit-thread-entry-body")].map(one => one.textContent), errors: orbit.errors.splice(0) }));
      assert.deepEqual(seen, { bodies: ["第一条", "这条记录的内容没能显示。", "第三条"], errors: ["draw failed"] });
    },
  },
  {
    name: "a resolved thread says so once, and the count of its entries stands beside the sign",
    async run({ screen }) {
      await screen.size(360, 600);
      await screen.run(() => {
        const body = (text: string) => ({ key: text, draw(el: HTMLElement) { el.textContent = text; } }), person = { name: "林澈", kind: "person" as const };
        orbit.stand("thr-done", () => orbit.h(orbit.Thread, { label: ["已解决讨论", "Resolved thread"], status: "resolved", onReopen: () => {}, entries: [1, 2, 3].map(n => ({ id: "e" + n, author: person, body: body("第 " + n + " 条") })) }), "width:360px");
      });
      await screen.rest(60);
      const row = await screen.run(() => {
        const toggle = document.querySelector<HTMLElement>("#thr-done .orbit-thread-resolved-toggle")!;
        return { said: (toggle.textContent!.match(/已解决|resolved/gi) ?? []).length, entries: toggle.textContent!.includes("3 条记录") };
      });
      assert.deepEqual(row, { said: 1, entries: true });
    },
  },
  {
    name: "the seal of a person mark stands on the middle of the name beside it, alone and in a picker",
    async run({ screen }) {
      await screen.run(() => {
        const value = orbit.state("a");
        orbit.stand("pm", () => [orbit.h(orbit.PersonMark, { name: "林澈", kind: "person", seal: true }), orbit.h(orbit.Picker, { label: ["负责人", "Assignee"], kind: "people", options: [{ id: "a", label: ["林澈", "Lin"], person: { name: "林澈", kind: "person" } }], value })], "width:400px;padding:20px");
      });
      await screen.rest(60);
      const offs = await screen.run(() => [...document.querySelectorAll("#pm .orbit-person-mark")].map(mark => {
        const seal = mark.querySelector(".orbit-person-mark-seal")!.getBoundingClientRect(), name = mark.querySelector(".orbit-person-mark-name")!.getBoundingClientRect();
        return Math.round(((seal.top + seal.bottom) / 2 - (name.top + name.bottom) / 2) * 10) / 10;
      }));
      assert.ok(offs.length >= 2 && offs.every(off => Math.abs(off) <= 1), "seal middle against name middle, in px: " + offs);
    },
  },
];
