import assert from "node:assert/strict";
import type { Decision } from "../../../src/ui/index.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";

declare const orbit: Bench;
declare const setDecisions: (value: readonly Decision[]) => void;
declare const changeAfter: (text: string) => void, settle: () => void, calls: unknown[];

export const diff: readonly Proof[] = [
  { name: "reading a review is literal, shows inner changes and has no buttons", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("review", () => orbit.h(orbit.Diff, {
        before: "---\nmeta:\n  name: 林澈\n---\n# 秋天\n<img src=x>\r\n",
        after: "---\nmeta:\n  name: 沈以宁\n---\n# 冬天\n<img src=x>\n",
        names: { before: ["审核稿", "Approved"], after: ["当前", "Current"] },
      }));
    });
    await screen.rest();
    assert.deepEqual(await screen.run(() => {
      const root = document.querySelector(".orbit-diff")!;
      return [root.querySelectorAll("button, img").length, ...["审核稿", "沈以宁", "<img src=x>", "Windows 换行", "普通换行", "CRLF"].map(s => root.textContent!.includes(s)),
        [...root.querySelectorAll("mark")].some(mark => mark.textContent === "冬")];
    }), [0, true, true, true, true, true, false, true]);
  } },
  { name: "one form has one heading: a line at the left above one column, or one name above each of two", async run({ screen }) {
    for (const wide of [false, true]) {
      await screen.run((wide: boolean) => {
        orbit.stand("heading", () => orbit.h(orbit.Diff, { before: "The fee rises.", after: "The fee rises with the tide." }));
        document.querySelector<HTMLElement>(".orbit-diff")!.style.width = wide ? "760px" : "480px";
      }, wide);
      await screen.rest();
      const { split, gap, second, half } = await screen.run(() => {
        const root = document.querySelector(".orbit-diff")!, box = root.getBoundingClientRect(), [first, after] = [...root.querySelectorAll(".orbit-diff-head > *")].map(one => one.getBoundingClientRect());
        return { split: root.hasAttribute("data-split"), gap: after!.left - first!.right, second: after!.left - box.left, half: box.width / 2 };
      });
      assert.equal(split, wide);
      if (wide) assert.ok(Math.abs(second - half) < 10, `above its column: ${second}/${half}`);
      else assert.ok(gap < 24, `beside the other name: ${gap}`);
    }
  } },
  { name: "the keyboard opens and closes a gap in a megabyte note without losing focus or drawing 10000 lines", async run({ screen }) {
    await screen.run(() => {
      const lines = Array.from({ length: 10_000 }, (_, i) => String(i) + "春".repeat(100));
      orbit.stand("long", () => orbit.h(orbit.Diff, { before: lines.join("\n"), after: lines.with(0, "夏").with(5000, "秋").with(-1, "冬").join("\n") }));
    });
    await screen.rest();
    const check = () => screen.run(() => [document.activeElement?.tagName, document.querySelector<HTMLDetailsElement>(".orbit-diff details")?.open,
      document.querySelectorAll(".orbit-diff-row").length < 100, document.querySelectorAll(".orbit-diff button").length]);
    await screen.run(() => document.querySelector<HTMLElement>(".orbit-diff summary")!.focus());
    await screen.key("Enter");
    await screen.rest();
    assert.deepEqual(await check(), ["SUMMARY", true, true, 0]);
    await screen.key(" ");
    await screen.rest();
    assert.deepEqual(await check(), ["SUMMARY", false, true, 0]);
  } },
  { name: "a refusal explains why, leaves both choices open and sends only the exact passage and choice", async run({ screen }) {
    await screen.run(() => {
      Object.assign(window, { calls: [] });
      orbit.stand("refuse", () => orbit.h(orbit.Diff, {
        before: "\uFEFF---\r\nstatus: draft\r\n---\n文", after: "\uFEFF---\r\nstatus: final\r\n---\n文",
        decide: async (...args) => {
          calls.push(args);
          if (calls.length === 1) throw new Error("Note changed on phone");
        },
      }));
    });
    await screen.rest();
    await screen.click(await screen.at(".orbit-diff-hunk button", 1));
    await screen.rest();
    assert.deepEqual(await screen.run(() => calls), [[{
      before: { from: 6, text: "status: draft\r\n" }, after: { from: 6, text: "status: final\r\n" },
    }, "after"]]);
    assert.deepEqual(await screen.run(() => [
      document.querySelector(".orbit-diff-hunk [role=alert]")?.textContent,
      document.querySelectorAll(".orbit-diff-hunk button:not([aria-disabled])").length,
      document.querySelector(".orbit-diff-chosen") === null,
    ]), ["Note changed on phone", 2, true]);
    await screen.click(await screen.at(".orbit-diff-hunk button"));
    await screen.rest();
    assert.deepEqual(await screen.run(() => [calls.length, !!document.querySelector(".orbit-diff-chosen"), !!document.querySelector(".orbit-diff [role=alert]")]), [2, true, false]);
  } },
  { name: "a choice stays when its ordinal changes, but not after the text changes or reverts", async run({ screen }) {
    await screen.run(() => {
      const next = orbit.state("A\nx\nB");
      Object.assign(window, { changeAfter: (text: string) => { next.value = text; } });
      orbit.stand("move", () => orbit.h(orbit.Diff, { before: "a\nx\nb", after: next.value, decide: async () => {} }));
    });
    await screen.rest();
    const choices = () => screen.run(() => [...document.querySelectorAll(".orbit-diff-hunk")].map(node => !!node.querySelector(".orbit-diff-chosen")));
    await screen.click(await screen.at(".orbit-diff-hunk button", 2));
    await screen.rest();
    assert.deepEqual(await choices(), [false, true]);
    await screen.run(() => changeAfter("a\nx\nB"));
    await screen.rest();
    assert.deepEqual(await choices(), [true]);
    await screen.run(() => changeAfter("a\nx\nC"));
    await screen.rest();
    assert.deepEqual(await choices(), [false]);
    assert.ok(await screen.run(() => document.querySelector(".orbit-diff-reopened")?.textContent));
    await screen.run(() => changeAfter("a\nx\nB"));
    await screen.rest();
    assert.deepEqual(await choices(), [false]);
  } },
  { name: "a late reply cannot settle a different passage and the other choice cannot race the first", async run({ screen }) {
    await screen.run(() => {
      const next = orbit.state("B");
      Object.assign(window, { calls: [], changeAfter: (text: string) => { next.value = text; } });
      orbit.stand("race", () => orbit.h(orbit.Diff, { before: "a", after: next.value, decide: async (passage, choice) => {
        calls.push({ passage, choice });
        if (calls.length === 1) await new Promise<void>(resolve => Object.assign(window, { settle: resolve }));
      } }));
    });
    await screen.rest();
    await screen.run(() => { for (const button of document.querySelectorAll<HTMLButtonElement>(".orbit-diff-hunk button")) button.click(); });
    await screen.rest();
    assert.equal(await screen.run(() => calls.length), 1);
    await screen.run(() => changeAfter("C"));
    await screen.rest();
    assert.deepEqual(await screen.run(() => [!!document.querySelector(".orbit-diff-chosen"), !!document.querySelector(".orbit-diff-reopened")]), [false, true]);
    await screen.click(await screen.at(".orbit-diff-hunk button"));
    await screen.rest();
    await screen.run(() => settle());
    await screen.rest();
    assert.deepEqual(await screen.run(() => [calls.length, !!document.querySelector(".orbit-diff-chosen"), !!document.querySelector(".orbit-diff-reopened")]), [2, true, false]);
  } },
  { name: "live decisions are authoritative, including a later withdrawal, without adding buttons to a review", async run({ screen }) {
    await screen.run(() => {
      const decided = orbit.state<readonly Decision[]>([]);
      Object.assign(window, { setDecisions: (value: readonly Decision[]) => { decided.value = value; } });
      orbit.stand("live", () => orbit.h(orbit.Diff, { before: "甲", after: "乙", decided }));
    });
    const view = () => screen.run(() => [!!document.querySelector(".orbit-diff-chosen"), !!document.querySelector(".orbit-diff-reopened"), !!document.querySelector(".orbit-diff button")]);
    const decision = { passage: { before: { from: 0, text: "甲" }, after: { from: 0, text: "乙" } }, choice: "after" } as const;
    await screen.run(d => setDecisions([d]), decision);
    await screen.rest();
    assert.deepEqual(await view(), [true, false, false]);
    await screen.run(d => setDecisions([d]), { ...decision, passage: { ...decision.passage, after: { from: 0, text: "丙" } } });
    await screen.rest();
    assert.deepEqual(await view(), [false, true, false]);
    await screen.run(() => setDecisions([]));
    await screen.rest();
    assert.deepEqual(await view(), [false, false, false]);
  } },
  { name: "the last of 10000 changes is reachable and selecting text in split view excludes the opposite side", async run({ screen }) {
    await screen.run(() => {
      const all = (prefix: string) => Array.from({length: 10_000}, (_, i) => prefix + i).join("\n");
      orbit.stand("edits", () => orbit.h(orbit.Diff, { before: all("before "), after: all("after ") }), "height:480px;overflow:auto;width:740px");
    });
    await screen.rest();
    await screen.run(() => { const box = document.getElementById("edits")!; box.scrollTop = box.scrollHeight; });
    await screen.rest(80);
    assert.deepEqual(await screen.run(() => [
      document.querySelector(".orbit-diff")!.textContent!.includes("after 9999"),
      document.querySelectorAll(".orbit-diff-row").length < 100,
    ]), [true, true]);
    await screen.click(await screen.at('.orbit-diff-row:nth-last-child(2) .orbit-diff-line[data-side="before"]'));
    assert.equal(await screen.run(() => getComputedStyle(document.querySelector('.orbit-diff-line[data-side="after"]')!).userSelect), "none");
  } },
  { name: "clicking an unfolded block keeps keyboard focus in the diff and folds it back", async run({ screen }) {
    await screen.run(() => {
      const lines = Array.from({ length: 60 }, (_, i) => `row ${i} ` + "x".repeat(120));
      orbit.stand("fold", () => orbit.h(orbit.Diff, { before: lines.join("\n"), after: lines.with(0, "changed").join("\n") }), "height:360px;overflow:auto;width:700px");
    });
    await screen.rest();
    const state = () => screen.run(() => {
      const details = document.querySelector<HTMLDetailsElement>(".orbit-diff details")!;
      return { tag: document.activeElement?.tagName ?? "", inside: Boolean(document.activeElement?.closest(".orbit-diff")), open: details.open, rows: document.querySelectorAll(".orbit-diff-row").length };
    });
    const closed = await state();
    assert.equal(closed.open, false);
    await screen.click(await screen.at(".orbit-diff summary"));
    await screen.rest();
    const opened = await state();
    assert.deepEqual([opened.tag, opened.inside, opened.open], ["SUMMARY", true, true]);
    assert.ok(opened.rows > closed.rows);
    await screen.click(await screen.at(".orbit-diff summary"));
    await screen.rest();
    const folded = await state();
    assert.deepEqual([folded.tag, folded.inside, folded.open], ["SUMMARY", true, false]);
    assert.equal(folded.rows, closed.rows);
  } },
  { name: "a change behind character 2000 of a long line is marked on both sides", async run({ screen }) {
    await screen.run(() => {
      const before = Array.from({ length: 620 }, () => "keep"), after = [...before];
      before[470] = "oldword";
      after[470] = "newword";
      orbit.stand("wide", () => orbit.h(orbit.Diff, { before: before.join(" "), after: after.join(" ") }), "height:360px;overflow:auto;width:700px");
    });
    await screen.rest();
    assert.deepEqual(await screen.run(() => {
      const marks = [...document.querySelectorAll(".orbit-diff-row[data-changed] mark")].map(mark => mark.textContent);
      const text = document.querySelector(".orbit-diff-row[data-changed] .orbit-diff-text")!.textContent!;
      return [marks.includes("oldword"), marks.includes("newword"), text.includes("keep keep"), text.length > 2500];
    }), [true, true, true, true]);
  } },
  { name: "each passage's decision buttons have their own accessible label with the line", async run({ screen }) {
    await screen.run(() => {
      const before = Array.from({ length: 30 }, (_, i) => `line ${i}`);
      const after = before.with(1, "line one changed").with(25, "line twenty-five changed");
      orbit.stand("decide", () => orbit.h(orbit.Diff, { before: before.join("\n"), after: after.join("\n"), decide: async () => {} }), "width:700px");
    });
    await screen.rest();
    const labels = await screen.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-diff-hunk .orbit-button")].map(button => {
      const id = button.getAttribute("aria-labelledby");
      const named = id ? button.ownerDocument.getElementById(id)?.textContent : button.getAttribute("aria-label");
      return named ?? button.textContent ?? "";
    }));
    assert.equal(labels.length, 4, JSON.stringify(labels));
    assert.equal(new Set(labels).size, 4, JSON.stringify(labels));
    assert.ok(labels.every(label => /第 \d+ 行/.test(label)), JSON.stringify(labels));
    assert.ok(labels.some(label => label.includes("第 2 行")) && labels.some(label => label.includes("第 26 行")), JSON.stringify(labels));
  } },
  { name: "an added empty line stays empty and only a line-ending change is named in words", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("blank", () => orbit.h(orbit.Diff, { before: "one\ntwo", after: "one\n\ntwo" }));
    });
    await screen.rest();
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-diff-row")].map(row => ({
      no: row.querySelector(".orbit-diff-no")?.textContent,
      text: row.querySelector('.orbit-diff-line[data-side="after"] .orbit-diff-text')?.textContent,
    })).filter(row => row.no?.includes("+"))), [{ no: "2 +", text: "" }]);
    await screen.run(() => { orbit.clear(); });
    await screen.run(() => {
      orbit.stand("ends", () => orbit.h(orbit.Diff, { before: "same\r\nchanged old\r\n", after: "same\nchanged new\n" }));
    });
    await screen.rest();
    assert.deepEqual(await screen.run(() => [...document.querySelectorAll(".orbit-diff-row")].map(row => [...row.querySelectorAll(".orbit-diff-line")].map(line => line.querySelector(".orbit-diff-text")?.textContent ?? ""))), [
      ["same Windows 换行", "same 普通换行"],
      ["changed old", "changed new"],
    ]);
  } },
];
