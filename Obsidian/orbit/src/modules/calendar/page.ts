import { calendarMain, holidays, listDated, openCalendar, type DatedSource, type Listed } from "../../contracts/calendar.ts";
import { amongOf, openItem, openNew, sends, type Act } from "../../contracts/detail.ts";
import { listProjects, projectModule } from "../../contracts/project.ts";
import { createTask } from "../../contracts/task.ts";
import { Refusal, undo, type Day, type Draw, type Key, type Name, type Of, type Stay } from "../../kernel/index.ts";
import { CN_WORK_CALENDAR } from "../../shared/days/index.ts";
import * as ui from "../../ui/index.ts";
import type { Dates } from "./dates.ts";
import { exportCalendarLine } from "./file.ts";

type Visit = Of<typeof openCalendar.input>;
type Range = { from: Day; to: Day };
const allProjects: ui.Words = ["所有项目", "All projects"];
const again: ui.Words = ["重试", "Try again"];
const changed: Name = { zh: "日程已变更，请重新选择。", en: "The schedule changed. Choose the item again." };

function visit(value: unknown): Visit {
  const result = openCalendar.input.check(value);
  return result.ok ? result.value : {};
}

export function calendarLook(look: unknown, input: unknown, team: boolean, today: Day) {
  const { day = today, mode = "month", mine = false, project } = { ...visit(look), ...visit(input) };
  return { day, mode, mine: team && mine, ...project && { project } };
}

export function holidayGuide(enabled: boolean, calendar = CN_WORK_CALENDAR) {
  if (!enabled) return;
  return {
    mark(day: string): ui.DayMark | undefined {
      const { reason, holiday } = calendar.statusOfDay(day);
      if (reason === "workspace-off") return { kind: "holiday", name: ["仓库指定休息日", "Workspace day off"] };
      if (reason === "workspace-work") return { kind: "workday", name: ["仓库指定工作日", "Workspace workday"] };
      if (holiday) return { kind: reason === "holiday" ? "holiday" : "workday", name: [holiday.nameZh, holiday.nameEn] };
    },
    unpublished(from: string, to: string): ui.Words | undefined {
      const years = calendar.missingYearsInSpan(Number(from.slice(0, 4)), Number(to.slice(0, 4)));
      if (years.length) return [`${years.join("、")} 年的节假日安排尚未公布。`, `Holiday dates for ${years.join(", ")} have not been published.`];
    },
  };
}

export function moveOf(source: DatedSource | undefined, one: Listed, to: Day, stay: Stay): Act | Name {
  if (!source) return changed;
  if (!source.move) return { zh: "请打开条目修改日期。", en: "Open the item to change its date." };
  const move = source.move(one, to, stay);
  if (!("by" in move)) return move;
  const may = stay.may(move.by, move.input);
  return may.yes ? move : may.says;
}

export const calendarPage = (dates: Dates): Draw => (screen, stay) => {
  ui.mount(screen, stay, surface => {
    const { ground, life } = surface, team = stay.workspace.kind === "team", today = ui.today(ground, life);
    const title = ui.pair(calendarMain.name), send = sends(stay, screen.pressed);
    surface.title(title);
    const look = calendarLook(screen.look, screen.input, team, dates.today);
    const anchor = ui.state<string>(look.day), mode = ui.state<ui.ScheduleMode>(look.mode);
    const mine = ui.state(look.mine), narrowed = ui.state<string>(look.project ?? ""), project = ui.derived(() => narrowed.value as Key<"project"> || undefined);
    const range = ui.state<Range | null>(null), retry = ui.state(0), enabled = surface.setting(holidays);
    let previous = today.peek();
    life.effect(() => {
      const now = today.value;
      if (anchor.peek() === previous) anchor.value = now;
      previous = now;
    });
    let initial = true;
    life.effect(() => {
      const next = { day: anchor.value, mode: mode.value, mine: mine.value, ...project.value && { project: project.value } };
      if (!initial) screen.keep?.(next);
      initial = false;
    });
    const projects = surface.answer<Of<typeof listProjects.output>>(listProjects, () => {
      retry.value;
      return stay.isOn(projectModule) && surface.may(listProjects).yes ? {} : null;
    });
    const result = surface.answer<Of<typeof listDated.output>>(listDated, () => {
      retry.value;
      today.value;
      return range.value && { ...range.value, undated: true, mine: mine.value, ...project.value && { project: project.value } };
    });
    const rows = ui.derived(() => result.ready.value && !result.error.value ? result.value.value : undefined);
    const entries = ui.derived(() => new Map(rows.value?.entries.map(one => [one.entry, one])));
    const move = (one: Listed, to: string) => moveOf(dates.source(one.source), one, to as Day, stay);
    const items = ui.derived((): ui.ScheduleItem[] => (rows.value?.entries ?? []).map(one => {
      const check = move(one, one.day ?? today.value);
      return {
        id: one.entry, title: one.title, day: one.day, kind: one.sort === "closes" || one.sort === "again" ? "decision" : "task",
        state: one.mark ?? undefined, done: one.over, time: one.time ?? undefined, under: one.under ?? undefined,
        locked: "by" in check ? undefined : ui.pair(check),
      };
    }));
    const warn = (text: ui.Words) => ui.toast(ground, { key: "calendar.action", text, tone: "warn" });
    const attempt = async (action: () => PromiseLike<unknown>) => {
      try { await action(); }
      catch (error) {
        if (!(error instanceof Refusal)) throw error;
        warn(ui.pair(error.says));
      }
    };
    const add = (due: string, event: Event) => attempt(() => send({
      by: openNew, input: { by: createTask.id, with: { due, ...project.peek() && { project: project.peek() } } },
    }, event));
    const open = ({ id }: ui.ScheduleItem, event: Event, beside: boolean) => {
      const one = entries.peek().get(id);
      if (!one) return warn(ui.pair(changed));
      const neighbours = rows.peek()!.entries.filter(other => other.day === one.day).map(other => other.item);
      return attempt(() => send({ by: openItem, input: { item: one.item, beside, among: amongOf(neighbours, one.item) } }, event));
    };
    const reschedule = ({ id }: ui.ScheduleItem, { to }: ui.ScheduleMove, event: Event) => attempt(async () => {
      const one = entries.peek().get(id);
      if (!one) return warn(ui.pair(changed));
      const plan = move(one, to);
      if (!("by" in plan)) return warn(ui.pair(plan));
      const { act } = await send(plan, event);
      if (!act || life.ended) return;
      ui.toast(ground, {
        key: "calendar.action", text: ui.fill(["“{title}”已移至 {day}", "Moved “{title}” to {day}"], { title: one.title, day: to }),
        action: { label: ["撤销", "Undo"], onPress: from => attempt(async () => {
          const { out } = await send({ by: undo, input: { act } }, from.event);
          if (out.kept.length) warn(["日程有新的修改，未覆盖这些修改。", "Newer changes were kept."]);
        }) },
      });
    });

    return () => {
      const answer = rows.value, chosen = project.value;
      const all = projects.ready.value && !projects.error.value ? projects.value.value?.projects ?? [] : [];
      const guide = holidayGuide(enabled.value), span = range.value, unknown = span && guide?.unpublished(span.from, span.to);
      const missing = answer?.missing.map(one => one.source) ?? [];
      if (projects.error.value) missing.push(projectModule.id);
      const failed = result.error.value;
      const problem: ui.Words | undefined = failed ? (failed instanceof Refusal ? ui.pair(failed.says) : ["日程加载失败。", "Could not load the schedule."])
        : missing.length ? ["未能读取：" + missing.join("、"), "Could not read: " + missing.join(", ")] : undefined;
      const scope = all.find(one => one.key === chosen);
      const phone = ground.host.hands.value.form === "phone";
      const choices = [{ id: "", label: allProjects, icon: "layers" }, ...all.filter(one => !one.archived || one.key === chosen).map(one => ({ id: one.key as string, label: ui.asWritten(one.name), icon: "folder" }))];
      const projectsLines = () => choices.map(({ id, label, icon }): ui.Line => ({ id: id || "calendar.all", label, icon, section: "open", current: id === narrowed.value, onPress: () => { narrowed.value = id; } }));
      const scopeName: ui.Words = scope ? ui.asWritten(scope.name) : chosen ? ["所选项目", "Selected project"] : allProjects, scoped = all.length > 0 || Boolean(chosen);
      const exportLine = () => exportCalendarLine(stay, chosen ? { scope: "project", project: chosen } : { scope: mine.value ? "mine" : "all" });
      const createLine = (): ui.Line => ({ id: "calendar.add", label: ["新建任务", "New task"], icon: "plus", onPress: ({ event }: ui.From) => add(anchor.peek(), event) });
      return ui.h(ui.Page, {
        wide: true,
        title,
        ...phone && chosen && { counts: ui.h(ui.FilterChip, { label: scopeName, onRemove: () => { narrowed.value = ""; } }) },
        tools: team ? [{ id: "calendar.mine", icon: mine.value ? "check" : "user", label: mine.value ? ["只看我的 · 已开启", "Mine only · On"] : ["只看我的", "Mine only"], onPress: () => { mine.value = !mine.peek(); } }] : [],
        ...(phone ? {} : { act: { label: ["新建任务", "New task"] as ui.Words, icon: "plus", tone: "main" as const, onPress: ({ event }: ui.From) => add(anchor.peek(), event) } }),
        more: phone ? () => [...scoped ? projectsLines() : [], createLine(), exportLine()] : () => [exportLine()],
        news: problem && ui.h(ui.AlertBar, { tone: "warn", text: problem, exits: [{ label: again, onPress: () => { retry.value++; } }] }),
        foot: unknown && ui.h(ui.AlertBar, { text: unknown }),
      }, ui.h(ui.Schedule, {
        label: title, place: calendarMain.id, modes: ["month", "week"], mode, anchor, today: today.value, solo: !team,
        ...!phone && scoped && { beside: ui.h(ui.EditableWord, { name: ["项目", "Project"], value: scopeName, change: { options: choices, value: narrowed } }) },
        items: items.value, mark: guide?.mark, onOpen: open, ...(phone ? {} : { onAdd: add }), onMove: reschedule,
        empty: problem ? ["日程可能不完整。", "Some items may be missing."] : !answer ? ["正在加载日程…", "Loading schedule…"] : ["这段时间没有日程。选择一天即可新建任务。", "No items in this period. Select a day to add a task."],
        onRange: (from: string, to: string) => { range.value = { from: from as Day, to: to as Day }; },
        canMove: (item: ui.ScheduleItem, change: ui.ScheduleMove): ui.ScheduleCanMove => {
          const one = entries.peek().get(item.id), plan = one ? move(one, change.to) : changed;
          return "by" in plan ? true : ui.pair(plan);
        },
      }));
    };
  });
};
