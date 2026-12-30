import { VIEW, type Stage } from "../kit.ts";
import { gather, work } from "../story.ts";
import { INNER } from "../plates.ts";

export default async function boardLayouts(stage: Stage): Promise<void> {
  const { project } = await work(stage, await gather(stage)), of = { filters: { project: [project] } };
  await stage.board("today");
  await stage.shot("board-layouts-today", await stage.fit(VIEW, 570, 470));
  await stage.board("list", of);
  await stage.shot("board-layouts-list", await stage.fit(VIEW, 570, 470));
  await stage.board("table", of);
  await stage.shot("board-layouts-table", await stage.full(VIEW, INNER, 420));
}
