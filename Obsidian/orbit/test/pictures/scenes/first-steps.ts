import { VIEW, type Stage, checkPageEnd, closeModals, COACH, COACH_ASIDE, COACH_NEXT, pageRows, shoot, stopCoach } from "../kit.ts";
import { targetOf } from "../plates.ts";
import { alone, work } from "../story.ts";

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

async function guide(stage: Stage): Promise<number> {
  const target = targetOf("first-steps", "guide");
  await prepareGuidePage(stage);
  await stage.full(VIEW, target.width, target.height);
  const { rows, inset } = await pageRows(stage, VIEW);
  const last = rows.findIndex(row => row.id === "trouble");
  if (last < 0) throw new Error("the guide does not contain the troubleshooting page");
  const space = Math.min(inset / 2, rows[last + 1]?.padding ?? 0);
  const height = Math.round(rows[last]!.bottom + space + inset);
  const rect = await stage.fit(VIEW, target.width, height);
  await checkPageEnd(stage, VIEW, "trouble");
  const shot = await shoot(stage, "first-steps-guide", rect);
  if (shot.cutY || shot.cutX || shot.notices) throw new Error("guide cut or obscured: " + JSON.stringify(shot));
  return height;
}

export default async function firstSteps(stage: Stage): Promise<void> {
  await alone(stage);
  await work(stage);
  await closeModals(stage);
  await stage.bare();
  const height = await guide(stage);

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
  const { width } = targetOf("first-steps", "progress");
  const rect = await stage.fit(VIEW, width, height);
  const card = await stage.rect(COACH);
  if (card.x < rect.x || card.y < rect.y || card.x + card.width > rect.x + rect.width || card.y + card.height > rect.y + rect.height) {
    throw new Error("coach card leaves the board");
  }
  await checkPageEnd(stage, VIEW);
  const shot = await shoot(stage, "first-steps-progress", rect);
  if (shot.cutY || shot.cutX || shot.notices) throw new Error("board cut or obscured: " + JSON.stringify(shot));
  await stopCoach(stage);
}
