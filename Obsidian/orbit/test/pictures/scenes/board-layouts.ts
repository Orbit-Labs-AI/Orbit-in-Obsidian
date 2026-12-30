import { VIEW, type Stage } from "../kit.ts";
import { gather, work } from "../story.ts";
import { INNER } from "../plates.ts";

export default async function boardLayouts(stage: Stage): Promise<void> {
  const { project } = await work(stage, await gather(stage)), of = { filters: { project: [project] } };
  await stage.board("today");
  await stage.quiet();
  const today = await stage.full(VIEW, 570, 300);
  await stage.board("list", of);
  const list = await stage.full(VIEW, 570, today.height);
  await stage.shot("board-layouts-list", list);
  await stage.board("today");
  await stage.shot("board-layouts-today", await stage.fit(VIEW, 570, list.height));
  await stage.board("table", of);
  await stage.shot("board-layouts-table", await stage.full(VIEW, INNER, 420));
}
