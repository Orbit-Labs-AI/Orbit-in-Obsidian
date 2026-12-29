import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const [shots] = process.argv.slice(2);
const session = await openOrbitApp({ name: "walk-decision", deadlineMs: 90_000, seedFiles: { "Guide.md": "# Press\n", "Collaboration/team/Guide.md": "# Press\n" } });
const send = (name: string, input?: Record<string, unknown>) => session.host.cdp!.send(name, input);
const hand = new Hand(send, shots && join(shots, "zh-"), 9000);
const fin = new Hand(send, shots && join(shots, ""));
const MOD = process.platform === "darwin" ? 4 : 2;
const ready = () => hand.until("Orbit", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && !!(window as any).app.commands.commands["orbit:decision.open"]);
const call = (id: string, input: object, expect?: string) => hand.run(async (id: string, input: object, expect: string | null) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input, { press: orbit.press(), ...expect ? { expect } : {} })).out;
}, id, input, expect ?? null);
const asAgent = (id: string, input: object, expect?: string) => hand.run(async (id: string, input: object, expect: string | null) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  try { return { ok: true, out: (await orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent").call(orbit.named(id), input, expect ? { expect } : {})).out }; }
  catch (error) { return { ok: false, error: String((error as { message?: string })?.message ?? error) }; }
}, id, input, expect ?? null);
const asPerson = (person: string, id: string, input: object, expect?: string) => hand.run(async (person: string, id: string, input: object, expect: string | null) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  try { return { ok: true, out: (await orbit.as({ person }, "window").call(orbit.named(id), input, { press: orbit.press(), ...expect ? { expect } : {} })).out }; }
  catch (error) { return { ok: false, error: String((error as { message?: string })?.message ?? error) }; }
}, person, id, input, expect ?? null);
const size = async (width: number, height: number) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await new Promise(done => setTimeout(done, 220));
};
const pressable = "button, [role=button], [role=menuitem], [role=option], [role=radio], [role=tab], .orbit-menu-line, .orbit-disclosure, .orbit-editable-word";
const press = (words: string) => hand.reach("press " + words, (selector: string, words: string) => {
  const all = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
  return all.filter(one => one.innerText.trim() === words || one.getAttribute("aria-label") === words).at(-1) ?? null;
}, pressable, words);
const holds = (words: string) => hand.reach("press holding " + words, (selector: string, words: string) => {
  const all = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length > 0 && !one.closest("[inert]"));
  return all.filter(one => one.innerText.includes(words)).at(-1) ?? null;
}, pressable, words);
const answer = (at: number) => hand.reach("answer " + at, (at: number) => document.querySelectorAll(".orbit-dialog-body:not([inert]) button.orbit-answers-press")[at] ?? null, at);
const checked = (at: number, on: boolean) => hand.until("answer " + at + " " + on, (at: number, on: boolean) => document.querySelectorAll<HTMLElement>(".orbit-dialog-body:not([inert]) button.orbit-answers-press")[at]?.ariaChecked === String(on), at, on);
const says = (words: string) => hand.until("the screen says " + words, (words: string) => (document.body.innerText ?? "").includes(words), words);
const pageSays = (words: string) => hand.until("page says " + words, (words: string) => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes(words), words);
const close = async () => {
  for (let turn = 0; turn < 6 && await hand.run(() => !!document.querySelector(".orbit-dialog, .orbit-popover, .orbit-menu")); turn += 1) {
    await hand.key("Escape", "Escape", 27);
    await new Promise(done => setTimeout(done, 150));
  }
  await hand.until("every layer closed", () => !document.querySelector(".orbit-dialog, .orbit-popover, .orbit-menu"));
};
const clockNow = () => hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.host.clock.now() as number);
const future = async (ms: number) => new Date((await clockNow()) + ms).toISOString();
const later = (ms: number) => hand.run((ms: number) => {
  const { clock } = (window as any).app.plugins.plugins.orbit.running.orbit.host, now = clock.now.bind(clock);
  clock.now = () => now() + ms;
}, ms);
const get = (decision: string) => call("decision.get", { decision });
const task = async (title: string) => (await call("task.create", { title })).tasks[0] as string;
const status = async (task: string) => (await call("task.get", { task })).fields.status;
const DAY = 86_400_000;
let me = "";

await walk(session, hand, "walk-decision", ready, [
  ["voters, vote, withdraw, start and end, then reopen", async () => {
    await hand.run(() => localStorage.setItem("language", "zh"));
    await session.relaunch();
    await ready();
    await size(1100, 800);
    me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me as string);
    const options = [{ words: "轻型纸" }, { words: "哑粉纸" }];
    const { decisions: [d] } = await call("decision.create", { question: "封面和彩插用哪种纸？", options, voters: [me, "Lin"], quorum: 1, closes: await future(DAY) });
    await call("detail.open", { item: d });
    await says("草稿");
    await says("开始投票");
    await hand.picture("draft");
    await press("开始投票");
    await says("投票中");
    await says("2 人中 0 人已投票");
    await answer(0);
    await checked(0, true);
    await says("2 人中 1 人已投票");
    await hand.picture("vote");
    await answer(0);
    await checked(0, false);
    await says("已撤回你的选票。");
    await hand.picture("withdraw");
    await press("撤销");
    await checked(0, true);
    await hand.until("the ballot is back in the record", async (decision: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("decision.get"), { decision })).out.poll.ballots.length === 1;
    }, d);
    await press("结束投票");
    await says("计票中");
    await close();
    await later(130_000);
    await call("detail.open", { item: d });
    await says("已决定");
    await hand.until("winner stands", () => !!document.querySelector(".orbit-dialog [data-won]"));
    await hand.picture("decided");
    await press("重新决定");
    await says("投票中");
    await hand.picture("reopen");
    await close();
  }],
  ["voters and quorum, tie-breaker names who decides, a tie, and who may vote", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "交给哪家印厂？", options: [{ words: "甲印厂" }, { words: "乙印厂" }], voters: [me, "Lin"], quorum: 2, tieBreaker: "Lin", closes: await future(DAY) });
    await call("detail.open", { item: d });
    await press("开始投票");
    await says("投票中");
    await says("2 人中 0 人已投票");
    assert.equal(await hand.run(() => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button, .orbit-dialog [role=button]")].some(one => one.getClientRects().length && one.innerText.trim() === "结束投票")), false, "too few ballots to end");
    await answer(0);
    await checked(0, true);
    await says("2 人中 1 人已投票");
    await hand.picture("quorum-wait");
    const shown = await get(d);
    const own = await asAgent("decision.vote", { decision: d, wording: shown.wording, options: [shown.options[1].id] }, shown.revision);
    assert.equal(own.ok, false, "an agent cannot vote");
    const stranger = await asPerson("Kim", "decision.vote", { decision: d, wording: shown.wording, options: [shown.options[1].id] }, shown.revision);
    assert.equal(stranger.ok, false, "someone not among the voters cannot vote");
    await says("2 人中 1 人已投票");
    await hand.picture("counted");
    const lin = await asPerson("Lin", "decision.vote", { decision: d, wording: shown.wording, options: [shown.options[1].id] }, shown.revision);
    assert.equal(lin.ok, true, lin.error);
    await says("2 人中 2 人已投票");
    await press("结束投票");
    await says("计票中");
    await close();
    await later(130_000);
    await call("detail.open", { item: d });
    await says("平票");
    await hand.until("the tie names who decides", () => /平票[\s\S]*由[\s\S]*决定/.test(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? ""));
    await hand.picture("tie");
    const tied = await get(d);
    const decided = await asPerson("Lin", "decision.conclude", { decision: d, wording: tied.wording, review: tied.revision, outcome: [tied.options[0].id], reason: "先试甲印厂。" }, tied.revision);
    assert.equal(decided.ok, true, decided.error);
    await says("已决定");
    await hand.until("winner marked", () => !!document.querySelector(".orbit-dialog [data-won]"));
    await hand.picture("tie-broken");
    await close();
  }],
  ["more than one push, then the owner decides", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "下周的会哪天开？", options: [{ words: "周一" }, { words: "周二" }], voters: [me, "Lin"], quorum: 2, closes: await future(3_600_000) });
    await call("detail.open", { item: d });
    await press("开始投票");
    await says("投票中");
    await close();
    await later(3_600_000 + 125_000);
    await call("detail.open", { item: d });
    await says("投票中");
    assert.equal((await get(d)).poll.extensions, 1);
    await hand.picture("more-time");
    await close();
    for (let n = 0; n < 3; n += 1) await later(3 * DAY + 125_000);
    await call("detail.open", { item: d });
    await says("没有得出结果");
    await says("请你来决定");
    assert.equal((await get(d)).state, "unanswered");
    await hand.picture("more-time-end");
    await close();
  }],
  ["an answer in one's own words", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "还有别的颜色吗？", options: [{ words: "红" }, { words: "蓝" }], own: true, voters: [me], quorum: 1, closes: await future(DAY) });
    await call("detail.open", { item: d });
    await press("开始投票");
    await says("投票中");
    await hand.reach("write own answer", () => [...document.querySelectorAll<HTMLElement>(".orbit-dialog button.orbit-answers-press")].find(one => one.innerText.includes("写下别的答案")) ?? null);
    await hand.until("the field has the focus", () => !!document.activeElement?.closest(".orbit-dialog .orbit-composer"));
    await hand.type("墨绿");
    await hand.key("Enter", "Enter", 13);
    await hand.until("own answer counted", async (decision: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("decision.get"), { decision })).out.poll.ballots[0]?.words === "墨绿";
    }, d);
    await says("墨绿");
    await says("1 人中 1 人已投票");
    await hand.picture("own-answer");
    await close();
  }],
  ["correcting the wording keeps a ballot; asking anew makes the voter read what he chose", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "墙刷什么颜色？", options: [{ words: "白" }, { words: "灰" }], voters: [me, "Lin"], quorum: 1, closes: await future(DAY) });
    await call("detail.open", { item: d });
    await press("开始投票");
    await says("投票中");
    await answer(0);
    await checked(0, true);
    const before = await get(d);
    await call("decision.correct", { decision: d, wording: before.wording, question: "墙刷什么颜色（更正）？" }, before.revision);
    await says("墙刷什么颜色（更正）？");
    assert.equal((await get(d)).poll.ballots.length, 1);
    await hand.picture("wording-corrected");
    const corrected = await get(d);
    const agentCorrect = await asAgent("decision.correct", { decision: d, wording: corrected.wording, question: "墙刷什么颜色？" }, corrected.revision);
    assert.equal(agentCorrect.ok, false, "an agent cannot keep a ballot by a correction");
    const anew = await asAgent("decision.reword", { decision: d, wording: corrected.wording, add: ["天蓝"] }, corrected.revision);
    assert.equal(anew.ok, true, anew.error);
    await says("问题在你投票之后变了");
    await says("你当时选的是“白”");
    await says("请重新投票");
    await hand.picture("wording-anew");
    await close();
  }],
  ["a person raises an objection and takes it back", async () => {
    const list = await call("decision.list", { search: "交给哪家印厂？" });
    const d = list.decisions[0].key as string;
    await call("detail.open", { item: d });
    await says("已决定");
    await press("全部操作");
    await press("提出异议");
    await hand.until("objection field", () => !!document.activeElement?.closest(".orbit-composer"));
    await hand.type("两家都可以，先看印样。");
    await hand.key("Enter", "Enter", 13, MOD);
    await says("1 条异议");
    await holds("1 条异议");
    await says("两家都可以，先看印样。");
    await hand.picture("objection");
    await press("收回");
    await hand.until("objection gone", () => !(document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "").includes("1 条异议"));
    assert.equal((await get(d)).poll.objections.length, 0);
    await close();
  }],
  ["archiving lets the waiting task go and restoring holds it again", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "要不要加印彩页？", options: [{ words: "加" }, { words: "不加" }], voters: [me], quorum: 1, closes: await future(DAY) });
    const t = await task("联系印厂确认彩页");
    await call("task.update", { tasks: [t], set: { prerequisites: { add: [d] } } });
    assert.equal((await call("task.get", { task: t })).facts.ready, false);
    await call("detail.open", { item: d });
    await press("全部操作");
    await press("归档");
    await says("已归档");
    assert.equal((await call("task.get", { task: t })).facts.ready, true);
    await hand.picture("archived");
    await press("全部操作");
    await press("恢复");
    await says("草稿");
    assert.equal((await call("task.get", { task: t })).facts.ready, false);
    await close();
  }],
  ["deleting offers Undo at once, and restore brings it back from the trash", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "旧版封面还印吗？", options: [{ words: "印" }, { words: "不印" }], voters: [me], quorum: 1, closes: await future(DAY) });
    await call("detail.open", { item: d });
    await press("全部操作");
    await press("删除");
    await hand.until("trash line with undo", () => {
      const text = document.body.innerText;
      return text.includes("已移到回收站") && [...document.querySelectorAll<HTMLElement>("button, [role=button]")].some(one => one.getClientRects().length && one.innerText.trim() === "撤销");
    });
    assert.equal((await call("decision.list", { trash: true })).decisions.some((one: { key: string }) => one.key === d), true);
    await hand.picture("deleted");
    await close();
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:decision.open"));
    await hand.until("decisions page", () => !!document.querySelector(".orbit-page"));
    await press("回收站");
    await pageSays("旧版封面还印吗？");
    await hand.picture("trash");
    await hand.reach("open trashed decision", (question: string) => [...document.querySelectorAll<HTMLElement>(".orbit-page .orbit-list-line[data-kind=row]")].find(one => one.innerText.includes(question)) ?? null, "旧版封面还印吗？");
    await hand.until("trashed dialog", () => !!document.querySelector(".orbit-dialog"));
    await press("全部操作");
    await press("恢复");
    assert.equal((await get(d)).archived, false);
    await close();
  }],
  ["the decision starts a waiting task and cancels another in the same press, and Undo takes both back", async () => {
    const t1 = await task("通知设计部"), t2 = await task("取消旧版印刷单");
    const { decisions: [d] } = await call("decision.create", { question: "封面工艺用哪种？", options: [{ words: "烫金" }, { words: "压纹" }], voters: [me], quorum: 1, closes: await future(DAY) });
    await call("task.update", { tasks: [t1, t2], set: { prerequisites: { add: [d] } } });
    await call("detail.open", { item: d });
    await press("开始投票");
    await says("投票中");
    await answer(0);
    await checked(0, true);
    await press("结束投票");
    await says("计票中");
    await close();
    await later(130_000);
    await call("detail.open", { item: d });
    await says("已决定");
    await holds("2 项任务可以开始");
    await hand.until("the slip opens", () => !!document.querySelector('.orbit-layer[data-kind="popover"] .orbit-editable-word'));
    for (const [at, step] of [[0, "开始"], [1, "取消"]] as const) {
      await hand.reach("step of task " + at, (at: number) => [...document.querySelectorAll<HTMLElement>('.orbit-layer[data-kind="popover"] .orbit-editable-word')][at] ?? null, at);
      await press(step);
    }
    await hand.key("Escape", "Escape", 27);
    await hand.until("the slip closed", () => !document.querySelector('.orbit-layer[data-kind="popover"]'));
    await says("开始 1 项任务，取消 1 项");
    await hand.picture("apply-sentence");
    const field = ".orbit-dialog .orbit-composer :is([contenteditable=true], textarea)";
    await hand.run((field: string) => document.querySelector(field)?.scrollIntoView({ block: "center" }), field);
    await hand.clickOn(field);
    await hand.type("先试烫金。");
    await press("落实结果");
    await says("已决定并落实");
    assert.deepEqual([(await get(d)).state, await status(t1), await status(t2)], ["applied", "in-progress", "canceled"]);
    await hand.picture("applied");
    await press("撤销");
    await hand.until("tasks back", async (a: string, b: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const one = (await orbit.me.call(orbit.named("task.get"), { task: a })).out.fields.status, two = (await orbit.me.call(orbit.named("task.get"), { task: b })).out.fields.status;
      return one === "todo" && two === "todo";
    }, t1, t2);
    assert.notEqual((await get(d)).state, "applied");
    await close();
  }],
  ["the Inbox shows what a decision waits for and casts a single choice there", async () => {
    await call("decision.create", { question: "周五的评审改期吗？", options: [{ words: "改期" }, { words: "不改" }], voters: [me], quorum: 1, closes: await future(DAY) });
    const { decisions: [open] } = await call("decision.create", { question: "午餐订哪家？", options: [{ words: "方案甲" }, { words: "方案乙" }], voters: [me, "Lin"], quorum: 1, closes: await future(DAY) });
    const fresh = await get(open);
    await call("decision.start", { decision: open }, fresh.revision);
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:inbox.open"));
    await pageSays("周五的评审改期吗？");
    await pageSays("开始投票");
    await pageSays("午餐订哪家？");
    await pageSays("请投票");
    await hand.picture("inbox-reminders");
    await press("方案甲");
    await hand.until("voted from the inbox", async (decision: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named("decision.get"), { decision })).out.poll.ballots.length === 1;
    }, open);
    await hand.picture("inbox-voted");
  }],
  ["whoever may manage a decision, and only a person decides", async () => {
    const { decisions: [d] } = await call("decision.create", { question: "新封面要不要加书名烫印？", options: [{ words: "加" }, { words: "不加" }], voters: [me, "Lin"], quorum: 1, closes: await future(DAY) });
    const shown = await get(d);
    const agent = await asAgent("decision.conclude", { decision: d, wording: shown.wording, outcome: [shown.options[0].id], reason: "我觉得可以" });
    assert.equal(agent.ok, false, "an agent cannot decide");
    const other = await asPerson("Lin", "decision.archive", { decisions: [d] }, shown.revision);
    assert.equal(other.ok, false, "only the owner manages a decision");
    await call("detail.open", { item: d });
    await says("草稿");
    await press("全部操作");
    await hand.until("owner menu", () => [...document.querySelectorAll<HTMLElement>(".orbit-menu-line")].some(one => one.innerText.trim() === "归档"));
    await hand.picture("rights");
    await close();
  }],
  ["after a restart a decided decision still shows its outcome and reason", async () => {
    await session.relaunch();
    await ready();
    await size(1100, 800);
    const list = await call("decision.list", { search: "交给哪家印厂？" });
    const d = list.decisions[0].key as string;
    await call("detail.open", { item: d });
    await says("已决定");
    await says("先试甲印厂。");
    await hand.picture("restart");
    await close();
  }],
  ["the main page in English, dark, at 390 by 844", async () => {
    await hand.run(() => localStorage.setItem("language", "en"));
    await session.relaunch();
    await ready();
    await hand.run(() => (window as any).app.changeTheme("obsidian"));
    await hand.until("dark", () => document.body.classList.contains("theme-dark"));
    await size(390, 844);
    await hand.run(() => { const { workspace } = (window as any).app; workspace.leftSplit.collapse(); workspace.rightSplit.collapse(); });
    await hand.run(() => (window as any).app.commands.executeCommandById("orbit:decision.open"));
    await hand.until("the decisions page in English", () => (document.querySelector<HTMLElement>(".orbit-page")?.innerText ?? "").includes("Decisions"));
    await new Promise(done => setTimeout(done, 350));
    await fin.picture("decision-en-dark-390");
  }],
]);
