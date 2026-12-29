import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarModule, dated, exportCalendar, exportDialog,
  type Dated, type ExportScope,
} from "../../../src/contracts/calendar.ts";
import { conclude, createDecision, decisionModule, decisions, getDecision, startVote, vote } from "../../../src/contracts/decision.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { saveAs } from "../../../src/contracts/services.ts";
import { createTask, finishTask, tasks, updateTask, type NewTask } from "../../../src/contracts/task.ts";
import {
  contract, dialogs, give, implement, offer, switchModule, ways,
  type Day, type Key, type Of, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { calendarExporter, exportCalendarLine, exportCalendarMore, exportFileName } from "../../../src/modules/calendar/file.ts";
import { Dates } from "../../../src/modules/calendar/dates.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { addDays, localDay } from "../../../src/shared/day.ts";
import { screens, type Host } from "../../../src/ui/index.ts";
import { ask, type AnyWay } from "../../../src/ui/shell/ways.ts";
import { createTestServices, type ServiceKey, type TestServicesKit } from "../../kit/services/index.ts";
import { ActiveWorld as World, Device } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";

const calendar = { of: calendarModule, load: () => import("../../../src/modules/calendar/index.ts") };
const decision = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const utf8 = new TextEncoder();

interface ParsedEvent {
  readonly props: ReadonlyMap<string, readonly { readonly params: Readonly<Record<string, string>>; readonly value: string }[]>;
  first(name: string): { readonly params: Readonly<Record<string, string>>; readonly value: string } | undefined;
}

function parseICalendar(raw: string | Uint8Array): { readonly calendarName?: string; readonly events: readonly ParsedEvent[] } {
  const bytes = typeof raw === "string" ? utf8.encode(raw) : raw;
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  assert.ok(text.endsWith("\r\n"), "RFC 5545 output must end with CRLF");
  assert.equal(/(?<!\r)\n/.test(text), false, "No bare LF allowed");
  const physical = text.slice(0, -2).split("\r\n");
  for (const line of physical) {
    assert.ok(utf8.encode(line).length <= 75, "Physical line exceeded 75 octets: " + line);
  }
  const logical: string[] = [];
  for (const line of physical) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && logical.length > 0) {
      logical[logical.length - 1] += line.slice(1);
    } else {
      logical.push(line);
    }
  }
  const unescapeText = (value: string) =>
    value.replace(/\\([nN\\;,])/g, (_, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));
  const parseLine = (line: string) => {
    const colon = line.indexOf(":");
    assert.ok(colon > 0, "Malformed content line: " + line);
    const [name, ...parts] = line.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const part of parts) {
      const eq = part.indexOf("=");
      assert.ok(eq > 0, "Malformed parameter: " + part);
      params[part.slice(0, eq)] = part.slice(eq + 1);
    }
    const rawValue = line.slice(colon + 1);
    const value = name === "SUMMARY" || name === "DESCRIPTION" || name === "LOCATION" || name === "X-WR-CALNAME"
      ? unescapeText(rawValue)
      : rawValue;
    return { name: name!, params, value };
  };

  assert.equal(logical[0], "BEGIN:VCALENDAR");
  assert.equal(logical[logical.length - 1], "END:VCALENDAR");
  let calendarName: string | undefined;
  const events: ParsedEvent[] = [];
  let bucket: Map<string, { readonly params: Readonly<Record<string, string>>; readonly value: string }[]> | null = null;
  let inAlarm = false;
  for (let i = 1; i < logical.length - 1; i++) {
    const line = logical[i]!;
    if (line === "BEGIN:VEVENT") {
      bucket = new Map();
    } else if (line === "END:VEVENT") {
      assert.ok(bucket);
      const map = bucket;
      events.push({ props: map, first: name => map.get(name)?.[0] });
      bucket = null;
    } else if (line === "BEGIN:VALARM") {
      inAlarm = true;
    } else if (line === "END:VALARM") {
      inAlarm = false;
    } else if (!inAlarm) {
      const parsed = parseLine(line);
      if (bucket) {
        const list = bucket.get(parsed.name) ?? [];
        list.push({ params: parsed.params, value: parsed.value });
        bucket.set(parsed.name, list);
      } else if (parsed.name === "X-WR-CALNAME") {
        calendarName = parsed.value;
      }
    }
  }
  assert.equal(bucket, null);
  return { ...(calendarName !== undefined ? { calendarName } : {}), events };
}

interface HarnessOptions {
  readonly seed?: number;
  readonly workspace?: "solo" | "team";
  readonly form?: "computer" | "phone" | "tablet";
  readonly omit?: readonly ServiceKey[];
  readonly extraModules?: readonly { readonly of: any; readonly load: any }[];
  readonly opened?: unknown[];
  readonly host?: Host;
}

function worldClock(world: World) {
  const wait = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
    if (signal?.aborted) { resolve(); return; }
    const cancel = world.later(ms, () => { signal?.removeEventListener("abort", onAbort); resolve(); });
    const onAbort = () => { cancel(); resolve(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  return { now: () => world.now, wait, woke: () => () => {}, frame: () => wait(0), idle: () => wait(0) };
}

async function openDesk(options: HarnessOptions = {}) {
  const world = new World(options.seed ?? 40);
  const clock = worldClock(world);
  const kit: TestServicesKit = createTestServices({
    clock,
    person: "alice",
    omit: options.omit ?? [],
    surroundings: { form: options.form ?? "computer" },
  });
  const opened = options.opened ?? [];
  const fakeHost = options.host ?? ({} as Host);
  const uiService = {
    host: fakeHost,
    open: async (what: { id: string }, input?: unknown) => { opened.push([what.id, input]); },
  };
  const modules = [...taskModules, decision, calendar, ...kit.modules, ...(options.extraModules ?? [])];
  class TestDevice extends Device {
    override setup() {
      const base = super.setup();
      return kit.setup({
        ...base,
        person: "alice",
        workspace: { kind: options.workspace ?? "team", name: "Harbour" },
        environment: {
          device: (options.form ?? "computer") === "computer" ? "computer" : "phone",
        },
        services: [...(base.services ?? []), [screens, uiService] as const],
      });
    }
  }
  const device = new TestDevice(world, modules, "alice");
  const orbit = await device.open();
  await world.finish(kit.attach(orbit));
  const today = localDay(world.now) as Day;
  const on = (days: number) => addDays(today, days) as Day;
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, opt: Options = {}) =>
    world.finish(orbit.me.call(op, input, { press: orbit.press(), ...opt })).then(done => done.out);
  const task = async (title: string, set: Omit<NewTask, "title"> = {}) =>
    (await call(createTask, { title, ...set })).tasks[0]!;
  const close = async () => {
    const closing = device.close();
    await world.run(world.now + 10_000);
    await closing;
    await kit.dispose();
  };
  return { world, device, orbit, kit, today, on, call, task, opened, fakeHost, close };
}

test("calendar.export filters all, mine and project from 30 days ago on, drops private tasks and decisions, keeps stable UIDs and exports exact rules without DTEND", { tags: ["calendar.file"] }, async () => {
  const desk = await openDesk({ seed: 41, form: "phone", omit: ["saveAs"] });
  try {
    const { orbit, kit, call, task, on } = desk;
    const { project: harbour } = await call(createProject, { name: "Harbour" });
    const { project: maps } = await call(createProject, { name: "Maps" });

    const longChinese = "完成季度架构评审与关键路径排期方案，涵盖中国法定节假日、调休与重复规则，确保中文标题折行正确无误";
    const mainTask = await task(longChinese, {
      due: on(5),
      project: harbour,
      assignees: [{ to: "person", person: "alice" }],
    });
    const otherTask = await task("Review map colors", {
      due: on(6),
      project: maps,
      assignees: [{ to: "person", person: "bob" }],
    });
    const oldDone = await task("Finished long ago", { due: on(-45), project: harbour });
    await call(finishTask, { tasks: [oldDone] }, { expect: [orbit.me.get(tasks, oldDone)!.$.revision] });
    const recentDone = await task("Finished recently", { due: on(-10), project: harbour });
    await call(finishTask, { tasks: [recentDone] }, { expect: [orbit.me.get(tasks, recentDone)!.$.revision] });
    const overdueOpen = await task("Still overdue", { due: on(-45), project: harbour });
    const repeatingLastDay = await task("月底结算报表", {
      due: "2027-01-31" as Day,
      project: harbour,
      repeat: { rule: { frequency: "monthly", monthDay: -1, end: { count: 3 } }, from: "due" },
    });
    const repeatingWorkdays = await task("工作日巡检", {
      due: "2026-12-25" as Day,
      project: harbour,
      repeat: { rule: { frequency: "daily", onNonWorking: "skip", end: { count: 3 } }, from: "due" },
    });
    const repeatingDone = await task("完成后每三天回访", {
      due: on(2),
      project: harbour,
      repeat: { rule: { frequency: "daily", interval: 3, end: { count: 3 } }, from: "done" },
    });
    const secretTask = await task("Secret salary adjustment", { due: on(3), project: harbour });
    const taskRow = orbit.store.table(tasks).rows.get(secretTask)!;
    taskRow.shown = { ...taskRow.shown!, $: { ...taskRow.shown!.$, private: true } };

    const voteAt = new Date(2027, 0, 12, 18, 30, 0, 0).toISOString();
    const { decisions: [voteKey] } = await call(createDecision, {
      question: "选择印刷厂方案",
      options: [{ words: "北印" }, { words: "莲印" }],
      closes: voteAt,
    });
    const { decisions: [revisitKey] } = await call(createDecision, {
      question: "旧版同步策略复盘",
      options: [{ words: "保留" }, { words: "下线" }],
      again: on(14),
    });
    const rev = await call(getDecision, { decision: revisitKey! });
    await call(startVote, { decision: revisitKey!, review: rev.revision, closes: on(1), rules: { voters: ["alice"], quorum: 1 } }, { expect: [rev.revision] });
    const revVoted = await call(getDecision, { decision: revisitKey! });
    await call(vote, { decision: revisitKey!, wording: revVoted.wording, options: [revVoted.options[0]!.id] }, { expect: [revVoted.revision] });
    const rev2 = await call(getDecision, { decision: revisitKey! });
    await call(conclude, { decision: revisitKey!, wording: rev2.wording, reason: "先观察一季度", again: on(14), review: rev2.revision }, { expect: [rev2.revision] });
    desk.world.now += 2 * 3_600_000;
    await desk.world.run(desk.world.now + 200);
    const { decisions: [secretDec] } = await call(createDecision, {
      question: "Private board discussion",
      options: [{ words: "Yes" }, { words: "No" }],
      closes: on(4),
    });
    const decRow = orbit.store.table(decisions).rows.get(secretDec!)!;
    decRow.shown = { ...decRow.shown!, $: { ...decRow.shown!.$, private: true } };

    const allOut = await call(exportCalendar, { scope: "all" });
    assert.equal(allOut.saved, true);
    assert.equal(allOut.place, "vault");
    assert.equal(allOut.path, "orbit-calendar.ics");
    assert.equal(allOut.excluded, 2);
    assert.deepEqual(allOut.missing, []);

    const rawAll = await kit.files.service.read(allOut.path!);
    assert.equal(rawAll.includes("Secret salary adjustment"), false);
    assert.equal(rawAll.includes("Private board discussion"), false);
    assert.equal(rawAll.includes(secretTask), false);
    assert.equal(rawAll.includes(secretDec!), false);

    const parsedAll = parseICalendar(rawAll);
    assert.equal(parsedAll.events.length, allOut.count);
    const bySummary = new Map(parsedAll.events.map(event => [event.first("SUMMARY")?.value, event]));

    assert.ok(bySummary.has(longChinese));
    assert.ok(bySummary.has("Review map colors"));
    assert.ok(bySummary.has("Finished recently"));
    assert.ok(bySummary.has("Still overdue"));
    assert.equal(bySummary.has("Finished long ago"), false);
    for (const event of parsedAll.events) {
      assert.equal(event.first("DTEND"), undefined, "Entries without an end must omit DTEND");
    }

    const voteEvent = bySummary.get("选择印刷厂方案")!;
    assert.ok(voteEvent);
    assert.ok(voteEvent.first("DTSTART")?.value.endsWith("Z"));
    assert.equal(voteEvent.first("DTSTART")?.params["VALUE"], undefined);
    assert.equal(voteEvent.first("DTEND"), undefined);

    const revisitEvent = bySummary.get("旧版同步策略复盘")!;
    assert.ok(revisitEvent);
    assert.equal(revisitEvent.first("DTSTART")?.params["VALUE"], "DATE");

    const monthEnd = bySummary.get("月底结算报表")!;
    assert.equal(monthEnd.first("RRULE"), undefined);
    assert.deepEqual(
      [monthEnd.first("DTSTART")!.value, ...monthEnd.first("RDATE")!.value.split(",")],
      ["20270131", "20270228", "20270331"],
    );

    const workdays = bySummary.get("工作日巡检")!;
    assert.equal(workdays.first("RRULE"), undefined);
    assert.deepEqual(
      [workdays.first("DTSTART")!.value, ...workdays.first("RDATE")!.value.split(",")],
      ["20261225", "20261228", "20261229"],
    );

    const afterDone = bySummary.get("完成后每三天回访")!;
    assert.equal(afterDone.first("RRULE"), undefined);
    assert.ok(afterDone.first("RDATE")?.value.includes(","));

    const uidBefore = bySummary.get(longChinese)!.first("UID")!.value;
    await call(updateTask, { tasks: [mainTask], set: { title: "Updated title after reschedule", due: on(9) } });

    const secondAll = await call(exportCalendar, { scope: "all" });
    assert.equal(secondAll.path, "orbit-calendar 2.ics");
    const parsedSecond = parseICalendar(await kit.files.service.read(secondAll.path!));
    const uidAfter = parsedSecond.events.find(event => event.first("SUMMARY")?.value === "Updated title after reschedule")!.first("UID")!.value;
    assert.equal(uidAfter, uidBefore, "The same task must keep its UID over two exports");

    const mineOut = await call(exportCalendar, { scope: "mine" });
    assert.equal(mineOut.path, "orbit-calendar-mine.ics");
    const parsedMine = parseICalendar(await kit.files.service.read(mineOut.path!));
    assert.ok(parsedMine.events.some(event => event.first("SUMMARY")?.value === "Updated title after reschedule"));
    assert.equal(parsedMine.events.some(event => event.first("SUMMARY")?.value === "Review map colors"), false);

    const projectOut = await call(exportCalendar, { scope: "project", project: maps });
    assert.equal(projectOut.path, "Maps-calendar.ics");
    assert.equal(projectOut.excluded, 0);
    const parsedProject = parseICalendar(await kit.files.service.read(projectOut.path!));
    assert.deepEqual(parsedProject.events.map(event => event.first("SUMMARY")?.value), ["Review map colors"]);

    await assert.rejects(call(exportCalendar, { scope: "project" }), { code: "no-project" });
    assert.ok(otherTask && repeatingLastDay && repeatingWorkdays && repeatingDone && voteKey && overdueOpen);
  } finally {
    await desk.close();
  }
});

test("desktop Save as uses saveAs with a genuine gesture, handles cancel, and agents write to the vault instead", { tags: ["calendar.file"] }, async () => {
  const desk = await openDesk({ seed: 42, form: "computer" });
  try {
    const { orbit, kit, task, on, world } = desk;
    await task("Desktop export check", { due: on(3) });

    let capturedExporter: ReturnType<typeof calendarExporter> | undefined;
    const probeContract = contract({
      id: "calendar-disk-probe",
      uses: [calendarModule.uses![0]!, calendarModule.uses![1]!, calendarModule.uses![2]!],
      operations: { run: { ...exportCalendar, id: "calendar-disk-probe.run" } },
    });
    const probeModule = {
      of: probeContract,
      load: async () => ({
        default: implement(probeContract, context => {
          capturedExporter = calendarExporter(context, new Dates(context));
          return { operations: { run: capturedExporter.operation } };
        }),
      }),
    };
    const world2 = new World(43);
    const kit2 = createTestServices({ clock: worldClock(world2), person: "alice", surroundings: { form: "computer" }, omit: ["saveAs"] });
    class DesktopDevice extends Device {
      override setup() {
        const base = super.setup();
        return kit2.setup({
          ...base,
          services: [...base.services ?? [], offer(saveAs, new DeviceAccess().saveAs(kit2.saveAs.service))],
          person: "alice",
          workspace: { kind: "solo", name: "Studio" },
          environment: { device: "computer" },
        });
      }
    }
    const dev2 = new DesktopDevice(world2, [...taskModules, ...kit2.modules, probeModule], "alice");
    const orb2 = await dev2.open();
    await world2.finish(kit2.attach(orb2));
    try {
      const today2 = localDay(world2.now) as Day;
      await world2.finish(orb2.me.call(createTask, { title: "桌面导出任务", due: addDays(today2, 2) as Day }, { press: orb2.press() }));
      const runOp = orb2.named("calendar-disk-probe.run") as typeof exportCalendar;

      const probeStart = await world2.finish(orb2.me.call(runOp, { scope: "all" }, { press: orb2.press() }));
      assert.equal(probeStart.out.place, "vault");
      assert.ok(capturedExporter);

      kit2.saveAs.setNextPath("/Users/test/Desktop/studio.ics");
      const press1 = orb2.press();
      const diskOut = await capturedExporter.withGesture(press1, () =>
        world2.finish(orb2.me.call(runOp, { scope: "all" }, { press: press1 })),
      );
      assert.equal(diskOut.out.saved, true);
      assert.equal(diskOut.out.place, "disk");
      assert.equal(diskOut.out.path, "/Users/test/Desktop/studio.ics");
      assert.equal(kit2.saveAs.saved.length, 1);
      const parsedDisk = parseICalendar(kit2.saveAs.saved[0]!.data);
      assert.deepEqual(parsedDisk.events.map(event => event.first("SUMMARY")?.value), ["桌面导出任务"]);

      kit2.saveAs.setNextPath(null);
      const press2 = orb2.press();
      const cancelOut = await capturedExporter.withGesture(press2, () =>
        world2.finish(orb2.me.call(runOp, { scope: "all" }, { press: press2 })),
      );
      assert.equal(cancelOut.out.saved, false);
      assert.equal(cancelOut.out.place, "disk");
      assert.equal(cancelOut.out.path, null);
      assert.equal(kit2.saveAs.saved.length, 1);

      const agent = orb2.as({ person: "alice", agent: { id: "helper" } }, "agent");
      const agentOut = await world2.finish(agent.call(runOp, { scope: "all" }));
      assert.equal(agentOut.out.saved, true);
      assert.equal(agentOut.out.place, "vault");
      assert.equal(kit2.saveAs.saved.length, 1);
    } finally {
      const closing2 = dev2.close();
      await world2.run(world2.now + 10_000);
      await closing2;
      await kit2.dispose();
    }

    const agentOnMain = orbit.as({ person: "alice", agent: { id: "helper" } }, "agent");
    const agentRes = await world.finish(agentOnMain.call(exportCalendar, { scope: "all" }));
    assert.equal(agentRes.out.place, "vault");
    assert.equal(kit.saveAs.saved.length, 0);
  } finally {
    await desk.close();
  }
});

test("command opens exportDialog, More line exposes calendar.export and blocks when off, and filenames stay Windows-safe", { tags: ["calendar.file"] }, async () => {
  assert.equal(exportFileName("all"), "orbit-calendar.ics");
  assert.equal(exportFileName("mine"), "orbit-calendar-mine.ics");
  assert.equal(exportFileName("project", "CON"), "_CON-calendar.ics");
  assert.equal(exportFileName("project", "Q1: Plan/Draft?"), "Q1_ Plan_Draft_-calendar.ics");

  const opened: unknown[] = [];
  const desk = await openDesk({ seed: 44, opened });
  try {
    const { orbit, world, call, fakeHost } = desk;
    let exportWay: AnyWay | undefined;
    let exportDlg: { readonly module: string; readonly what: any } | undefined;
    orbit.me.items(ways, entries => {
      exportWay = entries.find(item => item.id === exportCalendar.id) as AnyWay | undefined;
    });
    orbit.me.items(dialogs, entries => {
      const found = entries.find(item => item.id === exportDialog.id);
      if (found) exportDlg = { module: found.module, what: { id: found.id, kind: "dialog", to: dialogs, data: found.data } };
    });
    await world.run();
    assert.ok(exportWay, "calendar.export command must be registered");
    assert.ok(exportDlg, "calendar.export-dialog must be registered");

    const openedDialogs: unknown[] = [];
    const go = ask({
      orbit,
      dialogs: [exportDlg as any],
      open: async (dlg, input) => { openedDialogs.push([dlg.what.id, input]); },
    }, exportWay);
    assert.equal(typeof go, "function", "Running the command must open the export dialog");
    await (go as (press: undefined) => Promise<unknown>)(undefined);
    assert.deepEqual(openedDialogs, [[exportDialog.id, {}]]);

    const stay = orbit.stay(orbit.me, new AbortController().signal);
    const lines = exportCalendarMore(stay, { scope: "mine" as ExportScope });
    assert.equal(lines.length, 1);
    const line = lines[0]!;
    assert.equal(line.id, "calendar.export");
    assert.equal(line.icon, "download");
    assert.equal(line.section, "share");
    assert.equal(line.blocked, undefined);
    await line.onPress({ ground: { host: fakeHost } } as any);
    assert.deepEqual(opened, [[exportDialog.id, { scope: "mine" }]]);

    await call(switchModule, { module: "calendar", on: false, for: "device" });
    const blockedLine = exportCalendarLine(stay);
    assert.ok(blockedLine.blocked, "More line must report blocked when calendar is off");
  } finally {
    await desk.close();
  }
});

test("calendar.export refuses cleanly when neither saveAs nor files is available", { tags: ["calendar.file"] }, async () => {
  const desk = await openDesk({ seed: 45, omit: ["files", "saveAs"] });
  try {
    await assert.rejects(desk.call(exportCalendar, { scope: "all" }), { code: "no-destination" });
  } finally {
    await desk.close();
  }
});
