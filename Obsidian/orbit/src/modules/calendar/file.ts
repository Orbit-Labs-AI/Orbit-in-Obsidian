import {
  exportCalendar, exportDialog, exportScopes, listDated,
  type ExportPlace, type ExportScope, type Listed,
} from "../../contracts/calendar.ts";
import { listProjects, projectModule } from "../../contracts/project.ts";
import type { StoredRepeat } from "../../contracts/repeat.ts";
import { saveAs, surroundings } from "../../contracts/services.ts";
import {
  files, Refusal,
  type Context, type Day, type Draw, type Files, type Gesture, type Key, type Of, type Reach, type Stay,
} from "../../kernel/index.ts";
import { addDays, type Weekday } from "../../shared/day.ts";
import type { RecurrenceRule } from "../../shared/days/recurrence.ts";
import { parseDayParts, type Moment } from "../../shared/days/time.ts";
import {
  ActionRow, AlertBar, asWritten, Button, fill, h, mount, pair, Picker, screens, Segmented, sentence, state, toast,
  type From, type Host, type Line, type Option, type PickerOption, type Screens, type Words,
} from "../../ui/index.ts";
import type { Dates } from "./dates.ts";
import { toICalendar, type CalendarEntry } from "./days/ical.ts";

export const EXPORT_PAST_DAYS = 30;
export const EXPORT_AHEAD_DAYS = 370;

const utf8 = new TextEncoder();
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const MAX_VAULT_ATTEMPTS = 100;

interface HostEntry {
  readonly ui: Screens;
  readonly canExport: () => boolean;
}

const activeHosts = new WeakMap<Host, HostEntry>();

const words = {
  scope: ["导出范围", "Include"],
  project: ["项目", "Project"],
  chooseProject: ["选择项目", "Choose a project"],
  noProjects: ["当前没有可导出的项目。", "There are no projects to export."],
  saveAs: ["另存为 .ics…", "Save as .ics…"],
  saveVault: ["保存到仓库", "Save to vault"],
  saving: ["正在保存", "Saving"],
  noProject: ["请先选择一个项目", "Choose a project first"],
  unavailable: ["这台设备无法保存日程文件。", "This device cannot save a calendar file."],
  summary: [
    "将保存最近 30 天起共 {n} 条日程，适用于 Apple 日历、Google 日历和 Outlook。之后的变化不会自动同步。",
    "Saves {n} dated items from 30 days ago on, for Apple Calendar, Google Calendar and Outlook. Later changes do not follow automatically.",
  ],
  summaryOne: [
    "将保存最近 30 天起共 1 条日程，适用于 Apple 日历、Google 日历和 Outlook。之后的变化不会自动同步。",
    "Saves 1 dated item from 30 days ago on, for Apple Calendar, Google Calendar and Outlook. Later changes do not follow automatically.",
  ],
  privateNoteOne: ["有 1 项私密内容不会写入文件。", "1 private item will stay out of the file."],
  privateNoteMany: ["有 {n} 项私密内容不会写入文件。", "{n} private items will stay out of the file."],
  vaultNote: ["文件将保存到仓库中，可在文件列表里分享。", "The file will be saved in your vault so you can share it from there."],
  missingSource: ["部分来源未能读取：{sources}", "Some sources could not be read: {sources}"],
  savedDisk: ["已保存 {count} 条日程到 {path}", "Saved {count} dated items to {path}"],
  savedDiskOne: ["已保存 1 条日程到 {path}", "Saved 1 dated item to {path}"],
  savedVault: ["已保存到仓库：{path}，可在文件列表中分享", "Saved in vault: {path}. Share it from the file list."],
  excludedTailOne: ["（已排除 1 项私密内容）", " (1 private left out)"],
  excludedTailMany: ["（已排除 {n} 项私密内容）", " ({n} private left out)"],
  calAll: ["Orbit 日程", "Orbit calendar"],
  calMine: ["我的 Orbit 日程", "My Orbit calendar"],
} as const satisfies Record<string, Words>;

export function exportSpan(today: Day): { readonly from: Day; readonly to: Day } {
  return { from: addDays(today, -EXPORT_PAST_DAYS) as Day, to: addDays(today, EXPORT_AHEAD_DAYS) as Day };
}

export function recurrenceOf(repeat: StoredRepeat): RecurrenceRule {
  const { rule, from, position } = repeat;
  const { weekdays, end, ...rest } = rule;
  const first = from === "due" && position?.start ? parseDayParts(position.start) : undefined;
  let remaining = end;
  if (end && "count" in end && position?.number !== undefined) {
    remaining = { count: Math.max(1, end.count - position.number + 1) };
  }
  return {
    ...rest,
    from: from === "due" ? "calendar" : "completion",
    ...(weekdays ? { weekdays: weekdays as readonly Weekday[] } : {}),
    ...(first && (rule.frequency === "monthly" || rule.frequency === "yearly") && rule.monthDay === undefined ? { monthDay: first.day } : {}),
    ...(first && rule.frequency === "yearly" ? { month: first.month } : {}),
    ...(remaining ? { end: remaining } : {}),
  };
}

function localDateTimeMoment(day: Day, time: string): Moment | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const { year, month, day: d } = parseDayParts(day);
  const at = new Date(year, month - 1, d, Number(match[1]), Number(match[2]), 0, 0).getTime();
  return Number.isFinite(at) ? at : null;
}

export function calendarEntriesOf(entries: readonly Listed[]): { readonly items: readonly CalendarEntry[]; readonly excluded: number } {
  const items: CalendarEntry[] = [];
  const seen = new Set<string>();
  let excluded = 0;
  for (const entry of entries) {
    if (entry.private) {
      excluded++;
      continue;
    }
    if (!entry.day) continue;
    const baseId = entry.sort === "again" ? "revisit:" + entry.item : entry.item;
    const id = seen.has(baseId) ? entry.entry : baseId;
    seen.add(id);
    const kind = entry.sort === "closes" ? "vote" : entry.sort === "again" ? "revisit" : "task";
    const description = entry.under ?? undefined;
    const recurrence = entry.repeat ? recurrenceOf(entry.repeat) : undefined;
    const timed = entry.time ? localDateTimeMoment(entry.day, entry.time) : null;
    if (timed !== null) {
      items.push({
        id, kind, title: entry.title, allDay: false, at: timed,
        ...(description ? { description } : {}),
        ...(recurrence ? { recurrence } : {}),
      });
    } else {
      items.push({
        id, kind, title: entry.title, allDay: true, day: entry.day,
        ...(description ? { description } : {}),
        ...(recurrence ? { recurrence } : {}),
      });
    }
  }
  return { items, excluded };
}

function sanitizeBaseName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 80)
    .replace(/[. ]+$/g, "");
  if (!cleaned) return "";
  return WINDOWS_RESERVED.test(cleaned) ? "_" + cleaned : cleaned;
}

export function exportFileName(scope: ExportScope, projectName?: string | null): string {
  if (scope === "mine") return "orbit-calendar-mine.ics";
  if (scope === "project") {
    const safe = projectName ? sanitizeBaseName(projectName) : "";
    return safe ? safe + "-calendar.ics" : "orbit-calendar-project.ics";
  }
  return "orbit-calendar.ics";
}

export async function writeVaultFile(vault: Files, fileName: string, content: string): Promise<string> {
  const base = fileName.replace(/\.ics$/i, "");
  for (let n = 1; n <= MAX_VAULT_ATTEMPTS; n++) {
    const candidate = n === 1 ? base + ".ics" : base + " " + n + ".ics";
    if (await vault.write(candidate, null, content)) return candidate;
  }
  throw new Refusal("not-written", exportCalendar.refuses!["not-written"]!);
}

function withExcluded(base: Words, excluded: number): Words {
  if (!excluded) return base;
  const tail = excluded === 1 ? words.excludedTailOne : fill(words.excludedTailMany, { n: excluded });
  return [base[0] + tail[0], base[1] + tail[1]];
}

type ExportInput = Of<typeof exportCalendar.input>;
type ExportOutput = Of<typeof exportCalendar.output>;
export type ExportDialogInput = Partial<Of<typeof exportDialog.input>>;

export function calendarExporter(context: Context, dates: Dates) {
  const pendingGestures: Gesture[] = [];

  const isComputer = () => !context.has(surroundings) || context.use(surroundings).form === "computer";
  const canSaveAs = () => isComputer() && context.has(saveAs);
  const canVault = () => context.has(files);
  const canExport = () => canSaveAs() || canVault();

  if (context.has(screens)) {
    const ui = context.use(screens);
    if (ui?.host) {
      const entry: HostEntry = { ui, canExport };
      activeHosts.set(ui.host, entry);
      context.defer(() => {
        if (activeHosts.get(ui.host) === entry) activeHosts.delete(ui.host);
      });
    }
  }

  const withGesture = async <T>(gesture: Gesture | undefined, run: () => PromiseLike<T>): Promise<T> => {
    if (!gesture) return await run();
    pendingGestures.push(gesture);
    try {
      return await run();
    } finally {
      const at = pendingGestures.indexOf(gesture);
      if (at >= 0) pendingGestures.splice(at, 1);
    }
  };

  const operation: Reach<ExportInput, ExportOutput, never> = {
    async run(input, turn) {
      if (input.scope === "project" && !input.project) {
        throw new Refusal("no-project", exportCalendar.refuses!["no-project"]!);
      }
      const wantsDisk = !turn.by.agent && canSaveAs();
      const gesture = wantsDisk ? pendingGestures.shift() : undefined;
      const useDisk = wantsDisk && gesture !== undefined;
      if (!useDisk && !canVault()) {
        if (wantsDisk) {
          throw new Refusal("not-allowed", { en: "Saving a file requires a direct user action.", zh: "另存文件需要用户直接操作。" });
        }
        throw new Refusal("no-destination", exportCalendar.refuses!["no-destination"]!);
      }

      const today = dates.today;
      const { from, to } = exportSpan(today);
      const { entries, missing } = await dates.read(turn, {
        from,
        to,
        mine: input.scope === "mine",
        project: input.scope === "project" ? input.project : undefined,
        undated: false,
      }, today);

      const { items, excluded } = calendarEntriesOf(entries);
      const rawProjectName = input.scope === "project" && input.project ? turn.nameOf(input.project) : null;
      const projectName = rawProjectName && rawProjectName !== input.project ? rawProjectName : null;
      const calendarName = input.scope === "mine"
        ? context.say({ zh: words.calMine[0], en: words.calMine[1] })
        : input.scope === "project" && projectName
          ? projectName + " — Orbit"
          : context.workspace.name
            ? context.workspace.name + " — Orbit"
            : context.say({ zh: words.calAll[0], en: words.calAll[1] });
      const fileName = exportFileName(input.scope, projectName);
      const ics = toICalendar(items, { generatedAt: Math.trunc(context.now()), calendarName });

      if (useDisk) {
        const savedPath = await context.use(saveAs).save(fileName, utf8.encode(ics), gesture);
        return {
          saved: savedPath !== null,
          place: "disk" satisfies ExportPlace,
          path: savedPath,
          count: items.length,
          excluded,
          missing,
        };
      }

      const vault = context.use(files, turn);
      const vaultPath = await writeVaultFile(vault, fileName, ics);
      return {
        saved: true,
        place: "vault" satisfies ExportPlace,
        path: vaultPath,
        count: items.length,
        excluded,
        missing,
      };
    },
  };

  const drawDialog: Draw = (screen, stay) => {
    mount(screen, stay, ({ ground, life, answer }) => {
      const team = stay.workspace.kind === "team";
      const initial = (screen.input ?? {}) as ExportDialogInput;
      const initialScope: ExportScope = initial.project
        ? "project"
        : initial.scope === "mine" && !team
          ? "all"
          : initial.scope ?? "all";
      const scope = state<string>(initialScope);
      const project = state<string>(initial.project ?? "");
      const busy = state(false);
      const trouble = state<Words | null>(null);

      const projectList = stay.isOn(projectModule) && stay.may(listProjects).yes
        ? answer<Of<typeof listProjects.output>>(listProjects, {})
        : null;

      const preview = answer<Of<typeof listDated.output>>(listDated, () => {
        const span = exportSpan(dates.today);
        const currentScope = scope.value as ExportScope;
        return {
          ...span,
          mine: currentScope === "mine",
          ...(currentScope === "project" && project.value ? { project: project.value as Key<"project"> } : {}),
          undated: false,
        };
      });

      life.effect(() => {
        scope.value;
        project.value;
        trouble.value = null;
      });

      const submit = async (from: From) => {
        if (busy.peek()) return;
        const currentScope = scope.value as ExportScope;
        if (currentScope === "project" && !project.peek()) return;
        busy.value = true;
        trouble.value = null;
        try {
          const press = screen.pressed(from.event);
          const input: ExportInput = currentScope === "project"
            ? { scope: "project", project: project.peek() as Key<"project"> }
            : { scope: currentScope };
          const { out } = await withGesture(press, () => stay.call(exportCalendar, input, { press }));
          if (!out.saved || !out.path) return;
          const base = out.place === "disk"
            ? fill(out.count === 1 ? words.savedDiskOne : words.savedDisk, { count: out.count, path: out.path })
            : fill(words.savedVault, { path: out.path });
          screen.close();
          toast(context.has(screens) ? context.use(screens).here : ground, {
            key: "calendar.export",
            text: withExcluded(base, out.excluded),
          });
        } catch (error) {
          if (life.ended) ground.report(error);
          else trouble.value = error instanceof Refusal ? pair(error.says) : asWritten(String(error));
        } finally {
          busy.value = false;
        }
      };

      return () => {
        const currentScope = scope.value as ExportScope;
        const scopeOptions: Option[] = [
          { id: "all", label: pair(exportScopes.all) },
          ...(team ? [{ id: "mine", label: pair(exportScopes.mine) }] : []),
          { id: "project", label: pair(exportScopes.project) },
        ];
        const projects: PickerOption[] = (projectList?.value.value?.projects ?? [])
          .filter(one => !one.archived)
          .map(one => ({ id: one.key, label: asWritten(one.name) }));

        const ready = preview.ready.value && (currentScope !== "project" || Boolean(project.value));
        const rows = ready ? preview.value.value?.entries ?? [] : [];
        const visibleCount = rows.filter(one => !one.private && one.day).length;
        const privateCount = rows.filter(one => one.private && one.day).length;
        const missingSources = ready ? preview.value.value?.missing ?? [] : [];

        const disk = canSaveAs();
        const blocked = busy.value
          ? words.saving
          : !canExport()
            ? words.unavailable
            : currentScope === "project" && !project.value
              ? words.noProject
              : undefined;

        return [
          h(Segmented, { label: words.scope, options: scopeOptions, value: scope }),
          currentScope === "project" && (projects.length
            ? h(Picker, { label: words.project, options: projects, value: project, searchable: true, placeholder: words.chooseProject })
            : h(AlertBar, { tone: "ink", text: words.noProjects })),
          ready && sentence(visibleCount === 1 ? words.summaryOne : words.summary, { n: asWritten(String(visibleCount)) }, "side"),
          ready && privateCount > 0 && h(AlertBar, {
            tone: "ink",
            text: privateCount === 1 ? words.privateNoteOne : fill(words.privateNoteMany, { n: privateCount }),
          }),
          !disk && canVault() && sentence(words.vaultNote, {}, "side"),
          missingSources.length > 0 && h(AlertBar, {
            tone: "warn",
            text: fill(words.missingSource, { sources: missingSources.map(one => one.source).join(", ") }),
          }),
          trouble.value && h(AlertBar, { tone: "warn", text: trouble.value }),
          h(ActionRow, {
            label: pair(exportCalendar.name),
            end: h(Button, {
              tone: "main",
              label: disk ? words.saveAs : words.saveVault,
              blocked,
              onPress: submit,
            }),
          }),
        ];
      };
    });
  };

  return { operation, drawDialog, withGesture, canExport };
}

export function exportCalendarLine(stay: Stay, initial?: ExportDialogInput): Line {
  const may = stay.may(exportCalendar);
  const blocked = may.yes ? undefined : pair(may.says);
  return {
    id: exportCalendar.id,
    label: pair(exportCalendar.name),
    icon: "download",
    section: "share",
    ...(blocked ? { blocked } : {}),
    onPress: (from: From) => {
      const host = activeHosts.get(from.ground.host);
      if (!host) return;
      if (!host.canExport()) {
        toast(from.ground, { key: "calendar.export", text: words.unavailable, tone: "warn" });
        return;
      }
      return host.ui.open(exportDialog, initial);
    },
  };
}

export function exportCalendarMore(stay: Stay, initial?: ExportDialogInput): readonly Line[] {
  return [exportCalendarLine(stay, initial)];
}
