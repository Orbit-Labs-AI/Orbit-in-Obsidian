import type { DeviceRow, ElsewhereEntry, Here, PersonId, Place } from "../../contracts/identity.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { asWritten, counted, fill, type Words } from "../../ui/index.ts";
import { deviceLabel, W } from "./words.ts";

export interface Line {
  readonly row: DeviceRow;
  readonly beside: Words;
  /** What the person compares with the other screen before he answers. */
  readonly code: string | null;
  readonly notes: readonly Words[];
}
export interface PageSays {
  readonly lead: Words;
  readonly bars: readonly { readonly id: "stopped" | "restored" | "new"; readonly text: Words }[];
  readonly agents: readonly { readonly id: string; readonly name: string; readonly beside: Words | null; readonly turn: "on" | "off" | null }[];
  readonly elsewhere: readonly { readonly place: Place; readonly beside: Words }[];
  readonly devices: readonly Line[];
  readonly otherDevices: readonly Line[];
  /** Removed here, while another device still lets it in or can't say. */
  readonly leaving: readonly Line[];
  readonly removed: readonly Line[];
  readonly earlier: readonly (Line & { readonly linked: boolean; readonly trusted: boolean })[];
  readonly asks: DeviceRow | null;
  readonly leads: string | null;
  readonly diagnostics: Words;
}

const ORDER: readonly DeviceRow["is"][] = ["waiting", "stopped", "this", "mine", "other", "was-mine", "not-mine"];

const listed = (names: readonly string[]): Words => {
  const said: readonly Words[] = names.map(name => !isOpaqueId(name) ? [`“${name}”`, name] : W.someDevice);
  const [zh, en] = ([0, 1] as const).map(at => [...new Set(said.map(one => one[at]))]) as [string[], string[]];
  const put = (all: string[], comma: string, and: string) => [all.slice(0, -1).join(comma), ...all.slice(-1)].filter(Boolean).join(and);
  return [put(zh, "、", "和"), put(en, ", ", " and ")];
};
const joined = (...parts: readonly (Words | null)[]): Words => {
  const all = parts.filter(part => part !== null);
  return [all.map(part => part[0]).join(""), all.map(part => part[1]).join(" ")];
};

export function pageSays(info: Here, rows: readonly DeviceRow[], places: readonly Place[], personName?: (id: PersonId) => string | undefined, ledTo?: string): PageSays {
  const nameOf = (key: string) => rows.find(row => row.source === key)?.name ?? "";
  const open = rows.filter(row => row.former && row.is === "waiting" || row.remembered && (row.is === "was-mine" || row.is === "not-mine" && row.source === ledTo));
  const asks = open.find(row => row.source === ledTo) ?? open.find(row => row.remembered) ?? open[0] ?? null, paused = info.stoppedBy.length > 0 || info.restoredConflict;
  const present = rows.filter(row => !row.former && row.is !== "gone"), mine = present.filter(row => row.is === "mine"), waiting = present.filter(row => row.is === "waiting" || row.is === "stopped");
  const after = (row: DeviceRow) => present.find(one => one !== row && one.person !== null && one.person === row.person && (one.lastSeen ?? "") > (row.lastSeen ?? ""));
  const peers = present.filter(row => (row.is === "mine" || row.is === "other") && !after(row)), askers = peers.filter(row => row.knowsMe);
  const on = info.agents.filter(agent => agent.answers), agents = listed((on.length ? on : info.agents).map(agent => agent.name));

  const stepOf = (row: DeviceRow): Words | null => {
    if (paused || !info.code) return null;
    if (row.removedMe) return fill(W.anewThere, { name: deviceLabel(row.name) });
    if (!row.knowsMe) return joined(fill(W.stepThere, { name: deviceLabel(row.name), code: info.code }), fill(on.length ? W.thenAsk : W.alsoAllow, { name: deviceLabel(row.name), agent: agents }));
    return places.some(place => place.key === row.source) ? null : fill(W.allowThere, { name: deviceLabel(row.name) });
  };
  /** One question at a time: the first that waits has its code large and says what to do with it. */
  const leads = paused || asks ? null : ORDER.flatMap(is => present.filter(row => row.is === is)).find(row => waiting.includes(row))?.source ?? null;
  const ownerName = (row: DeviceRow): string | undefined => {
    const id = row.whose ?? row.person, name = id && personName ? personName(id) : undefined;
    return name && !isOpaqueId(name) ? name : undefined;
  };
  const besideOf = (row: DeviceRow): Words => {
    const code = row.code ?? "", who = listed(row.stoppedBy.map(nameOf));
    if (row.is === "this") return row.code && rows.length > 1 ? fill(W.thisDeviceCode, { code }) : W.thisDevice;
    if (row.removedBefore) return fill(W.removedBefore, { code });
    if (row.is === "waiting") return row.stoppedBy.length ? fill(W.removedOn, { who, code }) : row.source !== leads ? fill(W.waitingInTurn, { code }) : row.knowsMe ? W.waitingKnowsMe : W.waitingBeside;
    if (row.is === "stopped") return fill(W.removedOn, { who, code });
    if (row.is === "was-mine") return W.wasMineBeside;
    if (row.is === "not-mine") return W.notMineBeside;
    if (row.is === "other") {
      const who = ownerName(row);
      return who ? fill(W.otherMemberBeside, { who: asWritten(who), code }) : fill(W.otherDeviceBeside, { code });
    }
    return !row.code ? W.confirmed : fill(row.removedMe ? W.hasRemovedThis : row.knowsMe ? W.confirmedBoth : W.confirmedHere, { code });
  };
  const notesOf = (row: DeviceRow): readonly Words[] => {
    const next = row.is === "mine" ? after(row) : undefined;
    const said = next ? fill(W.newCode, { name: deviceLabel(next.name), code: next.code ?? "" }) : row.removedBefore ? W.onlyIfBack : row.is === "waiting" ? row.source === leads ? fill(W.compareCode, { name: deviceLabel(row.name) }) : null : row.is === "mine" ? stepOf(row) : null;
    return said ? [said] : [];
  };
  const leftOf = (gone: DeviceRow) => (entry: ElsewhereEntry): Words[] => {
    const names = { peer: deviceLabel(entry.device), name: deviceLabel(gone.name) };
    if (entry.state === "lets") return [fill(gone.former ? entry.knowsMe ? W.stillLetsFormer : W.goesOnFormer : entry.knowsMe ? W.stillLets : W.goesOn, names)];
    return entry.state === "unknown" && !gone.former && waiting.some(row => row.source === entry.source) ? [fill(W.notKnown, names)] : [];
  };

  const removed = rows.filter(row => row.is === "gone").map(row => ({ row, beside: row.former ? W.goneFormer : W.goneBeside, code: null, notes: row.elsewhere.flatMap(leftOf(row)) }));
  const total = mine.length + 1;
  const lineOf = (row: DeviceRow): Line => ({ row, beside: besideOf(row), code: row.source === leads && row.is === "waiting" && !row.removedBefore && !row.stoppedBy.length ? row.code : null, notes: notesOf(row) });
  const devices = ORDER.filter(is => is !== "other").flatMap(is => present.filter(row => row.is === is)).map(lineOf);
  const otherDevices = present.filter(row => row.is === "other").map(lineOf);
  return {
    lead: rows.length === 1 ? W.onlyYou : joined(
      total === 1 ? W.onThisDevice : fill(W.onDevices, { total }),
      waiting.length === 0 ? null : waiting.length === 1 ? fill(W.oneAsks, { name: deviceLabel(waiting[0]!.name) }) : fill(W.manyAsk, { n: waiting.length }),
    ),
    bars: [
      ...info.stoppedBy.length ? [{ id: "stopped", text: fill(W.stoppedBar, { who: listed(info.stoppedBy) }) } as const] : [],
      ...info.restoredConflict ? [{ id: "restored", text: asks ? W.emptyBar : [0, 1].map(at => W.restoredBar[at]! + (on.length ? fill(W.restoredOn, { agent: agents }) : W.restoredOff)[at]!) as unknown as Words } as const] : [],
      ...asks ? [{ id: "new", text: asks.remembered ? W.rememberedBar : W.newBar } as const] : [],
    ],
    agents: info.agents.map(({ id, name, answers }) => {
      const offered = info.key !== null && (peers.length > 0 || answers);
      return {
        id, name, turn: paused || !offered ? null : answers ? "off" : "on",
        beside: !offered ? null : paused ? W.agentPaused : !answers ? W.agentOff : askers.length ? fill(W.agentAsked, { who: listed(askers.map(row => row.name)) }) : W.agentUnasked,
      };
    }),
    elsewhere: places.filter(place => askers.some(row => row.source === place.key)).map(place => ({ place, beside: fill(W.elsewhereBeside, { on: deviceLabel(place.on) }) })),
    devices,
    otherDevices,
    leaving: removed.filter(({ notes }) => notes.length > 0),
    removed: removed.filter(({ row, notes }) => !row.former && !notes.length),
    earlier: rows.filter(row => row.former && row !== asks && row.is !== "waiting" && row.is !== "gone").map(row => row.remembered ? { row, beside: row.is === "mine" ? W.rememberedConfirmed : W.rememberedOpen, code: null, notes: [], linked: row.is === "mine", trusted: false } : ({ row, beside: row.is === "not-mine" ? W.earlierUnlinked : W.oldRecordsLinked, code: null, notes: [], linked: row.is !== "not-mine", trusted: row.is === "mine" || row.is === "other" || row.is === "stopped" })),
    asks,
    leads,
    diagnostics: (() => {
      const counts = {
        devices: counted(present.length, "台设备", "device", "devices"),
        agents: counted(info.agents.length, "个 Agent", "agent", "agents"),
      };
      if (paused) return fill(W.diagnosticsPaused, counts);
      if (info.code) return fill(W.diagnosticsReady, { code: info.code, ...counts });
      return fill(W.diagnosticsUnsigned, counts);
    })(),
  };
}
