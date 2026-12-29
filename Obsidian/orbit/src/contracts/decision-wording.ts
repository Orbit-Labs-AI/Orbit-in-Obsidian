import { digest } from "../kernel/index.ts";

export interface WordingOption {
  readonly id: string;
  readonly words: string;
}

export interface WordingCorrection {
  readonly from: string;
  readonly to: string;
  readonly question?: { readonly was: string; readonly now: string };
  readonly options?: readonly { readonly id: string; readonly was: string; readonly now: string }[];
}

export interface Wording {
  readonly question: string;
  readonly options: readonly WordingOption[];
  readonly same: readonly WordingCorrection[];
  readonly several?: boolean;
  readonly own?: boolean;
}

export const plain = (words: string): string => words.normalize("NFC").trim().replace(/\s+/gu, " ");
type NormalizedWording = { readonly question: string; readonly options: readonly (readonly [string, string])[] };
const normalizeWording = ({ question, options }: Pick<Wording, "question" | "options">): NormalizedWording => ({
  question: plain(question),
  options: options.map(({ id, words }) => [id, plain(words)] as const).sort(([a], [b]) => a < b ? -1 : 1),
});
const hashWording = (state: NormalizedWording, several?: boolean, own?: boolean): string =>
  digest(JSON.stringify([state.question, state.options, ...several ? ["several"] : [], ...own ? ["own"] : []]));
export const wordingOf = ({ question, options, several, own }: Omit<Wording, "same">): string =>
  hashWording(normalizeWording({ question, options }), several, own);

export function correctionBetween(before: Pick<Wording, "question" | "options">, after: Pick<Wording, "question" | "options">, from: string, to: string): WordingCorrection {
  const question = plain(before.question) !== plain(after.question) ? { was: before.question, now: after.question } : undefined;
  const prior = new Map(before.options.map(one => [one.id, one.words]));
  const options = after.options.flatMap(({ id, words }) => {
    const was = prior.get(id);
    return was !== undefined && plain(was) !== plain(words) ? [{ id, was, now: words }] : [];
  });
  return { from, to, ...question && { question }, ...options.length && { options } };
}

const addEdge = (map: Map<string, Set<string>>, from: string, to: string) => {
  if (from === to) return;
  let set = map.get(from);
  if (!set) map.set(from, set = new Set());
  set.add(to);
};
const reachable = (start: string, edges?: ReadonlyMap<string, ReadonlySet<string>>): string[] => {
  const seen = new Set([start]);
  if (edges) for (const value of seen) for (const next of edges.get(value) ?? []) seen.add(next);
  return [...seen];
};
const rootsOf = (start: string, back?: ReadonlyMap<string, ReadonlySet<string>>): string[] => {
  const seen = reachable(start, back);
  const roots = seen.filter(value => !(back?.get(value)?.size));
  return roots.length ? roots : seen;
};
const combineWordings = (questions: readonly string[], options: readonly (readonly [string, readonly string[]])[], cap: number): NormalizedWording[] => {
  let states: NormalizedWording[] = questions.slice(0, cap).map(question => ({ question, options: [] }));
  for (const [id, values] of options) {
    const next: NormalizedWording[] = [];
    for (const state of states) {
      for (const words of values) {
        next.push({ question: state.question, options: [...state.options, [id, words]] });
        if (next.length >= cap) break;
      }
      if (next.length >= cap) break;
    }
    states = next;
  }
  return states;
};

interface Component {
  readonly hashes: Set<string>;
  readonly edges: WordingCorrection[];
  readonly qBack: Map<string, Set<string>>;
  readonly oBack: Map<string, Map<string, Set<string>>>;
}

function buildComponents(same: readonly WordingCorrection[]): Component[] {
  const incident = new Map<string, number[]>();
  const link = (hash: string, index: number) => {
    let list = incident.get(hash);
    if (!list) incident.set(hash, list = []);
    list.push(index);
  };
  for (let i = 0; i < same.length; i++) {
    const { from, to } = same[i]!;
    link(from, i);
    link(to, i);
  }
  const visited = new Uint8Array(same.length), components: Component[] = [];
  for (let i = 0; i < same.length; i++) {
    if (visited[i]) continue;
    const hashes = new Set<string>(), edges: WordingCorrection[] = [];
    const qBack = new Map<string, Set<string>>(), oBack = new Map<string, Map<string, Set<string>>>();
    const queue = [i];
    visited[i] = 1;
    while (queue.length) {
      const edge = same[queue.pop()!]!;
      edges.push(edge);
      hashes.add(edge.from);
      hashes.add(edge.to);
      if (edge.question) addEdge(qBack, plain(edge.question.now), plain(edge.question.was));
      for (const opt of edge.options ?? []) {
        let map = oBack.get(opt.id);
        if (!map) oBack.set(opt.id, map = new Map());
        addEdge(map, plain(opt.now), plain(opt.was));
      }
      for (const hash of [edge.from, edge.to]) {
        for (const next of incident.get(hash) ?? []) if (!visited[next]) { visited[next] = 1; queue.push(next); }
      }
    }
    components.push({ hashes, edges, qBack, oBack });
  }
  return components;
}

function expandEquivalent(initial: NormalizedWording, row: Wording, components: readonly Component[], matched: ReadonlySet<number>, found: Set<string>): void {
  const qAdj = new Map<string, Set<string>>(), oAdj = new Map<string, Map<string, Set<string>>>();
  for (const i of matched) {
    for (const edge of components[i]!.edges) {
      if (edge.question) {
        const was = plain(edge.question.was), now = plain(edge.question.now);
        addEdge(qAdj, was, now);
        addEdge(qAdj, now, was);
      }
      for (const opt of edge.options ?? []) {
        let map = oAdj.get(opt.id);
        if (!map) oAdj.set(opt.id, map = new Map());
        const was = plain(opt.was), now = plain(opt.now);
        addEdge(map, was, now);
        addEdge(map, now, was);
      }
    }
  }
  const qVals = reachable(initial.question, qAdj);
  const oVals = initial.options.map(([id, words]) => [id, reachable(words, oAdj.get(id))] as const);
  let total = qVals.length;
  for (const [, values] of oVals) total *= values.length;
  if (total > 1 && total <= 512) {
    for (const combo of combineWordings(qVals, oVals, 512)) found.add(hashWording(combo, row.several, row.own));
  }
}

/** Every wording that means the same as the one that stands, by the corrections that people marked as such. */
export function sameWordings(row: Wording): ReadonlySet<string> {
  const initial = normalizeWording(row), current = hashWording(initial, row.several, row.own);
  const found = new Set([current]);
  if (!row.same.length) return found;
  const components = buildComponents(row.same);
  const rewind = (state: NormalizedWording, comp: Component) =>
    combineWordings(rootsOf(state.question, comp.qBack), state.options.map(([id, words]) => [id, rootsOf(words, comp.oBack.get(id))] as const), 64);
  const matched = new Set<number>(), known = new Map<string, NormalizedWording>([[current, initial]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (let i = 0; i < components.length; i++) {
      if (matched.has(i)) continue;
      const comp = components[i]!;
      let hits = false;
      for (const hash of found) if (comp.hashes.has(hash)) { hits = true; break; }
      const discovered: [string, NormalizedWording][] = [];
      for (const state of known.values()) {
        for (const cand of rewind(state, comp)) {
          const hash = hashWording(cand, row.several, row.own);
          if (comp.hashes.has(hash)) {
            hits = true;
            discovered.push([hash, cand]);
          }
        }
      }
      if (!hits) continue;
      matched.add(i);
      grew = true;
      for (const hash of comp.hashes) found.add(hash);
      for (const [hash, state] of discovered) if (!known.has(hash)) known.set(hash, state);
    }
  }
  if (matched.size) expandEquivalent(initial, row, components, matched, found);
  return found;
}

/** The outcome, as long as it answers the wording that stands. */
export const standing = <O extends { readonly wording: string; readonly options: readonly string[] }>(row: Wording & { readonly outcome: O | null }): O | null =>
  row.outcome && sameWordings(row).has(row.outcome.wording) && row.outcome.options.every(id => row.options.some(one => one.id === id)) ? row.outcome : null;
