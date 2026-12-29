import { commentModule, listThreads, threadStates, type ThreadFilter } from "../../../contracts/comment.ts";
import type { Json, Name, Stay } from "../../../kernel/index.ts";
import {
  asWritten, derived, EmptyState, fill, FilterChip, h, Picker, popover, PropertyList, Segmented, state, together,
  type Child, type EmptyExit, type Life, type Live, type PickerOption, type State, type Words,
} from "../../../ui/index.ts";

const { labels } = commentModule, both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  filter: ["筛选", "Filter"], where: ["范围", "In"], show: ["状态", "State"], who: ["参与者", "Who took part"], passage: ["原文", "Passage"],
  note: both(labels["this-note"]), everywhere: both(labels.everywhere), anyone: ["不限", "Anyone"], me: both(labels.mine), agents: both(labels["with-agents"]), member: ["成员", "Member"], somebody: ["{name}参与的", "With {name}"], lost: both(labels.lost),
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

export interface FilterNeed {
  readonly stay: Stay;
  readonly life: Life;
  /** What was chosen here before. */
  readonly look: unknown;
  keep(look: Json): void;
  /** The note that is shown. */
  on(): readonly string[] | null;
  /** Nothing was found. */
  readonly empty: Live<boolean>;
  report(error: unknown): void;
  /** Who has written in the threads; a person who works alone is not asked for anybody. */
  people(): readonly PickerOption[];
}

/** What a person has chosen in this place. It stays with the place, and Back brings it again. */
export function filterOf({ stay, life, look, keep, on, empty, report, people }: FilterNeed): Filter {
  const was = typeof look === "object" && look !== null ? look as Readonly<Record<string, unknown>> : {};
  const where = state<Where>(was["where"] === "everywhere" ? "everywhere" : "note"), show = state<Show>(isOneOf(threadStates, was["show"]) ? was["show"] : "open");
  const who = state<Who>(isOneOf(whoWords, was["who"]) ? was["who"] : "anyone"), lost = state(was["lost"] === true), typed = state(typeof was["typed"] === "string" ? was["typed"] : "");
  const team = stay.workspace.kind === "team", person = state(team && typeof was["person"] === "string" ? was["person"] : "");
  const asked = derived((): ThreadFilter => {
    const letters = typed.value.trim();
    return { state: show.value, ...who.value !== "anyone" && { with: who.value }, ...person.value && { person: person.value }, ...lost.value && { lost: true }, ...letters && { words: letters.slice(0, 200) } };
  });
  const chosen = derived(() => ({ where: where.value, show: show.value, who: who.value, lost: lost.value, typed: typed.value, person: person.value }));
  let first = true;
  life.effect(() => { const now = chosen.value; if (!first) keep(now); first = false; });

  const somebody = (): Words => fill(words.somebody, { name: people().find(({ id }) => id === person.value)?.label ?? asWritten(stay.nameOf(person.value)) });
  const without = (condition: Words) => (n: number): Words => fill(words.without, { condition, n });
  const conditions = derived((): readonly Condition[] => {
    const all = asked.value, { with: _, ...anyone } = all, { lost: __, ...wherever } = all, { person: ___, ...everybody } = all;
    return [
      ...show.value !== "all" ? [{ id: "show", says: both(threadStates[show.value]), lift: () => { show.value = "all"; }, lifted: { ...all, state: "all" as const }, hides: show.value === "open" ? (n: number) => fill(words.also, { n }) : without(both(threadStates[show.value])) }] : [],
      ...where.value === "note" ? [{ id: "where", says: words.note, lift: () => { where.value = "everywhere"; }, lifted: { ...all, everywhere: true as const }, hides: (n: number) => fill(words.more, { n }) }] : [],
      ...who.value !== "anyone" ? [{ id: "who", says: whoWords[who.value], lift: () => { who.value = "anyone"; }, lifted: anyone, hides: without(whoWords[who.value]) }] : [],
      ...person.value ? [{ id: "person", says: somebody(), lift: () => { person.value = ""; }, lifted: everybody, hides: without(somebody()) }] : [],
      ...lost.value ? [{ id: "lost", says: words.lost, lift: () => { lost.value = false; }, lifted: wherever, hides: without(words.lost) }] : [],
    ];
  });
  const clear = () => together(() => { show.value = "open"; who.value = "anyone"; person.value = ""; lost.value = false; typed.value = ""; });
  const active = derived(() => show.value !== "open" || who.value !== "anyone" || person.value !== "" || lost.value || typed.value.trim() !== "");

  const hiding = state<ReadonlyMap<string, number>>(new Map());
  life.effect(() => {
    hiding.value = new Map();
    if (!empty.value || !active.value && where.value === "note") return;
    const note = where.value === "note" ? on() : null;
    const stops = conditions.value.map(({ id, lifted: { everywhere, ...filter } }) =>
      stay.answer(listThreads, { ...filter, ...note && !everywhere && { on: note }, most: 1 }, ({ all }) => { hiding.value = new Map([...hiding.peek(), [id, all]]); }, report));
    return () => { for (const stop of stops) stop(); };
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
        ...team ? [{ id: "member", name: words.member, draw: h(Picker, { label: words.member, options: people, value: person, kind: "people", place: "cell", placeholder: words.anyone, clearable: true, searchable: true }) }] : [],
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
