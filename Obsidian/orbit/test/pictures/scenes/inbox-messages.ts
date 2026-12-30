import { VIEW, type Stage } from "../kit.ts";
import { gather, paths, question, talk, TODAY, work, type Who } from "../story.ts";
import { EDGE, GAP, HIGHEST, INNER } from "../plates.ts";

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

  const mentionHeight = await mentioning(stage, at.report);
  const maxRowH = HIGHEST - 2 * EDGE - GAP - mentionHeight;

  await stage.call("inbox.open", {});
  await stage.side(INBOX, SIDE, 510);
  const inboxClean = await cleanHeights(stage, INBOX, maxRowH);
  await stage.call("message.open", {});
  await stage.bare();
  await stage.fit(VIEW, MAIN, Math.min(maxRowH, 600));
  const boardClean = new Set(await cleanHeights(stage, VIEW, maxRowH));
  const shared = inboxClean.filter(h => boardClean.has(h));
  if (!shared.length) throw new Error("no shared clean height for inbox and board under " + maxRowH);
  /** All rows of both windows end above this; more height would only be empty. */
  const enough = 545, height = shared.filter(h => h <= enough).at(-1) ?? shared[0]!;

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
  await stage.shot("inbox-messages-inbox", inboxRect);

  await stage.call("message.open", {});
  await stage.bare();
  await stage.shot("inbox-messages-board", await stage.fit(VIEW, MAIN, height));
}

/** 林青 writes a comment on the whole report and has just typed @. The list opens below the cursor. */
async function cleanHeights(stage: Stage, selector: string, maxH: number): Promise<number[]> {
  return stage.hand.run(({ selector, maxH }: { selector: string; maxH: number }) => {
    const place = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).at(-1)!;
    const top = Math.round(place.getBoundingClientRect().top), left = place.getBoundingClientRect().left, right = place.getBoundingClientRect().right;
    const bad = new Set<number>();
    const walker = document.createTreeWalker(place, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!node.textContent || !node.textContent.trim()) continue;
      const p = node.parentElement;
      if (!p || !p.getClientRects().length || /^(?:SCRIPT|STYLE)$/.test(p.tagName)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width <= 0 || r.height <= 0 || r.right <= left || r.left >= right) continue;
        if (r.bottom - top <= 1 || r.top - top >= maxH + 1) continue;
        for (let h = Math.max(440, Math.floor(r.top - top) + 1); h <= Math.min(maxH, Math.ceil(r.bottom - top) - 1); h += 1) bad.add(h);
      }
    }
    for (const el of place.querySelectorAll<HTMLElement>("[role='row'], .orbit-list-line, .orbit-card")) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      for (let h = Math.max(440, Math.floor(r.top - top) + 2); h <= Math.min(maxH, Math.ceil(r.bottom - top) - 2); h += 1) bad.add(h);
    }
    const out: number[] = [];
    for (let h = Math.max(440, Math.ceil(maxH) - 120); h <= maxH; h += 1) if (!bad.has(h)) out.push(h);
    return out;
  }, { selector, maxH });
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
  const list = await stage.rect(LIST), height = await stage.clear(INNER, list.y + list.height + 16);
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
  await stage.shot("inbox-messages-mention", { x: 0, y: 0, width: INNER, height }, true);
  return height;
}
