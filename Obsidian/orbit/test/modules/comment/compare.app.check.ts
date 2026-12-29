import { walk } from "../../e2e/hand.ts";
import { sideWalk, VIEW } from "./side-walk.ts";

const FEES = "Notes/Fees.md";
const BODY = [
  "# Fees", "Boats must not pay 40 crowns in winter.", "| Boat | Fee |\n| --- | --- |\n| Anna | 45 |\n| Berta | 55 |", "The sum is $a^2 + b^2$ today.",
  "الرسوم ليست أربعين كرونة في الشتاء.", "```js\nif (fee !== 12) pay();\n```", "The last paragraph stays.", "Somewhere else entirely.",
].join("\n\n") + "\n";
const { session, hand, size, note, command, until, shows, row, comment, same, mobile } = await sideWalk("comment-compare", { [FEES]: BODY });

const change = (old: string, now: string) => hand.run(async (old, now) => {
  const { view } = (window as any).app.workspace.getLeavesOfType("markdown")[0], { editor } = view, at = editor.getValue().indexOf(old);
  if (at < 0) throw new Error("not in the note: " + old);
  editor.replaceRange(now, editor.offsetToPos(at), editor.offsetToPos(at + old.length));
  await view.save();
}, old, now);
const select = (words: string) => hand.run(words => {
  const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view, at = editor.getValue().indexOf(words);
  editor.setSelection(editor.offsetToPos(at), editor.offsetToPos(at + words.length));
}, words);
const pressed = (label: string, words: string) => hand.reach(label, (view, words) => [...document.querySelectorAll<HTMLElement>(view + " button")].find(one => one.getClientRects().length && [one.innerText.trim(), one.textContent!.trim(), one.getAttribute("aria-label")].includes(words as string)), VIEW, words);
const back = async () => { await pressed("the way back", "All threads"); await shows("the list", "Is 40 right?"); };
/** What the comparison marks in the words of then and in those of now, as far as a person sees it. */
const marked = (side: "before" | "after") => hand.run((view, side) => [...document.querySelectorAll<HTMLElement>(view + " .orbit-diff-line[data-side='" + side + "'] .orbit-diff-mark")].filter(one => {
  const { left, top, width, height } = one.getClientRects()[0]!;
  return one.contains(document.elementFromPoint(left + width / 2, top + height / 2));
}).map(one => one.innerText.trim()).filter(Boolean), VIEW, side);
const looked = async (says: string, before: readonly string[], after: readonly string[], picture: string) => {
  await shows("what became of it", says);
  await pressed("what it was", says);
  await until("the comparison", view => document.querySelector(view + " .orbit-diff-line"), VIEW);
  same("then", await marked("before"), before);
  same("now", await marked("after"), after);
  await hand.picture(picture);
};
/** Nothing stands out at the side, and then stands above now. */
const oneBelowTheOther = async () => {
  same("cut off", await hand.run(view => {
    const at = document.querySelector<HTMLElement>(view)!, edge = Math.min(at.getBoundingClientRect().right, innerWidth) + 1;
    return [...at.querySelectorAll<HTMLElement>("button, .orbit-diff, .orbit-diff-text, .orbit-thread-passage")].filter(one => one.getClientRects().length && one.getBoundingClientRect().right > edge).map(one => one.className);
  }, VIEW), []);
  same("one below the other", await hand.run(view => {
    const [then, now] = ["before", "after"].map(side => document.querySelector(view + " .orbit-diff-line[data-side='" + side + "']")!.getBoundingClientRect());
    return now!.top >= then!.bottom - 1;
  }, VIEW), true);
};

await walk(session, hand, "comment-compare", async () => { await until("Obsidian stands", () => !!(window as any).app?.workspace?.layoutReady); }, [
  ["a \"not\" that was taken out beside the commented number is seen", async () => {
    await size(1100);
    await note(FEES);
    await comment(FEES, "40 crowns", "Is 40 right?");
    await comment(FEES, "55", "Too much for Berta");
    await comment(FEES, "b^2", "Which b?");
    await comment(FEES, "أربعين كرونة", "Forty of them?");
    await comment(FEES, "fee !== 12", "Twelve what?");
    await comment(FEES, "last paragraph", "Why the last?");
    await command("comment.open-list");
    await shows("the list", "Is 40 right?", "Why the last?");
    await row("Is 40 right?");
    await shows("the thread", "40 crowns");
    same("unchanged it says nothing", await hand.run(view => document.querySelectorAll(view + " .orbit-thread-passage-unfold").length, VIEW), 0);
    await change("must not pay", "must pay");
    await looked("Same words, but the paragraph around them changed", ["not"], [], "1-not");
  }],
  ["changed words are another sentence, and the number is marked", async () => {
    await change("40 crowns", "45 crowns");
    await shows("another sentence", "Passage changed");
    await until("the number", view => [...document.querySelectorAll<HTMLElement>(view + " .orbit-diff-mark")].some(one => one.innerText.trim() === "45"), VIEW);
    same("then", await marked("before"), ["not", "40"]);
    same("now", await marked("after"), ["45"]);
    await hand.picture("2-changed");
    await back();
  }],
  ["a table, a formula, words from right to left and code are compared as they are written", async () => {
    for (const [thread, old, now, says, before, after, picture] of [
      ["Too much for Berta", "| Berta | 55 |", "| Berta | not 55 |", "Passage changed", [], ["not"], "3-table"],
      ["Which b?", "$a^2 + b^2$", "$a^2 - b^2$", "Same words, but the paragraph around them changed", ["+"], ["-"], "4-formula"],
      ["Forty of them?", "ليست ", "", "Same words, but the paragraph around them changed", ["ليست"], [], "5-right-to-left"],
      ["Twelve what?", "!== 12", "=== 12", "Passage changed", ["!"], ["="], "6-code"],
    ] as const) {
      await change(old, now);
      await row(thread);
      await looked(says, before, after, picture);
      await back();
    }
  }],
  ["a passage that was cut keeps its thread and says that there is no history, and comes back with its words", async () => {
    await row("Why the last?");
    await change("The last paragraph stays.\n\n", "");
    await shows("it is lost", "Not found again so far", "last paragraph");
    await pressed("why", "Not found again so far");
    await shows("no history", "There is no edit history to check");
    same("no empty comparison", await hand.run(view => document.querySelectorAll(view + " .orbit-diff").length, VIEW), 0);
    await hand.picture("7-gone");
    await hand.run(() => { (window as any).app.workspace.getLeavesOfType("markdown")[0].view.editor.undo(); });
    await until("nothing is wrong any more", view => !document.querySelector<HTMLElement>(view)!.innerText.includes("Not found again"), VIEW);
    await until("its mark is back", () => [...document.querySelectorAll<HTMLElement>('[data-orbit-mark-owner="comment.marks"]')].some(one => one.innerText.includes("last paragraph")));
  }],
  ["a passage is chosen anew, says who chose it, and leads back to the original", async () => {
    await hand.reach("what else can be done with the thread", view => [...document.querySelectorAll<HTMLElement>(view + " .orbit-thread-foot button")].filter(one => one.getClientRects().length && one.getAttribute("aria-label") === "More actions" || one.textContent!.trim() === "More actions").at(-1), VIEW);
    await hand.press("choose", "Choose the passage again");
    await select("Somewhere else");
    await command("comment.open-new");
    await shows("the offer", "Somewhere else");
    await pressed("take it", "It's this one");
    await shows("who chose it", "You chose the passage again", "Somewhere else");
    await until("the question has gone", view => ![...document.querySelectorAll<HTMLElement>(view + " button")].some(one => one.textContent!.trim() === "It's this one"), VIEW);
    await pressed("the story", "You chose the passage again");
    await shows("the original", "Original passage", "last paragraph");
    await hand.picture("8-chosen");
    await pressed("back", "Go back to the original");
    await until("it is the first again", view => { const text = document.querySelector<HTMLElement>(view)!.innerText; return text.includes("last paragraph") && !text.includes("You chose"); }, VIEW);
    await back();
  }],
  ["in a narrow sidebar then stands above now", async () => {
    await hand.run(() => { (window as any).app.workspace.rightSplit.setSize(220); });
    await command("comment.open-list");
    await row("Which b?");
    await pressed("what it was", "Same words, but the paragraph around them changed");
    await until("the comparison", view => document.querySelector(view + " .orbit-diff-line"), VIEW);
    await hand.picture("9-narrow");
    await oneBelowTheOther();
  }],
  ["and on a phone", async () => {
    await mobile("phone", 390, 844);
    await hand.press("the device is another one", "Keep as copy");
    await note(FEES);
    await command("comment.open-list");
    await row("Which b?");
    await pressed("what it was", "Same words, but the paragraph around them changed");
    await until("the comparison", view => document.querySelector(view + " .orbit-diff-line"), VIEW);
    await hand.picture("10-phone");
    await oneBelowTheOther();
  }],
], /reading 'containerEl'/);
