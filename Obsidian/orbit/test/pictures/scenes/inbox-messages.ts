import { VIEW, type Stage } from "../kit.ts";
import { gather, paths, question, talk, TODAY, work, type Who } from "../story.ts";
import { INNER } from "../plates.ts";

const INBOX = '.workspace-leaf-content[data-type="orbit-inbox.main"] .view-content', LIST = ".suggestion-container", MAIN = 700, SIDE = 440;

export default async function inboxMessages(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage), at = paths(stage.language), team = await gather(stage);
  await work(stage, team);
  const write = async (who: Who, moment: string, title: string, text: string, to?: readonly Who[]) => {
    await stage.as(who);
    await stage.at(moment);
    await stage.call("message.create", { to: to ? to.map(one => ({ to: "person", person: team[one] })) : [{ to: "everyone" }], title, text });
  };
  await write("mu", "2026-11-17T11:20:00", tell("11 月的样方都录完了", "The November counts are in"), tell("两轮各 48 个样方。合并后的表周三上午能用。", "48 quadrats in each round. The merged table will be ready on Wednesday morning."));
  await question(stage, team);
  await talk(stage);
  await write("yining", "2026-11-17T18:50:00", tell("重数 B2 用 11 月 11 日的照片", "Recount from the November photographs"), tell("10 月同一位置的照片已经找到，样方编号也核对过了。", "The October photographs of the same spots are found, and the quadrat numbers are checked."));
  await stage.call("review.submit", { path: at.report, people: [team.qing], note: tell("低潮线的数字补好了，请看 B2 一节。", "The low-shore figures are in.") });
  await write("mu", "2026-11-18T08:20:00", tell("密度图只画 B2 和 C3，行吗？", "Density chart with B2 and C3 only?"), tell("8 月没有数 A1。", "There are no August counts for A1."), ["qing"]);
  await write("yining", "2026-11-18T09:30:00", tell("下午去换 C3 水位计的电池", "C3 battery: I go this afternoon"), tell("水位计在岸上，不用等低潮。三点后回站里。", "The gauge stands on the bank, so there is no need to wait for low tide. Back at three."), ["qing", "mu"]);
  await stage.as("qing");
  await stage.at(TODAY);

  await stage.call("inbox.open", {});
  const { height } = await stage.side(INBOX, SIDE, 510);
  await stage.shot("inbox-messages-inbox", await stage.rect(INBOX));
  await stage.call("message.open", {});
  await stage.bare();
  await stage.shot("inbox-messages-board", await stage.fit(VIEW, MAIN, height));
  await mentioning(stage, at.report);
}

/** 林青 writes a comment on the whole report and has just typed @. The list opens below the cursor. */
async function mentioning(stage: Stage, path: string): Promise<void> {
  await stage.size(INNER, 640);
  await stage.openNote(path);
  await stage.bare();
  await stage.quiet();
  await stage.command("orbit:comment.open-new");
  await stage.hand.until("the comment", () => document.activeElement?.closest(".orbit-composer"));
  await stage.hand.type(stage.say("方法一节请 @", "For the methods, please @"));
  await stage.hand.until("the list of names", (list: string) => document.querySelectorAll(list + " .suggestion-item").length > 6, LIST);
  await stage.still();
  const list = await stage.rect(LIST), height = await stage.clear(INNER, list.y + list.height + 16);
  await stage.size(INNER, height);
  await stage.shot("inbox-messages-mention", { x: 0, y: 0, width: INNER, height }, true);
}
