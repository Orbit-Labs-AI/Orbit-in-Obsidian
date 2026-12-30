import { gather, paths, question, talk } from "../story.ts";
import type { Stage } from "../kit.ts";

export default async function discuss(stage: Stage): Promise<void> {
  const at = paths(stage.language), team = await gather(stage);
  await talk(stage);
  const decision = await question(stage, team);
  await stage.as("yining");
  await stage.call("review.submit", { path: at.report, people: [team.qing], note: stage.say("低潮线的数字补好了，请看 B2 一节。", "The low-shore figures are in.") });
  await stage.as("qing");
  const natural = await stage.dialog("discuss-decision", decision, 400);
  await stage.size(740, natural);
  await stage.openNote(at.report);
  await stage.bare();
  await stage.command("orbit:comment.toggle-margin");
  await stage.hand.until("the threads beside the text", () => document.querySelector(".orbit-margin[data-as='cards'] .orbit-margin-brief"));
  const height = await stage.clear(740, natural);
  await stage.size(740, height);
  await stage.shot("discuss-note", { x: 0, y: 0, width: 740, height });
  if (height > natural) await stage.dialog("discuss-decision", decision, 400, height);
}
