import assert from "node:assert/strict";
import type { Touch, TouchStep } from "../../e2e/touch.ts";

const field = ".orbit-dialog .orbit-composer .cm-content";
const send = ".orbit-dialog .orbit-composer button:last-of-type";
const hasWords = (selector: string, words: string) => document.querySelector(selector)?.textContent === words;

async function open(hand: Touch) {
  await hand.run(async () => {
    const { app } = window as any;
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Forms.md"));
  });
  await hand.command("comment.open-new");
  await hand.until("the composer on Forms", selector => document.querySelector(selector), field);
}

export const unsent = (age: number): TouchStep => [`both edits of the unsent comment survive Page.crash ${age ? "after " + age + " ms" : "without waiting"}`, async hand => {
  const first = "Words that nobody sent", last = " 没有发出的话", words = first + last;
  await open(hand);
  await hand.write(field, first);
  await hand.type(last);
  const typed = performance.now();
  assert.ok(await hand.run(hasWords, field, words), "the words never reached the editor before the kill");
  await hand.killAndReturn(typed, age);
  const drafts = await hand.run(async () => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    return (await orbit.me.call(orbit.named("editor.list-drafts"), { module: "comment" })).out.drafts.map((one: { preview: string }) => one.preview);
  });
  await open(hand);
  await hand.until("a draft in the reopened editor", (s, start) => document.querySelector(s)?.textContent?.startsWith(start), field, first);
  const restored = await hand.run(s => ({
    field: document.querySelector(s)?.textContent,
    sent: document.querySelectorAll(".orbit-dialog [data-entry]").length,
  }), field);
  await hand.picture("unsent");
  assert.deepEqual({ drafts, ...restored }, { drafts: [words], field: words, sent: 0 });
}];

export const comment: TouchStep = ["a finger sends one comment from the note", async hand => {
  const words = "Check the tide table 核对潮汐表";
  await open(hand);
  await hand.write(field, words);
  await hand.until("the words are in the composer", hasWords, field, words);
  await hand.visible("comment field above the keyboard", field);
  await hand.action(send, "Comment posts once above the keyboard", text => {
    const entries = document.querySelectorAll(".orbit-dialog [data-entry]");
    return entries.length === 1 && !!entries[0]!.textContent?.includes(text);
  }, words);
  await hand.keyboard(0);
  await hand.dismiss(".orbit-dialog");
}];
