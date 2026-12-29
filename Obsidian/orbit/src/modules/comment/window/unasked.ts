import { whyNot } from "../../../contracts/agent.ts";
import { comments, threads, type CommentKey } from "../../../contracts/comment.ts";
import { sendings, type Ask, type Asker, type Unfinished } from "../../../contracts/mention.ts";
import type { Gesture, Name, Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, Native, asWritten, fill, h, sentence, state, type Child, type Life, type Live } from "../../../ui/index.ts";
import { reasonOf, words } from "./words.ts";

const nameIn = ({ words: text, names, to }: Ask): string => {
  const at = names.find(({ target }) => target.to === "agent" && target.person === to.person && target.agent === to.agent);
  return at ? text.slice(at.from, at.to).replace(/^\[?@\{?|\}$|\]\(.*$/g, "") : to.agent;
};

export interface Unasked { look(): void; under(comment: CommentKey): Child }

export function unaskedIn(stay: Stay, life: Life, asker: Live<Asker | null>, pressed: (event: unknown) => Gesture | undefined): Unasked {
  const left = state<readonly Unfinished[]>([]), trouble = state<{ readonly key: string; readonly why: Name } | null>(null);
  let turn = 0;
  const look = (): void => {
    const now = ++turn, from = asker.peek();
    if (!from) { left.value = []; return; }
    void from.unfinished().then(found => { if (now === turn && !life.ended) left.value = found; }, () => undefined);
  };
  life.effect(() => { void asker.value; look(); });
  const pending = state<ReadonlySet<string>>(new Set());
  if (!life.ended) life.own(stay.live(sendings, {}, rows => {
    pending.value = new Set(rows.flatMap(row => row.source?.startsWith("comment:") ? [row.source] : []));
    look();
  }));
  life.effect(() => {
    const sources = pending.value;
    if (!sources.size) return;
    let stopThreads: (() => void) | undefined;
    const stopComments = stay.live(comments, { where: row => sources.has(row.comment) }, rows => {
      stopThreads?.();
      const ids = new Set(rows.map(row => row.thread));
      stopThreads = ids.size ? stay.live(threads, { where: row => ids.has(row.thread) }, look) : undefined;
      look();
    });
    return () => { stopComments(); stopThreads?.(); };
  });
  const act = (key: string, work: (from: Asker) => Promise<unknown>) => async (): Promise<void> => {
    const from = asker.peek();
    if (!from) return;
    trouble.value = null;
    try { await work(from); } catch (error) { trouble.value = { key, why: reasonOf(error) }; }
    look();
  };
  return {
    look,
    under(comment) {
      const one = left.value.find(({ sending }) => sending.source === comment);
      if (!one) return null;
      const { sending: { key }, open, why } = one;
      const said = trouble.value?.key === key ? trouble.value.why : why && whyNot("stopped" in why ? why.stopped : why.why, why);
      if (!open.length) return h(ActionRow, { key: "unasked", label: words.request }, sentence(words.checking, {}, "side"));
      const agents = asWritten(open.map(nameIn).join(", "));
      return [h(ActionRow, { key: "unasked", label: words.request },
        said ? sentence(words.unaskedWhy, { agents, reason: [said.zh.replace(/。$/, ""), said.en.replace(/\.$/, "")] }, "side") : sentence(words.unasked, { agents }, "side"),
        h(Button, { label: words.askNow, onPress: ({ event }) => act(key, from => from.again(key, from.terms(), stay.signal, pressed(event)))() }),
        h(Button, { label: words.discard, onPress: act(key, from => from.discard(key)) })),
      h(Native, { key: open.map(({ request }) => request).join(" "), mount: (place: HTMLElement, own: Life) => {
        const end = asker.peek()?.line(open, place);
        if (end) own.own(end);
        own.frame(() => {
          const body = place.closest<HTMLElement>(".orbit-dialog[data-short] .orbit-dialog-inside") ?? place.closest<HTMLElement>(".orbit-dialog-body");
          const foot = place.closest(".orbit-thread")?.querySelector<HTMLElement>(".orbit-thread-foot");
          if (!body || !foot) return;
          const line = place.getBoundingClientRect(), edge = foot.getBoundingClientRect().top;
          if (line.bottom > edge && line.top < body.getBoundingClientRect().bottom) body.scrollTop += line.bottom - edge;
        });
      } })];
    },
  };
}
