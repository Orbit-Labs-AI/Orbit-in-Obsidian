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
