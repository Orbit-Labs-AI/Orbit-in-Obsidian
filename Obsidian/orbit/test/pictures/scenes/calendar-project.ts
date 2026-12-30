import { VIEW, type Stage } from "../kit.ts";
import { alone, paths, work } from "../story.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EDGE, GAP, HIGHEST, INNER } from "../plates.ts";

export default async function calendarProject(stage: Stage): Promise<void> {
  await alone(stage);
  await kept(stage);
  const { project } = await work(stage, undefined, "calendar");

  await stage.call("calendar.open", { mode: "month" });
  await stage.bare();
  await untilMonthReady(stage);
  await stage.fit(VIEW, 600, 840);
  const mg = await monthGeom(stage);
  const lo = Math.ceil(mg.lastWeekBottomRel + 6), hi = Math.floor(mg.nextBoxTopRel - 3);
  if (mg.weeks !== 6 || lo > hi) throw new Error("no clean ground below sixth week before undated bar: " + JSON.stringify({ mg, lo, hi }));
  const monthH = Math.round((lo + hi) / 2);

  const height = await stage.dialog("calendar-project-project", project, 540, monthH);

  await stage.call("metrics.open", { days: 42 });
  await stage.bare();
  await stage.size(INNER, 700);
  await finishedTasks(stage);
  await stage.still();
  await stage.full(VIEW, INNER, 380);
  const sg = await statsGeom(stage);
  const statsClipH = Math.floor(sg.scrollerBottomRel);
  if (sg.textBottomRel > statsClipH - 4 || sg.allTextBottomRel > sg.scrollerBottomRel + 1) throw new Error("statistics scroller bottom cuts text: " + JSON.stringify({ sg, statsClipH }));
  if (height + GAP + statsClipH + 2 * EDGE > HIGHEST) throw new Error("calendar plate over budget or month clip: " + JSON.stringify({ height, hi, statsClipH }));
  const statsRect0 = await stage.rect(VIEW);
  await stage.shot("calendar-project-statistics", { x: Math.round(statsRect0.x), y: Math.round(statsRect0.y), width: INNER, height: statsClipH });

  await stage.call("calendar.open", { mode: "month" });
  await stage.bare();
  await untilMonthReady(stage);
  const fitted = await stage.fit(VIEW, 600, height + mg.offset);
  await stage.hand.run((sel: string, end: number) => {
    const view = document.querySelector<HTMLElement>(sel)!;
    const body = view.querySelector<HTMLElement>(".orbit-page-body")!;
    body.style.maxHeight = (end - body.getBoundingClientRect().top + view.getBoundingClientRect().top) + "px";
  }, VIEW, monthH);
  await stage.still();
  const after = await monthGeom(stage);
  const visible = height + mg.offset - after.offset;
  if (after.weeks !== 6 || after.lastWeekBottomRel > visible - 4 || after.nextBoxTopRel < visible) throw new Error("final month view cuts or peeks a row: " + JSON.stringify({ after, height }));
  console.log("CALENDAR CLEAN " + JSON.stringify({ height, monthH, statsClipH, plateH: height + GAP + statsClipH + 2 * EDGE, week6Bottom: after.lastWeekBottomRel, nextTop: after.nextBoxTopRel, statsBottom: sg.textBottomRel }));
  await stage.shot("calendar-project-month", { x: Math.round(fitted.x), y: Math.round(fitted.y), width: 600, height });
}

async function monthGeom(stage: Stage): Promise<{ weeks: number; lastWeekBottomRel: number; nextBoxTopRel: number; offset: number }> {
  return stage.hand.run((selector: string) => {
    const view = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).at(-1)!;
    const vr = view.getBoundingClientRect();
    const scroller = view.querySelector<HTMLElement>(".orbit-page-body") ?? view;
    const rows = [...view.querySelectorAll<HTMLElement>(".orbit-schedule-week-row")].filter(one => one.getClientRects().length);
    const lastBottom = rows.length ? rows[rows.length - 1]!.getBoundingClientRect().bottom : vr.top;
    let nextTop = Infinity;
    for (const el of view.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width < 100 || r.height < 8 || r.height > 120) continue;
      if (el.querySelector(".orbit-schedule-week-row")) continue;
      if (r.top >= lastBottom + 2 && r.bottom - vr.top <= scroller.getBoundingClientRect().bottom - vr.top + 120) nextTop = Math.min(nextTop, r.top);
    }
    return {
      weeks: rows.length,
      lastWeekBottomRel: lastBottom - vr.top,
      nextBoxTopRel: nextTop - vr.top,
      offset: vr.height - (scroller.getBoundingClientRect().bottom - vr.top),
    };
  }, VIEW);
}

async function statsGeom(stage: Stage): Promise<{ scrollerBottomRel: number; textBottomRel: number; allTextBottomRel: number }> {
  return stage.hand.run((selector: string) => {
    const view = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).at(-1)!;
    const vr = view.getBoundingClientRect();
    const scroller = view.querySelector<HTMLElement>(".orbit-page-body") ?? view;
    const br = scroller.getBoundingClientRect();
    let textBottom = 0, allTextBottom = 0;
    for (const { rect } of window.orbitPictureLines(view)) {
      allTextBottom = Math.max(allTextBottom, rect.bottom - vr.top);
      if (rect.bottom <= br.bottom + 1) textBottom = Math.max(textBottom, rect.bottom - vr.top);
    }
    return { scrollerBottomRel: br.bottom - vr.top, textBottomRel: textBottom, allTextBottomRel: allTextBottom };
  }, VIEW);
}

async function untilMonthReady(stage: Stage): Promise<void> {
  await stage.size(1200, 900);
  await stage.hand.until("six month week rows rendered", () => document.querySelectorAll(".workspace-leaf.mod-active .view-content .orbit-schedule-week-row").length >= 6);
  await stage.still();
}

/** The page opens with the numbers that were looked at last; the others are buttons beside them. */
async function finishedTasks(stage: Stage): Promise<void> {
  const { metrics } = await stage.call("metrics.list-definitions"), words: string = metrics.find((one: { readonly metric: string }) => one.metric === "task.done").name[stage.language], page = ".workspace-leaf.mod-active .orbit-page";
  await stage.hand.until("the finished tasks", (page: string, words: string) => document.querySelector<HTMLElement>(page)?.innerText.includes(words), page, words);
  await stage.still();
  if (!await stage.hand.run((page: string, words: string) => [...document.querySelectorAll<HTMLElement>(page + " button")].some(one => one.innerText.trim().startsWith(words)), page, words)) return;
  await stage.hand.reach("finished tasks", (page: string, words: string) => [...document.querySelectorAll<HTMLElement>(page + " button")].find(one => one.innerText.trim().startsWith(words)), page, words);
}

/** The vault has a Git history of its own: each note was saved on the day on which it was written. */
async function kept(stage: Stage): Promise<void> {
  const at = paths(stage.language), { vault } = stage.session;
  const git = (args: readonly string[], day?: string) => promisify(execFile)("git", ["-c", "user.name=" + stage.say("林青", "Qing Lin"), "-c", "user.email=qing@example.org", "-c", "commit.gpgsign=false", ...args], { cwd: vault, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", ...day && { GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day } } });
  await git(["init", "-q", "-b", "main"]);
  for (const [path, day] of [[at.counting, "2026-10-09T09:30:00"], [at.probe, "2026-10-09T09:40:00"], [at.first, "2026-10-12T20:10:00"], [at.gale, "2026-10-28T19:30:00"], [at.second, "2026-11-11T20:40:00"], [at.report, "2026-11-13T17:10:00"]] as const) {
    await git(["add", "--", path]);
    await git(["commit", "-q", "-m", path.split("/").at(-1)!], day);
  }
}
