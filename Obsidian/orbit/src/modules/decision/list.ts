import {
  createDecision, decisionDrafts, decisionStates, discardDecisionDraft, importLegacyDecisionDrafts,
  listDecisions, restoreDecisionDraft, turned,
} from "../../contracts/decision.ts";
import { openBoard } from "../../contracts/board.ts";
import { amongOf, openItem, openNew, parts as detailParts, sends } from "../../contracts/detail.ts";
import { identityChanged } from "../../contracts/identity.ts";
import { Refusal, type Context, type Draw, type Key, type Of, type Rec, type Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { readLegacyStorageEntries } from "./drafts.ts";
import { reminders } from "./waiting.ts";
import { AlertBar, asWritten, Button, Chip, dayWords, EmptyState, fill, FootLine, h, list, mount, Page, pair, sentence, state, toast, withoutMarks, type From, type Words } from "../../ui/index.ts";

export const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["无法保存或读取决策，请重试。", "Could not save or read the decision. Try again."];
const title: Words = ["决策", "Decisions"];
const trashTitle: Words = ["回收站", "Trash"];
const tabs = [
  { id: "current", label: ["当前", "Current"], icon: "scale" }, { id: "archive", label: ["归档", "Archive"], icon: "archive" },
] as const;
const teamGroups = [
  { id: "draft", name: pair(decisionStates.draft) }, { id: "open", name: ["投票中", "Voting"] },
  ...(["counting", "tie", "unanswered", "incomplete"] as const).map(id => ({ id, name: pair(decisionStates[id]) })),
] as const;
const groups = [
  { id: "open", name: pair(decisionStates.open) }, { id: "due", name: ["该再看一次", "Look again"] },
  { id: "decided", name: pair(decisionStates.decided) }, { id: "replaced", name: pair(decisionStates.replaced) },
] as const;

export const listView = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    surface.title(title);
    const tick = state(0);
    const commentCounts = state<ReadonlyMap<Key, number>>(new Map());
    let stopComments: (() => void) | undefined;
    surface.life.own(stay.items(detailParts, all => {
      stopComments?.();
      stopComments = undefined;
      const comments = all.find(one => one.id === "comments");
      if (!comments) { commentCounts.value = new Map(); return; }
      const watch = (code: { readonly counts?: (stay: Stay, show: (counts: ReadonlyMap<Key, number>) => void) => () => void } | undefined) => {
        if (!code?.counts || surface.life.ended) return;
        stopComments = code.counts(stay, counts => { commentCounts.value = counts; });
      };
      if (comments.code) watch(comments.code);
      else void comments.load().then(watch).catch(() => {});
    }));
    surface.life.own(() => { stopComments?.(); });
    stay.on(turned, () => { tick.value++; });
    stay.on(identityChanged, () => { tick.value++; });
    const kept = (screen.look ?? {}) as { readonly search?: unknown; readonly tab?: unknown }, search = state(typeof kept.search === "string" ? kept.search : ""), tab = state(tabs.find(({ id }) => id === kept.tab)?.id as string ?? "current"), after = state(""), failure = state<Words | null>(null);
    const send = sends(stay, screen.pressed), language = surface.ground.host.language;
    const draftRows = surface.live<Rec<typeof decisionDrafts>>(decisionDrafts, {});
    const legacy = readLegacyStorageEntries(surface.ground.host.keep, surface.ground.win.peek());
    if (legacy.length) void Promise.resolve(context.own.call(importLegacyDecisionDrafts, { entries: legacy })).catch(() => {});
    const resumeDraft = async (one: Rec<typeof decisionDrafts>, event: Event) => {
      try {
        if (one.target) {
          await stay.call(openItem, { item: one.target });
        } else {
          const background = one.background.length ? (await stay.text(decisionDrafts, one.key, "background")).text : "";
          await send({
            by: openNew,
            input: {
              by: createDecision.id,
              with: {
                ...(one.question ? { question: one.question } : {}),
                ...(one.options.length ? { options: one.options.map(words => ({ words })) } : {}),
                ...(background ? { background } : {}),
                ...(one.priority !== "none" ? { priority: one.priority } : {}),
                ...(one.closes ? { closes: one.closes } : {}),
              },
            },
          }, event);
        }
      } catch (error) {
        failure.value = why(error);
      }
    };
    const discardDraft = async (one: Rec<typeof decisionDrafts>, event: Event) => {
      try {
        await send({ by: discardDecisionDraft, input: { draft: one.key } }, event);
        toast(surface.ground, {
          key: `decision-draft:${one.key}`,
          text: ["已丢弃未保存的决策草稿。", "Discarded unsaved decision draft."],
          action: {
            label: ["撤销", "Undo"],
            onPress: async ({ event: undoEvent }) => {
              try {
                await send({ by: restoreDecisionDraft, input: { draft: one.key } }, undoEvent);
              } catch (error) {
                toast(surface.ground, { text: why(error), tone: "warn" });
              }
            },
          },
        });
      } catch (error) {
        failure.value = why(error);
      }
    };
    const create = async ({ event }: From) => {
      try { await send({ by: openNew, input: { by: createDecision.id } }, event); }
      catch (error) { failure.value = why(error); }
    };
    surface.life.on(screen.el, "keydown", event => {
      const at = event.target as HTMLElement | null;
      if (event.isComposing || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || at?.closest("input, textarea, [contenteditable='true']")) return;
      if (tab.peek() === "trash" && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        tab.value = "current";
      }
    });
    surface.life.effect(() => { screen.keep?.({ search: search.value, tab: tab.value === "trash" ? "current" : tab.value }); after.value = ""; });
    const result = surface.answer<Of<typeof listDecisions.output>>(listDecisions, () => {
      tick.value;
      return { search: search.value, archiveOnly: tab.value === "archive", trash: tab.value === "trash", ...after.value && { after: after.value } };
    });
    return () => {
      const page = result.value.value, rows = page?.decisions ?? [];
      const pendingDraft = [...draftRows.value]
        .filter(row => row.account === stay.me && row.workspace === stay.workspace.name && !row.discardedAt)
        .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0] ?? null;
      const error = result.error.value ? why(result.error.value) : failure.value;
      const draftBanner = pendingDraft && h(AlertBar, {
        key: `draft:${pendingDraft.key}`,
        text: fill(["“{title}”有尚未保存的内容。", "“{title}” has unsaved changes."], { title: pendingDraft.question ? asWritten(withoutMarks(pendingDraft.question)) : ["未命名决策", "Untitled decision"] }),
        exits: [
          { label: ["接着写", "Continue"], onPress: ({ event }: From) => { void resumeDraft(pendingDraft, event); } },
          { label: ["丢弃", "Discard"], onPress: ({ event }: From) => { void discardDraft(pendingDraft, event); } },
        ],
      });
      const errorBanner = error && h(AlertBar, { tone: "crit", text: error });
      const inTrash = tab.value === "trash";
      return h(Page, {
        title: inTrash ? trashTitle : tab.value === "current" ? title : tabs.find(one => one.id === tab.value)!.label,
        act: inTrash
          ? { label: ["回到决策", "Back to decisions"], icon: "arrow-left", tone: "quiet", onPress: () => { tab.value = "current"; } }
          : { label: ["新建决策", "New decision"], icon: "plus", tone: "main", onPress: create },
        find: { label: inTrash ? ["查找已删除的决策", "Find deleted decisions"] : ["查找决策", "Find decisions"], value: search },
        ...(!inTrash ? {
          views: { label: ["哪些决策", "Which decisions"], value: tab, options: tabs },
          more: () => [{ id: "decision.board", label: ["表格与分列", "Table and columns"], icon: "table", section: "open", onPress: () => stay.call(openBoard, { of: "decision" }) }, { id: "decision.trash", label: trashTitle, icon: "trash-2", onPress: () => { tab.value = "trash"; } }],
        } : {}),
        news: errorBanner || draftBanner || undefined,
        foot: (page?.more || after.value) && h(FootLine, {}, [
          page?.more && h(Button, { label: ["下一页", "Next page"], onPress: () => { after.value = page.more!; } }),
          !!after.value && h(Button, { label: ["回到第一页", "First page"], onPress: () => { after.value = ""; } }),
        ]),
      }, page && list({
        label: title, place: "decision.list", formatted: true, rows, id: row => row.key, name: row => row.question,
        group: row => row.due ? "due" : row.state,
        groups: stay.workspace.kind === "team" ? [...teamGroups, ...groups.slice(1), { id: "applied", name: pair(decisionStates.applied) }] : groups,
        after: row => {
          const count = commentCounts.value.get(row.key) ?? 0, said = row.outcome.length ? asWritten(row.outcome.join(language.value === "zh" ? "、" : ", ")) : row.reminder ? pair(reminders[row.reminder]) : null;
          return count ? [said && sentence(said, {}), h(Chip, { icon: "message-square", label: ["评论", "Comments"], count, words: "hidden" })] : said;
        },
        facts: [{ id: "when", name: ["日期", "Date"], width: 148, end: true, draw: row => {
          const day = row.state === "open" ? row.closes && localDay(row.closes) : row.again;
          return day ? dayWords(day, localDay(Date.now())) : null;
        } }],
        empty: h(EmptyState, { reason: search.value ? ["没有匹配的决策", "No matching decisions"] : tab.value === "current" ? ["写下问题和选项，以后还能查到当初为什么这样决定。", "Keep a question and its options so you can look up why you chose one."] : ["这里还没有决策", "No decisions here"] }),
        onOpen: async ({ key }, beside) => {
          try { await stay.call(openItem, { item: key, beside, among: amongOf(rows.map(one => one.key), key) }); }
          catch (error) { failure.value = why(error); }
        },
      }));
    };
  });
};
