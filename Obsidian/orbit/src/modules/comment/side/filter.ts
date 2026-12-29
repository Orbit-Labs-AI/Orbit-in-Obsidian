import { commentModule, listThreads, threadStates, type ThreadFilter } from "../../../contracts/comment.ts";
import type { Json, Name, Stay } from "../../../kernel/index.ts";
import {
  derived, EmptyState, fill, FilterChip, h, popover, PropertyList, Segmented, state, together,
  type Child, type EmptyExit, type Life, type Live, type State, type Words,
} from "../../../ui/index.ts";

const { labels } = commentModule, both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  filter: ["筛选", "Filter"], where: ["范围", "In"], show: ["状态", "State"], who: ["参与者", "Who took part"], passage: ["原文", "Passage"],
  note: both(labels["this-note"]), everywhere: both(labels.everywhere), anyone: ["不限", "Anyone"], me: both(labels.mine), agents: both(labels["with-agents"]), lost: both(labels.lost),
  noFit: both(labels["no-fit"]), clear: both(labels.clear),
  also: ["也看已解决的：{n} 段", "Resolved ones too: {n}"], more: ["在全部笔记和条目里：{n} 段", "In all notes and items: {n}"], without: ["不限“{condition}”：{n} 段", "Without “{condition}”: {n}"],
} as const satisfies Record<string, Words>;

type Where = "note" | "everywhere";
type Show = keyof typeof threadStates;
type Who = "anyone" | "me" | "agents";
const whoWords = { anyone: words.anyone, me: words.me, agents: words.agents } as const;

/** Something that leaves threads out, and what happens when it no longer does. */
interface Condition { readonly id: string; readonly says: Words; lift(): void; readonly lifted: ThreadFilter & { readonly everywhere?: true }; hides(n: number): Words }

export interface Filter {
  readonly where: State<Where>;
  readonly show: State<Show>;
  readonly typed: State<string>;
  /** As `comment.list` takes it; which note is added by whoever asks. */
  readonly asked: Live<ThreadFilter>;
  /** Whether a person has chosen anything here. */
  readonly on: Live<boolean>;
  clear(): void;
  /** What is in effect, each to be taken off by one press. */
  chips(): readonly Child[];
  readonly open: ReturnType<typeof popover>;
  /** Nothing fits: which of the conditions hides something, and how much. */
  nothing(): Child;
}

const isOneOf = <T extends string>(all: Readonly<Record<T, unknown>>, value: unknown): value is T => typeof value === "string" && Object.hasOwn(all, value);

/** What a person has chosen in this place. It stays with the place, and Back brings it again. */
export function filterOf(stay: Stay, life: Life, look: unknown, keep: (look: Json) => void, on: () => readonly string[] | null, empty: Live<boolean>): Filter {
  const was = typeof look === "object" && look !== null ? look as Readonly<Record<string, unknown>> : {};
  const where = state<Where>(was["where"] === "everywhere" ? "everywhere" : "note"), show = state<Show>(isOneOf(threadStates, was["show"]) ? was["show"] : "open");
  const who = state<Who>(isOneOf(whoWords, was["who"]) ? was["who"] : "anyone"), lost = state(was["lost"] === true), typed = state(typeof was["typed"] === "string" ? was["typed"] : "");
  const asked = derived((): ThreadFilter => {
    const letters = typed.value.trim();
    return { state: show.value, ...who.value !== "anyone" && { with: who.value }, ...lost.value && { lost: true }, ...letters && { words: letters.slice(0, 200) } };
  });
  const chosen = derived(() => ({ where: where.value, show: show.value, who: who.value, lost: lost.value, typed: typed.value }));
  let first = true;
  life.effect(() => { const now = chosen.value; if (!first) keep(now); first = false; });

  const without = (condition: Words) => (n: number): Words => fill(words.without, { condition, n });
  const conditions = derived((): readonly Condition[] => {
    const all = asked.value, { with: _, ...anyone } = all, { lost: __, ...wherever } = all;
    return [
      ...show.value !== "all" ? [{ id: "show", says: both(threadStates[show.value]), lift: () => { show.value = "all"; }, lifted: { ...all, state: "all" as const }, hides: show.value === "open" ? (n: number) => fill(words.also, { n }) : without(both(threadStates[show.value])) }] : [],
      ...where.value === "note" ? [{ id: "where", says: words.note, lift: () => { where.value = "everywhere"; }, lifted: { ...all, everywhere: true as const }, hides: (n: number) => fill(words.more, { n }) }] : [],
      ...who.value !== "anyone" ? [{ id: "who", says: whoWords[who.value], lift: () => { who.value = "anyone"; }, lifted: anyone, hides: without(whoWords[who.value]) }] : [],
      ...lost.value ? [{ id: "lost", says: words.lost, lift: () => { lost.value = false; }, lifted: wherever, hides: without(words.lost) }] : [],
    ];
  });
  const clear = () => together(() => { show.value = "open"; who.value = "anyone"; lost.value = false; typed.value = ""; });
  const active = derived(() => show.value !== "open" || who.value !== "anyone" || lost.value || typed.value.trim() !== "");

  const hiding = state<ReadonlyMap<string, number>>(new Map());
  life.effect(() => {
    hiding.value = new Map();
    if (!empty.value || !active.value && where.value === "note") return;
    const mine = conditions.value, note = on();
    let over = false;
    void Promise.all(mine.map(async ({ id, lifted: { everywhere, ...filter } }) => {
      const only = where.peek() === "note" && !everywhere ? note : null;
      const { out } = await stay.call(listThreads, { ...filter, ...only && { on: only }, most: 1 });
      return [id, out.all] as const;
    })).then(all => { if (!over) hiding.value = new Map(all.filter(([, n]) => n > 0)); }, () => {});
    return () => { over = true; };
  });

  return {
    where, show, typed, asked, on: active, clear,
    chips: () => [
      where.value === "everywhere" && h(FilterChip, { key: "where", label: words.everywhere, onRemove: () => { where.value = "note"; } }),
      ...conditions.value.flatMap(({ id, says, lift }) => id === "where" || id === "show" && show.value === "open" ? []
        : [h(FilterChip, { key: id, label: says, onRemove: () => { if (id === "show") show.value = "open"; else lift(); } })]),
    ].filter(Boolean) as readonly Child[],
    open: popover({
      title: words.filter,
      draw: () => h(PropertyList, { label: words.filter, properties: [
        { id: "where", name: words.where, draw: h(Segmented, { label: words.where, value: where as State<string>, options: [{ id: "note", label: words.note }, { id: "everywhere", label: words.everywhere }] }) },
        { id: "show", name: words.show, draw: h(Segmented, { label: words.show, value: show as State<string>, options: Object.entries(threadStates).map(([id, name]) => ({ id, label: both(name) })) }) },
        { id: "who", name: words.who, draw: h(Segmented, { label: words.who, value: who as State<string>, options: Object.entries(whoWords).map(([id, label]) => ({ id, label })) }) },
        { id: "passage", name: words.passage, draw: h(FilterChip, { label: words.lost, on: lost }) },
      ] }),
    }),
    nothing() {
      const found = hiding.value, exits: EmptyExit[] = conditions.value.flatMap(({ id, lift, hides }) => { const n = found.get(id); return n ? [{ label: hides(n), onPress: lift }] : []; });
      return h(EmptyState, { key: "no-fit", kind: "filtered", reason: words.noFit, primary: { label: words.clear, onPress: clear }, exits });
    },
  };
}
export const wordsOfFilter = words.filter;
