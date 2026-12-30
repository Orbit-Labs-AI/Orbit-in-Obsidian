import type { WalkWindow } from "./window.ts";
import { chmodSync, statSync } from "node:fs";
import { digest } from "../../../src/kernel/index.ts";
import { MOD, pastFirstPage } from "../hand.ts";
import { type State, button, differs, ENTER, moved, previous, person, shows, wait, words } from "./kit.ts";

declare const window: WalkWindow;

const NOTE = "Harbour.md", OWN = "私有/Pay.md", SECOND = "私有/Second.md";
const FIRST = "Print the harbour guide", CHILD = "Check the tide table", AFTER = "Send out the winter report", TRASH = "A task that went to the trash", LATER = "A task written after the update", BLANK = "A task I have not finished";
const TEXT = "Bring **40 copies** to the kiosk", UNSENT = "half a reply about winter", LOST = "These words cannot be saved now", FAILS = "This comment cannot be sent now", DRAFTS = ["document.snapshot"];
const it = await person("update", { [NOTE]: "# Harbour fees\n\nThe **fee** for small boats is 40 crowns a night.\n", [OWN]: "# Pay\n\nSynthetic text.\n" });
const { hand, ok, say, step } = it, entries = () => hand.run(() => document.querySelectorAll(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]").length), box = ".orbit-dialog .orbit-composer .cm-content, .orbit-margin-card[data-open] .orbit-composer .cm-content", rowSel = ".orbit-dialog .orbit-list-line[data-kind='row'], .orbit-dialog .orbit-item-link, .orbit-margin .orbit-margin-brief, .orbit-margin .orbit-margin-mark";
const send = async (text: string) => {
  const was = await entries();
  await hand.type(text);
  await wait(200);
  await hand.key(...ENTER, MOD);
  await hand.until("sent: " + text, was => document.querySelectorAll(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]").length > was, was);
  await wait(400);
};

await it.all(async () => {
  it.install(previous());
  await it.start(true);
  await pastFirstPage(hand);
  await step("settings in the old package", async () => {
    await it.writing();
    await hand.reach("the word", words, ".setting-item", "Orbit's export");
    await hand.reach("the other choice", button, "body", "Obsidian's own export");
    await hand.until("the sentence follows", shows, ".setting-item", "opens Obsidian's own export");
    await hand.run(() => { window.app.setting.close(); });
    await wait(300);
  });
  await step("tasks in the old package", async () => {
    await it.command("orbit:board.open");
    await hand.until("the board", () => document.querySelector(".orbit-page-body input"));
    await it.into("the field of the empty board", ".orbit-page-body input");
    await hand.type(FIRST);
    await hand.key(...ENTER);
    await wait(800);
    await it.openTask(FIRST);
    await it.into("the description", ".orbit-dialog .orbit-text", 1);
    await hand.type(TEXT);
    await it.leave();
    await it.until("the description", async () => Object.values((await it.state()).words!)[0] === TEXT);
    const first = Object.keys((await it.state())["task.tasks"]!)[0]!;
    await it.call("task.create", { title: CHILD, parent: first });
    await it.call("task.create", { title: AFTER });
    await it.call("task.create", { title: TRASH });
    await it.openTask(TRASH);
    await it.press("All actions");
    await wait(400);
    await it.press("Delete", "body");
    await wait(500);
    if (!Object.values((await it.state()).trash!).includes(TRASH))
      await it.press("Delete", "body");
    await it.until("it is in the trash", async () => Object.values((await it.state()).trash!).includes(TRASH));
    await it.leave();
    await it.call("decision.create", { question: "Which printer do we order from?", options: [{ words: "North Press" }, { words: "Lotus Print" }] });
    await it.command("orbit:task.new");
    await hand.until("a new task", () => document.querySelector(".orbit-dialog")?.contains(document.activeElement));
    await hand.type(BLANK);
    await wait(700);
    await it.leave();
  });
  await step("comments in the old package", async () => {
    await it.comments(NOTE);
    await send("The **fee** rises to *45 crowns*");
    await it.into("the reply", box);
    await send("Confirmed");
    await it.into("the reply", box);
    await hand.type(UNSENT);
    await wait(900);
    await it.leave();
    await it.comments(OWN);
    await send("The zephyrine pay is private");
    await it.into("the reply", box);
    await hand.type("an unsent zephyrine line");
    await wait(900);
    await it.leave();
  });
  const stateWithDigests = async () => {
    const state = await it.state();
    const originals = await hand.run(async () => {
      const { orbit } = window.app.plugins.plugins.orbit.running;
      const values: [
        string,
        string,
        string,
        string
      ][] = [];
      for (const id of ["task.tasks", "editor.drafts", "decision.decisions"]) {
        if (!orbit.store.has({ id }))
          continue;
        const table = orbit.store.table({ id });
        for (const row of table.all())
          for (const [field, value] of Object.entries(row)) {
            if (!value || typeof value !== "object" || !("long" in value) || value.long !== true || "digest" in value)
              continue;
            const { text } = await orbit.me.text(table.of, row.key, field);
            values.push([id, row.key, field, text]);
          }
      }
      return values;
    });
    for (const [id, key, field, text] of originals) {
      const saved = ((state[id]!)[key] as Record<string, {
        digest?: string;
      }>)[field];
      if (!saved)
        throw Error("The record is missing its long field: " + field);
      saved.digest = digest(text);
    }
    return state;
  };
  const s0 = await stateWithDigests();
  say("records in the old package", it.counts(s0));
  it.errors("old package");
  await it.session.quit();
  const f0 = it.disk();
  it.install(it.fresh);
  await it.start();
  await wait(2500);
  say("what the updated package says", await it.said());
  await it.shot("updated");
  if (await hand.run(() => !!document.querySelector(".orbit-setting-sheet"))) {
    await hand.press("the page after the update", "Start").catch(() => it.leave());
    await wait(500);
  }
  const voteDefaults = { asked: null, several: false, own: false, voters: [], quorum: null, ballots: {}, majority: false, tieBreaker: null, applied: null, objections: {} };
  const stripAdded = (oldMap: Record<string, unknown> = {}, nextMap: Record<string, unknown> = {}, defaults: Record<string, unknown>) => Object.fromEntries(Object.entries(nextMap).map(([k, v]) => {
    if (!v || typeof v !== "object")
      return [k, v];
    const prev = oldMap[k], out: Record<string, unknown> = { ...v };
    for (const [f, d] of Object.entries(defaults))
      if (!(prev && typeof prev === "object" && (prev as Record<string, unknown>)[f] != null) && f in out && (d === undefined || JSON.stringify(out[f]) === JSON.stringify(d)))
        delete out[f];
    return [k, out];
  }));
  const s1 = await stateWithDigests(), f1 = it.disk();
  say("records after the update", it.counts(s1));
  const s1Norm = {
    ...s1,
    "editor.drafts": stripAdded(s0["editor.drafts"], s1["editor.drafts"], { idle: undefined }),
    "decision.decisions": stripAdded(s0["decision.decisions"], s1["decision.decisions"], voteDefaults),
  };
  const selfCard = (one: string) => {
    const dev = String(s0.who?.device ?? "");
    return !!dev && (one.startsWith("identity.known ") || one.startsWith("identity.devices ")) && one.includes(" undefined is now ") && one.includes(dev);
  };
  const news = differs(s0, s1Norm, ["config.start", ...DRAFTS]), adopted = news.filter(one => /^document\.files \S+ undefined is now .*"sharedKeys":\["file:[^\]]+\].*"private":true/.test(one)), cards = news.filter(selfCard), odd = news.filter(one => !adopted.includes(one) && !cards.includes(one));
  say("private notes that have a key of their own now", adopted.length);
  ok("every record is as it was before the update", !odd.length, odd);
  ok("the same device and person", (s0.who!).device === (s1.who!).device && (s0.who!).person === (s1.who!).person, [s0.who, s1.who]);
  ok("no old file is touched", !moved(f0, f1).some(one => /^(gone|changed) /.test(one)), moved(f0, f1));
  say("files", moved(f0, f1));
  it.errors("after the update");
  await step("the board after the update", async () => {
    await it.command("orbit:board.open");
    for (const title of [FIRST, CHILD, AFTER])
      await hand.until("the task " + title, shows, ".orbit-page", title);
    await it.shot("board");
  });
  await step("a task after the update", async () => {
    await it.openTask(FIRST);
    await hand.until("its description", shows, ".orbit-dialog", "40 copies");
    await it.shot("task");
    await it.leave();
  });
  await step("the unfinished new task", async () => {
    await it.command("orbit:task.new");
    await wait(1000);
    ok("the unfinished new task is still there", await hand.run(shows, ".orbit-dialog", BLANK), await it.said());
    await it.leave();
  });
  await step("the comment and its draft after the update", async () => {
    await it.threadOf(NOTE);
    ok("two entries", await entries() === 2);
    ok("the unsent reply stands in the box", await it.until("the draft", async () => await it.composer() === UNSENT, 5000));
    await it.shot("thread");
    await it.into("the reply", box);
    await hand.key("End", "End", 35);
    await hand.key(...ENTER, MOD);
    await hand.until("the reply is sent", () => document.querySelectorAll(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]").length === 3);
    await it.leave();
  });
  await step("the private note after the update", async () => {
    await it.openNote(OWN);
    await it.command("orbit:comment.open-new");
    await wait(1500);
    say("what the command says on a private note with an old comment", await it.said());
    await it.shot("private-old");
    ok("the old comment on the private note is within reach", await hand.run(shows, ".orbit-dialog, .orbit-margin", "pay is private"), await it.said());
    if (await hand.run((sel: string) => !document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]") && !!document.querySelector(sel), rowSel)) {
      await hand.reach("the thread in the list", (sel: string) => document.querySelector(sel), rowSel);
      await hand.until("its entries", () => document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]"));
    }
    if (await hand.run(box => !!document.querySelector(box), box)) {
      say("its draft", await it.composer());
      const was = await entries();
      await it.into("the box", box);
      await hand.key("End", "End", 35);
      await hand.type(" now sent");
      await hand.key(...ENTER, MOD);
      await wait(1800);
      ok("a reply there is taken", await entries() > was, await it.said());
      await it.shot("private-reply");
    }
    await it.leave();
  });
  await step("a new comment on a second private note", async () => {
    await hand.run(async (path) => { await window.app.vault.create(path, "# Second\n\nSynthetic.\n"); }, SECOND);
    await wait(500);
    await it.comments(SECOND);
    await hand.type("Quillwarden stays with me");
    await hand.key(...ENTER, MOD);
    await wait(1800);
    const sent = await entries() === 1;
    ok("a new comment on a private note is taken", sent, await it.said());
    await it.shot("private-new");
    if (sent) {
      await it.into("the reply", box);
      await send("Quillwarden once more");
    }
    await it.leave();
  });
  {
    const open = [...it.holding("Quillwarden"), ...it.holding("Second.md"), ...it.holding("now sent")].filter(path => path.startsWith("Orbit-Ob/") && !path.startsWith("Orbit-Ob/private/"));
    ok("nothing new about a private note stands in the common log", !open.length, open);
    say("files with the private words", [it.holding("zephyrine"), it.holding("Quillwarden")]);
  }
  await step("the settings after the update", async () => {
    await it.writing();
    ok("the choice is kept", await hand.run(name => [...document.querySelectorAll<HTMLElement>(".orbit-setting-row")]
      .find(row => row.querySelector(".orbit-setting-row-name")?.textContent === name)?.querySelector("[role=switch]")?.getAttribute("aria-checked") === "false", "Replace built-in PDF export"));
    await it.shot("settings");
    await hand.run(() => { window.app.setting.close(); });
    await wait(300);
  });
  await it.call("task.create", { title: LATER });
  const s2 = await it.state();
  it.errors("work after the update");
  await it.session.quit();
  await it.start();
  await wait(1500);
  say("what is said after the restart", await it.said());
  const s3 = await it.state();
  ok("every record is as it was after a restart", !differs(s2, s3, DRAFTS).length, differs(s2, s3, DRAFTS));
  ok("the first page stays away", !await hand.run(() => !!document.querySelector(".orbit-setting-sheet")));
  it.errors("after the restart");
  for (const folder of it.folders())
    chmodSync(folder, 365);
  await step("a description that cannot be saved", async () => {
    await it.openTask(AFTER);
    await it.into("the description", ".orbit-dialog .orbit-text", 1);
    await hand.type(LOST);
    await hand.run(() => { (document.activeElement as HTMLElement).blur(); });
    await wait(4000);
    say("said when a description is not saved", await it.said());
    await it.shot("failing");
    ok("the words stay in the dialog", await hand.run(shows, ".orbit-dialog", LOST));
  });
  await step("a comment that cannot be sent", async () => {
    await it.leave();
    await it.comments(NOTE);
    await hand.type(FAILS);
    await wait(300);
    await hand.key(...ENTER, MOD);
    await wait(4000);
    say("said when a comment is not sent", await it.said());
    await it.shot("comment-failing");
    ok("the words of the comment stay", (await it.composer())?.includes(FAILS));
  });
  say("errors in the console while it fails", it.session.host.consoleErrors.splice(0).slice(0, 4));
  await it.session.quit();
  for (const folder of it.folders().sort((a, b) => a.length - b.length))
    chmodSync(folder, 493);
  await it.start();
  await wait(1500);
  say("said once it can write again", await it.said());
  const s4 = await it.state();
  ok("nothing of before the failure is lost", !differs(s3, s4, [...DRAFTS, "editor.drafts"]).length, differs(s3, s4, [...DRAFTS, "editor.drafts"]));
  await step("the description after the failure", async () => {
    await it.openTask(AFTER);
    await wait(800);
    ok("the words that could not be saved are still there", await hand.run(shows, ".orbit-dialog", LOST));
    await it.shot("description-again");
    await it.press("Save");
    await it.until("it can be saved now", async () => Object.values((await it.state()).words!).includes(LOST));
    await it.leave();
  });
  await step("the comment after the failure", async () => {
    await it.comments(NOTE);
    await wait(800);
    const draft = await it.composer();
    ok("the comment that could not be sent is still there", draft?.includes(FAILS), draft);
    await it.into("the box", box);
    await hand.key(...ENTER, MOD);
    await wait(1500);
    ok("it can be sent now", await hand.run((text: string) => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]")].some(one => one.innerText.includes(text)), FAILS), await it.said());
    await it.leave();
  });
  const s5 = await it.state();
  it.errors("after the failure");
  await it.session.quit();
  it.install(previous());
  await it.start();
  await wait(1500);
  const s6 = await it.state();
  say("the old package again: it says", await it.said());
  say("it sees otherwise", differs(s5, s6, ["config.start", ...DRAFTS]).map(one => one.slice(0, 160)));
  await it.command("orbit:board.open");
  await it.shot("old-again");
  say("errors in the old package", it.session.host.consoleErrors.splice(0).slice(0, 3));
  await it.session.quit();
  const stripKnownCard = (s: State) => ({ ...s, "identity.known": Object.fromEntries(Object.entries(s["identity.known"] ?? {}).map(([k, v]) => [k, v && typeof v === "object" && "card" in v ? Object.fromEntries(Object.entries(v).filter(([name]) => name !== "card")) : v])) });
  it.install(it.fresh);
  await it.start();
  await wait(1500);
  const s7 = await it.state();
  const backDiff = differs(stripKnownCard(s5), stripKnownCard(s7), ["config.start", ...DRAFTS]);
  ok("back in the new package every record is there", !backDiff.length, backDiff);
  it.errors("at the end");
}, () => { for (const folder of it.folders())
  if (!(statSync(folder).mode & 128))
    chmodSync(folder, 493); });
