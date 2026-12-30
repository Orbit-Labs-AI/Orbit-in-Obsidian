import { countWaiting, openInbox } from "../../../../src/contracts/inbox.ts";
import {
  logsModule, recordIncident, stateSources, type LogEntry, type RunKey, type StateEntry,
} from "../../../../src/contracts/logs.ts";
import { clipboard } from "../../../../src/contracts/services.ts";
import {
  collection, contract, give, implement, key, offer, operation, Orbit, Refusal, shape, signal, text, views, writes,
  type ActId, type Context, type Day, type Disk, type Draw, type Key, type Module, type Moment, type Name, type Of,
} from "../../../../src/kernel/index.ts";
import { addDays, localDay } from "../../../../src/shared/day.ts";
import { screens, state, type Host } from "../../../../src/ui/index.ts";
import { retry } from "../../../../src/ui/shell/absence.ts";
import { pageHost } from "../../../ui/gallery/host.ts";
import themes from "../../../ui/host/themes.json" with { type: "json" };

function memory(): Disk {
  const files = new Map<string, string>();
  return {
    async list(folder) { return [...files.keys()].filter(name => name.startsWith(folder)).sort(); }, async read(path) { return files.get(path); }, async flush() {},
    async write(path, text) { files.set(path, text); }, async rename(from, to) { files.set(to, files.get(from)!); files.delete(from); }, async remove(path) { files.delete(path); }, watch() {},
  };
}

const said = (zh: string, en: string): Name => ({ zh, en });
const notes = collection({ id: "demo.notes", feature: "demo.notes", name: said("条目", "Entries"), key: { id: key("note") }, fields: { title: text(200) } });
const add = operation({
  id: "demo.add", feature: "demo.notes", does: "write", agent: "may", name: said("新建条目", "Create an entry"), what: said("新建一个条目。", "Creates an entry."),
  input: shape({ title: text(200) }), output: shape({ id: key("note") }), writes: [writes(notes, { create: true })], says: () => "add",
});
const rename = operation({
  id: "demo.rename", feature: "demo.notes", does: "write", agent: "may", name: said("改名", "Rename"), what: said("给条目改名。", "Renames an entry."),
  input: shape({ id: key("note"), title: text(200) }), writes: [writes(notes, { fields: ["title"] })], says: () => "rename",
});
const stop = operation({
  id: "demo.stop", feature: "demo.notes", does: "read", agent: "may", name: said("停止", "Stop"), what: said("停止测试工作。", "Stops the demo work."), input: shape({ job: text(40) }), output: shape({}),
});
const poke = operation({ id: "frail.poke", feature: "demo.notes", does: "read", agent: "may", name: said("触发", "Poke"), what: said("测试用。", "For the test."), input: shape({}), output: shape({}) });
const moved = signal<null>({ id: "demo.moved", feature: "demo.notes", name: said("测试变化", "Demo change") });

export async function start() {
  const asked = new URLSearchParams(location.search), language = (asked.get("lang") ?? "zh") as "zh" | "en", solo = asked.get("team") === null, around = pageHost(language), host: Host = around.host;
  document.body.className = "theme-light mod-macos";
  document.body.style.cssText = Object.entries((themes as Record<string, Record<string, string>>)[asked.get("theme") ?? "orbit-light"] ?? {}).map(([name, value]) => `${name}:${value}`).join(";");
  document.body.style.setProperty("--font-text-size", "16px");

  const today = localDay(Date.now()) as Day, yesterday = addDays(today, -1) as Day, at = (day: Day, time: string) => new Date(`${day}T${time}:00`).toISOString() as Moment;
  const me = "ada", mine = { person: me, agent: null }, agent = { person: me, agent: "alphaino" };
  const row = (id: string, more: Partial<LogEntry> & Pick<LogEntry, "at" | "title">): LogEntry => ({
    id, kind: "mine", source: "act", by: mine, op: "demo.rename", where: "demo", reason: null, item: null, act: null, canUndo: false, run: null, private: false, ...more,
  });
  const run = "run:labels" as RunKey, called: string[] = [], copied: string[] = [];
  let orbit!: Orbit, own!: Context["own"], frail = false, working = true, waiting = 0, clip = true, missing: readonly { source: string; why: string }[] = [];
  const days = new Map<Day, LogEntry[]>([[today, []], [yesterday, [
    row("y1", { at: at(yesterday, "18:20"), title: said("新建条目：潮汐表", "Created an entry: Tide table"), item: "note:tide" as Key }),
  ]]]);
  const { listEntries, getRun, exportReport, ...stateOnly } = logsModule.operations;
  const early = asked.has("early");
  const listed = ({ day = today, kind, person, agent: only, item, before, limit = 50 }: Of<typeof listEntries.input>): Of<typeof listEntries.output> => {
    const all = (days.get(day) ?? []).filter(one => (!kind || one.kind === kind) && (!person || one.by?.person === person) && (!only || one.by?.agent === only) && (!item || one.item === item))
      .toSorted((a, b) => a.at < b.at ? 1 : -1), from = before ? Number(before) : 0;
    return {
      day, entries: all.slice(from, from + limit), next: from + limit < all.length ? String(from + limit) : null, daysAvailable: [...days].filter(([, rows]) => rows.length).map(([one]) => one), droppedOnDay: 0, incomplete: missing.length > 0, missing,
    };
  };
  const standIns = {
    listEntries: (input: Of<typeof listEntries.input>) => listed(input),
    getRun: ({ run: which }: Of<typeof getRun.input>): Of<typeof getRun.output> => {
      if (which !== run) throw new Refusal("not-found", getRun.refuses["not-found"]);
      return {
        run, request: "request:labels", agent: "alphaino", person: me, started: at(today, "10:02"), ended: at(today, "10:03"), durationMs: 42_000, outcome: "answered", why: null, model: "claude-opus-5-6",
        question: "Which labels are still missing?", steps: 3, answer: "comment:answer" as Key, answerState: "placed", private: false,
        usage: { model: "claude-opus-5-6", read: 1200, reread: 0, cacheWrite: 0, written: 300, costMicros: 23_000, counted: true },
        changed: [{ act: "act:label" as ActId, op: "demo.rename", item: "note:labels" as Key, title: "Order the labels" }],
        read: [{ at: "file:harbour#^fees", kind: "note", title: "Harbour guide", private: false }, { at: "task:labels", kind: "task", title: "Order the labels", private: true }],
      };
    },
    exportReport: ({ includeNames = false, includeContents = false }: Of<typeof exportReport.input>): Of<typeof exportReport.output> => {
      const text = ["Orbit 0.1.0-dev.24", includeNames ? "Ada renamed Harbour guide" : "[person] renamed [item]", ...includeContents ? ["Question: Which labels are still missing?"] : []].join("\n");
      return { text, bytes: text.length, redacted: { names: !includeNames, contents: !includeContents }, counts: { entries: 1, runs: 0, state: 1 } };
    },
  };

  const journal = implement({ id: logsModule.id, operations: { listEntries, getRun, exportReport } }, () => ({ operations: standIns }));
  const logs: Module = {
    of: early ? { ...logsModule, operations: stateOnly } : logsModule,
    load: async () => {
      const { default: begin } = await import("../../../../src/modules/logs/index.ts");
      return { default: async (context, caller) => {
        own = context.own;
        const real = await begin(context, caller);
        if (early) return real;
        const { operations } = await journal(context, caller);
        return { ...real, operations: { ...real.operations, ...operations } };
      } };
    },
  };
  const demoOf = contract({
    id: "demo", name: said("条目", "Entries"), collections: [notes], operations: { add, rename, stop }, signals: [moved],
    gives: [give(stateSources, { id: "demo.state", feature: "demo.notes", data: { changes: [moved] } })],
  });
  let emit!: () => void;
  const demo: Module = { of: demoOf, load: async () => ({ default: implement(demoOf, context => {
    emit = () => context.emit(moved, null);
    return {
      operations: {
        add: (tx, { title }) => ({ id: tx.create(notes, { title }) }), rename(tx, { id, title }) { tx.change(notes, id, { title }); },
        stop: ({ job }) => { called.push("stop " + job); working = false; emit(); return {}; },
      },
      gives: { "demo.state": { read: (): readonly StateEntry[] => [
        ...working ? [{ id: "job", bucket: "running" as const, module: "demo", title: said("整理标签", "Sorting the labels"), reason: said("已处理 3 个，共 8 个。", "3 of 8 are done."), since: at(today, "00:01"), item: null, private: false,
          action: { label: said("停止", "Stop"), kind: "call" as const, target: "demo.stop", input: { job: "labels" } } }] : [],
      ] } },
    };
  }) }) };
  const frailOf = contract({ id: "frail", name: said("港口地图", "Harbour map"), operations: { poke } });
  const breaks: Module = { of: frailOf, load: async () => { if (frail) throw new Error("no map"); return { default: implement(frailOf, () => ({ operations: { poke: () => ({}) } })) }; } };
  const inboxOf = contract({ id: "inbox", name: said("收件箱", "Inbox"), operations: { countWaiting, openInbox } });
  const inbox: Module = { of: inboxOf, load: async () => ({ default: implement(inboxOf, () => ({ operations: {
    countWaiting: () => ({ count: waiting }), openInbox: () => { called.push("inbox"); return { shown: "here" as const }; },
  } })) }) };

  const pressed = (event: unknown) => (event as Event | undefined)?.isTrusted ? orbit.press() : undefined;
  orbit = await Orbit.open({
    disk: memory(), local: memory(),
    clock: { now: () => Date.now(), wait: (ms, signal) => new Promise(done => { const timer = setTimeout(done, ms); signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); }), woke() {}, frame: () => new Promise(done => { setTimeout(done, 1); }), idle: () => new Promise(done => { setTimeout(done, 1); }) },
    random: length => Array.from(crypto.getRandomValues(new Uint8Array(length)), one => "abcdefghijklmnopqrstuvwxyz0123456789"[one % 36]).join(""),
    hash: async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), one => one.toString(16).padStart(2, "0")).join(""),
  }, [logs, demo, breaks, inbox], {
    person: me, language, workspace: { kind: solo ? "solo" : "team", name: "Harbour" },
    services: [
      offer(clipboard, { write: async ({ text }: { text?: string }) => { if (!clip) throw new Error("denied"); copied.push(text ?? ""); } } as never),
      offer(screens, {
        host, here: host.home, note: state(null), notes: { picked: () => null, text: async () => null, show: async () => {} }, open: async (what: { id: string }) => { called.push("open " + what.id); }, lines: () => [],
        stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), again: (module: string) => { called.push("again " + module); frail = false; retry(orbit, module); }, pressed,
      } as never),
    ],
  });
  await orbit.caughtUp();
  const rest = async () => { for (let turn = 0; turn < 4; turn += 1) { await orbit.still(); await new Promise(done => { setTimeout(done, 4); }); } };

  const { out: { id: note } } = await orbit.me.call(add, { title: "Harbour" }), changed = await orbit.me.call(rename, { id: note, title: "Harbour guide" }, { expect: orbit.me.get(notes, note)!.$.revision });
  days.get(today)!.push(
    row("t1", { at: at(today, "00:05"), title: said("改名：Harbour guide", "Renamed: Harbour guide"), item: note, act: changed.act as ActId, canUndo: true }),
    row("t2", { at: at(today, "00:04"), kind: "agent", source: "run", by: agent, op: null, title: said("回答：还缺哪些标签？", "Answered: Which labels are still missing?"), run }),
    row("t3", { at: at(today, "00:03"), kind: "failed", source: "incident", title: said("没有同步", "Did not sync"), reason: language === "zh" ? "设备离线" : "The device is offline", op: "sync.now", where: "sync" }),
    row("t4", { at: at(today, "00:02"), kind: "incoming", title: said("改名：潮汐表", "Renamed: Tide table"), item: "note:tide" as Key }),
  );

  let view: AbortController | undefined, look: unknown;
  const titles: string[] = [];
  const show = async (input?: object) => {
    view?.abort();
    view = new AbortController();
    const el = document.querySelector<HTMLElement>("#view")!, { signal } = view, stay = orbit.stay(orbit.me, signal);
    el.replaceChildren();
    const draw = await new Promise<Draw>(done => { stay.items(views, items => { const one = items.find(item => item.id === "logs.page"); if (one) void Promise.resolve(one.code ?? one.load()).then(code => done(code as Draw)); }); });
    void draw({ el, signal, input, host, look, keep: (next: unknown) => { look = next; }, title: (words: string) => { titles.push(words); }, close() {}, pressed } as never, stay as never);
    await rest();
  };
  await show();
  const bench = {
    show, rest, errors: around.errors, called, copied, titles, note: () => orbit.me.get(notes, note)?.title,
    problems: () => orbit.problems.map(one => String(one.error)),
    undone(id: string) { const one = days.get(today)!.find(row => row.id === id)!; days.set(today, days.get(today)!.map(row => row === one ? { ...one, canUndo: false } : row)); },
    many(count: number) { days.set(today, Array.from({ length: count }, (_, n) => row("m" + n, { at: at(today, "00:00"), title: said("条目 " + n, "Entry " + n) }))); },
    unproven() { days.set(today, [row("u1", { at: at(today, "00:01"), kind: "incoming", by: null, title: said("改名：航道图", "Renamed: Channel map") })]); },
    miss(why: string) { missing = [{ source: "sync.log", why }]; },
    async breakMap() { frail = true; await orbit.me.call(poke, {}).then(() => {}, () => {}); await rest(); },
    async wait(count: number) { waiting = count; await show({ tab: "state" }); },
    async secret() { await own.call(recordIncident, { kind: "error", where: "demo", code: "hidden", message: "Straight from the device" }); await rest(); },
    refuseClipboard() { clip = false; },
  };
  Object.assign(window, { logs: bench });
  return bench;
}
export type Bench = Awaited<ReturnType<typeof start>>;
