import type { ProgramChoice } from "./program-choices.ts";
import { itemLink } from "../../contracts/detail.ts";
import { linkAddress } from "../../contracts/links.ts";
import type { Place } from "../../contracts/identity.ts";
import type { TriggerAsking, TriggerCode } from "../../contracts/editor.ts";
import { addressKey, CJK, noWish, orbitLink, sameAddress, type Address, type Choice, type MentionEntry, type MentionKind, type Taken } from "../../contracts/mention.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { createMatchIndex } from "../../shared/match/index.ts";
import { asWritten, fill, type Host, type Words } from "../../ui/index.ts";
import { watchPickerRoom } from "../../ui/parts/picker/room.ts";
import { fold, written, type Names } from "./names.ts";
import { goesOn, type HeadingRow, type NoteRow, type Notes } from "./notes.ts";
import type { FileKey } from "../../contracts/document.ts";
import { reference, type Passage } from "./places/sentences.ts";
import { words } from "./words.ts";

export interface AgentRow { readonly is: "agent"; readonly agent: Extract<Address, { to: "agent" }>; readonly name: string; readonly can: boolean; readonly program?: ProgramChoice; readonly place?: Place; readonly owner?: string; readonly device?: string; readonly via?: "comment" | "message" }
export interface EntryRow { readonly is: "entry"; readonly entry: MentionEntry }
export interface SaysRow { readonly is: "says"; readonly says: Words }
export type Row = AgentRow | EntryRow | NoteRow | HeadingRow | Passage | SaysRow;

export interface Known {
  readonly host: Host;
  readonly notes: Notes | null;
  agents(): readonly AgentRow[];
  names(): Names;
  fileOf(path: string): Taken;
  register?(path: string): Promise<FileKey>;
  extra?(asking: TriggerAsking<Row>): readonly MentionEntry[] | Promise<readonly MentionEntry[]>;
}

const CALLED = ["agent", "ai", "助手", "智能体"];
const ICONS = { agent: "orbit", note: "file-text", heading: "heading", paragraph: "pilcrow", sentence: "text", says: "info" } as const;
const ENTRY_ICONS: Readonly<Record<MentionKind, string>> = {
  agent: "orbit", person: "user", group: "users", everyone: "megaphone", file: "file-text", place: "pilcrow", item: "check-square", tool: "wrench",
};

export function agentsFor(agents: readonly AgentRow[], query: string): readonly AgentRow[] {
  if (!query) return agents;
  const index = createMatchIndex(agents.map(one => ({ id: one.place?.key ?? addressKey(one.agent), name: titleOf(one), oldNames: [one.agent.agent], symptoms: CALLED, data: one })));
  return index.search(query).flatMap(({ entry }) => entry.data && goesOn(entry.name, query) ? [entry.data] : []);
}

type BaseList = Pick<TriggerCode<Row>, "notAfter" | "show" | "into" | "text" | "value">;
type Found = readonly Row[] | Promise<readonly Row[]> | { readonly items: readonly Row[]; readonly more: Promise<readonly Row[]> };
export function listOf(known: Known & { readonly extra: NonNullable<Known["extra"]> }): BaseList & { find(asking: TriggerAsking<Row>): Found };
export function listOf(known: Omit<Known, "extra">): BaseList & { find(asking: TriggerAsking<Row>): readonly Row[] | Promise<readonly Row[]> };
export function listOf(known: Known): BaseList & { find(asking: TriggerAsking<Row>): Found };
export function listOf({ host, notes, agents, names, fileOf, register, extra }: Known): BaseList & { find(asking: TriggerAsking<Row>): Found } {
  const say = (text: Words): string => text[host.language.value === "zh" ? 0 : 1];
  const says = (text: Words): readonly SaysRow[] => [{ is: "says", says: text }];
  const within = async (note: NoteRow, query: string, inside: readonly Row[], signal: AbortSignal): Promise<readonly Row[]> => {
    const last = inside.at(-1);
    if (last?.is === "paragraph") return last.parts.filter(row => fold(row.title).includes(fold(query)));
    if (!notes) return says(words.unread);
    try {
      if (last?.is === "note") {
        const headings = await notes.headings(note, query);
        if (headings.length || signal.aborted) return headings;
      }
      const target = fileOf(note.path);
      const file = target.to === "file" && "file" in target ? target.file : await register?.(note.path);
      if (signal.aborted) return [];
      const found = file && notes.paragraphs(note, last?.is === "heading" ? last : undefined, file, query, host.language.value);
      return found?.length ? found : query ? [] : says(words.noHeadings);
    } catch {
      return says(words.unread);
    }
  };
  return {
    notAfter: new RegExp(`(?!${CJK})[\\p{L}\\p{N}_@/\\\\.+-]`, "u"),
    find(asking) {
      const { query, inside, signal, sends, asksAgents } = asking;
      watchPickerRoom(host, signal);
      const [note] = inside;
      if (note?.is === "note") return within(note, query, inside, signal);
      if (note?.is === "entry") return Promise.resolve(extra?.(asking) ?? []).then(found => found.map((entry): EntryRow => ({ is: "entry", entry })));
      const via = asking.where === "note" ? "comment" : asksAgents === "message" ? "message" : null;
      const mine = agents().flatMap((row): AgentRow[] => {
        if (!row.place) return [row];
        if (via) return row.place.mine ? [] : [{ ...row, via }];
        return sends && asksAgents ? [row] : [];
      });
      const head: Row[] = [...agentsFor(mine, query), ...query || mine.length ? [] : says(words.noAgent)];
      const tail: Row[] = [...notes?.find(query) ?? []];
      if (!extra) return [...head, ...tail];
      const more = extra(asking);
      const combine = (entries: readonly MentionEntry[]): Row[] => [
        ...head,
        ...entries.map((entry): EntryRow => ({ is: "entry", entry })),
        ...tail,
      ];
      if (Array.isArray(more)) return combine(more);
      const rest = Promise.resolve(more).then(entries => [
        ...entries.map((entry): EntryRow => ({ is: "entry", entry })),
        ...tail,
      ]);
      return head.length ? { items: head, more: rest } : rest;
    },
    show(row, line) {
      if (line.classList.contains("orbit-suggest-way-step") && row.is !== "says") {
        line.textContent = row.is === "entry" ? row.entry.name : "title" in row ? row.title : row.name;
        return;
      }
      const view = line.ownerDocument, add = (parent: HTMLElement, name: string, text = ""): HTMLElement => {
        const made = view.createElement("div");
        made.className = name;
        made.textContent = text;
        parent.append(made);
        return made;
      };
      line.classList.add("mod-complex", "orbit-picker-mention");
      const sign = host.icon(row.is === "entry" ? row.entry.icon ?? ENTRY_ICONS[row.entry.kind] : ICONS[row.is]);
      if (sign) add(add(line, "suggestion-icon"), "suggestion-flair").append(sign);
      const content = add(line, "suggestion-content");
      const title = row.is === "says" ? say(row.says) : row.is === "entry" ? row.entry.name : "title" in row ? row.title : row.is === "agent" ? titleOf(row.place ?? row) : row.name;
      add(content, "suggestion-title", title).title = title;
      const note = row.is === "entry" ? [row.entry.where, row.entry.outside].filter(Boolean).join(" · ")
        : row.is === "agent" ? agentNote(agents(), row, say)
        : row.is === "heading" ? say(fill(words.heading, { level: row.level }))
        : row.is === "paragraph" ? say(["段落", "Paragraph"])
        : row.is === "sentence" ? say(["句子", "Sentence"])
        : row.is === "note" ? row.folder : "";
      if (note) add(content, "suggestion-note", note).title = note;
    },
    into: row => row.is === "note" || row.is === "heading" || row.is === "paragraph" && row.parts.length > 0 || row.is === "entry" && row.entry.into,
    text(row, { query }: TriggerAsking<Row>) {
      if (row.is === "says") return `@${query}`;
      if (row.is === "entry") {
        const { target, name, label } = row.entry;
        if (target.to === "person" || target.to === "group" || target.to === "everyone" || target.to === "agent") return `${written(target, names(), name)} `;
        const safe = name.replace(/[\\[\]`$*_~<>|]/g, "\\$&"), vault = names().here?.vault;
        if (target.to === "item" && vault) return `[${safe}](${linkAddress(itemLink, { item: target.item }, vault).replaceAll("(", "%28").replaceAll(")", "%29")}) `;
        if (target.to === "tool") return `[${safe}](${orbitLink("tool", target.tool)}) `;
        return `${label ?? name} `;
      }
      if (row.is === "agent") return `${written(row.agent, names())} `;
      if ("place" in row) return reference(row, names().here?.vault);
      return row.is === "note" ? notes!.linkTo(row) : notes!.linkTo(row.note, row.way);
    },
    value(row) {
      if (row.is === "says") return undefined;
      if (row.is === "entry") return JSON.stringify({ target: row.entry.target, wish: noWish, ask: false } satisfies Choice);
      const choice: Choice = row.is === "agent" ? { target: row.agent, wish: row.place ? { ...noWish, at: { device: row.place.device, key: row.place.key } } : noWish, ask: row.can }
        : { target: "place" in row ? { to: "place", place: row.place } : fileOf(row.is === "note" ? row.path : row.note.path), wish: noWish, ask: false };
      return JSON.stringify(choice);
    },
  };
}
const titleOf = ({ name }: { readonly name: string }): string => isOpaqueId(name) ? words.agent[1] : name;
const label = (one: AgentRow, value?: string): string => value && !isOpaqueId(value, [one.agent.person, one.agent.agent, one.place?.device]) ? value.trim() : "";

function agentNote(agents: readonly AgentRow[], row: AgentRow, say: (words: Words) => string): string {
  const remote = row.place && !row.place.mine, owner = remote && label(row, row.owner);
  const detail = detailOf(agents, row);
  if (row.via && row.can) return [owner && say(fill(words.owner, { owner })), detail !== owner && detail,
    say(row.via === "comment" ? ["以评论提问", "asks by comment"] : ["以消息提问", "asks by message"])].filter(Boolean).join(" · ");
  const who = owner && !detail && say(fill(words.owner, { owner }));
  return [who, detail || label(row, row.place?.on), say(!row.can ? words.cannot : remote ? words.ready : words.agent)].filter(Boolean).join(" · ");
}

function detailOf(agents: readonly AgentRow[], row: AgentRow): string {
  const peers = agents.filter(other => fold(titleOf(other)) === fold(titleOf(row)));
  if (peers.length < 2) return "";

  const owner = label(row, row.owner), device = label(row, row.device);
  const sameOwner = peers.filter(other => fold(label(other, other.owner)) === fold(owner));
  if (owner && sameOwner.length === 1) return owner;
  const sameDevice = sameOwner.filter(other => fold(label(other, other.device)) === fold(device));
  const detail = owner && sameDevice.length === sameOwner.length ? owner : [owner, device].filter(Boolean).join(" · ");
  const order = sameDevice.findIndex(other => sameAddress(other.agent, row.agent) && other.place?.key === row.place?.key);
  return sameDevice.length < 2 || order < 0 ? detail : `${detail} ${order + 1}`.trim();
}

export function nameOf(agents: readonly AgentRow[], { person, agent }: { readonly person: string; readonly agent: string }): Words {
  const row = agents.find(one => one.agent.person === person && one.agent.agent === agent);
  if (!row) return words.agent;
  const owner = label(row, row.owner);
  if (owner && row.place && !row.place.mine) {
    const agent = titleOf(row.place);
    return [`${owner}的 ${agent}`, `${owner}’s ${agent}`];
  }
  const name = titleOf(row), detail = detailOf(agents, row);
  return detail ? [`${name}（${detail}）`, `${name} (${detail})`] : asWritten(name);
}
