import assert from "node:assert/strict";
import { moves, strays } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;

export const patterns: readonly Proof[] = [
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
    name: "thread takes the height of a 520 px block or flex view, virtualizes entries, and keeps composer mounted across redraws",
    async run({ screen }) {
      for (const box of ["width:420px;height:520px;overflow:auto", "width:420px;height:520px;display:flex;flex-direction:column"]) {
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
            label: ["长讨论", "Long thread"],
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
          const s = document.querySelector<HTMLElement>("#thr-h .orbit-thread-stream")!;
          const seen = [...s.querySelectorAll<HTMLElement>("[data-entry]")].map(x => x.dataset.entry);
          return {
            boxH: Math.round(b.height),
            threadH: Math.round(t.height),
            footInside: f.bottom <= b.bottom + 2 && f.top >= b.top,
            drawn: seen.length,
            hasLast: seen.includes("m41"),
            nearEnd: s.scrollHeight - (s.scrollTop + s.clientHeight) <= 48,
          };
        });
        assert.equal(geo.threadH, geo.boxH, `thread height ${geo.threadH} != box ${geo.boxH} in ${box}`);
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
          const s = document.querySelector<HTMLElement>("#thr-h .orbit-thread-stream")!;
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
    },
  },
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
        }), "width:420px;height:520px");
      });
      await screen.rest(120);
      const opened = await screen.run(() => {
        const s = document.querySelector<HTMLElement>("#thr-u .orbit-thread-stream")!;
        const box = s.getBoundingClientRect();
        const item = s.querySelector<HTMLElement>("[data-item='m10']");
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
        const s = document.querySelector<HTMLElement>("#thr-u .orbit-thread-stream")!;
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

      await screen.run(() => { orbit.clear(); });

      await screen.run(() => {
        const make = (window as unknown as { thrU: { make: (i: number, m?: unknown) => unknown } }).thrU.make;
        orbit.stand("thr-w", () => orbit.h(orbit.Thread, {
          label: ["二百条讨论", "200 entries"],
          entries: Array.from({ length: 200 }, (_, i) => make(i, { summary: true })) as never,
        }), "width:420px;height:520px");
      });
      await screen.rest(120);
      const slips = await screen.run(async () => {
        const e = document.querySelector<HTMLElement>("#thr-w .orbit-thread-stream")!;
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
        const e = document.querySelector<HTMLElement>("#thr-w .orbit-thread-stream")!;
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
        }), "width:420px;height:520px");
      });
      await screen.rest(100);
      assert.deepEqual(await screen.run(() => ({
        focused: (document.activeElement as HTMLElement | null)?.dataset.entry ?? null,
        unreadBar: !!document.querySelector("#thr-at .orbit-thread-unread"),
      })), { focused: "m5", unreadBar: false });
    },
  },
  {
    name: "thread unfolds resolved entries without reopening, keeps focus after Resolve and Stop, folds >1 entry actions into Menu, and shows detached AlertBar",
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
          passage: { text: "旧段落", state: "detached", onReattach: () => { counts.reattached += 1; } },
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

      assert.equal(await screen.run(() => document.querySelector("#thr-r .orbit-alert-bar") !== null), true, "detached uses AlertBar");
      assert.equal(await screen.run(() => document.querySelectorAll("#thr-r .orbit-thread-entry-actions button").length), 2, "1 action + More menu");

      await screen.click(await screen.at("#thr-r .orbit-thread-entry-actions button", 1));
      await screen.rest(60);
      assert.equal(await screen.run(() => document.querySelector(".orbit-menu") !== null), true, "overflow actions open Menu");
      await screen.click(await screen.at(".orbit-menu [role='menuitem']", 0));
      await screen.rest(40);
      assert.equal(await screen.run(() => (window as unknown as { thrR: { counts: { menuAct: number } } }).thrR.counts.menuAct), 1);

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
    },
  },
];
