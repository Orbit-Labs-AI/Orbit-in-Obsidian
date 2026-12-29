import assert from "node:assert/strict";
import type { Bench } from "./gallery/bench.ts";
import { provePages } from "./kit/pages.ts";

declare const orbit: Bench;
declare const changeAfter: (text: string) => void, settle: () => void, calls: unknown[];

provePages({ diff: [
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
      return [root.querySelectorAll("button, img").length, ...["审核稿", "沈以宁", "<img src=x>", "CRLF"].map(s => root.textContent!.includes(s)),
        [...root.querySelectorAll("mark")].some(mark => mark.textContent === "冬")];
    }), [0, true, true, true, true, true]);
  } },
  { name: "the keyboard opens and closes a gap in a megabyte note without losing focus or drawing 10000 lines", async run({ screen }) {
    await screen.run(() => {
      const lines = Array.from({ length: 10_000 }, (_, i) => String(i) + "春".repeat(100));
      orbit.stand("long", () => orbit.h(orbit.Diff, { before: lines.join("\n"), after: lines.with(0, "夏").with(5000, "秋").with(-1, "冬").join("\n") }));
    });
    await screen.rest();
    const check = () => screen.run(() => [document.activeElement?.tagName, document.querySelector("details")?.open,
      document.querySelectorAll(".orbit-diff-row").length < 100, document.querySelectorAll("button").length]);
    await screen.run(() => document.querySelector("summary")!.focus());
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
    assert.deepEqual(await screen.run(() => [calls.length, !!document.querySelector(".orbit-diff-chosen"), !!document.querySelector("[role=alert]")]), [2, true, false]);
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
        await new Promise<void>(resolve => Object.assign(window, { settle: resolve }));
      } }));
    });
    await screen.rest();
    await screen.run(() => { for (const button of document.querySelectorAll<HTMLButtonElement>(".orbit-diff-hunk button")) button.click(); });
    await screen.rest();
    assert.equal(await screen.run(() => calls.length), 1);
    await screen.run(() => changeAfter("C"));
    await screen.rest();
    await screen.run(() => settle());
    await screen.rest();
    assert.deepEqual(await screen.run(() => [!!document.querySelector(".orbit-diff-chosen"), !!document.querySelector(".orbit-diff-reopened")]), [false, true]);
  } },
] });
