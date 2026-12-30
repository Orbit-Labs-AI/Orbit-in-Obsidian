import { CHAT, VIEW, type Stage } from "../kit.ts";
import { alone, answer, asks, passages, paths, TODAY, work } from "../story.ts";
import { GAP, INNER } from "../plates.ts";

const SIDE = 450, MAIN = INNER - SIDE - GAP;

export default async function overview(stage: Stage): Promise<void> {
  const at = paths(stage.language), tell = stage.say.bind(stage);
  await alone(stage);
  const report = at.report.slice(at.home.length + 1);
  await stage.hand.run(async (from: string, to: string) => {
    const { vault } = (window as any).app;
    await vault.rename(vault.getAbstractFileByPath(from), to);
  }, at.report, report);
  const { project } = await work(stage);
  await stage.at("2026-11-17T16:20:00");
  const { thread } = await stage.call("comment.create", { on: { passages: [await stage.passage(report, passages(stage.language).low)] }, text: tell("空斑出现在哪几个样方？", "Which quadrats have the bare patches?") });
  await stage.at("2026-11-17T16:21:00");
  await stage.agent("comment.reply", { thread, text: tell("7 个：B2-02、03、05、06、08、09 和 10。都在低潮线。", "Seven of them: B2-02, 03, 05, 06, 08, 09 and 10, all on the low shore.") }, (await stage.call("comment.get", { thread })).revision);
  await stage.at(TODAY);

  await stage.size(SIDE + 16, 1000);
  await stage.openNote(report);
  await stage.bare();
  const comment = (atLeast = 0) => stage.dialog("overview-comment", () => stage.call("comment.open", { thread }), SIDE, atLeast), card = await comment();

  await stage.model();
  await stage.size(MAIN, 640);
  await stage.openNote(report);
  await stage.bare();
  const last = await stage.ask(asks(stage.language), report, 320, [at.gale, at.second]);
  last.say(answer(stage.language));
  last.end();
  await stage.hand.until("the answer", (chat: string, words: string) => document.querySelector<HTMLElement>(chat)?.innerText.includes(words), CHAT, tell("还不能写成定论", "Not proven yet"));
  await stage.still();
  const follow = await stage.followUp(tell("C3 变了吗？", "Did C3 change?"));
  const reply = tell("没有。187 降到 180 只少 3.7%，在允许的 5% 之内。", "No. 187 to 180 is 3.7% less, within the 5% we allow.");
  follow.say(reply);
  follow.end();
  await stage.hand.until("the answer about C3", (chat: string, reply: string) =>
    document.querySelector<HTMLElement>(chat)?.innerText.includes(reply), CHAT, reply);
  await stage.still();
  const needed = 640 + await stage.hidden(CHAT);

  await stage.board("list", { filters: { project: [project] } });
  await stage.quiet();
  const list = await stage.full(VIEW, SIDE, Math.max(320, needed - card - GAP)), least = card + GAP + list.height;
  await stage.shot("overview-tasks", list);

  await stage.size(MAIN, least);
  await stage.openNote(report);
  await stage.hand.run((chat: string) => {
    const { workspace } = (window as any).app, others: any[] = [];
    workspace.iterateAllLeaves((leaf: any) => { if (leaf.getRoot() === workspace.rightSplit && /^orbit/.test(leaf.view.getViewType()) && !leaf.view.containerEl.matches(chat)) others.push(leaf); });
    for (const leaf of others) leaf.detach();
    workspace.rightSplit.expand();
  }, CHAT);
  await stage.still();
  const high = await stage.clear(MAIN, least);
  await stage.size(MAIN, high);
  const hidden = await stage.hidden(CHAT);
  if (hidden) throw new Error(`${hidden} px of the answer are out of view at a height of ${high} px`);
  await stage.shot("overview-note", { x: 0, y: 0, width: MAIN, height: high });
  if (high > least) await comment(high - GAP - list.height);
}
