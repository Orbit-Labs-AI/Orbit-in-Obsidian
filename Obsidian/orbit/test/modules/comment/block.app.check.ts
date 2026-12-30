import { openOrbitMenu, walk } from "../../e2e/hand.ts";
import { tabTo } from "./surfaces.ts";
import { sideWalk } from "./side-walk.ts";

const NOTE = "Notes/Blocks.md", LONG = "Notes/Long.md";
const BODY = [
  "# Harbour", "Boats leave before noon.", "## Fees", "- one boat\n  - in winter\n- two boats\n- three boats", "The fee is due.", "| Boat | Fee |\n| --- | --- |\n| Anna | 40 |",
  "$$\na^2 + b^2\n$$", "> [!note] Mind\n> the gate", "```js\npay();\n```", "## Crew", "The crew is small.",
].join("\n\n") + "\n";
const lines = Array.from({ length: 5_000 }, (_, at) => at % 40 ? "- item " + at + " with some words" : "\n## Part " + at + "\n").join("\n");
const { session, hand, finger, send, size, note, command, until, same, mobile } = await sideWalk("comment-block", { [NOTE]: BODY, [LONG]: lines });

const mode = (wanted: "live" | "source" | "preview") => hand.run(async wanted => {
  const leaf = (window as any).app.workspace.getLeavesOfType("markdown")[0], state = leaf.getViewState();
  await leaf.setViewState({ ...state, state: { ...state.state, mode: wanted === "preview" ? "preview" : "source", source: wanted === "source" } }, { focus: true });
  await new Promise(done => setTimeout(done, 400));
}, wanted);
const caret = (words: string) => hand.run(words => { const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view; editor.focus(); editor.setCursor(editor.offsetToPos(editor.getValue().indexOf(words))); }, words);
const cursor = () => hand.run(() => { const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view; return editor.posToOffset(editor.getCursor()); });
const says = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-note-strip .orbit-sentence-pattern")?.innerText ?? "");
const chosen = (words: string) => until("it is " + words, words => document.querySelector<HTMLElement>(".orbit-note-strip .orbit-sentence-pattern")?.innerText === words, words);
const begin = async () => { await command("comment.open-on-block"); await until("somebody chooses", () => document.activeElement?.classList.contains("orbit-note-strip")); };
const key = (name: string, shift = false) => hand.key(name, name, ({ ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Enter: 13, Escape: 27, End: 35, Home: 36 } as Record<string, number>)[name], shift ? 8 : 0);
const down = async (to: string) => { for (let at = 0; at < 20 && !(await says()).startsWith(to); at += 1) await key("ArrowDown"); if (!(await says()).startsWith(to)) throw new Error("no " + to + " below: " + await says()); };
/** The frame lies around these drawn elements and around nothing else. */
const framed = (label: string, selector: string, words: readonly string[] = [""]) => until("the frame lies around " + label, (selector, words) => {
  const frame = document.querySelector<HTMLElement>(".orbit-note-frame"), all = [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active :is(" + selector + ")")].filter(one => one.getClientRects().length && (words as string[]).some(part => one.innerText.includes(part)));
  if (!frame || frame.hidden || !all.length) return false;
  const box = frame.getBoundingClientRect(), top = Math.min(...all.map(one => one.getBoundingClientRect().top)), bottom = Math.max(...all.map(one => one.getBoundingClientRect().bottom));
  return Math.abs(box.top - top) < 24 && Math.abs(box.bottom - bottom) < 24 && box.width > 100;
}, selector, words as string[]);
/** The box is open on exactly this, and closes again without a word. */
const draft = '.orbit-margin-card[data-open][data-card="new"]';
const box = async (words: readonly string[], picture?: string) => {
  await until("the new margin composer has the keyboard", draft => document.activeElement?.closest(draft + " .orbit-composer"), draft);
  const expand = draft + ' .orbit-thread-passage .orbit-thread-fold-btn[aria-expanded="false"]';
  if (await hand.run(selector => Boolean(document.querySelector(selector)), expand)) {
    await tabTo(session, expand, true);
    await key("Enter");
  }
  await until("the box on " + words.join(", "), (draft, words) => {
    const quote = document.querySelector<HTMLElement>(draft + " .orbit-thread-passage-text")?.innerText ?? "";
    return words.every(one => quote.includes(one));
  }, draft, words);
  same("nobody is choosing any more", await hand.run(() => document.querySelectorAll(".orbit-note-strip, .orbit-note-frame").length), 0);
  if (picture) await hand.picture(picture);
  await key("Escape");
  await until("the box is closed", () => !document.querySelector(".orbit-margin-card[data-open], .orbit-dialog"));
};
/** Obsidian saves later, so what stands in the window counts as well. */
const unchanged = async () => { same("the note in the window", await hand.run(() => (window as any).app.workspace.getLeavesOfType("markdown")[0].view.getViewData()), BODY); same("the note", (await session.readVaultFile(NOTE)).text, BODY); };
const fromTheTop = async () => { await begin(); await key("Home"); };
const byKey = async (drawn: { readonly table: string; readonly formula: string; readonly item: string; readonly picture: string }) => {
  await fromTheTop();
  await down("Table");
  await framed("the table", drawn.table);
  await hand.picture(drawn.picture + "-table");
  await key("Enter");
  await box(["Anna", "40"]);
  await fromTheTop();
  await down("Formula");
  await framed("the formula", drawn.formula);
  await key("Enter");
  await box(["a^2 + b^2"]);
  await fromTheTop();
  await down("List item");
  await key("ArrowDown");
  await key("ArrowDown");
  await framed("one item", drawn.item, ["two boats"]);
  await key("ArrowDown", true);
  await chosen("2 blocks · Harbour › Fees");
  await framed("two items", drawn.item, ["two boats", "three boats"]);
  await hand.picture(drawn.picture + "-items");
  await key("Enter");
  await box(["two boats", "three boats"], drawn.picture + "-box");
  await fromTheTop();
  await down("Table");
  await key("ArrowLeft");
  await chosen("Section · Harbour");
  await hand.picture(drawn.picture + "-section");
  await key("Enter");
  await box(["Fees"]);
  await unchanged();
};

await walk(session, hand, "comment-block", async () => { await until("Obsidian stands", () => !!(window as any).app?.workspace?.layoutReady); }, [
  ["in Live Preview a table, a formula, two items and a section are taken by key alone", async () => {
    await size(1100);
    await note(NOTE);
    await caret("Boats leave");
    await byKey({ table: ".cm-table-widget, table", formula: ".math-block, mjx-container[display]", item: ".cm-line", picture: "1-live" });
  }],
  ["Escape leaves nothing behind, and the caret stands where it stood", async () => {
    await caret("small.");
    const before = await cursor();
    await begin();
    await key("ArrowUp");
    await key("Escape");
    await until("nothing is left", () => !document.querySelector(".orbit-note-strip, .orbit-note-frame") && !!document.activeElement?.closest(".cm-content"));
    same("the caret", await cursor(), before);
    await begin();
    await hand.type("Not into the note");
    await key("Escape");
    await unchanged();
  }],
  ["in source mode too", async () => {
    await mode("source");
    await caret("The fee is due");
    await begin();
    await key("ArrowDown");
    await chosen("Table · Harbour › Fees");
    await framed("the lines of the table", ".cm-line", ["| Boat", "| ---", "| Anna"]);
    await key("Enter");
    await box(["Anna"]);
    await mode("live");
  }],
  ["in the reading view by key alone", async () => {
    await mode("preview");
    await byKey({ table: "table", formula: ".math-block, mjx-container[display]", item: "li", picture: "2-reading" });
  }],
  ["and there with the pointer: a press chooses, a second one opens the box", async () => {
    await begin();
    await hand.reach("the callout", () => document.querySelector(".markdown-preview-view .callout-content p"));
    await chosen("Callout · Harbour › Fees");
    await framed("the callout", ".callout");
    await hand.reach("an item", () => [...document.querySelectorAll(".markdown-preview-view li")].find(one => (one as HTMLElement).innerText === "in winter"));
    await chosen("List item · Harbour › Fees");
    await framed("the inner item", "li li", ["in winter"]);
    await key("Enter");
    await box(["in winter"]);
    await mode("live");
  }],
  ["the menu of the editor leads to both ways of commenting", async () => {
    await caret("The fee is due");
    const at = await hand.run(() => { const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(one => one.innerText.includes("The fee is due"))!.getBoundingClientRect(); return { x: line.left + 20, y: line.top + line.height / 2 }; });
    await hand.click(at.x, at.y, "right");
    await openOrbitMenu(hand);
    await until("both stand there", () => {
      const text = [...document.querySelectorAll<HTMLElement>(".menu")].filter(one => one.getClientRects().length).map(one => one.innerText).join("\n");
      return text.includes("Choose a block and comment on it") && text.includes("Comment on the selection or the note");
    });
    await hand.picture("3-menu");
    await hand.press("choose", "Choose a block and comment on it");
    await chosen("Paragraph · Harbour › Fees");
    await key("Escape");
  }],
  ["five thousand lines wait for nobody", async () => {
    await note(LONG);
    await until("the long note", () => (window as any).app.workspace.getActiveFile()?.path === "Notes/Long.md");
    await caret("item 2501 ");
    const took = await hand.run(async () => {
      const begun = performance.now();
      (window as any).app.commands.executeCommandById("orbit:comment.open-on-block");
      while (!document.querySelector(".orbit-note-strip .orbit-sentence-pattern")) await new Promise(done => setTimeout(done, 1));
      const start = performance.now() - begun, strip = document.querySelector(".orbit-note-strip")!, each: number[] = [];
      for (const name of ["ArrowDown", "ArrowDown", "ArrowLeft", "ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "End", "Home", "ArrowDown"]) {
        const at = performance.now();
        strip.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
        each.push(performance.now() - at);
        await new Promise(done => requestAnimationFrame(() => done(0)));
      }
      return { start: Math.round(start), worst: Math.round(Math.max(...each)) };
    });
    console.log("    it begins after " + took.start + " ms, and the slowest key takes " + took.worst + " ms");
    if (took.start > 400 || took.worst > 50) throw new Error("too slow: " + JSON.stringify(took));
    await key("Escape");
  }],
  ["on a phone a finger does the same, on buttons of 44 px", async () => {
    await mobile("phone");
    await note(NOTE);
    await begin();
    const { x, y } = await hand.run(() => { const one = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(line => line.innerText.includes("two boats"))!.getBoundingClientRect(); return { x: one.left + 60, y: one.top + one.height / 2 }; });
    await send("Input.synthesizeTapGesture", { x, y, duration: 50, gestureSourceType: "touch" });
    const selection = '.orbit-note-strip button[aria-haspopup="menu"]';
    const selected = (name: string) => until("the selected blocks: " + name, (selector, name) =>
      document.querySelector<HTMLElement>(selector)?.innerText.trim() === name, selection, name);
    const checkTargets = async (selector: string) => {
      const small = await hand.run(selector => [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).map(one => {
        const { width, height, left, right } = one.getBoundingClientRect();
        return { name: one.getAttribute("aria-label") ?? one.innerText, width: Math.round(width), height: Math.round(height), out: left < 0 || right > innerWidth };
      }).filter(one => one.width < 44 || one.height < 44 || one.out), selector);
      same("too small or cut off", small, []);
    };
    await selected("List item · Harbour › Fees");
    await framed("the item", ".cm-line", ["two boats"]);
    await checkTargets(".orbit-note-strip button");
    await hand.picture("4-phone");
    await finger.tap(selection);
    const more = '[role="menu"] [role="menuitem"][data-line="more"]';
    await until("the selection menu offers the next block", selector => document.querySelector<HTMLElement>(selector)?.innerText.trim() === "Add the next block", more);
    await checkTargets('[role="menu"] [role="menuitem"]');
    await finger.tap(more);
    await selected("2 blocks · Harbour › Fees");
    await framed("both items", ".cm-line", ["two boats", "three boats"]);
    const take = '.orbit-note-strip button[data-tone="main"]';
    await until("Comment is the main action", selector => document.querySelector<HTMLElement>(selector)?.innerText.trim() === "Comment", take);
    await checkTargets(".orbit-note-strip button");
    await finger.tap(take);
    await until("the box quotes both items", () => document.querySelector<HTMLElement>(".orbit-dialog .orbit-thread-passage-text")?.innerText.trim().replace(/\s+/g, " ") === "two boats three boats");
    await unchanged();
    await hand.picture("5-phone-box");
  }],
], /reading 'containerEl'/);
