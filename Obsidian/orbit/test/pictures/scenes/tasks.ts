import { VIEW, type Stage } from "../kit.ts";
import { gather, work } from "../story.ts";
import { INNER } from "../plates.ts";

export default async function tasks(stage: Stage): Promise<void> {
  const { recount } = await work(stage, await gather(stage));
  await stage.board("columns", { showCanceled: false });
  await stage.quiet();
  await stage.still();
  await stage.shot("tasks-columns", await stage.full(VIEW, INNER, 520));
  await stage.board("graph");
  const { height: least } = await stage.full(VIEW, 700, 490), height = await stage.dialog("tasks-task", recount, 440, least);
  await stage.board("graph");
  await stage.shot("tasks-graph", await stage.fit(VIEW, 700, height));
}
