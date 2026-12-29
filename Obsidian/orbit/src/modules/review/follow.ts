import { registerChanged, registeredFiles } from "../../contracts/document.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { checkReview, reviews, type ReviewCheckOutput } from "../../contracts/review.ts";
import { filesChanged, type AnyCollection, type Of, type Stay } from "../../kernel/index.ts";
import { state, type Life, type Live } from "../../ui/index.ts";

/** What has changed: these notes, or null for what can concern every note, such as a review, a name or a right. */
export type News = ReadonlySet<string> | null;
type Hear = (tell: (news: News) => void) => () => void;

/** Tells once for all that changed in one go. */
export function follow(stay: Stay, tell: (news: News) => void, also: readonly AnyCollection[] = []): () => void {
  let paths: Set<string> | null = new Set(), queued = false, ended = false;
  const hear = (changed: readonly string[] | null) => {
    if (ended || stay.signal.aborted) return;
    if (!changed) paths = null; else for (const path of changed) paths?.add(path);
    if (queued) return;
    queued = true;
    void Promise.resolve().then(() => {
      const news = paths;
      queued = false;
      paths = new Set();
      if (!ended && !stay.signal.aborted) tell(news);
    });
  };
  const all = () => { hear(null); }, stops = [...[reviews, registeredFiles, ...also].map(of => stay.live(of, {}, all)), stay.rights(all), stay.items(identityReads, all)];
  stay.on(filesChanged, ({ files, moved }) => { hear([...files.map(one => one.path), ...moved.flatMap(one => [one.from, one.to])]); });
  stay.on(registerChanged, all);
  stay.on(identityChanged, all);
  return () => { ended = true; for (const stop of stops) stop(); };
}

type Which = Of<typeof checkReview.input>;
/** Asks `review.check` now, and again when a review or this very note has changed. Without an answer, null. */
export function asked(stay: Stay, which: () => Which | null, show: (now: ReviewCheckOutput | null) => void, hear: Hear = tell => follow(stay, tell)): { again(): void; end(): void } {
  let turn = 0, path: string | null = null, ended = false;
  const again = async () => {
    const at = ++turn, input = which(), out = input && await stay.call(checkReview, input).then(done => done.out, () => null);
    if (at !== turn || ended || stay.signal.aborted) return;
    path = out?.path ?? null;
    show(out);
  };
  const stop = hear(news => { if (!news || !path || news.has(path)) void again(); });
  void again();
  return { again: () => { void again(); }, end() { ended = true; stop(); } };
}
export function checked(stay: Stay, life: Life, which: () => Which | null, hear?: Hear): Live<ReviewCheckOutput | null> {
  const now = state<ReviewCheckOutput | null>(null), asking = asked(stay, which, out => { now.value = out; }, hear);
  life.own(asking.end);
  return now;
}
