import type { Touch, TouchStep } from "../../e2e/touch.ts";

const place = ':is(.orbit-dialog, .orbit-margin-card[data-card="new"][data-open])';
const field = place + " .orbit-composer .cm-content";
const send = place + " .orbit-composer button:last-of-type";
const posted = ":is(.orbit-dialog, .orbit-margin-card[data-open]) [data-entry]";
const hasWords = (selector: string, words: string) => document.querySelector(selector)?.textContent === words;

async function open(hand: Touch) {
  await hand.run(async () => {
    const { app } = window as any;
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Forms.md"));
  });
  await hand.tap(".workspace-leaf.mod-active .markdown-source-view .cm-line");
  await hand.key("Home", "Home", 36);
  await hand.key("End", "End", 35, 8);
  const comment = ".orbit-selection-action button";
  await hand.target("Comment fits beside the selection", comment);
  await hand.tap(comment);
  await hand.until("the composer on Forms", selector => document.querySelector(selector), field);
}

export const comment: TouchStep = ["a finger sends one comment from the note", async hand => {
  const words = "Check the tide table 核对潮汐表";
  await open(hand);
  await hand.write(field, words);
  await hand.until("the words are in the composer", hasWords, field, words);
  await hand.visible("comment field above the keyboard", field);
  await hand.action(send, "Comment posts once above the keyboard", (selector, text) => {
    const entries = document.querySelectorAll(selector);
    return entries.length === 1 && !!entries[0]!.textContent?.includes(text);
  }, posted, words);
  await hand.keyboard(0);
  if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) {
    await hand.dismiss(".orbit-dialog");
  } else {
    await hand.tap(".orbit-margin-card[data-open] .orbit-composer .cm-content");
    await hand.key("Escape", "Escape", 27);
    await hand.until("the margin comment closes", () => !document.querySelector(".orbit-margin-card[data-open]"));
  }
}];
