import { isActive, requests, stopRequest, type RequestRow } from "../../../contracts/agent.ts";
import { chats, deleteChat, inChat, memberChat, restoreChat, turns, type Chat, type ChatKey, type Turn, type TurnKey } from "../../../contracts/alphaino.ts";
import { eraseRefusals } from "../../../contracts/erase.ts";
import { storeModule } from "../../../contracts/store.ts";
import { Refusal, undo } from "../../../kernel/index.ts";
import { createMatchIndex } from "../../../shared/match/index.ts";
import {
  asWritten, counted, derived, EmptyState, fill, h, list, pair, state, Time, toast,
  type Fact, type From, type Group, type ToolbarAction,
} from "../../../ui/index.ts";
import { scheduleDeleted } from "../../../ui/erase.ts";
import type { DrawList } from "./parts.ts";
import { renaming } from "./rename.ts";
import { words } from "./words.ts";

export type ChatGroup = "now" | "today" | "earlier" | "deleted";

export interface ListedChat {
  readonly chat: ChatKey;
  readonly member?: string;
  readonly title: string;
  readonly last: string;
  readonly turns: number;
  readonly revision: Chat["$"]["revision"];
  readonly group: ChatGroup;
  readonly working: readonly RequestRow["request"][];
}

const GROUP_ORDER: Readonly<Record<ChatGroup, number>> = { now: 0, today: 1, earlier: 2, deleted: 3 };

function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function groupChats(
  active: readonly Chat[],
  deleted: readonly Chat[],
  allTurns: readonly Turn[],
  allRequests: readonly RequestRow[],
  nowMs: number,
): readonly ListedChat[] {
  const today = localDay(nowMs);
  const parents = new Map([...active, ...deleted].map(row => [row.chat, row]));
  const turnChat = new Map<TurnKey, ChatKey>();
  const stats = new Map<ChatKey, { turns: number; last: string }>();
  for (const row of allTurns) {
    const parent = row.chat && parents.get(row.chat);
    if (!row.chat || !parent || !inChat(row, parent)) continue;
    turnChat.set(row.turn, row.chat);
    const cur = stats.get(row.chat) ?? { turns: 0, last: "" };
    cur.turns += 1;
    const at = row.$.made.at ?? "";
    if (at && cur.last < at) cur.last = at;
    stats.set(row.chat, cur);
  }
  const activeByChat = new Map<ChatKey, RequestRow["request"][]>();
  for (const row of allRequests) {
    if (!isActive(row.state)) continue;
    const on = row.on[0];
    const chat = on?.startsWith("turn:") ? turnChat.get(on as TurnKey) : undefined;
    if (!chat) continue;
    const list = activeByChat.get(chat) ?? [];
    list.push(row.request);
    activeByChat.set(chat, list);
  }

  const build = (row: Chat, isDeleted: boolean): ListedChat => {
    const stat = stats.get(row.chat);
    const last = stat?.last || row.$.made.at || "";
    const working = isDeleted ? [] : activeByChat.get(row.chat) ?? [];
    const parsed = last ? Date.parse(last) : NaN;
    const group: ChatGroup = isDeleted
      ? "deleted"
      : working.length > 0
        ? "now"
        : !Number.isNaN(parsed) && localDay(parsed) === today
          ? "today"
          : "earlier";
    return { chat: row.chat, ...row.member && { member: row.member }, title: row.title, last, turns: stat?.turns ?? 0, revision: row.$.revision, group, working };
  };

  const rows: ListedChat[] = [
    ...active.filter(row => row.$.private || memberChat(row)).map(row => build(row, false)),
    ...deleted.filter(row => row.$.private).map(row => build(row, true)),
  ];
  rows.sort((a, b) =>
    GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
    || (a.last !== b.last ? (a.last < b.last ? 1 : -1) : a.chat < b.chat ? -1 : 1),
  );
  return rows;
}

const GROUPS: readonly Group[] = [
  { id: "now", name: words.groupNow, adds: false },
  { id: "today", name: words.groupToday, adds: false },
  { id: "earlier", name: words.groupEarlier, adds: false },
  { id: "deleted", name: words.groupDeleted, folded: true, adds: false },
];

const FACTS: readonly Fact<ListedChat>[] = [
  {
    id: "turns",
    name: words.turnsFact,
    width: 96,
    draw: row => row.group === "now"
      ? words.working
      : row.group === "deleted"
        ? words.deletedTag
        : row.turns > 0
          ? counted(row.turns, "条", "entry", "entries")
          : null,
  },
  {
    id: "last",
    name: words.lastFact,
    width: 112,
    end: true,
    draw: row => row.last ? h(Time, { at: row.last }) : null,
  },
];

export const drawList: DrawList = ({ context, screens, surface: { stay, screen, ground, live } }, open) => {
  const query = state(""), tick = state(0);
  const active = live<Chat>(chats, { where: (row: Chat) => row.$.private || context.workspace.kind === "team" && memberChat(row) });
  const allTurns = live<Turn>(turns, {});
  const activeReqs = live<RequestRow>(requests, { where: (row: RequestRow) => isActive(row.state) });

  const all = derived<readonly ListedChat[]>(() => {
    void tick.value;
    const deleted = [...context.deletedOf(chats)];
    return groupChats(active.value, deleted, allTurns.value, activeReqs.value, ground.clock.now());
  });

  const label = (row: ListedChat) => row.member ? fill(words.teamTitle, { member: asWritten(row.member), title: asWritten(row.title) })[ground.host.language.value === "zh" ? 0 : 1] : row.title;
  const index = derived(() => createMatchIndex(all.value.map(row => ({ id: row.chat, name: label(row), data: row }))));
  const shown = derived<readonly ListedChat[]>(() => {
    const q = query.value.trim();
    if (!q) return all.value;
    return index.value.search(q, { limit: all.value.length || 50 }).map(hit => hit.entry.data!);
  });

  const remove = async (row: ListedChat): Promise<void> => {
    try {
      const { act } = await stay.call(deleteChat, { chat: row.chat }, { expect: row.revision });
      tick.value += 1;
      toast(ground, {
        key: `alphaino.deleted:${row.chat}`,
        text: fill(words.chatDeleted, { title: asWritten(row.title) }),
        action: {
          label: words.undo,
          onPress: async from => {
            const press = screen.pressed(from.event);
            if (act && press) {
              const res = await stay.call(undo, { act }, { press });
              if (res.out.undone > 0) { tick.value += 1; return; }
            }
            const gone = context.deleted(chats, row.chat);
            await stay.call(restoreChat, { chat: row.chat }, gone ? { expect: gone.$.revision } : {});
            tick.value += 1;
          },
        },
      });
    } catch (error) {
      if (error instanceof Refusal && error.code === "at-work") {
        toast(ground, {
          key: `alphaino.at-work:${row.chat}`,
          text: pair(error.says),
          tone: "warn",
          ...(row.working.length > 0 && {
            action: {
              label: words.stop,
              onPress: async () => {
                for (const request of row.working) await stay.call(stopRequest, { request });
                tick.value += 1;
              },
            },
          }),
        });
        return;
      }
      ground.host.report(error, ground);
    }
  };

  const restore = async (row: ListedChat): Promise<void> => {
    try {
      await stay.call(restoreChat, { chat: row.chat }, { expect: row.revision });
      tick.value += 1;
      toast(ground, { key: `alphaino.deleted:${row.chat}`, text: fill(words.chatRestored, { title: asWritten(row.title) }) });
    } catch (error) {
      ground.host.report(error, ground);
    }
  };

  const contributed = (row: ListedChat): readonly ToolbarAction[] => screens.lines("alphaino.chat", { item: row.chat }).map(line => ({
    id: line.id, icon: line.icon ?? "trash-2", label: line.label,
    ...(line.section === "danger" && { tone: "danger" as const }),
    ...(line.blocked && { blocked: line.blocked }),
    onPress: line.onPress,
  }));

  const rowActions = (row: ListedChat): readonly ToolbarAction[] => row.member ? [] : row.group === "deleted"
    ? [
      { id: "restore", icon: "rotate-ccw", label: words.restore, onPress: () => restore(row) },
      ...context.isOn(storeModule) ? [{
        id: "schedule-erasure", icon: "clock", label: ["定时彻底抹除…", "Schedule erasure…"] as const,
        onPress: (from: From) => {
          const gone = context.deleted(chats, row.chat);
          if (!gone?.$.private || gone.$.revision !== row.revision) throw new Refusal("stale", eraseRefusals.stale);
          return scheduleDeleted(stay, from, { of: chats.id, key: row.chat }, row.revision, gone.$.last.act, event => screen.pressed(event));
        },
      }] : [],
    ]
    : [
      { id: "rename", icon: "pencil", label: words.renameAct, onPress: renaming(stay, row.chat, row.title) },
      ...contributed(row),
      { id: "delete", icon: "trash-2", label: words.deleteAct, tone: "danger", onPress: () => remove(row) },
    ];

  const groups = derived(() => query.value.trim() ? GROUPS.map(g => ({ ...g, folded: false })) : GROUPS);

  return {
    find: { label: words.findChats, value: query },
    draw: () => {
      const q = query.value.trim();
      const empty = q
        ? h(EmptyState, {
          reason: fill(words.noChatsFound, { words: asWritten(q) }),
          exits: [{ label: words.clearFind, onPress: () => { query.value = ""; } }],
        })
        : h(EmptyState, { reason: words.noChatsYet });
      return list<ListedChat>({
        label: words.all,
        place: "alphaino.chats",
        rows: shown.value,
        id: row => row.chat,
        name: label,
        facts: FACTS,
        group: row => row.group,
        groups: groups.value,
        onOpen: row => open(row.chat),
        actions: rowActions,
        empty,
      });
    },
  };
};
