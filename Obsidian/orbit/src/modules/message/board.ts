import { amongOf, openItem } from "../../contracts/detail.ts";
import { registerChanged, type FileRegister } from "../../contracts/document.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { limits as inboxLimits, marks, readMarkState, updateEntries, type MarkRecord } from "../../contracts/inbox.ts";
import {
  concernOf, itemsOf, markedAs, mayWithdraw, messages, newMessage, standsUntil, withdrawMessage,
  type Concern, type Message, type MessageKey,
} from "../../contracts/message.ts";
import { Refusal, undo, type ActId, type Context, type Draw } from "../../kernel/index.ts";
import { foldText } from "../../shared/match/fold.ts";
import {
  AlertBar, asWritten, EmptyState, fill, FilterChip, find, FootLine, h, list, mount, Page, popover, screens, Segmented, sentence, state, Time, toast,
  type Child, type Fact, type Group, type Line, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import {
  bodyStart, dayBucket, dayBucketName, mineOf, pair, recipientsWords, senderWords, words, type NamingContext,
} from "./words.ts";

type Audience = "all" | Concern;

interface BoardEntry {
  readonly row: Message;
  readonly concern: Concern;
  readonly read: boolean;
  readonly away: boolean;
  readonly expired: boolean;
  readonly atMs: number;
  readonly bucket: string;
  readonly fromWords: Words;
  readonly toWords: Words;
}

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
    const kept = (screen.look ?? {}) as { readonly audience?: unknown; readonly unread?: unknown; readonly search?: unknown };
    const initialAudience = audienceOptions.find(one => one.id === kept.audience)?.id ?? "all";
    const audience = state<string>(initialAudience);
    const unreadOnly = state(kept.unread === true);
    const search = state(typeof kept.search === "string" ? kept.search : "");
    const problem = state<Words | null>(null);
    const identityNow = state<IdentityReads | undefined>(undefined);
    const identityTick = state(0);
    const registerTick = state(0);

    if (typeof stay.items === "function") {
      life.own(stay.items(identityReads, items => {
        const item = items[0];
        if (!item) { identityNow.value = undefined; return; }
        if (item.code) { identityNow.value = item.code; return; }
        void item.load().then(code => { if (!life.ended) identityNow.value = code; }, () => {});
      }));
    }
    if (typeof stay.on === "function") {
      stay.on(identityChanged, () => { identityTick.value += 1; });
      stay.on(registerChanged, () => { registerTick.value += 1; });
    }

    life.effect(() => {
      screen.keep?.({ audience: audience.value, unread: unreadOnly.value, search: search.value });
    });

    const liveMessages = surface.live<Message>(messages, { where: (row: Message) =>
      !row.$.private || stay.workspace.kind === "solo" && row.$.made.old?.edition === "personal" });
    const liveMarks = surface.live<MarkRecord>(marks, { where: (row: MarkRecord) => !row.$.private || stay.workspace.kind === "solo" });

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

    const setMarks = async (keys: readonly MessageKey[], set: { readonly read: boolean } | { readonly away: boolean }, undoText?: Words) => {
      const shared: MessageKey[] = [], personal: MessageKey[] = [];
      for (const key of keys) {
        const row = stay.get(messages, key);
        if (row) (row.$.private ? personal : shared).push(key);
      }
      let lastAct: ActId | undefined;
      for (const group of [shared, personal]) {
        for (let at = 0; at < group.length; at += inboxLimits.atOnce) {
          const entries = group.slice(at, at + inboxLimits.atOnce).map(markedAs);
          const done = await guarded(() => stay.call(updateEntries, { entries, set, ...(group === personal && { private: true }) }));
          if (!done) return false;
          lastAct = done.act;
        }
      }
      if (undoText && (!shared.length || !personal.length) && keys.length <= inboxLimits.atOnce) showUndo(`message.mark:${keys[0]}`, undoText, lastAct);
      return true;
    };

    const withdrawOne = async (row: Message) => {
      const done = await guarded(() => stay.call(withdrawMessage, { message: row.message }, { expect: row.$.revision }));
      if (done) showUndo(`message.withdraw:${row.message}`, words.withdrawn, done.act);
    };

    let shownEntries: readonly BoardEntry[] = [];

    const openEntry = async (entry: BoardEntry) => {
      const keys = shownEntries.map(one => one.row.message);
      const opened = await guarded(() => stay.call(openItem, { item: entry.row.message, among: amongOf(keys, entry.row.message) }));
      if (opened && !entry.read && entry.concern !== "from-me") {
        await setMarks([entry.row.message], { read: true });
      }
    };

    life.on(el, "keydown", event => {
      const at = event.target as HTMLElement;
      if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at.closest("input, textarea, [contenteditable='true']")) return;
      const take = () => { event.preventDefault(); event.stopPropagation(); };
      if (event.key === "/") { take(); find(el); return; }
      const id = at.closest<HTMLElement>("[data-id]")?.dataset["id"];
      const entry = id ? shownEntries.find(one => one.row.message === id) : undefined;
      if (!entry) return;
      const key = event.key.toLowerCase();
      if (key === "e") {
        take();
        void setMarks([entry.row.message], { away: !entry.away }, entry.away ? words.putBackOne : words.putAwayOne);
      } else if (key === "u" && !entry.away && entry.concern !== "from-me") {
        take();
        void setMarks([entry.row.message], { read: !entry.read });
      }
    });

    const facts: readonly Fact<BoardEntry>[] = [
      {
        id: "from",
        name: words.from,
        width: 148,
        draw: one => {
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
        draw: one => (Number.isFinite(one.atMs) && one.row.$.made.at ? h(Time, { at: one.row.$.made.at }) : null),
      },
    ];

    const idOf = (one: BoardEntry) => one.row.message;
    const nameOfRow = (one: BoardEntry) => one.row.title;
    const unreadOf = (one: BoardEntry) => !one.read && !one.away && one.concern === "to-me";
    const moreOf = (one: BoardEntry) => { const start = bodyStart(one.row); return start ? asWritten(start) : null; };

    const filterPopover = popover({
      title: words.filter,
      draw: () => [
        h(Segmented, { label: words.audience, options: audienceOptions, value: audience, along: "column" }),
        h(FilterChip, { label: words.unreadOnly, on: unreadOnly }),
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

      const allEntries: BoardEntry[] = [];
      for (const row of liveMessages.value) {
        const concern = concernOf(row, meBy, mine);
        if (concern === null) continue;
        const { entry, round } = markedAs(row.message);
        const mark = readMarkState(stay, entry, round, meBy, alone, row.$.private, row.asWritten?.read);
        const atMs = row.$.made.at ? Date.parse(row.$.made.at) : Number.NaN;
        const expired = standsUntil(row) <= now;
        allEntries.push({
          row,
          concern,
          read: mark.read,
          away: mark.away,
          expired,
          atMs,
          bucket: dayBucket(row.$.made.at, now),
          fromWords: senderWords(row, naming),
          toWords: recipientsWords(row, naming),
        });
      }
      allEntries.sort((a, b) => {
        const ta = Number.isFinite(a.atMs) ? a.atMs : -Infinity;
        const tb = Number.isFinite(b.atMs) ? b.atMs : -Infinity;
        return tb - ta || (a.row.message < b.row.message ? -1 : a.row.message > b.row.message ? 1 : 0);
      });

      const query = foldText(search.value).trim();
      const selectedAudience = audience.value as Audience;
      const onlyUnread = unreadOnly.value;
      const foldSent = selectedAudience === "all" && !query && !onlyUnread;

      const filtered = allEntries.filter(one => {
        if (!query && one.expired) return false;
        if (selectedAudience !== "all" && one.concern !== selectedAudience) return false;
        if (onlyUnread && (one.read || one.away || one.concern === "from-me")) return false;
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
        if (one.expired) return "past";
        if (one.away) return "away";
        if (foldSent && one.concern === "from-me") return "sent";
        return one.bucket;
      };

      const dayIds = [...new Set(filtered.map(groupOf).filter(id => id.startsWith("day:")))].sort(bucketOrder);
      const groups: Group[] = [
        ...dayIds.map(id => ({ id, name: dayBucketName(id) })),
        { id: "sent", name: words.sentGroup, folded: true },
        { id: "away", name: words.awayGroup, folded: true },
        { id: "past", name: words.pastGroup },
      ];

      const readToPutAway = allEntries.filter(one => !one.expired && !one.away && one.read && one.concern !== "from-me");
      const unreadCount = filtered.filter(one => !one.away && !one.read && one.concern === "to-me").length;
      const hasAgents = (idReads?.localAgents().length ?? 0) > 0;
      const hasFilter = selectedAudience !== "all" || onlyUnread || Boolean(query);

      const actions = (one: BoardEntry): readonly ToolbarAction[] => {
        const items: ToolbarAction[] = [];
        if (one.away) {
          items.push({
            id: "put-back",
            icon: "archive-restore",
            label: words.putBack,
            onPress: () => setMarks([one.row.message], { away: false }, words.putBackOne),
          });
        } else {
          if (one.concern !== "from-me") {
            items.push({
              id: "toggle-read",
              icon: one.read ? "circle-dot" : "check",
              label: one.read ? words.markUnread : words.markRead,
              onPress: () => setMarks([one.row.message], { read: !one.read }),
            });
          }
          items.push({
            id: "put-away",
            icon: "archive",
            label: words.putAway,
            onPress: () => setMarks([one.row.message], { away: true }, words.putAwayOne),
          });
        }
        if (mayWithdraw(one.row, meBy, mine)) {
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

      const more: Line[] = [];
      if (allEntries.length > 0 || hasFilter) more.push({ id: "message.filter", icon: "sliders-horizontal", label: words.filter, onPress: filterPopover });
      if (readToPutAway.length > 0) more.push({
        id: "message.archive-read", icon: "archive", label: fill(words.putAwayAllRead, { n: readToPutAway.length }),
        onPress: () => setMarks(readToPutAway.map(one => one.row.message), { away: true }, fill(words.putAwayDone, { n: readToPutAway.length })),
      });

      const empty: Child = hasFilter
        ? h(EmptyState, {
          reason: words.noFit,
          kind: "filtered",
          primary: {
            label: query && selectedAudience === "all" && !onlyUnread ? words.clearSearch : words.clearFilter,
            onPress: () => { audience.value = "all"; unreadOnly.value = false; search.value = ""; },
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
          find: allEntries.length > 0 || hasFilter ? { label: words.search, value: search } : undefined,
          act: { icon: "pen-line", tone: "main", label: words.write, onPress: () => {
            if (context.has(screens)) return context.use(screens).open(newMessage);
          } },
          more,
          news: activeChips,
          foot,
        },
        problem.value && h(AlertBar, { tone: "crit", text: problem.value, onDismiss: () => { problem.value = null; } }),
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
