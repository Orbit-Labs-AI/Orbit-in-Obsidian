import { DIALOG, VIEW, type Stage } from "../kit.ts";
import { gather, paths, TODAY } from "../story.ts";
import { GAP } from "../plates.ts";

const PAGE = 720, RULES = 420;

/** Two folders with different rules: the field log, which two people keep, and the methods, which only 林青 changes and no agent. */
export default async function peopleAccess(stage: Stage): Promise<void> {
  const tell = stage.say.bind(stage), at = paths(stage.language), team = await gather(stage), folder = (path: string) => path.slice(0, path.lastIndexOf("/")), log = folder(at.first), methods = folder(at.counting);
  await stage.call("access.update", { path: log, owners: { add: [team.yining] }, edits: "chosen", editors: { add: [team.yining, team.mu] }, duty: tell("每轮的现场记录和照片", "Notes and photographs") });
  await stage.call("access.update", { path: methods, owners: { add: [team.qing] }, edits: "owners", duty: tell("怎么数样方、怎么校准探头", "How we count and calibrate") });
  await stage.at(TODAY);
  const page = async (groups: boolean) => { await stage.call("identity.open-members", { groups }); await stage.bare(); return stage.full(VIEW, PAGE, 200); };
  const members = await page(false);
  await stage.shot("people-access-members", members);
  const groups = await page(true), strict = await stage.dialog("people-access-methods", () => stage.call("access.open", { path: methods }), RULES);
  const rules = await stage.dialog("people-access-rules", async () => {
    await stage.call("access.open", { path: log });
    await stage.unfold(DIALOG);
  }, RULES, members.height + groups.height - strict);
  await stage.shot("people-access-groups", await stage.fit(VIEW, PAGE, rules + strict - members.height));
}
