import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const A = "Notes/Harbour.md", B = "Notes/Tide.md", C = "Notes/Quay.md";
const paragraph = (name: string, at: number) => `Paragraph ${at} about the ${name}, long enough to fill a line or two in the window of the note.`;
const BODY = ["# Harbour", "The fee is 40 crowns for every boat.", ...Array.from({ length: 30 }, (_, at) => paragraph("quay", at + 1)), "Skippers report cargo before the northern gate opens."].join("\n\n") + "\n";
const VIEW = '.workspace-leaf-content[data-type="orbit-comment.side"]';
const session = await openOrbitApp({ name: "comment-side", deadlineMs: 240_000, seedFiles: { [A]: BODY, [B]: "# Tide\n\nHigh water at six.\n", [C]: "# Quay\n\nNobody has said anything here.\n" } });
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params) as Promise<any>;
const hand = new Hand(send);

const size = (width: number, height = 800) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const note = (path: string) => hand.run(async path => { await (window as any).app.workspace.openLinkText(path, "", false); }, path);
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const until = <A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) => hand.until(label, test, ...all);
const shows = (label: string, ...all: readonly string[]) => until(label, (view, all) => { const text = document.querySelector<HTMLElement>(view)?.innerText ?? ""; return (all as string[]).every(words => text.includes(words)); }, VIEW, all as string[]);
const row = (words: string) => hand.reach(`the row "${words}"`, (view, words) => [...document.querySelectorAll<HTMLElement>(view + " [role=row]")].find(one => one.innerText.includes(words))?.querySelector("[class*=words]"), VIEW, words);
/** On these words of the open note, or on all of it. */
const comment = (path: string, words: string | null, ...said: readonly string[]) => hand.run(async (path, words, said) => {
  const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit;
  const { file } = (await me.call(orbit.named("document.ensure-key"), { path })).out, text = await app.vault.adapter.read(path) as string;
  const engine: any = words && await new Promise(resolve => { me.items(orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors"), (items: any[]) => { if (items[0]?.code) resolve(items[0].code); }); });
  const from = words ? text.indexOf(words) : 0, on = words ? { passages: [{ at: file, since: engine.see(file, text).version, span: { from, to: from + words.length } }] } : { item: file };
  const { thread } = (await me.call(orbit.named("comment.create"), { on, text: (said as string[])[0] })).out;
  for (const text of (said as string[]).slice(1)) await me.call(orbit.named("comment.reply"), { thread, text });
  return thread as string;
}, path, words, said as string[]);
const reply = (thread: string, text: string) => hand.run(async (thread, text) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("comment.reply"), { thread, text }); }, thread, text);
const inBox = () => hand.run(view => { const at = document.activeElement?.closest<HTMLElement>(view + " .orbit-composer"); return at ? at.querySelector<HTMLElement>(".cm-content")!.innerText.trim() : null; }, VIEW);
const same = (label: string, now: unknown, wanted: unknown) => { if (JSON.stringify(now) !== JSON.stringify(wanted)) throw new Error(`${label}: ${JSON.stringify(now)}`); };

const mobile = async (kind: "tablet" | "phone", width: number, height: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  await hand.run(() => { setTimeout(() => { const { app } = window as any; if (app.isMobile) location.reload(); else app.emulateMobile(true); }); }).catch(() => {});
  await new Promise(done => setTimeout(done, 1500));
  await until("the kernel runs", kind => !!(window as any).app?.plugins?.plugins?.orbit?.running && document.body.classList.contains("is-" + kind), kind);
  await pastFirstPage(hand);
};

let fee = "";
await walk(session, hand, "comment-side", async () => { await until("Obsidian stands", () => !!(window as any).app?.workspace?.layoutReady); }, [
  ["the sidebar lists the threads of the open note in the order of its text", async () => {
    await size(1100);
    await note(A);
    await comment(A, "Skippers report cargo", "Who checks the cargo?");
    fee = await comment(A, "40 crowns", "Is 40 right?", "The sheet says so");
    await comment(A, null, "Who keeps this page?");
    await comment(B, null, "Six or half past?", "The table says **six**");
    await command("comment.open-list");
    await shows("three threads", "Harbour", "Is 40 right?", "The sheet says so", "40 crowns", "Who checks the cargo?");
    const order = await hand.run(view => [...document.querySelectorAll<HTMLElement>(view + " [role=row][data-id]")].map(one => one.innerText.split("\n")[0]), VIEW);
    same("the order", order, ["Who keeps this page?", "Is 40 right?", "Who checks the cargo?"]);
    await hand.picture("1-list");
  }],
  ["it follows from note to note", async () => {
    await note(B);
    await shows("the other note", "Tide", "Six or half past?", "The table says six");
    await note(C);
    await shows("a note without comments", "Quay", "No comments on this note yet");
    await hand.picture("2-empty");
    await note(A);
    await shows("back", "Harbour", "Is 40 right?", "Who checks the cargo?");
  }],
  ["a press opens the thread and shows its passage beside it, and the keyboard stays", async () => {
    await row("Who checks the cargo?");
    await shows("the thread", "Who checks the cargo?", "Skippers report cargo");
    await until("the passage is in sight", () => { const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view; return editor.getSelection() === "Skippers report cargo"; });
    same("the keyboard", await hand.run(view => !!document.activeElement?.closest(view), VIEW), true);
    await hand.picture("3-thread");
    await hand.key("Escape", "Escape", 27);
    await shows("the way back", "Is 40 right?", "Who checks the cargo?");
  }],
  ["whoever writes a reply keeps his words and his place while others answer and resolve", async () => {
    await row("Is 40 right?");
    await hand.reach("the box", view => document.querySelector(view + " .orbit-composer .cm-content"), VIEW);
    await until("the box has the keyboard", view => !!document.activeElement?.closest(view + " .orbit-composer"), VIEW);
    await hand.type("Half a reply");
    await reply(fee, "It changed in March");
    await shows("the reply is there", "It changed in March");
    same("after a reply", await inBox(), "Half a reply");
    await hand.run(async thread => { const { orbit } = (window as any).app.plugins.plugins.orbit.running, { me } = orbit, { revision } = (await me.call(orbit.named("comment.get"), { thread })).out; await me.call(orbit.named("comment.resolve"), { thread }, { expect: revision }); }, fee);
    await shows("it is resolved", "a reply opens it again");
    same("after it was resolved", await inBox(), "Half a reply");
    await hand.type(" more");
    same("and one goes on writing", await inBox(), "Half a reply more");
    await hand.picture("4-writing");
  }],
  ["a mark in the note opens its thread here, not in a dialog", async () => {
    await hand.key("Escape", "Escape", 27);
    await hand.key("Escape", "Escape", 27);
    await shows("the list", "Who keeps this page?", "Resolved 1");
    await hand.run(() => { const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view, end = editor.lastLine(); editor.scrollIntoView({ from: { line: end, ch: 0 }, to: { line: end, ch: 0 } }, true); });
    await hand.reach("the mark", () => [...document.querySelectorAll('[data-orbit-mark-owner="comment.marks"]')].find(one => (one as HTMLElement).innerText.includes("Skippers")));
    await shows("its thread", "Who checks the cargo?");
    same("no dialog", await hand.run(() => document.querySelector(".orbit-dialog") === null), true);
  }],
  ["a word from another note is found in three steps, and what hides it is said", async () => {
    await hand.reach("the way back", view => [...document.querySelectorAll<HTMLElement>(view + " button")].find(one => one.innerText.trim() === "All threads"), VIEW);
    await shows("the list", "Resolved 1");
    await hand.run(view => { document.querySelector<HTMLElement>(view + " [role=row][tabindex='0']")!.focus(); }, VIEW);
    await hand.key("/", "Slash", 191);
    await until("the search has the keyboard", view => !!document.activeElement?.closest(view + " .orbit-page-find"), VIEW);
    await hand.type("half past");
    await shows("nothing fits here", "No thread fits", "In all notes and items: 1");
    await hand.picture("5-nothing-fits");
    await hand.press("everywhere", "In all notes and items: 1");
    await shows("found", "All comments", "Tide", "Six or half past?");
    await hand.picture("6-everywhere");
    await row("Six or half past?");
    await until("its note is open", path => (window as any).app.workspace.getActiveFile()?.path === path, B);
    await shows("the thread", "The table says six");
  }],
  ["after a restart it stands there again, with what was chosen and the words that weren’t sent", async () => {
    await note(A);
    await session.relaunch({ enableOrbit: false });
    await until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
    await size(1100);
    await shows("the same list", "All comments");
    await hand.reach("the menu", view => document.querySelector(view + " .orbit-page-more > button"), VIEW);
    await hand.press("this note again", "This note");
    await shows("the note", "Harbour");
    await hand.reach("clear the search", view => [...document.querySelectorAll<HTMLElement>(view + " button")].find(one => one.innerText.trim() === "Clear the filter"), VIEW);
    await shows("the draft", "Resolved 1");
    await hand.reach("the resolved ones", view => [...document.querySelectorAll<HTMLElement>(view + " button")].find(one => one.innerText.trim() === "Resolved 1"), VIEW);
    await shows("which has a draft", "Reply not sent");
    await row("Is 40 right?");
    await until("the words", view => document.querySelector<HTMLElement>(view + " .orbit-composer .cm-content")?.innerText.trim() === "Half a reply more", VIEW);
    await hand.picture("7-after-restart");
  }],
  ["forty threads and a long one stand at once, and the list keeps its place while others write", async () => {
    const page = await comment(C, null, "Question 1");
    for (let at = 2; at <= 39; at += 1) await comment(C, null, "Question " + at);
    await comment(C, null, "A long talk", ...Array.from({ length: 100 }, (_, at) => "Answer " + (at + 1) + " of a hundred, long enough to take more than one line in the sidebar"));
    await note(A);
    await shows("another note", "Harbour");
    const begun = Date.now();
    await note(C);
    await shows("the first of them", "Question 1", "Question 2");
    console.log("    forty threads after " + (Date.now() - begun) + " ms");
    const seen = new Set<string>(), turn = (by: number) => hand.run((view, by) => {
      const rows = () => [...document.querySelectorAll<HTMLElement>(view + " [role=row][data-id]")];
      let at = rows()[0]!.parentElement!;
      while (at.scrollHeight <= at.clientHeight + 1 || getComputedStyle(at).overflowY === "visible") at = at.parentElement!;
      at.scrollTop += by;
      return new Promise<string[]>(done => { setTimeout(() => done(rows().map(one => one.dataset["id"]!)), 80); });
    }, VIEW, by);
    for (let at = 0; at < 14; at += 1) for (const id of await turn(at ? 300 : 0)) seen.add(id);
    same("each has its row", seen.size, 40);
    await shows("the last of them", "Question 39", "A long talk");
    await turn(-1100);
    const first = () => hand.run(view => {
      const rows = [...document.querySelectorAll<HTMLElement>(view + " [role=row][data-id]")], top = document.querySelector(view + " .orbit-page-top")!.getBoundingClientRect().bottom;
      const at = rows.find(one => one.getBoundingClientRect().top >= top)!;
      return { id: at.dataset["id"], top: Math.round(at.getBoundingClientRect().top) };
    }, VIEW);
    await new Promise(done => setTimeout(done, 300));
    const before = await first();
    await reply(page, "An answer that arrives meanwhile, long enough to take more than one line in the sidebar");
    await new Promise(done => setTimeout(done, 600));
    same("its place", await first(), before);
    await hand.picture("11-forty");
    await turn(2000);
    const opened = Date.now();
    await row("A long talk");
    await until("the last answer", view => [...document.querySelectorAll<HTMLElement>(view + " [data-entry]")].some(one => one.innerText.includes("Answer 100 of")), VIEW);
    console.log("    a hundred answers after " + (Date.now() - opened) + " ms");
    await hand.picture("12-long");
    await hand.key("Escape", "Escape", 27);
  }],
  ["in a narrow sidebar nothing is cut off at the side", async () => {
    await hand.run(() => { (window as any).app.workspace.rightSplit.setSize(220); });
    await note(A);
    await shows("the thread that was open there", "Is 40 right?", "Half a reply more");
    await hand.picture("13-narrow-draft");
    const covered = () => hand.run(view => {
      const box = document.querySelector<HTMLElement>(view + " .orbit-composer .cm-content")!.getBoundingClientRect(), send = [...document.querySelectorAll<HTMLElement>(view + " .orbit-composer button")].filter(one => one.getClientRects().length).at(-1)!.getBoundingClientRect();
      return [...document.querySelectorAll<HTMLElement>(view + " .orbit-thread-foot-extra button")].map(one => one.getBoundingClientRect())
        .some(one => [box, send].some(under => one.left < under.right - 1 && one.right > under.left + 1 && one.top < under.bottom - 1 && one.bottom > under.top + 1));
    }, VIEW);
    same("an action lies over the words or the button", await covered(), false);
    await hand.reach("the way back", view => [...document.querySelectorAll<HTMLElement>(view + " button")].find(one => one.innerText.trim() === "All threads"), VIEW);
    await shows("the list", "Harbour", "Who checks the cargo?");
    const wide = () => hand.run(view => {
      const at = document.querySelector<HTMLElement>(view)!, edge = at.getBoundingClientRect().right + 1;
      return { width: Math.round(at.getBoundingClientRect().width), over: [...at.querySelectorAll<HTMLElement>("button, [role=row], .orbit-composer, .orbit-page-title")].filter(one => one.getClientRects().length && one.getBoundingClientRect().right > edge).map(one => one.className) };
    }, VIEW);
    same("the list", (await wide()).over, []);
    await hand.picture("13-narrow-list");
    await row("Who checks the cargo?");
    await shows("the thread", "Skippers report cargo");
    const { width, over } = await wide();
    console.log("    the sidebar is " + width + " px wide");
    same("the thread", over, []);
    same("an action lies over the box or the button", await covered(), false);
    await hand.picture("14-narrow-thread");
  }],
  ["on a tablet the list stands in the right drawer", async () => {
    await mobile("tablet", 820, 1180);
    await hand.press("the device is another one", "Keep as copy");
    await note(A);
    await command("comment.open-list");
    await shows("the list", "Harbour", "Who checks the cargo?");
    await until("the drawer rests", view => { const box = document.querySelector(view)!.getBoundingClientRect(); return box.right <= innerWidth && box.left > innerWidth * 0.3; }, VIEW);
    await hand.picture("15-tablet-list");
    await row("Who checks the cargo?");
    await shows("the thread", "Skippers report cargo");
    await hand.picture("16-tablet-thread");
  }],
  ["on a phone it is the right drawer", async () => {
    await mobile("phone", 390, 844);
    await note(A);
    await command("comment.open-list");
    await shows("the list", "Harbour", "Who checks the cargo?");
    await until("the drawer covers the note", view => { const { left, width } = document.querySelector(view)!.getBoundingClientRect(); return width > innerWidth * 0.6 && left >= 0 && left < innerWidth / 2; }, VIEW);
    await hand.picture("8-phone-list");
    await row("Who checks the cargo?");
    await shows("the thread", "Skippers report cargo");
    await hand.picture("9-phone-thread");
    await hand.reach("the passage", view => [...document.querySelectorAll<HTMLElement>(view + " .orbit-thread-passage-btn")].at(-1), VIEW);
    await until("the drawer gives way to the note", view => { const box = document.querySelector(view)?.getBoundingClientRect(); return !box || box.width === 0 || box.left >= innerWidth - 1; }, VIEW);
    await hand.picture("10-phone-note");
  }],
], /reading 'containerEl'/);
