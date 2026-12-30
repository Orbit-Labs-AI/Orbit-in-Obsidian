import { VIEW, type Stage, cleanAt, closeModals, COACH, COACH_ASIDE, COACH_NEXT, fitRect, measureIntervals, shoot, stopCoach } from "../kit.ts";
import { alone, work } from "../story.ts";
import { setTimeout as wait } from "node:timers/promises";

async function prepareGuidePage(stage: Stage): Promise<void> {
  await stage.call("system.open-guide", {});
  await stage.hand.until("guide disclosures", () => !!document.querySelector(".workspace-leaf.mod-active .orbit-disclosure"));
  await stage.hand.run(() => {
    const root = document.querySelector<HTMLElement>(".workspace-leaf.mod-active")!;
    for (const [fold, open] of [["steps", true], ["modules", false]] as const) {
      const btn = root.querySelector<HTMLButtonElement>(".orbit-disclosure-word[data-fold='" + fold + "']");
      if (btn && (btn.getAttribute("aria-expanded") === "true") !== open) btn.click();
    }
  });
  await stage.bare();
  await stage.still();
}

async function blockIntervals(stage: Stage, selector: string): Promise<{ intervals: { t: number; b: number }[]; rect: { x: number; y: number; width: number; height: number } }> {
  return stage.hand.run((sel: string) => {
    const root = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1)!;
    const rr = root.getBoundingClientRect(), intervals: { t: number; b: number }[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("p, h1, h2, h3, button, .orbit-list-line, [role='row'], .orbit-disclosure-line")) {
      if (!el.getClientRects().length || el.children.length === 0 && !el.textContent?.trim()) continue;
      if (!el.textContent?.trim()) continue;
      if (el.querySelector("p, h1, h2, h3, button")) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.height < 120) intervals.push({ t: r.top, b: r.bottom });
    }
    return { intervals, rect: { x: Math.round(rr.left), y: Math.round(rr.top), width: Math.round(rr.width), height: Math.round(rr.height) } };
  }, selector);
}
export default async function firstSteps(stage: Stage): Promise<void> {
  await alone(stage);
  await work(stage);

  await closeModals(stage);
  await stage.bare();
  await prepareGuidePage(stage);
  let high = 480;
  for (let turn = 0; turn < 6; turn += 1) {
    await fitRect(stage, VIEW, 570, high, "main");
    const hidden = await stage.hidden(VIEW);
    if (!hidden) break;
    high += hidden;
  }
  const guideNatural = (await stage.rect(VIEW)).height;
  const gm = await blockIntervals(stage, VIEW);
  const groupBottom = await stage.hand.run(({ sel, words }: { sel: string; words: string[] }) => {
    const root = document.querySelector<HTMLElement>(sel)!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null, bottom: number | null = null;
    while ((node = walker.nextNode())) {
      const t = (node.textContent || "").trim();
      if (!words.some(w => t === w)) continue;
      const el = node.parentElement; if (!el) continue; const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) bottom = r.bottom;
    }
    return bottom;
  }, { sel: VIEW, words: [stage.say("出了问题", "When something is wrong")] });
  const targetH = groupBottom ? Math.round(groupBottom - gm.rect.y + 22) : 800;
  console.log("first-steps target H from group bottom " + targetH);
  console.log("first-steps guide natural height " + guideNatural + " rect " + JSON.stringify(gm.rect));

  await closeModals(stage);
  await stage.bare();
  await stopCoach(stage);
  await stage.call("config.update", { for: "device", set: { "system.module-guides": true } });
  await stage.call("system.reset-module-guides", {});
  await stage.hand.run(() => {
    const ws = (window as any).app.workspace;
    for (const leaf of [...ws.getLeavesOfType("orbit-board.main")]) leaf.detach();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await stage.call("board.open", { view: { layout: "list" } });
  await stage.hand.until("coach card over board list", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length > 0 && e.innerText.trim().length > 0), COACH);
  await stage.still();
  await stage.hand.run((sel: string) => {
    const btn = [...document.querySelectorAll<HTMLElement>(sel)].find(el => el.getClientRects().length > 0);
    btn?.click();
  }, COACH_NEXT);
  await stage.hand.until("step 2 active", (sel: string) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find(e => e.getClientRects().length > 0);
    return !!el && el.textContent.trim().startsWith("2");
  }, COACH_ASIDE);
  await stage.still();
  const pm = await blockIntervals(stage, VIEW);
  const cardM = await blockIntervals(stage, COACH);
  const cardR = await stage.rect(COACH);
  const pIv = [...pm.intervals, ...cardM.intervals];

  const candidates: number[] = [];
  for (let h = targetH; h <= Math.min(1100, targetH + 120); h += 1) candidates.push(h);
  let H = 0;
  for (const h of candidates) {
    if (!cleanAt(gm.intervals, gm.rect.x, gm.rect.y, 570, h)) continue;
    if (!cleanAt(pIv, pm.rect.x, pm.rect.y, 570, h)) continue;
    if (!(cardR.x >= pm.rect.x + 4 && cardR.x + cardR.width <= pm.rect.x + 570 - 8 && cardR.y >= pm.rect.y + 4 && cardR.y + cardR.height <= pm.rect.y + h - 10)) continue;
    H = h;
    break;
  }
  if (!H) { for (let h = 600; h <= 950; h += 1) { if (cleanAt(gm.intervals, gm.rect.x, gm.rect.y, 570, h) && cleanAt(pIv, pm.rect.x, pm.rect.y, 570, h) && cardR.y + cardR.height <= pm.rect.y + h - 10) { H = h; break; } } }
  if (!H) throw new Error("no common clean height for guide and progress");
  console.log("first-steps chosen H " + H + " total plate " + (H + 40));

  await fitRect(stage, VIEW, 570, H, "main");
  const pm2 = await blockIntervals(stage, VIEW);
  const pa = await shoot(stage, "first-steps-progress", { x: pm2.rect.x, y: pm2.rect.y, width: 570, height: H });
  if (pa.cutY || pa.cutX || pa.notices) console.log("AUDIT-WARN pa " + JSON.stringify(pa));
  await stopCoach(stage);

  await closeModals(stage);
  await stage.bare();
  await prepareGuidePage(stage);
  await fitRect(stage, VIEW, 570, H, "main");
  await stage.hand.run((sel: string) => { const el = document.querySelector<HTMLElement>(sel); if (el) el.scrollTop = 0; }, VIEW);
  const gr = await stage.rect(VIEW);
  const ga = await shoot(stage, "first-steps-guide", { x: Math.round(gr.x), y: Math.round(gr.y), width: 570, height: H });
  if (ga.cutY || ga.cutX || ga.notices) console.log("AUDIT-WARN ga " + JSON.stringify(ga));
}
