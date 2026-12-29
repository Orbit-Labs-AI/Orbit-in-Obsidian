import { createDecision, decisionStates, listDecisions, turned } from "../../contracts/decision.ts";
import { amongOf, openItem, openNew, parts as detailParts, sends } from "../../contracts/detail.ts";
import { one, Refusal, shape, text, type Draw, type Key, type Name, type Of, type Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { reminders } from "./waiting.ts";
import { AlertBar, asWritten, Button, Chip, EmptyState, FootLine, dayWords, h, list, mount, Page, pair, sentence, state, type From, type Words } from "../../ui/index.ts";

export const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["无法保存或读取决策，请重试。", "Could not save or read the decision. Try again."];
const title: Words = ["决策", "Decisions"];
const tabs = [
  { id: "current", label: ["当前", "Current"] }, { id: "archive", label: ["归档", "Archive"] }, { id: "trash", label: ["回收站", "Trash"] },
] as const;
const look = shape({ search: text(200), tab: one("current", "archive", "trash") });
const teamGroups = [
  { id: "draft", name: pair(decisionStates.draft) }, { id: "open", name: ["投票中", "Voting"] },
  ...(["counting", "tie", "unanswered", "incomplete"] as const).map(id => ({ id, name: pair(decisionStates[id]) })),
] as const;
const groups = [
  { id: "open", name: pair(decisionStates.open) }, { id: "due", name: ["该再看一次", "Look again"] },
  { id: "decided", name: pair(decisionStates.decided) }, { id: "replaced", name: pair(decisionStates.replaced) },
] as const;

export const listView: Draw = (screen, stay) => {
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
    const kept = surface.keeps(look, { search: "", tab: "current" });
    const search = state(kept.peek().search), tab = state(kept.peek().tab), after = state(""), failure = state<Words | null>(null);
    const send = sends(stay, screen.pressed), language = surface.ground.host.language;
    const create = async ({ event }: From) => {
      try { await send({ by: openNew, input: { by: createDecision.id } }, event); }
      catch (error) { failure.value = why(error); }
    };
    surface.life.effect(() => { kept.value = { search: search.value, tab: tab.value }; after.value = ""; });
    const result = surface.answer<Of<typeof listDecisions.output>>(listDecisions, () => {
      tick.value;
      return { search: search.value, archiveOnly: tab.value === "archive", trash: tab.value === "trash", ...after.value && { after: after.value } };
    });
    return () => {
      const page = result.value.value, rows = page?.decisions ?? [];
      const error = result.error.value ? why(result.error.value) : failure.value;
      const scope = tabs.find(one => one.id === tab.value)!.label;
      const filter = (at: 0 | 1) => [tab.value !== "current" && scope[at], search.value].filter(Boolean).join(" · ");
      const clear = () => { search.value = ""; tab.value = "current"; };
      return h(Page, {
        title, act: { label: ["新建决策", "New decision"], icon: "plus", tone: "main", onPress: create },
        find: { label: ["查找决策", "Find decisions"], value: search },
        more: tabs.map(({ id, label }) => ({ id: `decision.${id}`, label, icon: tab.value === id ? "check" : undefined, onPress: () => { tab.value = id; } })),
        ...filter(0) && { narrowed: { text: [filter(0), filter(1)], clear: { label: ["全部清除", "Clear all"], onPress: clear } } },
        news: error && h(AlertBar, { tone: "crit", text: error }),
        foot: (page?.more || after.value) && h(FootLine, {}, [
          page?.more && h(Button, { label: ["下一页", "Next page"], onPress: () => { after.value = page.more!; } }),
          !!after.value && h(Button, { label: ["回到第一页", "First page"], onPress: () => { after.value = ""; } }),
        ]),
      }, page && list({
        label: title, place: "decision.list", rows, id: row => row.key, name: row => row.question,
        group: row => row.due ? "due" : row.state,
        groups: stay.workspace.kind === "team" ? [...teamGroups, ...groups.slice(1), { id: "applied", name: pair(decisionStates.applied) }] : groups,
        after: row => {
          const summary = row.outcome.length ? asWritten(row.outcome.join(language.value === "zh" ? "、" : ", ")) : row.reminder ? pair(reminders[row.reminder]) : null;
          const count = commentCounts.value.get(row.key) ?? 0;
          const comments = count > 0 ? h(Chip, { icon: "message-square", label: ["评论", "Comments"], count, words: "hidden" }) : null;
          if (!summary) return comments;
          if (!comments) return summary;
          return [sentence(summary, {}), comments];
        },
        facts: [{ id: "when", name: ["日期", "Date"], width: 148, end: true, draw: row => {
          const day = row.state === "open" ? row.closes && localDay(row.closes) : row.again;
          return day ? dayWords(day, localDay(Date.now())) : null;
        } }],
        empty: h(EmptyState, { reason: search.value ? ["没有匹配的决策", "No matching decisions"] : tab.value === "current" ? ["写下问题和选项，以后还能查到当初为什么这样决定。", "Keep a question and its options so you can look up why you chose one."] : ["这里还没有决策", "No decisions here"] }),
        onOpen: async ({ key }) => {
          try { await stay.call(openItem, { item: key, among: amongOf(rows.map(one => one.key), key) }); }
          catch (error) { failure.value = why(error); }
        },
      }));
    };
  });
};
