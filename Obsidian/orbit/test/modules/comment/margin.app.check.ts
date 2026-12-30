import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";

const NOTE = "Notes/Harbour.md";
const SECTIONS = 60;
const BODY = [
  "# Harbour",
  "Harbour rules apply to every vessel entering the northern basin.",
  ...Array.from({ length: SECTIONS }, (_, i) => [
    `## Berth ${i + 1}`,
    `Mark${i + 1}. The tide at berth ${i + 1} rises forty centimetres before noon and leaves the outer quay clear for inspection.`,
    `Skippers record cargo weights and moor lines before the bell.`,
  ].join("\n\n")),
].join("\n\n") + "\n";

const session = await openOrbitApp({
  name: "comment-margin",
  deadlineMs: 240_000,
  seedFiles: {
    [NOTE]: BODY,
    ".obsidian/appearance.json": JSON.stringify({ theme: "moonstone", showRibbon: false }),
  },
});
const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params) as Promise<any>;
const shotsDir = appCheckArgs().shots, shots = shotsDir ? join(shotsDir, "margin-") : undefined;
const hand = new Hand(send, shots);

const size = async (width: number, height = 840) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 250));
};
const command = (id: string) => hand.run(id => { (window as any).app.commands.executeCommandById("orbit:" + id); }, id);
const until = <A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A) => hand.until(label, test, ...all);
const still = async (ms = 300) => {
  await new Promise(done => setTimeout(done, ms));
  await hand.run(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));
};
const setTheme = async (dark: boolean) => {
  await hand.run((isDark: boolean) => {
    const { app } = window as any;
    app.changeTheme?.("");
    app.setTheme(isDark ? "obsidian" : "moonstone");
    document.body.classList.toggle("theme-dark", isDark);
    document.body.classList.toggle("theme-light", !isDark);
  }, dark);
  await still();
};
const setLanguage = async (lang: "en" | "zh") => {
  await hand.run((next: "en" | "zh") => {
    const plugin = (window as any).app.plugins.plugins.orbit;
    if (plugin?.shell?.host?.language) plugin.shell.host.language.value = next;
  }, lang);
  await still();
};

await walk(session, hand, "comment-margin", async () => {
  await until("Obsidian stands", () => !!(window as any).app?.workspace?.layoutReady);
  await pastFirstPage(hand);
  await size(1440);
  await hand.run(async (path: string) => {
    const { app } = window as any;
    app.workspace.leftSplit?.collapse?.();
    app.workspace.rightSplit?.collapse?.();
    await app.workspace.openLinkText(path, "", false);
  }, NOTE);
  await until("editor stands", () => Boolean(document.querySelector(".cm-scroller")));
}, [
  ["sixty discussions and one lost passage stand beside the text without moving it", async () => {
    await size(1440);
    const bareTextLeft = await hand.run(() => Math.round(document.querySelector(".cm-content")!.getBoundingClientRect().left));

    await hand.run(async (path: string, count: number) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, { me } = orbit;
      const { file } = (await me.call(orbit.named("document.ensure-key"), { path })).out;
      const text = await app.vault.adapter.read(path) as string;
      const engine: any = await new Promise(resolve => {
        me.items(orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors"), (items: any[]) => {
          if (items[0]?.code) resolve(items[0].code);
        });
      });
      const oldVer = engine.see(file, "# Harbour\n\nVanished paragraph about winter eels.\n").version;
      await me.call(orbit.named("comment.create"), {
        on: { passages: [{ at: file, since: oldVer, span: { from: 11, to: 45 } }] },
        text: "Where did the winter eels paragraph go?",
      });
      const ver = engine.see(file, text).version;
      for (let i = 1; i <= count; i += 1) {
        const needle = `Mark${i}.`;
        const from = text.indexOf(needle);
        await me.call(orbit.named("comment.create"), {
          on: { passages: [{ at: file, since: ver, span: { from, to: from + needle.length } }] },
          text: `Discussion ${i}: verify tide reading at berth ${i}.`,
        });
      }
    }, NOTE, SECTIONS);

    await until("margin cards render", () => document.querySelectorAll(".orbit-margin[data-as='cards'] .orbit-margin-card").length > 0);
    await still(400);
    const withMarginLeft = await hand.run(() => Math.round(document.querySelector(".cm-content")!.getBoundingClientRect().left));
    assert.equal(withMarginLeft, bareTextLeft, "text must not move when cards appear in a wide pane");

    const headText = await hand.run(() => document.querySelector(".orbit-margin-head")?.textContent ?? "");
    assert.match(headText, /61 open/);
    assert.match(headText, /1 passage not found/);
    await hand.picture("1-wide-light-en");
  }],
  ["press a card to reply and resolve, write a new comment, and find the lost passage without leaving the note", async () => {
    // Open the topmost visible card and post a reply
    await hand.reach("first margin card", () => [...document.querySelectorAll<HTMLElement>(".orbit-margin-brief")]
      .filter(el => { const r = el.getBoundingClientRect(); return r.top >= 80 && r.bottom <= window.innerHeight - 60; })
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]);
    await until("composer opens inside card", () => Boolean(document.querySelector(".orbit-margin-card[data-open] .orbit-composer .cm-content")));
    await hand.reach("reply composer", () => document.querySelector(".orbit-margin-card[data-open] .orbit-composer .cm-content"));
    await hand.type("Checked against the harbour log.");
    await hand.reach("send reply", () => [...document.querySelectorAll<HTMLElement>(".orbit-margin-card[data-open] .orbit-composer button")].at(-1));
    await until("reply appears in open card", () => document.querySelector(".orbit-margin-card[data-open]")?.textContent?.includes("Checked against the harbour log."));
    await hand.picture("2-open-card-reply");

    // Resolve the thread inside the open card
    await hand.reach("resolve button", () => [...document.querySelectorAll<HTMLElement>(".orbit-margin-card[data-open] button")].find(b => b.textContent?.trim() === "Resolve"));
    await until("open count drops to 60", () => (document.querySelector(".orbit-margin-head")?.textContent ?? "").includes("60 open"));

    // Start a new comment via command on selected text -> opens card in margin
    await hand.run(() => {
      const { editor } = (window as any).app.workspace.getLeavesOfType("markdown")[0].view;
      editor.setSelection({ line: 2, ch: 0 }, { line: 2, ch: 13 });
    });
    await command("comment.open-new");
    await until("new comment card opens in margin", () => Boolean(document.querySelector('.orbit-margin-card[data-card="new"][data-open] .orbit-composer .cm-content')));
    await hand.reach("new comment field", () => document.querySelector('.orbit-margin-card[data-card="new"][data-open] .orbit-composer .cm-content'));
    await hand.type("New margin note comment.");
    await hand.reach("post new comment", () => [...document.querySelectorAll<HTMLElement>('.orbit-margin-card[data-card="new"][data-open] .orbit-composer button')].at(-1));
    await until("new comment becomes a thread", () => (document.querySelector(".orbit-margin-head")?.textContent ?? "").includes("61 open"));

    // Jump to the lost passage and open it without leaving the note
    await hand.reach("jump to lost passage", () => [...document.querySelectorAll<HTMLElement>(".orbit-margin-head button")].find(b => b.textContent?.includes("1 passage not found")));
    await until("lost thread visible in foot", () => Boolean(document.querySelector(".orbit-margin-foot [data-id^='thread:']")));
    assert.match(await hand.run(() => document.querySelector(".orbit-margin-foot")?.textContent ?? ""), /winter eels/);
    await hand.reach("open lost thread", () => document.querySelector(".orbit-margin-foot [data-id^='thread:']"));
    await until("lost thread opens in dialog over the note", () => document.querySelector(".orbit-dialog")?.textContent?.includes("winter eels"));
    await hand.key("Escape", "Escape", 27);
    await until("dialog closes, still on Harbour", () => !document.querySelector(".orbit-dialog") && (window as any).app.workspace.getActiveFile()?.path === "Notes/Harbour.md");
  }],
  ["1100 px, 820 px and 390 px in light/dark and English/Chinese with toggle-margin", async () => {
    await hand.run(() => { document.querySelector(".cm-scroller")!.scrollTop = 0; });
    await size(1100);
    await still(350);
    assert.equal(await hand.run(() => document.querySelector(".orbit-margin")?.getAttribute("data-as")), "marks", "1100 px starts collapsed to marks so text never moves");
    await command("comment.toggle-margin");
    await until("1100 px expands on toggle", () => document.querySelector(".orbit-margin")?.getAttribute("data-as") === "cards");
    await still(300);
    await hand.picture("3-1100-light-en");

    await setTheme(true);
    await setLanguage("zh");
    await still(350);
    assert.match(await hand.run(() => document.querySelector(".orbit-margin-head")?.textContent ?? ""), /未解决/);
    await hand.picture("4-1100-dark-zh");

    await command("comment.toggle-margin");
    await until("1100 px collapses back on toggle", () => document.querySelector(".orbit-margin")?.getAttribute("data-as") === "marks");

    await size(820);
    await still(350);
    assert.equal(await hand.run(() => document.querySelector(".orbit-margin")?.getAttribute("data-as")), "marks");
    await hand.picture("5-820-dark-zh");

    await setTheme(false);
    await setLanguage("en");
    await size(390, 844);
    await still(350);
    assert.equal(await hand.run(() => document.querySelector(".orbit-margin")?.getAttribute("data-as")), "marks");
    await hand.picture("6-390-light-en");
    await hand.reach("narrow mark opens window", () => [...document.querySelectorAll<HTMLElement>(".orbit-margin-mark")]
      .filter(el => { const r = el.getBoundingClientRect(); return r.top >= 80 && r.bottom <= window.innerHeight - 60; })
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]);
    await until("dialog opens on narrow pane", () => Boolean(document.querySelector(".orbit-dialog")));
    await hand.key("Escape", "Escape", 27);
  }],
]);
