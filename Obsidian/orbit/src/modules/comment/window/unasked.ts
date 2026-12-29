import { whyNot } from "../../../contracts/agent.ts";
import type { CommentKey } from "../../../contracts/comment.ts";
import { sendings, type Ask, type Asker, type Outcome, type Stopped, type Unfinished } from "../../../contracts/mention.ts";
import type { Gesture, Stay } from "../../../kernel/index.ts";
import { ActionRow, Button, Native, asWritten, fill, h, sentence, state, type Child, type Life, type Live, type Words } from "../../../ui/index.ts";
import { reasonOf, words } from "./words.ts";

const nameIn = ({ words: text, names, to }: Ask): string => {
  const at = names.find(({ target }) => target.to === "agent" && target.person === to.person && target.agent === to.agent);
  return at ? text.slice(at.from, at.to).replace(/^\[?@\{?|\}$|\]\(.*$/g, "") : to.agent;
};

export interface Unasked { look(): void; under(comment: CommentKey): Child }

export function unaskedIn(stay: Stay, life: Life, asker: Live<Asker | null>, pressed: (event: unknown) => Gesture | undefined): Unasked {
  const left = state<readonly Unfinished[]>([]), trouble = state<{ readonly key: string; readonly says: Words } | null>(null);
  let turn = 0;
  const look = (): void => {
    const now = ++turn, from = asker.peek();
    if (!from) { left.value = []; return; }
    void from.unfinished().then(found => { if (now === turn && !life.ended) left.value = found; }, () => undefined);
  };
  life.effect(() => { void asker.value; look(); });
  if (!life.ended) life.own(stay.live(sendings, {}, look));
  const tell = (key: string, why: { readonly zh: string; readonly en: string } | null): void => { trouble.value = why && { key, says: [why.zh, why.en] }; look(); };
  const act = (key: string, work: (from: Asker) => Promise<Outcome | Stopped | null>) => async (): Promise<void> => {
    const from = asker.peek();
    if (!from) return;
    try {
      const out = await work(from), left = out && "open" in out ? out.open[0] : undefined;
      tell(key, left ? whyNot(left.why, left) : out && "stopped" in out && out.stopped !== "sent" ? whyNot(out.stopped, out) : null);
    } catch (error) { tell(key, reasonOf(error)); }
  };
  return {
    look,
    under(comment) {
      const one = left.value.find(({ sending }) => sending.source === comment);
      if (!one) return null;
      const { sending: { key }, open } = one, said = trouble.value?.key === key ? trouble.value.says : null;
      if (!open.length) return h(ActionRow, { key: "unasked", label: words.request }, sentence(words.checking, {}, "side"));
      const agents = asWritten(open.map(nameIn).join(", "));
      return [h(ActionRow, { key: "unasked", label: words.request },
        said ? sentence(words.unaskedWhy, { agents, reason: said }, "side") : sentence(words.unasked, { agents }, "side"),
        h(Button, { label: words.askNow, onPress: ({ event }) => act(key, from => from.again(key, from.terms(), stay.signal, pressed(event)))() }),
        h(Button, { label: words.discard, onPress: act(key, from => from.discard(key)) })),
      h(Native, { key: open.map(({ request }) => request).join(" "), mount: (place: HTMLElement, own: Life) => { const end = asker.peek()?.line(open, place); if (end) own.own(end); } })];
    },
  };
}
