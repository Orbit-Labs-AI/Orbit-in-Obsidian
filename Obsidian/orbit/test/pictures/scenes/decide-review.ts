import { DIALOG, type Stage } from "../kit.ts";
import { alone, earlier, gather, notes, paths, settled } from "../story.ts";
export default async function decideReview(stage: Stage): Promise<void> {
  const at = paths(stage.language), now = notes(stage.language)[at.report]!;
  const team = await gather(stage);
  await stage.at("2026-11-13T17:30:00");
  await stage.write(at.report, earlier(stage.language));
  await stage.as("yining");
  await stage.call("review.submit", { path: at.report, people: [team.qing] });
  await stage.as("qing");
  await stage.at("2026-11-14T09:15:00");
  await stage.openNote(at.report);
  await stage.call("review.approve", { path: at.report });
  await stage.at("2026-11-17T15:50:00");
  await stage.write(at.report, now);
  await stage.at("2026-11-18T10:24:00");
  await stage.size(586, 1000);
  await stage.openNote(at.report);
  await stage.bare();
  await stage.still();
  await stage.hand.press("what changed", stage.say("有什么变化", "What changed"));
  await stage.hand.until("the comparison", (dialog: string) => document.querySelector(dialog), DIALOG);
  await stage.still();
  const second = await stage.rect(DIALOG);
  await stage.shot("decide-review-compare", second);
  await stage.close(DIALOG);

  await alone(stage);
  await stage.dialog("decide-review-decision", await settled(stage), 570, second.height);
}
