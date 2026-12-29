import assert from "node:assert/strict";
import type { Bench } from "./gallery/bench.ts";
import { provePages } from "./kit/pages.ts";

declare const orbit: Bench;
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
] });
