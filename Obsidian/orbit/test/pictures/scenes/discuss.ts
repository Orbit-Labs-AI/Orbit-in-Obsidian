import { earlier, gather, notes, paths, question, talk } from "../story.ts";
import type { Stage } from "../kit.ts";

/** Below this height the second thread in the margin is cut. */
const THREADS = 660;

export default async function discuss(stage: Stage): Promise<void> {
  const at = paths(stage.language), team = await gather(stage);
  await stage.at("2026-11-13T17:30:00");
  await stage.write(at.report, earlier(stage.language));
  await stage.as("yining");
  await stage.call("review.submit", { path: at.report, people: [team.qing] });
  await stage.as("qing");
  await stage.at("2026-11-14T09:15:00");
  await stage.openNote(at.report);
  await stage.call("review.send-back", { path: at.report, reason: stage.say("请把低潮线和高潮位的数字分开。", "Separate the low and upper shore counts.") });
  await stage.at("2026-11-17T15:50:00");
  await stage.write(at.report, notes(stage.language)[at.report]!);
  await talk(stage);
  const decision = await question(stage, team);
  await stage.as("yining");
  await stage.call("review.revise", { path: at.report });
  await stage.as("qing");
  const natural = await stage.dialog("discuss-decision", decision, 400);
  const least = Math.max(natural, THREADS);
  await stage.size(740, least);
  await stage.openNote(at.report);
  await stage.bare();
  await stage.hand.until("review has a previous answer to compare with", () =>
    [...document.querySelectorAll<HTMLElement>("button")].some(el => el.getClientRects().length && /What changed|有什么变化|^Changes$|^变化$/.test(el.innerText)));
  await stage.command("orbit:comment.toggle-margin");
  await stage.hand.until("the threads beside the text", () => document.querySelector(".orbit-margin[data-as='cards'] .orbit-margin-brief"));
  const height = await stage.clear(740, least);
  await stage.size(740, height);
  await stage.shot("discuss-note", { x: 0, y: 0, width: 740, height });
  if (height > natural) await stage.dialog("discuss-decision", decision, 400, height);
}
