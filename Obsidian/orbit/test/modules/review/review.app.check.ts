// The line above a note under review and its dialog, in the real Obsidian: node test/modules/review/review.app.check.ts [en|zh|team] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";
import { cases } from "./team.ts";

export const appParts = ["en", "zh", "team"] as const;
const { part: mode, shots } = appCheckArgs(appParts), team = mode === "team", zh = mode === "zh";
const say = (chinese: string, english: string) => zh ? chinese : english;
const plan = (body: string, title = "Plan") => `---\ntitle: ${title}\n---\n# Plan\n${body}\n`;
const old = "> [!danger|orbit-review-6f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a] Agent 撰写 · 待 bob 审阅", warning = "> [!danger|orbit-review-7f1d3c0b-9a7e-4d2f-8c8b-1a0e9d7c6b5a] Do not use this page";
const picture = (colour: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="48"><rect width="180" height="48" rx="8" fill="${colour}"/></svg>`;
const session = await openOrbitApp({
  name: "review-" + mode, deadlineMs: 170_000,
  seedFiles: {
    "Notes/Artwork.md": "---\nStatus: Draft\n---\n# Artwork\n\n![[swatch.svg]]\n\nChosen colour.\n", "Notes/swatch.svg": picture("#156b9a"),
    "Notes/Plan.md": plan("First draft of the rollout."), "Notes/Other.md": "# Other\nAn unreviewed note.\n", "Notes/Old.md": `${old}\n\n# Old\n\nWords of the note.\n`, "Notes/Warned.md": `${warning}\n\n# Warned\n\nWords of the note.\n`,
    ...Object.fromEntries(Object.keys(cases).map(name => [`Team/${name}.md`, "# Plan\n\nThe fees are 12,400.\n"])),
  },
});
if (team) await installWith(session.pluginDir, "../../test/modules/review/team.ts", "modules", true);
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input), hand = new Hand(send, shots && join(shots, mode + "-"));

const LINE = ".workspace-leaf.mod-active .orbit-note-top > orbit-root:not(:empty):has(.orbit-action-row)";
const call = (id: string, input: object, agent = false) => hand.run(async (id, input, agent) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, who = agent ? orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent") : orbit.me;
  return (await who.call(orbit.named(id), input, agent ? {} : { press: orbit.press() })).out;
}, id, input, agent);
const open = (path: string, reading = false, beside = false) => hand.run(async (path, reading, beside) => {
  const { workspace, vault } = (window as any).app, leaf = beside ? workspace.getLeaf("split") : workspace.getLeaf(false);
  workspace.leftSplit.collapse();
  workspace.rightSplit.collapse();
  await leaf.openFile(vault.getAbstractFileByPath(path), { state: { mode: reading ? "preview" : "source", source: false } });
  if (!reading) leaf.view.editor.setCursor(leaf.view.editor.lastLine(), 0);
}, path, reading, beside);
const says = (words: string) => hand.until("the line says: " + words, (at, words) => document.querySelector<HTMLElement>(at)?.innerText.replace(/\s+/g, "").includes(words) ?? false, LINE, words.replace(/\s+/g, ""));
const acts = () => hand.run(async at => {
  for (const end = Date.now() + 3000; !document.querySelector(at + " button") && Date.now() < end;) await new Promise(done => setTimeout(done, 20));
  return [...document.querySelectorAll<HTMLElement>(at + " .orbit-button")].map(one => one.innerText.trim());
}, LINE);
const stands = (path: string, state: string) => hand.until(`${path} is ${state}`, async (path, state) => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named("review.check"), { path })).out.state === state; }, path, state);
const more = async (words: string) => { await hand.press("the rest of the acts", say("更多", "More")); await hand.press(words, words); };
const closed = async () => { await hand.key("Escape", "Escape", 27); await hand.until("the dialog has closed", () => !document.querySelector(".orbit-dialog")); };
const foldedSays = (fold: string, words: string, visible: readonly string[]) => hand.until(
  `folded ${fold} says: ${words}`,
  (fold, words, visible) => {
    const button = document.querySelector<HTMLElement>(`.orbit-dialog .orbit-disclosure button[data-fold="${fold}"]`);
    if (!button || button.getAttribute("aria-expanded") !== "false") return false;
    const labelled = button.getAttribute("aria-labelledby");
    const accessible = (labelled ? document.getElementById(labelled)?.textContent : button.innerText)?.trim() ?? "";
    const shown = button.innerText;
    return accessible.includes(words) && (!labelled || visible.every(part => shown.includes(part)));
  },
  fold, words, visible,
);
const write = (path: string, text: string) => { writeFileSync(join(session.vault, path), text, "utf8"); };
const width = async (px: number) => { await send("Emulation.setDeviceMetricsOverride", { width: px, height: px === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: false }); await new Promise(done => setTimeout(done, 200)); };
/** What is cut off or stands outside, how high the line is and how many acts one sees at once. */
const measured = (at: string) => hand.run(at => {
  const all = document.querySelector<HTMLElement>(at)!, { left, right, height } = all.getBoundingClientRect();
  const wrong = [...all.querySelectorAll<HTMLElement>(".orbit-button, .orbit-unfolding-action, .orbit-disclosure, .orbit-diff, .orbit-list, .orbit-alert-bar")].flatMap(one => {
    const box = one.getBoundingClientRect(), out = Math.max(box.right - right, left - box.left, one.matches(".orbit-button") ? one.scrollWidth - one.clientWidth : 0);
    return box.width && out > 1 ? [`${one.className}: ${Math.round(out)}`] : [];
  });
  const lines = [...all.querySelectorAll<HTMLElement>(".orbit-action-row > .orbit-sentence-pattern")].reduce((most, one) => Math.max(most, Math.round(one.clientHeight / parseFloat(getComputedStyle(one).lineHeight))), 0);
  return { height: Math.round(height), acts: [...all.querySelectorAll<HTMLElement>(".orbit-action-row button")].filter(one => one.getClientRects().length).length, lines, wrong, text: all.innerText };
}, at);
const everywhere = async (at: string, name: string) => {
  const heights: Record<number, number> = {}, lines: Record<number, number> = {};
  for (const px of [1100, 760, 390]) {
    await width(px);
    const { height, acts, lines: wrapped, wrong, text } = await measured(at);
    assert.deepEqual(wrong, [], `${name} at ${px}`);
    if (at === ".orbit-dialog") assert.doesNotMatch(text, /look again\.\.|再看一次。。/);
    assert.ok(acts <= (at === LINE ? 2 : 4), `${name}: ${acts} acts at once`);
    if (!team) assert.doesNotMatch(text, /审阅人|审阅意见|成员|同事|团队|分配给|\b(reviewers?|verdict|colleague|teammate|member|team|somebody else)\b/i, name);
    heights[px] = height;
    lines[px] = wrapped;
    if (px === 390 || px === 1100) await hand.picture(`${name}-${px}`);
  }
  await width(1100);
  return { heights, lines };
};

const alone: [string, () => Promise<void>][] = [
  ["a note under review has one line with one act and the rest behind one sign; another note has none", async () => {
    await open("Notes/Other.md");
    await hand.until("the note stands", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .cm-content")?.innerText.includes("An unreviewed note.") ?? false);
    assert.equal(await hand.run(at => !!document.querySelector(at), LINE), false);
    await call("review.submit", { path: "Notes/Plan.md", note: "The rollout is drafted." }, true);
    await open("Notes/Plan.md");
    await says(say("AlphainO 请你审阅。", "AlphainO asks you to review this."));
    assert.deepEqual(await acts(), [say("通过", "Approve")]);
    await everywhere(LINE, "line");
  }],
  ["requesting changes is asked right at the line, and Undo takes it back", async () => {
    await more(say("要求修改", "Request changes"));
    await hand.until("the question stands with its field ready", () => !!document.querySelector(".orbit-popover")?.contains(document.activeElement) && !!document.activeElement?.closest(".cm-content"));
    await hand.type("Add the way back.");
    await hand.picture("asked");
    await hand.press("send it", say("要求修改", "Request changes"));
    await stands("Notes/Plan.md", "sent-back");
    await says(say("你要求修改：Add the way back.", "Changes requested by you: Add the way back."));
    await hand.press("take it back", say("撤销", "Undo"));
    await stands("Notes/Plan.md", "waiting");
  }],
  ["in the dialog the same question takes the keyboard as a press of the person", async () => {
    await more(say("详情", "Details"));
    await hand.until("the dialog stands", words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words) ?? false, "The rollout is drafted.");
    await everywhere(".orbit-dialog", "dialog-waiting");
    await hand.press("request changes there", say("要求修改", "Request changes"));
    await hand.until("the field is ready", () => !!document.activeElement?.closest(".orbit-dialog .cm-content"));
    await hand.type("Add the way back.\n\n- who\n- when");
    await hand.key("Enter", "Enter", 13, process.platform === "darwin" ? 4 : 2);
    await stands("Notes/Plan.md", "sent-back");
    await hand.until("the reason stands in full", () => /who[^]*when/.test(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? ""));
    await everywhere(".orbit-dialog", "dialog-sent-back");
    await closed();
  }],
  ["a comment of mine stands behind the sign and folded in the dialog, and leads to its place", async () => {
    const { file } = await call("review.check", { path: "Notes/Plan.md" });
    await call("comment.create", { on: { item: file }, text: "Which tag exactly?" });
    await hand.press("the rest", say("更多", "More"));
    await hand.until("the thread is named", words => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].some(one => one.innerText.includes(words)), say("1 段讨论", "1 thread"));
    await hand.key("Escape", "Escape", 27);
    await more(say("详情", "Details"));
    await foldedSays("comments", say("1 段讨论未解决", "1 open thread"), [say("评论", "Comments"), "1"]);
    assert.equal(await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")!.innerText.includes("Which tag exactly?")), false, "folded at first");
    await closed();
  }],
  ["after a revision the one act is what has changed, and approving stands beside the comparison", async () => {
    write("Notes/Plan.md", plan("First draft of the rollout.\n\n## Way back\nThe previous tag."));
    await call("review.revise", { path: "Notes/Plan.md", note: "The way back is in." }, true);
    await says(say("AlphainO 已修改，请你再看一次。", "AlphainO has revised this and asks you to look again."));
    assert.deepEqual(await acts(), [say("有什么变化", "What changed")]);
    await hand.press("what changed", say("有什么变化", "What changed"));
    await hand.until("the comparison stands", () => document.querySelector<HTMLElement>(".orbit-dialog .orbit-diff")?.innerText.includes("The previous tag.") ?? false);
    await everywhere(".orbit-dialog", "dialog-changes");
    await hand.press("approve beside it", say("通过", "Approve"));
    await stands("Notes/Plan.md", "approved");
    await closed();
    await says(say("你已通过。", "Approved by you."));
    assert.deepEqual(await acts(), [say("详情", "Details")]);
  }],
  ["typing in an approved note changes the words of the line and moves nothing", async () => {
    const place = () => hand.run(at => [document.querySelector(at)!.getBoundingClientRect().height, document.querySelector(".workspace-leaf.mod-active .cm-content")!.getBoundingClientRect().top], LINE), before = await place();
    await hand.run(() => { const { editor } = (window as any).app.workspace.activeEditor; editor.focus(); editor.setCursor(editor.lastLine(), 0); });
    await hand.type("Typed after the approval.");
    await says(say("你通过之后，笔记有修改。", "Approved by you, changed since."));
    assert.deepEqual(await place(), before);
    assert.equal(await hand.run(() => (window as any).app.workspace.activeEditor.editor.hasFocus()), true);
    assert.deepEqual(await acts(), [say("有什么变化", "What changed")]);
  }],
  ["where only a property has changed one sentence says which", async () => {
    await more(say("再次通过", "Approve again"));
    await stands("Notes/Plan.md", "approved");
    write("Notes/Plan.md", readFileSync(join(session.vault, "Notes/Plan.md"), "utf8").replace("title: Plan", "title: Rollout"));
    await stands("Notes/Plan.md", "changed");
    await says(say("笔记有修改", "changed since"));
    await hand.press("what changed", say("有什么变化", "What changed"));
    await hand.until("the property is named", words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words) ?? false, say("只改了属性：title。", "Only properties have changed: title."));
    await closed();
  }],
  ["a link is offered behind the same sign as soon as items have links, and a new name of the note changes nothing", async () => {
    const can = await hand.run(() => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; return orbit.operations().some((one: any) => one.id === "detail.copy-link"); });
    await hand.press("the rest", say("更多", "More"));
    await hand.until("the menu stands", () => document.querySelectorAll(".orbit-menu-line").length > 1);
    assert.equal(await hand.run(words => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].some(one => one.innerText.trim() === words), say("复制链接", "Copy link")), can);
    await hand.key("Escape", "Escape", 27);
    await hand.run(async () => { const { vault, fileManager } = (window as any).app; await fileManager.renameFile(vault.getAbstractFileByPath("Notes/Plan.md"), "Notes/Rollout.md"); });
    await stands("Notes/Rollout.md", "changed");
    await says(say("笔记有修改", "changed since"));
  }],
  ["by keyboard alone: the acts are reached, Escape closes the question and gives the place back", async () => {
    await hand.run(at => { document.querySelector<HTMLElement>(at + " .orbit-button")!.focus(); }, LINE);
    await hand.key("Tab", "Tab", 9);
    assert.equal(await hand.run(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim()), say("更多", "More"));
    await hand.key("Enter", "Enter", 13);
    await hand.until("the menu has the focus", () => !!document.activeElement?.closest(".orbit-menu"));
    const on = () => hand.run(() => document.querySelector<HTMLElement>(".orbit-menu-line[data-on]")?.innerText.trim());
    for (let turn = 0; turn < 8 && await on() !== say("要求修改", "Request changes"); turn += 1) await hand.key("ArrowDown", "ArrowDown", 40);
    await hand.key("Enter", "Enter", 13);
    await hand.until("the question has the focus", () => !!document.activeElement?.closest(".orbit-popover .cm-content"));
    await hand.key("Escape", "Escape", 27);
    await hand.until("the question has closed", () => !document.querySelector(".orbit-popover"));
    assert.equal(await hand.run(at => !!document.activeElement?.closest(at), LINE), true);
  }],
  ["two panes with the same note say the same", async () => {
    try {
      await open("Notes/Rollout.md", false, true);
      const lines = ".orbit-note-top > orbit-root:not(:empty):has(.orbit-action-row)";
      await hand.until("both panes offer the comparison", at => [...document.querySelectorAll<HTMLElement>(at + " .orbit-button")].filter(one => one.getClientRects().length).length === 2, lines);
      const panes = await hand.run(at => [...document.querySelectorAll<HTMLElement>(at)].filter(one => one.getClientRects().length).map(one => ({
        state: one.querySelector<HTMLElement>(".orbit-sentence-pattern")!.innerText.trim(),
        action: one.querySelector<HTMLElement>(".orbit-button")!.innerText.trim(),
        narrow: one.closest(".orbit-note-top")!.hasAttribute("data-orbit-narrow"),
      })), lines);
      assert.equal(panes.length, 2);
      for (const pane of panes) {
        assert.equal(pane.state, pane.narrow ? say("通过后有修改", "Changed since approval") : say("你通过之后，笔记有修改。", "Approved by you, changed since."));
        assert.equal(pane.action, pane.narrow ? say("变化", "Changes") : say("有什么变化", "What changed"));
      }
    } finally {
      await hand.run(() => { const { workspace } = (window as any).app; if (workspace.getLeavesOfType("markdown").length > 1) workspace.activeLeaf.detach(); });
    }
  }],
  ["a free property leaves the note approved, then replacing its picture wakes this pane and opens a comparison", async () => {
    const path = "Notes/Artwork.md";
    await call("review.submit", { path }, true);
    await open(path);
    await says(say("AlphainO 请你审阅。", "AlphainO asks you to review this."));
    await hand.press("approve the picture", say("通过", "Approve"));
    await stands(path, "approved");
    write(path, readFileSync(join(session.vault, path), "utf8").replace("Status: Draft", "Status: Ready"));
    await says(say("只改了属性：Status。", "Only properties have changed: Status."));
    await stands(path, "approved");
    await hand.picture("shown-status");
    write("Notes/swatch.svg", picture("#af562c"));
    const words = say("图片 swatch.svg 已被替换。", "The picture swatch.svg was replaced.");
    await says(words);
    await stands(path, "changed");
    await hand.picture("shown-picture");
    await hand.press("compare the picture", say("有什么变化", "What changed"));
    await hand.until("a picture has changed as well as the property", what => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(what) ?? false, words);
    await hand.picture("shown-comparison");
    await closed();
  }],
  ["the line that dev.23 keeps in a note is hidden where ours stands, in both modes, never taken out, and somebody's own words in it stay", async () => {
    /* A note in reading mode keeps its other view beside it, hidden, with a callout of its own. */
    const callout = () => [...document.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .callout")].some(one => one.getClientRects().length > 0);
    for (const reading of [false, true]) for (const [path, hidden] of [["Notes/Old.md", true], ["Notes/Warned.md", false]] as const) {
      if (!reading) {
        await open(path);
        await hand.until("the old line stands before a review", callout);
        await call("review.submit", { path }, true);
      } else await open(path, true);
      await says(say("AlphainO 请你审阅。", "AlphainO asks you to review this."));
      if (reading) await hand.until("reading mode has drawn the note", () => document.querySelector<HTMLElement>(".workspace-leaf.mod-active .markdown-reading-view")?.innerText.includes("Words of the note.") ?? false);
      for (const end = Date.now() + 3000; await hand.run(callout) === hidden && Date.now() < end;) await new Promise(done => setTimeout(done, 60));
      assert.equal(await hand.run(callout), !hidden, `${path}, ${reading ? "reading" : "live preview"}`);
    }
    assert.ok(readFileSync(join(session.vault, "Notes/Old.md"), "utf8").startsWith(old));
  }],
  ["after a restart of Obsidian the line stands above the open note before anybody does anything", async () => {
    await open("Notes/Old.md");
    await hand.run(() => (window as any).app.workspace.requestSaveLayout.run());
    await session.relaunch();
    await says(say("AlphainO 请你审阅。", "AlphainO asks you to review this."));
  }],
];

const together: [string, () => Promise<void>][] = [
  ["each one reads his own sentence, in one line of the same height, with at most one act and the sign for the rest", async () => {
    await hand.run(async () => {
      const { plugins, vault: { adapter } } = (window as any).app, before = plugins.plugins.orbit;
      await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      await before.close();
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; kept = next; } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("the kernel runs for a team", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    const heights = new Set<string>();
    for (const [name, words] of [
      ["asked by Alice", "Alice asks you to review this by"], ["asked by her agent", "Alice’s AlphainO has revised this"], ["waits for others", "Waiting for Carol by"], ["one in a crowd", "and 8 others, approved by you and"],
      ["changes requested of me", "Changes requested by Carol, waiting for you: The fees"], ["changes requested by Carol", "waiting for Alice: The fees"], ["approved by Bob", "Approved by Bob."], ["my approval lapsed", "Approved by you, changed since."],
      ["somebody else's page", "Approved by Bob, changed since."], ["nobody left", "Nobody is left to review this."],
    ] as const) {
      await open(`Team/${name}.md`);
      await says(words);
      const seen = await everywhere(LINE, name.replaceAll(/\W+/g, "-"));
      assert.equal(seen.lines[760], 1, `${name} at 760 px: one line, got ${seen.lines[760]}`);
      assert.equal(seen.lines[1100], 1, `${name} at 1100 px: one line, got ${seen.lines[1100]}`);
      assert.ok(seen.lines[390]! >= 1 && seen.lines[390]! <= 2, `${name} at 390 px: at most two lines, got ${seen.lines[390]}`);
      heights.add(JSON.stringify([seen.heights[760], seen.heights[1100]]));
    }
    assert.equal(heights.size, 1, "the line has one height at 760 and 1100: " + [...heights].join(" "));
  }],
  ["the dialog has the reason or the comparison in its middle, and who has answered on one line that opens", async () => {
    for (const [name, words] of [["changes requested of me", "The sum should be 12,400."], ["my approval lapsed", "Since you reviewed it"], ["one in a crowd", "2 approved, 10 still to answer, everybody has to approve"]] as const) {
      await open(`Team/${name}.md`);
      await hand.until("the line stands", at => !!document.querySelector(at), LINE);
      if (name === "my approval lapsed") await hand.press("what changed", "What changed"); else if ((await acts())[0] === "Details") await hand.press("details", "Details"); else await more("Details");
      if (name === "one in a crowd") await foldedSays("people", words, ["Reviewers", "2/12"]);
      else await hand.until("the dialog says: " + words, words => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes(words) ?? false, words);
      if (name === "one in a crowd") {
        await hand.run(() => { [...document.querySelectorAll<HTMLElement>(".orbit-dialog .orbit-disclosure button")].find(one => one.innerText.startsWith("Reviewers"))!.click(); });
        await hand.until("twelve people stand there", () => document.querySelectorAll(".orbit-dialog .orbit-person-mark").length === 12);
      }
      await everywhere(".orbit-dialog", "dialog-" + name.replaceAll(/\W+/g, "-"));
      await closed();
    }
  }],
];

if (zh) alone.unshift(["Obsidian speaks Chinese", async () => {
  await hand.run(() => { localStorage.setItem("language", "zh"); });
  await session.relaunch();
  await hand.until("the kernel runs again", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:review.submit"]);
}]);
await walk(session, hand, "review-" + mode, async () => {
  await hand.until("the kernel runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
  await width(1100);
}, team ? together : alone);
