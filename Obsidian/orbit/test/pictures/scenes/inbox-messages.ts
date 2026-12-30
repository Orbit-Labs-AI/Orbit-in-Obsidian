import { VIEW, type Stage } from "../kit.ts";
import { gather, notes, paths, question, TODAY, work, type Who } from "../story.ts";
import { markedAs, type MessageKey } from "../../../src/contracts/message.ts";
import { EDGE, GAP, HIGHEST, INNER } from "../plates.ts";

const INBOX = '.workspace-leaf-content[data-type="orbit-inbox.main"] .view-content', LIST = ".suggestion-container", MAIN = 760, SIDE = 380;

export default async function inboxMessages(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage), at = paths(stage.language), team = await gather(stage);
  await work(stage, team);
  const draft = notes(stage.language)[at.report]!.split("\n\n").slice(0, 4).join("\n\n");
  await stage.write(at.report, draft + "\n");
  const write = async (who: Who, moment: string, title: string, text: string, to?: readonly Who[]) => {
    await stage.as(who);
    await stage.at(moment);
    const { message } = await stage.call<{ message: MessageKey }>("message.create", { to: to ? to.map(one => ({ to: "person", person: team[one] })) : [{ to: "everyone" }], title, text });
    return markedAs(message);
  };
  const earlier = [
    await write("mu", "2026-11-16T09:15:00", tell("复测照片已归档", "Recount photos filed"), tell("按断面和样方编号整理好了。", "They are sorted by transect and quadrat number.")),
    await write("mu", "2026-11-16T16:10:00", tell("盐度探头已校准", "Salinity probe checked"), tell("读数在允许的误差范围内，电极不用换。", "The reading is within tolerance. We can keep the electrode.")),
  ];
  await write("mu", "2026-11-17T11:20:00", tell("11 月的样方都录完了", "The November counts are in"), tell("两轮各 48 个样方。合并后的表周三上午能用。", "48 quadrats in each round. The merged table will be ready on Wednesday morning."));
  await question(stage, team);
  await write("yining", "2026-11-17T18:50:00", tell("重数 B2 用 11 月 11 日的照片", "Recount from the photos"), tell("10 月同一位置的照片已经找到，样方编号也核对过了。", "The October photographs of the same spots are found, and the quadrat numbers are checked."));
  await stage.call("review.submit", { path: at.report, people: [team.qing], note: tell("低潮线的数字补好了，请看 B2 一节。", "The low-shore figures are in.") });
  await write("mu", "2026-11-18T08:20:00", tell("密度图只画 B2 和 C3，行吗？", "Density chart with B2 and C3 only?"), tell("8 月没有数 A1。", "There are no August counts for A1."), ["qing"]);
  await write("yining", "2026-11-18T09:30:00", tell("下午去换 C3 水位计的电池", "C3 battery: I go this afternoon"), tell("水位计在岸上，不用等低潮。三点后回站里。", "The gauge stands on the bank, so there is no need to wait for low tide. Back at three."), ["qing", "mu"]);
  await stage.as("qing");
  await stage.at(TODAY);
  await stage.call("inbox.update", { entries: earlier, set: { read: true } });

  const mentionHeight = await mentioning(stage, at.report);
  const maxRowH = HIGHEST - 2 * EDGE - GAP - mentionHeight;

  await stage.call("inbox.open", {});
  await stage.quiet();
  const inbox = await stage.side(INBOX, SIDE, 360);
  await stage.call("message.open", {});
  await stage.bare();
  const board = await stage.full(VIEW, MAIN, inbox.height);
  const height = board.height;
  if (height > maxRowH) throw new Error("the full inbox and message board need " + height + " px above the note, only " + maxRowH + " available");

  await stage.call("inbox.open", {});
  let wide = SIDE;
  for (let turn = 0; turn < 5; turn += 1) {
    await stage.size(SIDE + 700, height + 100);
    await stage.hand.run((sz: number) => { const { rightSplit } = (window as any).app.workspace; rightSplit.expand(); rightSplit.setSize(sz); }, wide);
    await stage.still();
    const at = await stage.rect(INBOX);
    if (at.width === SIDE) break;
    wide += SIDE - at.width;
  }
  const inboxRect = await stage.fit(INBOX, SIDE, height);
  await stage.hand.run((sel: string) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) el.scrollTop = 0;
    for (const handle of document.querySelectorAll<HTMLElement>(".workspace-leaf-resize-handle")) handle.style.display = "none";
  }, INBOX);
  await stage.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 420 });
  await stage.still();
  if (await stage.hidden(INBOX)) throw new Error("an inbox row is below the visible list");
  await stage.shot("inbox-messages-inbox", inboxRect);

  await stage.call("message.open", {});
  await stage.bare();
  const rect = await stage.fit(VIEW, MAIN, height);
  if (await stage.hidden(VIEW)) throw new Error("a message is below the visible board");
  await stage.shot("inbox-messages-board", rect);
}

async function mentioning(stage: Stage, path: string): Promise<number> {
  await stage.size(INNER, 640);
  await stage.openNote(path);
  await stage.bare();
  await stage.quiet();
  await stage.command("orbit:comment.open-new");
  await stage.hand.until("the comment", () => document.activeElement?.closest(".orbit-composer"));
  await stage.hand.type(stage.say("方法一节请 @", "For the methods, please @"));
  const listShown = (list: string) => [...document.querySelectorAll<HTMLElement>(list + " .suggestion-item")].filter(one => one.getClientRects().length > 0).length > 6;
  await stage.hand.until("the list of names", listShown, LIST);
  await stage.still();
  const list = await stage.rect(LIST);
  const height = await stage.clear(INNER, list.y + list.height + 24);
  await stage.size(INNER, height);
  await stage.still();
  await stage.hand.run(() => {
    for (const card of document.querySelectorAll<HTMLElement>(".orbit-toast-card, .orbit-coach-card, .notice")) {
      const buttons = [...card.querySelectorAll<HTMLElement>("button")];
      (buttons.find(one => /^(?:关闭|Close)$/.test(one.getAttribute("aria-label") ?? "")) ?? buttons.at(-1))?.click();
    }
  });
  await stage.still();
  await stage.hand.until("the list of names stays", listShown, LIST);
  await stage.hand.run((sel: string) => {
    const menu = [...document.querySelectorAll<HTMLElement>(sel)].find(e => e.getClientRects().length)!;
    const last = [...menu.querySelectorAll<HTMLElement>(".suggestion-item")].find(row => /^(?:Everyone|所有人)$/.test(row.innerText.trim()));
    if (!last) throw new Error("missing Everyone in the list of names");
    last.scrollIntoView({ block: "nearest" });
    const bounds = menu.getBoundingClientRect(), item = last.getBoundingClientRect();
    if (item.bottom > Math.min(bounds.bottom, innerHeight) + 1) throw new Error("last mention is cut off");
  }, LIST);
  await stage.shot("inbox-messages-mention", { x: 0, y: 0, width: INNER, height }, true);
  return height;
}
