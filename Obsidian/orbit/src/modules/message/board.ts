import { isActive, requests, type RequestRow } from "../../contracts/agent.ts";
import { amongOf, openItem, type Act } from "../../contracts/detail.ts";
import { registerChanged, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { limits as inboxLimits, marks, readMarkState, updateEntries, waiting as waitingPoint, type Found, type Listed, type MarkRecord, type Waiting, type WaitingSource } from "../../contracts/inbox.ts";
import {
  itemsOf, markedAs, mayWithdraw, messages, newMessage, replyWaits, standsUntil, withdrawMessage,
  type Concern, type Message, type MessageKey, type ReplyWait,
} from "../../contracts/message.ts";
import { Refusal, undo, type ActId, type Context, type Draw, type Eye } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";
import {
  AlertBar, asWritten, EmptyState, fill, FilterChip, find, FootLine, h, list, mount, Page, popover, screens, Segmented, sentence, state, Time, toast,
  type Child, type Fact, type Group, type Tool, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { waitsInInbox } from "./waiting.ts";
import {
  bodyStart, dayBucket, dayBucketName, messageConcern, mineOf, pair, recipientsWords, senderWords, words, type NamingContext,
} from "./words.ts";

type Audience = "all" | Concern;

export interface BoardUpdateEntry {
  readonly is: "update";
  readonly id: string;
  readonly entry: string;
  readonly round: string;
  readonly private: boolean;
  readonly title: string;
  readonly line: string | null;
  readonly read: boolean;
  readonly away: boolean;
  readonly atMs: number;
  readonly since: string | null;
  readonly openAct: Act | null;
}

export function boardUpdateEntries(
  sources: readonly WaitingSource[],
  look: Eye,
  alone: boolean,
): readonly BoardUpdateEntry[] {
  const out: BoardUpdateEntry[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const raw = source.read(look);
    if (!raw || typeof (raw as PromiseLike<unknown>).then === "function") continue;
    const found: readonly Found[] = (raw as Waiting).entries;
    for (const item of found) {
      if (item.kind !== "update") continue;
      const key = `${item.entry}@${item.round}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const mark = readMarkState(look, item.entry, item.round, look.by, alone, Boolean(item.private));
      const atMs = item.since ? Date.parse(item.since) : Number.NaN;
      const listed: Listed = { ...item, source: "updates", read: mark.read, until: mark.until };
      out.push({
        is: "update",
        id: `update:${item.entry}`,
        entry: item.entry,
        round: item.round,
        private: Boolean(item.private),
        title: item.title,
        line: item.line,
        read: mark.read,
        away: mark.away,
        atMs,
        since: item.since,
        openAct: source.opens ? source.opens(listed) : null,
      });
    }
  }
  return out;
}

type BoardEntry =
  | {
    readonly is: "message";
    readonly row: Message;
    readonly concern: Concern;
    readonly read: boolean;
    readonly away: boolean;
    readonly expired: boolean;
    readonly markable: boolean;
    readonly waiting: boolean;
    readonly atMs: number;
    readonly bucket: string;
    readonly fromWords: Words;
    readonly toWords: Words;
  }
  | BoardUpdateEntry;

const why = (error: unknown): Words => fill(words.failed, { why: error instanceof Refusal ? pair(error.says) : String(error) });

const audienceOptions = [
  { id: "all", label: words.all },
  { id: "to-me", label: words.toMe },
  { id: "to-my-agents", label: words.toMyAgents },
  { id: "from-me", label: words.fromMe },
] as const;

const audienceLabels: Readonly<Record<Concern, Words>> = {
  "to-me": words.toMe,
  "to-my-agents": words.toMyAgents,
  "from-me": words.fromMe,
};

function bucketOrder(a: string, b: string): number {
  const fixed = ["day:today", "day:yesterday", "day:week", "day:month"];
  const ia = fixed.indexOf(a), ib = fixed.indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  if (a === "day:undated") return 1;
  if (b === "day:undated") return -1;
  return a > b ? -1 : a < b ? 1 : 0;
}

export interface BoardDeps {
  readonly context: Context;
  readonly register: () => FileRegister | undefined;
}

export const boardView = ({ context }: BoardDeps): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { life, ground } = surface, { el } = screen;
    surface.title(words.title);
    const kept = (screen.look ?? {}) as { readonly audience?: unknown; readonly unread?: unknown; readonly waiting?: unknown; readonly search?: unknown };
    const initialAudience = audienceOptions.find(one => one.id === kept.audience)?.id ?? "all";
    const audience = state<string>(initialAudience);
    const unreadOnly = state(kept.unread === true);
    const waitingOnly = state(kept.waiting === true);
    const search = state(typeof kept.search === "string" ? kept.search : "");
    const problem = state<Words | null>(null);
    const identityNow = state<IdentityReads | undefined>(undefined);
    const waitingSources = state<readonly WaitingSource[]>([]);
    const identityTick = state(0);
    const registerTick = state(0);

    if (typeof stay.items === "function") {
      life.own(stay.items(identityReads, items => {
        const item = items[0];
        if (!item) { identityNow.value = undefined; return; }
        if (item.code) { identityNow.value = item.code; return; }
        void item.load().then(code => { if (!life.ended) identityNow.value = code; }, () => {});
      }));
      let waitingGen = 0;
      life.own(stay.items(waitingPoint, items => {
        const gen = ++waitingGen;
        const loaded = new Map<string, WaitingSource>();
        const publish = () => { if (!life.ended && gen === waitingGen) waitingSources.value = [...loaded.values()]; };
        for (const item of items) {
          if (item.id === "message.waiting") continue;
          if (item.code) { loaded.set(item.id, item.code); continue; }
          void item.load().then(code => { loaded.set(item.id, code); publish(); }, () => {});
        }
        publish();
      }));
    }
    if (typeof stay.on === "function") {
      stay.on(identityChanged, () => { identityTick.value += 1; });
      stay.on(registerChanged, () => { registerTick.value += 1; });
    }

    life.effect(() => {
      screen.keep?.({ audience: audience.value, unread: unreadOnly.value, waiting: waitingOnly.value, search: search.value });
    });

    const liveMessages = surface.live<Message>(messages, { where: (row: Message) =>
      !row.$.private || stay.workspace.kind === "solo" && row.$.made.old?.edition === "personal" });
    const liveMarks = surface.live<MarkRecord>(marks, { where: (row: MarkRecord) => !row.$.private || stay.workspace.kind === "solo" });
    const liveWaits = surface.live<ReplyWait>(replyWaits, {});
    const liveRequests = surface.live<RequestRow>(requests, {});

    const guarded = async <T>(work: () => PromiseLike<T>): Promise<T | undefined> => {
      problem.value = null;
      try { return await work(); }
      catch (error) { if (!stay.signal.aborted) problem.value = why(error); return undefined; }
    };

    const showUndo = (key: string, text: Words, actId: ActId | undefined) => {
      if (!actId) return;
      toast(ground, {
        key,
        text,
        action: {
          label: words.undo,
          onPress: async () => {
            const undone = await guarded(() => stay.call(undo, { act: actId }));
            if (undone && undone.out.kept.length) toast(ground, { text: words.undoPartly });
          },
        },
      });
    };

    const setEntryMarks = async (entries: readonly { readonly entry: string; readonly round: string; readonly private: boolean }[], set: { readonly read: boolean } | { readonly away: boolean }, undoText?: Words) => {
      let lastAct: ActId | undefined;
      for (const personal of [false, true]) {
        const group = entries.filter(one => one.private === personal);
        for (let at = 0; at < group.length; at += inboxLimits.atOnce) {
          const slice = group.slice(at, at + inboxLimits.atOnce).map(({ entry, round }) => ({ entry, round }));
          const done = await guarded(() => stay.call(updateEntries, { entries: slice, set, ...(personal && { private: true }) }));
          if (!done) return false;
          lastAct = done.act;
        }
      }
      if (undoText && entries.length <= inboxLimits.atOnce && entries.every(one => one.private === entries[0]!.private)) showUndo(`message.mark:${entries[0]!.entry}`, undoText, lastAct);
      return true;
    };

    const withdrawOne = async (row: Message) => {
      const done = await guarded(() => stay.call(withdrawMessage, { message: row.message }, { expect: row.$.revision }));
      if (done) showUndo(`message.withdraw:${row.message}`, words.withdrawn, done.act);
    };

    let shownEntries: readonly BoardEntry[] = [];

    const entryId = (one: BoardEntry) => one.is === "update" ? one.id : one.row.message;
    const entryMarkKey = (one: BoardEntry) => one.is === "update" ? { entry: one.entry, round: one.round, private: one.private } : { ...markedAs(one.row.message), private: Boolean(one.row.$.private) };

    const openEntry = async (entry: BoardEntry) => {
      if (entry.is === "update") {
        if (entry.openAct) {
          const { by, input, expect } = entry.openAct;
          await guarded(() => stay.call(by, input, expect.length ? { expect } : {}));
        }
        if (!entry.read) await setEntryMarks([entryMarkKey(entry)], { read: true });
        return;
      }
      const keys = shownEntries.filter((one): one is Extract<BoardEntry, { readonly is: "message" }> => one.is === "message").map(one => one.row.message);
      const opened = await guarded(() => stay.call(openItem, { item: entry.row.message, among: amongOf(keys, entry.row.message) }));
      if (opened && !entry.read && entry.markable && entry.concern !== "from-me") {
        await setEntryMarks([entryMarkKey(entry)], { read: true });
      }
    };

    life.on(el, "keydown", event => {
      const at = event.target as HTMLElement;
      if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at.closest("input, textarea, [contenteditable='true']")) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      if (event.key === "/") { take(); find(el); return; }
      const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"];
      const entry = id ? shownEntries.find(one => entryId(one) === id) : undefined;
      if (!entry || (entry.is === "message" && !entry.markable)) return;
      const key = event.key.toLowerCase();
      if (key === "e") {
        take();
        void setEntryMarks([entryMarkKey(entry)], { away: !entry.away }, entry.away ? words.putBackOne : words.putAwayOne);
      } else if (key === "u" && !entry.away && (entry.is === "update" || entry.concern !== "from-me")) {
        take();
        void setEntryMarks([entryMarkKey(entry)], { read: !entry.read });
      }
    });

    const facts: readonly Fact<BoardEntry>[] = [
      {
        id: "from",
        name: words.from,
        width: 148,
        draw: one => {
          if (one.is === "update") return words.orbit;
          if (one.concern === "from-me") return [`给 ${one.toWords[0]}`, `To ${one.toWords[1]}`];
          if (one.concern === "to-my-agents") return [`${one.fromWords[0]} → ${one.toWords[0]}`, `${one.fromWords[1]} → ${one.toWords[1]}`];
          return one.fromWords;
        },
      },
      {
        id: "when",
        name: words.when,
        width: 104,
        end: true,
        draw: one => {
          const at = one.is === "update" ? one.since : one.row.$.made.at;
          return Number.isFinite(one.atMs) && at ? h(Time, { at }) : null;
        },
      },
    ];

    const idOf = entryId;
    const nameOfRow = (one: BoardEntry) => one.is === "update" ? one.title : one.row.title;
    const unreadOf = (one: BoardEntry) => !one.read && !one.away && (one.is === "update" || one.concern === "to-me");
    const moreOf = (one: BoardEntry) => {
      if (one.is === "update") return one.line ? asWritten(one.line) : null;
      const start = bodyStart(one.row);
      return start ? asWritten(start) : null;
    };

    const filterPopover = popover({
      title: words.filter,
      draw: () => [
        h(Segmented, { label: words.audience, options: audienceOptions, value: audience, along: "column" }),
        h(FilterChip, { label: words.unreadOnly, on: unreadOnly }),
        h(FilterChip, { label: words.waitingOnly, on: waitingOnly }),
      ],
    });

    return () => {
      void liveMarks.value;
      void identityTick.value;
      void registerTick.value;
      const idReads = identityNow.value;
      const alone = stay.workspace.kind === "solo";
      const meBy = { person: stay.me };
      const mine = mineOf(stay.workspace.kind, stay.me, idReads);
      const naming: NamingContext = { me: stay.me, workspace: stay.workspace.kind, device: context.device, identity: idReads, nameOf: key => stay.nameOf(key) };
      const now = context.now();

      const waitingKeys = new Set<MessageKey>();
      for (const req of liveRequests.value) {
        if (!isActive(req.state)) continue;
        for (const target of req.on) if (target.startsWith("message:")) waitingKeys.add(target as MessageKey);
      }
      if (!alone) {
        for (const wait of liveWaits.value) if (wait.status === "waiting") waitingKeys.add(wait.message);
      }

      const allEntries: BoardEntry[] = [];
      for (const row of liveMessages.value) {
        const concern = messageConcern(row, meBy, mine, stay, alone);
        if (concern === null) continue;
        const { entry, round } = markedAs(row.message);
        const mark = readMarkState(stay, entry, round, meBy, alone, row.$.private, row.asWritten?.read);
        const atMs = row.$.made.at ? Date.parse(row.$.made.at) : Number.NaN;
        const expired = standsUntil(row) <= now;
        const markable = !expired || waitsInInbox(row, meBy, mine, stay, alone, concern, mark);
        allEntries.push({
          is: "message",
          row,
          concern,
          read: mark.read,
          away: mark.away,
          expired,
          markable,
          waiting: waitingKeys.has(row.message),
          atMs,
          bucket: dayBucket(row.$.made.at, now),
          fromWords: senderWords(row, naming),
          toWords: recipientsWords(row, naming),
        });
      }
      for (const update of boardUpdateEntries(waitingSources.value, stay, alone)) {
        allEntries.push(update);
      }
      allEntries.sort((a, b) => {
        const ta = Number.isFinite(a.atMs) ? a.atMs : -Infinity;
        const tb = Number.isFinite(b.atMs) ? b.atMs : -Infinity;
        const ia = entryId(a), ib = entryId(b);
        return tb - ta || (ia < ib ? -1 : ia > ib ? 1 : 0);
      });

      const query = foldText(search.value).trim();
      const selectedAudience = audience.value as Audience;
      const onlyUnread = unreadOnly.value;
      const onlyWaiting = waitingOnly.value;
      const foldSent = selectedAudience === "all" && !query && !onlyUnread && !onlyWaiting;

      const filtered = allEntries.filter(one => {
        if (one.is === "update") {
          if (onlyWaiting) return false;
          if (selectedAudience !== "all" && selectedAudience !== "to-me") return false;
          if (onlyUnread && (one.read || one.away)) return false;
          if (!query) return true;
          return [one.title, one.line ?? "", "orbit"].some(part => foldText(part).includes(query));
        }
        if (!query && one.expired) return false;
        if (selectedAudience !== "all" && one.concern !== selectedAudience) return false;
        if (onlyUnread && (one.read || one.away || one.concern === "from-me")) return false;
        if (onlyWaiting && !one.waiting) return false;
        if (!query) return true;
        const haystack = [
          one.row.title,
          one.row.said.text,
          one.fromWords[0], one.fromWords[1],
          one.toWords[0], one.toWords[1],
          ...(one.row.asWritten?.to ?? []),
          ...(one.row.asWritten?.with ?? []),
          ...(one.row.asWritten?.about ?? []),
          ...itemsOf(one.row).map(key => stay.nameOf(key)),
        ];
        return haystack.some(part => part && foldText(part).includes(query));
      });

      shownEntries = filtered;

      const groupOf = (one: BoardEntry): string => {
        if (one.is === "update") return one.away ? "away" : "updates";
        if (one.expired) return "past";
        if (one.away) return "away";
        if (foldSent && one.concern === "from-me") return "sent";
        return one.bucket;
      };

      const dayIds = [...new Set(filtered.map(groupOf).filter(id => id.startsWith("day:")))].sort(bucketOrder);
      const groups: Group[] = [
        { id: "updates", name: words.updatesGroup },
        ...dayIds.map(id => ({ id, name: dayBucketName(id) })),
        { id: "sent", name: words.sentGroup, folded: true },
        { id: "away", name: words.awayGroup, folded: true },
        { id: "past", name: words.pastGroup },
      ];

      const readToPutAway = allEntries.filter(one => (one.is === "update" ? !one.away && one.read : !one.expired && !one.away && one.read && one.concern !== "from-me"));
      const unreadCount = filtered.filter(one => !one.away && !one.read && (one.is === "update" || one.concern === "to-me")).length;
      const hasAgents = (idReads?.localAgents().length ?? 0) > 0;
      const hasFilter = selectedAudience !== "all" || onlyUnread || onlyWaiting || Boolean(query);

      const actions = (one: BoardEntry): readonly ToolbarAction[] => {
        const items: ToolbarAction[] = [];
        const markKey = entryMarkKey(one);
        if (one.is === "update" || one.markable) {
          if (one.away) {
            items.push({
              id: "put-back",
              icon: "archive-restore",
              label: words.putBack,
              onPress: () => setEntryMarks([markKey], { away: false }, words.putBackOne),
            });
          } else {
            if (one.is === "update" || one.concern !== "from-me") {
              items.push({
                id: "toggle-read",
                icon: one.read ? "circle-dot" : "check",
                label: one.read ? words.markUnread : words.markRead,
                onPress: () => setEntryMarks([markKey], { read: !one.read }),
              });
            }
            items.push({
              id: "put-away",
              icon: "archive",
              label: words.putAway,
              onPress: () => setEntryMarks([markKey], { away: true }, words.putAwayOne),
            });
          }
        }
        if (one.is === "message" && mayWithdraw(one.row, meBy, mine)) {
          items.push({
            id: "withdraw",
            icon: "undo-2",
            label: words.withdraw,
            tone: "danger",
            onPress: () => withdrawOne(one.row),
          });
        }
        return items;
      };

      const activeChips: Child[] = [];
      if (selectedAudience !== "all") {
        activeChips.push(h(FilterChip, { key: "aud", label: audienceLabels[selectedAudience], onRemove: () => { audience.value = "all"; } }));
      }
      if (onlyUnread) {
        activeChips.push(h(FilterChip, { key: "unread", label: words.unreadOnly, onRemove: () => { unreadOnly.value = false; } }));
      }
      if (onlyWaiting) {
        activeChips.push(h(FilterChip, { key: "waiting", label: words.waitingOnly, onRemove: () => { waitingOnly.value = false; } }));
      }

      const tools: Tool[] = [];
      if (allEntries.length > 0 || hasFilter) {
        tools.push({ id: "filter", icon: "sliders-horizontal", label: words.filter, onPress: filterPopover });
      }
      if (readToPutAway.length > 0) {
        tools.push({
          id: "archive-read",
          icon: "archive",
          label: fill(words.putAwayAllRead, { n: readToPutAway.length }),
          onPress: () => setEntryMarks(readToPutAway.map(entryMarkKey), { away: true }, fill(words.putAwayDone, { n: readToPutAway.length })),
        });
      }

      const empty: Child = hasFilter
        ? h(EmptyState, {
          reason: words.noFit,
          kind: "filtered",
          primary: {
            label: query && selectedAudience === "all" && !onlyUnread && !onlyWaiting ? words.clearSearch : words.clearFilter,
            onPress: () => { audience.value = "all"; unreadOnly.value = false; waitingOnly.value = false; search.value = ""; },
          },
        })
        : h(EmptyState, {
          reason: words.none,
          detail: hasAgents ? words.noneWithAgents : words.noneNoAgents,
          icon: "messages-square",
        });

      const foot: Child = filtered.length > 0 && h(
        FootLine,
        {},
        sentence(unreadCount > 0 ? fill(words.shownUnread, { n: filtered.length, unread: unreadCount }) : fill(words.shown, { n: filtered.length }), {}),
      );

      return h(
        Page,
        {
          title: words.title,
          act: {
            label: words.write,
            icon: "pen-line",
            tone: "main",
            onPress: () => {
              if (context.has(screens)) void context.use(screens).open(newMessage);
            },
          },
          find: allEntries.length > 0 || hasFilter ? { label: words.search, value: search } : undefined,
          tools: tools.length ? tools : undefined,
          counts: activeChips.length ? activeChips : undefined,
          news: problem.value ? h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }) : undefined,
          foot,
        },
        filtered.length === 0
          ? empty
          : list<BoardEntry>({
            label: words.title,
            place: "message.board",
            rows: filtered,
            id: idOf,
            name: nameOfRow,
            group: groupOf,
            groups,
            unread: unreadOf,
            more: moreOf,
            facts,
            actions,
            empty: words.none,
            onOpen: one => { void openEntry(one); },
          }),
      );
    };
  });
};
