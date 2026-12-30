import { identityReads, type IdentityReads } from "../../../contracts/identity.ts";
import { localSearch, status as modelStatus } from "../../../contracts/model.ts";
import { find, itemSources, limits, openSearch, savedSearches, searchMoved, searchStatus, type Answer, type Question } from "../../../contracts/search.ts";
import { Refusal, type AnyCollection, type Context, type Draw, type Key, type Of } from "../../../kernel/index.ts";
import { recordProofOf } from "../../../shared/record-credit.ts";
import { freeWords } from "../../../shared/search/conditions.ts";
import { derived, EmptyState, FailedState, h, LoadingState, mount, Page, pair, screens, state, toast, together, type From, type Words } from "../../../ui/index.ts";
import { filters } from "./chips.ts";
import { history } from "./empty.ts";
import { hasTerms, keys, start, title } from "./field.ts";
import { findRows, finds, tablesOf, open, type Kind, type Row } from "./finds.ts";
import { exitLabel, foot, nothing, type Meaning, type Status } from "./foot.ts";

const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["搜索遇到问题，请重试。", "Search failed. Try again."];

export const page = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const { ground, life } = surface, { el } = screen;
    surface.title(title);
    el.classList.add("orbit-search");
    life.own(() => el.classList.remove("orbit-search"));
    const initial = start(screen.input, screen.look);
    const words = state(initial.ask.words), selected = state(initial.ask), composing = state(false);
    const ask = derived(() => ({ ...selected.value, words: words.value }));
    const kinds = state<Readonly<Record<string, Kind>>>({});
    life.own(stay.items(itemSources, items => {
      kinds.value = Object.fromEntries(items.map(({ data }) => [data.kind, { name: pair(data.name), icon: data.icon }]));
    }));
    const tables = state<readonly AnyCollection[]>([]), identity = state<IdentityReads | undefined>(undefined);
    life.own(stay.items(itemSources, items => {
      void tablesOf(items).then(found => { if (!life.ended) tables.value = found; });
    }));
    life.own(stay.items(identityReads, ([item]) => { identity.value = item?.code; }));
    const proofOf = (item: Key) => {
      const of = tables.value.find(table => stay.get(table, item));
      return of ? recordProofOf(stay, of, item, { workspace: stay.workspace.kind, identity: identity.value }) : null;
    };
    const names = derived(() => Object.fromEntries(Object.entries(kinds.value).map(([id, { name }]) => [id, name])));
    const meaning = state<Meaning | null | undefined>(undefined);
    const status = derived<Status>(() => ({ form: ground.host.hands.value.form, platform: ground.host.platform, meaning: meaning.value }));
    const needsModel = derived(() => ground.host.hands.value.form === "computer" && meaning.value === null
      && !!freeWords(ask.value.words, ask.value.matchCase ?? false));
    const { value: model, error: unavailable } = surface.answer<Of<typeof modelStatus.output>>(modelStatus, () => needsModel.value ? { work: "vectors" } : null);
    const setup = { label: pair(localSearch.name), onPress: () => context.use(screens).open(localSearch, {}) };
    const readStatus = () => {
      void stay.call(searchStatus, {}).then(({ out }) => { if (!life.ended) meaning.value = out.meaning; }, () => { if (!life.ended) meaning.value = undefined; });
    };
    const answer = state<Answer | null>(null), problem = state<Words | null>(null), refresh = state(0);
    const rows = derived(() => findRows(answer.value?.found ?? []));
    const pages = state<readonly string[]>([]);
    let active = false, previous: Question | undefined, top = initial.top;
    const body = () => el.querySelector<HTMLElement>(".orbit-page-body");
    const save = () => { if (previous) screen.keep?.({ ask: previous, top }); };
    life.on(el, "scroll", event => {
      const scroller = body();
      if (scroller && event.target === scroller) { top = scroller.scrollTop; save(); }
    }, { capture: true });
    life.on(el, "compositionstart", () => { composing.value = true; }, { capture: true });
    life.on(el, "compositionend", () => { composing.value = false; });
    const again = () => { refresh.value++; };
    stay.on(searchMoved, notes => { if (!active || notes.all === 0 && answer.peek()?.found.length) again(); readStatus(); });
    readStatus();
    const apply = (next: Question) => together(() => { selected.value = next; words.value = next.words; });
    const alert = (error: unknown) => {
      if (!life.ended) toast(ground, { key: "search.open", text: why(error) });
    };
    const kept = history(surface, apply, alert, id => context.deleted(savedSearches, id)?.$.revision);
    const go = (row: Row, beside: boolean, from?: From) => kept.opened(ask.peek(), open(stay, row, beside), from);
    const exit = () => { void stay.call(openSearch, { with: "obsidian", words: words.peek() }).then(undefined, alert); };
    keys(screen, life, beside => { const row = rows.peek()[0]; if (row) go(row, beside); });
    life.effect(() => {
      if (composing.value) return;
      const current = ask.value;
      if (previous) top = 0;
      previous = current;
      pages.value = [];
      save();
    });
    life.effect(() => {
      if (composing.value) return;
      const current = ask.value, after = pages.value.at(-1);
      void refresh.value;
      answer.value = null;
      problem.value = null;
      active = false;
      if (!hasTerms(current)) return;
      const call = stay.call(find, { ...current, limit: limits.found, ...(after && { after }) });
      active = true;
      let live = true;
      const failed = (error: unknown) => {
        if (!live) return;
        active = false;
        answer.value = null;
        problem.value = why(error);
      };
      const done = call.then(({ out }) => {
        if (!live) return;
        active = false;
        answer.value = out;
        if (top > 0) life.frame(() => { const at = body(); if (live && at) at.scrollTop = top; });
      }, failed);
      void (async () => {
        for await (const step of call) {
          if (!live || !active) break;
          answer.value = step;
        }
        await done;
      })().catch(failed);
      return () => { live = false; active = false; call.cancel(); };
    });

    return () => {
      const result = answer.value, failed = problem.value, current = ask.value;
      const next = () => { if (result?.next) { top = 0; pages.value = [...pages.peek(), result.next]; } };
      const back = pages.value.length ? () => { top = 0; pages.value = pages.peek().slice(0, -1); } : undefined;
      const off = result?.left.some(one => one.why === "off" && !one.what) && !result.found.length;
      const idle = !hasTerms(current);
      const loading = !failed && !off && !idle && !result?.complete;
      const exits = [{ label: exitLabel, onPress: exit }];
      const { tool, counts } = filters(current, names.value, apply);
      const blocked = model.value?.blocked?.why;
      const offer = !unavailable.value && (blocked === "local-download" || blocked === "local-off");
      return h(Page, {
        title, tools: [tool], counts: counts.length ? counts : undefined,
        find: { label: title, value: words, stays: true },
        more: () => [...kept.lines(ask.peek()), { id: "search.obsidian", icon: "arrow-up-right", label: exitLabel, section: "other", onPress: exit }],
        foot: !off && (idle || result) && foot(result, next, back, status.value, offer ? setup : undefined),
      },
      failed || off ? h(FailedState, {
        cause: failed ?? ["目前无法搜索。", "Search is unavailable."], exits,
        retry: { label: ["重试", "Try again"], onPress: again },
      }) : idle ? kept.empty(names.value) : [
        loading && h(LoadingState, { kind: "line", label: ["正在搜索…", "Searching…"], delay: 0 }),
        result && (result.found.length ? finds(rows.value, go, kinds.value, proofOf) : h(EmptyState, { kind: "filtered", reason: nothing(result) })),
      ]);
    };
  });
};
