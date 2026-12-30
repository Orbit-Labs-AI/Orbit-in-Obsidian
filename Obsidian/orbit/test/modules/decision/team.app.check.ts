// Team decision in the real Obsidian: node test/modules/decision/team.app.check.ts [en|zh] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, MOD, walk } from "../../e2e/hand.ts";

export const appParts = ["en", "zh"] as const;
const { part: language, shots } = appCheckArgs(appParts);
const say = (zh: string, en: string) => language === "zh" ? zh : en;
const session = await openOrbitApp({ name: "decision-team", deadlineMs: 43_000, seedFiles: { "Collaboration/team/Guide.md": "# Press\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, language + "-"));
const ready = () => hand.until("Orbit", () => !!(window as any).app?.plugins?.plugins?.orbit?.running);
const call = (id: string, input: object) => hand.run(async (id, input) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);
const show = (words: string) => hand.until(words, words => document.body.innerText.includes(words), words);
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
const press = (words: string) => hand.reach(words, words => [...document.querySelectorAll<HTMLElement>("button, [role=button], [role^=menuitem]")].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]") && one.innerText.trim() === words).at(-1), words);
const answer = (at: number) => hand.reach(`answer ${at}`, at => document.querySelectorAll(".orbit-dialog-body:not([inert]) button.orbit-answers-press")[at], at);
const stands = (at: number, on: boolean) => hand.until(`answer ${at} ${on}`, (at, on) => document.querySelectorAll<HTMLElement>(".orbit-dialog-body:not([inert]) button.orbit-answers-press")[at]?.ariaChecked === String(on), at, on);
/** What stands on my ballot in the record, not only on the page. */
const cast = (decision: string, labels: readonly string[] | null) => hand.until(`ballot ${labels}`, async (decision, labels) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return JSON.stringify((await orbit.me.call(orbit.named("decision.get"), { decision })).out.poll.ballots[0]?.labels ?? null) === JSON.stringify(labels);
}, decision, labels);
const later = () => hand.run(() => { const { clock } = (window as any).app.plugins.plugins.orbit.running.host, now = clock.now.bind(clock); clock.now = () => now() + 200_000; });
const close = async () => { await hand.key("Escape", "Escape", 27); await hand.until("closed", () => !document.querySelector(".orbit-dialog")); };
/** What sticks out of the dialog at the side, or is cut there. */
const over = () => hand.run(() => {
  const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!, { left, right } = dialog.getBoundingClientRect();
  return [...dialog.querySelectorAll<HTMLElement>(".orbit")].flatMap(one => { const at = one.getBoundingClientRect(); return at.width > 1 && !one.closest("[data-unseen], .orbit-dialog-edge") && (at.left < left - 1 || at.right > right + 1) ? [one.className] : []; });
});

await walk(session, hand, "team decision", ready, [["one press votes, the keyboard changes it, a second press takes it back; the owner ends the vote and opens it again", async () => {
  if (language === "zh") { await hand.run(() => localStorage.setItem("language", "zh")); await session.relaunch(); await ready(); }
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 860, deviceScaleFactor: 1, mobile: false });
  const me = await hand.run(() => { const { app } = window as any; app.workspace.leftSplit.collapse(); app.workspace.rightSplit.collapse(); return app.plugins.plugins.orbit.running.orbit.me.me as string; });
  const options = [say("120 g 轻型纸", "120 g lightweight paper"), say("140 g 哑粉纸", "140 g matte coated paper"), say("只有彩插用 128 g 铜版纸", "128 g coated paper for the plates only")].map(words => ({ words }));
  const { decisions: [decision] } = await call("decision.create", { question: say("封面与彩插用哪种纸？", "Which paper for the cover and the plates?"), options, voters: [me, "Lin"], quorum: 1 }), get = () => call("decision.get", { decision });
  await call("detail.open", { item: decision });
  await press(say("开始投票", "Start the vote"));
  await show(say("投票中", "Voting"));
  await answer(0);
  await stands(0, true);
  await foldedSays("votes", say("2 人中 1 人已投票", "1 of 2 have voted"), [say("投票", "Votes"), "1/2"]);
  await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog [role=radio][aria-checked=true]")!.focus());
  await hand.key("ArrowDown", "ArrowDown", 40);
  await cast(decision, [options[0]!.words]);
  await hand.key(" ", "Space", 32);
  await stands(1, true);
  await cast(decision, [options[1]!.words]);
  await hand.picture("vote");
  assert.deepEqual(await over(), []);
  await answer(1);
  await show(say("已撤回你的选票。", "Your vote is withdrawn."));
  await cast(decision, null);
  await press(say("撤销", "Undo"));
  await stands(1, true);
  await press(say("结束投票", "End the vote"));
  await show(say("计票中", "Counting"));
  await close();
  await later();
  await call("detail.open", { item: decision });
  await show(say("已决定", "Decided"));
  await hand.until("the outcome stands first and is marked", words => document.querySelector<HTMLElement>(".orbit-dialog .orbit-answers-answer")?.matches("[data-won]") && document.querySelector<HTMLElement>(".orbit-dialog [data-won] .orbit-answers-words")!.innerText.startsWith(words), options[1]!.words);
  await hand.picture("decided");
  await press(say("重新决定", "Decide again"));
  await show(say("投票中", "Voting"));
  assert.ok(Date.parse((await get()).closes) > Date.now() + 2 * 86_400_000, "open again for three days");
  await close();
}], ["several answers and one in own words are one ballot; without a winner the owner decides with what follows from it, and one Undo takes all of it back", async () => {
  const options = [say("封面", "Cover"), say("内页", "Text pages")].map(words => ({ words })), own = say("书签", "Bookmarks"), reason = say("日光下不反光。", "No glare in daylight.");
  const { decisions: [decision] } = await call("decision.create", { question: say("哪些部分用哑粉纸？", "Which parts use matte paper?"), options, several: true, own: true }), get = () => call("decision.get", { decision });
  const tasks: string[] = [];
  for (const title of [say("订纸", "Order the paper"), say("再比两家报价", "Compare two more quotes")]) tasks.push((await call("task.create", { title, prerequisites: [decision] })).tasks[0]);
  const status = () => Promise.all(tasks.map(async task => (await call("task.get", { task })).fields.status));
  await call("detail.open", { item: decision });
  await press(say("开始投票", "Start the vote"));
  await show(say("投票中", "Voting"));
  await answer(0);
  await stands(0, true);
  await answer(1);
  await stands(1, true);
  await answer(2);
  await hand.until("own answer", () => document.activeElement?.closest(".orbit-composer") !== null);
  await hand.type(own);
  await hand.key("Enter", "Enter", 13);
  await hand.until("own answer stands with the others", own => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [role=checkbox][aria-checked=true]")].some(one => one.innerText.includes(own)), own);
  await cast(decision, options.map(one => one.words));
  const { ballots } = (await get()).poll;
  assert.deepEqual([ballots.length, ballots[0].labels, ballots[0].words], [1, options.map(one => one.words), own]);
  await hand.picture("several");
  await press(say("结束投票", "End the vote"));
  await show(say("计票中", "Counting"));
  await close();
  await later();
  await call("detail.open", { item: decision });
  await show(say("没有得出结果", "No answer has won"));
  await answer(0);
  await show(say("2 项任务可以开始", "2 tasks can begin"));
  await press(say("2 项任务可以开始", "2 tasks can begin"));
  for (const [title, step] of [[0, say("开始", "Start it")], [1, say("取消", "Cancel it")]] as const) {
    await hand.reach(`step of task ${title}`, title => [...document.querySelectorAll('.orbit-layer[data-kind="popover"] .orbit-editable-word')][title], title);
    await press(step);
  }
  await show(say("开始 1 项任务，取消 1 项", "Starts 1 task, cancels 1"));
  await hand.key("Escape", "Escape", 27);
  await hand.until("slip closed", () => !document.querySelector('.orbit-layer[data-kind="popover"]'));
  const field = ".orbit-dialog .orbit-composer :is([contenteditable=true], textarea)";
  await hand.run(field => document.querySelector(field)?.scrollIntoView({ block: "center" }), field);
  await hand.clickOn(field);
  await hand.type(reason);
  await hand.picture("deciding");
  assert.deepEqual(await over(), []);
  const before = await status();
  await hand.key("Enter", "Enter", 13, MOD);
  await show(say("已决定，后续修改也已完成。", "Decided, and follow-up changes are done."));
  assert.deepEqual([(await get()).state, (await get()).reason, await status()], ["applied", reason, ["in-progress", "canceled"]]);
  await hand.picture("carried-out");
  await press(say("撤销", "Undo"));
  await show(say("没有得出结果", "No answer has won"));
  assert.deepEqual([(await get()).outcome, await status()], [null, before]);
}], ["the list shows how each vote stands and says in the words of the Inbox what waits for me; its search stands in the line of its title", async () => {
  await close();
  const options = [say("甲印厂", "North Press"), say("乙印厂", "Lotus Print")].map(words => ({ words })), make = async (question: string, start: boolean) => {
    const { decisions: [decision] } = await call("decision.create", { question, options });
    if (!start) return;
    await call("detail.open", { item: decision });
    await press(say("开始投票", "Start the vote"));
    await show(say("投票中", "Voting"));
    await close();
  };
  await make(say("交给哪家印厂？", "Which printer do we take?"), true);
  await make(say("要不要加一篇后记？", "Do we add an afterword?"), false);
  await call("decision.open", {});
  const row = (question: string) => hand.run(question => [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(question))?.innerText ?? "", question);
  await hand.until("list", question => document.querySelector<HTMLElement>(".orbit-page")?.innerText.includes(question), say("要不要加一篇后记？", "Do we add an afterword?"));
  await new Promise(done => setTimeout(done, 400));
  await hand.picture("list");
  assert.match(await row(say("交给哪家印厂？", "Which printer do we take?")), new RegExp(say("请投票", "Cast your vote")));
  assert.match(await row(say("要不要加一篇后记？", "Do we add an afterword?")), new RegExp(say("开始投票", "Start the vote")));
  const high = (question: string) => hand.run(question => [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(question))!.getBoundingClientRect().height, question);
  assert.ok(await high(say("封面与彩插用哪种纸？", "Which paper for the cover and the plates?")) <= await high(say("交给哪家印厂？", "Which printer do we take?")), "a day stands in one line");
  const head = await hand.run(() => { const middle = (selector: string) => { const at = document.querySelector(selector)!.getBoundingClientRect(); return Math.round(at.top + at.height / 2); }; return [middle(".orbit-page-more button"), middle(".orbit-page-actions > button")]; });
  assert.ok(Math.abs(head[0]! - head[1]!) <= 3, "More and the main action stand in one line: " + head.join(", "));
}]]);
