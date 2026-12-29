import { isActive, reasons, requestsBy, requestsOn, states, type RequestSeen, type RequestsShown } from "../../contracts/agent.ts";
import { answers, dropAnswer, keptWhys, placeAnswer, viewAnswer, type Answering, type KeptAnswer, type TakeBack } from "../../contracts/answer.ts";
import type { BelowCode, CommentAct } from "../../contracts/comment.ts";
import type { FieldsService } from "../../contracts/editor.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, type Draw, type Gesture, type Key, type Name, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, Button, Disclosure, Native, StateMark, derived, fill, h, mount, sentence, state, type Child, type From, type Host, type Life, type Surface, type Words,
} from "../../ui/index.ts";

type Looked = Of<typeof viewAnswer.output>;
export interface Around { readonly host: Host; readonly fields: FieldsService }

const both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  is: ["AlphainO · {state}", "AlphainO · {state}"],
  about: ["AlphainO 的请求", "Request to AlphainO"],
  stop: ["停止", "Stop"],
  undo: ["撤销回答", "Undo the answer"],
  writing: ["正在核对回答是否已写入", "Checking whether the answer was saved"],
  undoing: ["正在核对回答是否已撤销", "Checking whether the answer was taken back"],
  undone: ["回答已撤销", "The answer was taken back"],
  dropped: ["回答已丢弃", "The answer was thrown away"],
  asks: ["等你决定", "Waits for your decision"],
  unreadOne: ["有 1 条更新的回复没有读到", "1 newer reply wasn’t read"],
  unread: ["有 {n} 条更新的回复没有读到", "{n} newer replies weren’t read"],
  partial: ["已停止，未完成的回答已写入", "Stopped; the unfinished answer was added"],
  drop: ["丢弃", "Throw it away"],
  part: ["已写出的部分", "What was written so far"],
  now: ["原处现在的文字", "What stands there now"],
  instead: ["用来替换的回答", "The answer that would replace it"],
  changed: ["提问之后这段原文已有修改，请先核对两段文字再替换", "The passage has changed since the question; compare both texts before you replace it"],
} as const satisfies Record<string, Words>;
const presses = {
  replace: ["替换原文", "Replace the passage"],
  review: ["核对后替换", "Review replacement"],
  reviewed: ["替换现在的文字", "Replace what stands there now"],
  below: [["插入段落下方", "Insert below the paragraph"], ["把未完成的回答插入段落下方", "Insert partial answer below the paragraph"]],
  end: [["加到笔记末尾", "Add at the end of the note"], ["把未完成的回答加到笔记末尾", "Add partial answer at the end of the note"]],
  reply: [["发送回复", "Post reply"], ["发送未完成的回复", "Post partial reply"]],
  comment: [["发表为评论", "Post as a comment"], ["把未完成的回答发表为评论", "Post partial answer as a comment"]],
} as const satisfies Record<string, Words | readonly [whole: Words, partial: Words]>;
const MARKS = { working: "running", publishing: "running", answered: "done", failed: "failed", stopped: "canceled" } as const;

/** The press that a kept answer offers. A passage that is no longer the one of the question is replaced only after the person has looked at just that text. */
export function pressOf({ how, whole, was, now, seen }: Pick<Looked, "how" | "whole" | "was" | "now" | "seen">, reviewed?: string): { readonly does: "place" | "review"; readonly seen: string; readonly label: Words } | null {
  if (!seen || !how) return null;
  if (how !== "instead") return { does: "place", seen, label: presses[how === "below" && !now ? "end" : how][whole ? 0 : 1] };
  if (now === was) return { does: "place", seen, label: presses.replace };
  return reviewed === seen ? { does: "place", seen, label: presses.reviewed } : { does: "review", seen, label: presses.review };
}
export const unreadSays = (replies: number): Words | null => replies === 0 ? null : replies === 1 ? words.unreadOne : fill(words.unread, { n: replies });
/** What the line at a request says: what became of the answer, and only without that how the run ended. */
export const lineOf = (is: RequestSeen["state"], answer: { readonly state: KeptAnswer["state"]; readonly why?: KeptAnswer["why"] } | undefined): { readonly mark: "waiting" | typeof MARKS[keyof typeof MARKS]; readonly says: Words } =>
  answer?.state === "writing" || answer?.state === "undoing" ? { mark: "waiting", says: words[answer.state] }
  : answer?.state === "kept" && answer.why === "asks" ? { mark: "waiting", says: words.asks }
  : answer?.state === "dropped" || answer?.state === "undone" ? { mark: "canceled", says: words[answer.state] }
  : { mark: MARKS[is], says: answer?.state === "placed" && is === "stopped" ? words.partial : both(states[is]) };

function requestsView({ fields }: Around, answering: Answering, { screen, stay, life, watch, live }: Surface<any, Stay>): () => Child {
  const { on, done, end } = screen.input as RequestsShown, port = requestsBy(stay, () => undefined);
  const found = watch<readonly RequestSeen[]>(show => requestsOn(stay, on, show), []);
  const ids = derived(() => found.value.map(({ request }) => request).join(" "));
  const became = live<KeptAnswer>(answers, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: KeptAnswer) => mine.has(row.request) }; });
  const kept = derived(() => became.value.filter(({ state }) => state === "kept"));
  const undos = state<ReadonlyMap<RequestKey, TakeBack>>(new Map()), looks = state<ReadonlyMap<RequestKey, Looked>>(new Map()), reviewed = new Map<RequestKey, string>();
  const trouble = state<{ readonly request: RequestKey; readonly says: Words } | null>(null);

  const el: HTMLElement = screen.el, keepFocus = (): void => {
    const { activeElement, body } = el.ownerDocument;
    if (activeElement && activeElement !== body) return;
    const next = el.querySelector<HTMLElement>("[aria-expanded]") ?? el;
    if (next === el) el.tabIndex = -1;
    next.focus();
  };
  const look = async (request: RequestKey): Promise<void> => {
    try {
      const { out } = await stay.call(viewAnswer, { request });
      looks.value = new Map(looks.peek()).set(request, out);
    } catch (error) { if (!(error instanceof Refusal)) throw error; }
  };
  const afterDrawing = (work: () => unknown): void => { void Promise.resolve().then(() => life.ended ? undefined : work()); };
  life.effect(() => {
    const stops = kept.value.map(({ request }) => answering.follow(request, whole => { if (whole === null) afterDrawing(() => look(request)); }));
    return () => { for (const stop of stops) stop(); };
  });
  life.effect(() => {
    if (done) for (const { request, state: is } of became.value) if (is === "placed" && !undos.peek().has(request)) {
      afterDrawing(async () => {
        const undo = await answering.undoing(request, stay);
        if (undo && !life.ended) undos.value = new Map(undos.peek()).set(request, undo);
      });
    }
  });
  const act = (request: RequestKey, work: (press: Gesture | undefined) => PromiseLike<unknown>) => async ({ event }: From): Promise<void> => {
    if ((event as UIEvent).detail > 1) return;
    trouble.value = null;
    try { await work(screen.pressed(event) as Gesture | undefined); } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      trouble.value = { request, says: [error.says.zh, error.says.en] };
      if (looks.peek().has(request)) await look(request);
    }
    if (!life.ended) life.frame(keepFocus);
  };
  const markdown = (key: string, text: string): Child => h(Native, { key, mount: (element: HTMLElement, own: Life) => { fields(own).show(element, { text, shape: "short" }); } });
  const growing = (request: RequestKey): Child => h(Native, { key: `growing ${request}`, mount: (element: HTMLElement, own: Life) => {
    const shown = fields(own).show(element, { text: "", shape: "short" });
    let latest = "", drawn = "", drawing = false;
    const draw = async (): Promise<void> => {
      if (drawing) return;
      drawing = true;
      try { while (drawn !== latest && !own.ended) await shown.update(drawn = latest); } finally { drawing = false; }
    };
    own.own(answering.follow(request, whole => { latest = whole ?? latest; void draw(); }));
  } });

  const keptPart = ({ request, text, whole, $: { revision } }: KeptAnswer): Child[] => {
    const seen = looks.value.get(request), press = seen && pressOf(seen, reviewed.get(request)), replaces = seen?.how === "instead", isOther = !!seen?.now && seen.now !== seen.was, body = markdown(`text ${revision}`, text);
    return [
      replaces && isOther && trouble.value?.request !== request && sentence(words.changed, {}, "side"),
      ...seen?.now && (replaces || isOther) ? [sentence(words.now, {}, "side"), markdown(`now ${seen.now}`, seen.now)] : [],
      replaces && sentence(words.instead, {}, "side"),
      whole || replaces ? body : h(Disclosure, { key: `part ${request}`, title: words.part, place: `agent.${request}` }, body),
      h(ActionRow, { key: `decide ${request}`, label: words.about },
        press && h(Button, { key: press.does, label: press.label, onPress: act(request, async by => {
          if (press.does === "place") return stay.call(placeAnswer, { request, seen: press.seen }, { press: by });
          reviewed.set(request, press.seen);
          return look(request);
        }) }),
        h(Button, { key: "drop", label: words.drop, onPress: act(request, () => stay.call(dropAnswer, { request }, { expect: revision })) })),
    ];
  };
  const one = (row: RequestSeen): Child[] => {
    const { request, state: is, why, unread } = row, answer = became.value.find(row => row.request === request), waits = answer?.state === "kept" && answer, now = waits && (looks.value.get(request) ?? waits);
    const missed = unreadSays(unread), { mark, says } = lineOf(is, answer), undo = answer?.state === "placed" && undos.value.get(request), said = trouble.value?.request === request && trouble.value.says;
    if (!done && !missed && is === "answered" && (answer?.state ?? "placed") === "placed") return [];
    const pending = answer?.state === "writing" || answer?.state === "undoing";
    const reason = !pending && (said || (now && now.says ? both(now.says) : now && now.why && now.why !== "broken" ? both(keptWhys[now.why]) : why && both(reasons[why])));
    return [
      h(ActionRow, { key: request, label: words.about },
        h(StateMark, { state: mark, label: fill(words.is, { state: says }) }),
        reason && sentence(["{reason}", "{reason}"], { reason }, "side"),
        missed && sentence(missed, {}, "side"),
        is === "working" && h(Button, { key: "stop", icon: "circle-stop", label: words.stop, onPress: act(request, () => port.stop(request)) }),
        undo && h(Button, { key: "undo", icon: "undo-2", label: words.undo, onPress: act(request, undo) }),
        end && h(Button, { key: "end", label: both(end.name), onPress: () => { end.run(); } })),
      isActive(is) && growing(request),
      ...waits ? keptPart(waits) : [],
    ];
  };
  return () => found.value.toSorted((a, b) => a.at < b.at ? -1 : 1).flatMap(one);
}

/** In a thread the answer has a name of its own, and Undo stands beside it. */
export const undoBeside = (answering: Pick<Answering, "undoing">): NonNullable<BelowCode["acts"]> => (stay, on, show) => {
  const here = new Set<Key>(on), undos = new Map<RequestKey, TakeBack>();
  let placed: readonly KeptAnswer[] = [], over = false;
  const tell = (): void => {
    if (!over) show(new Map(placed.flatMap(({ request, answer }) => {
      const run = undos.get(request);
      return run ? [[answer!, [{ id: "undo-answer", icon: "undo-2", name: { zh: words.undo[0], en: words.undo[1] }, run }]] as const] : [];
    })));
  };
  const stop = stay.live(answers, { where: ({ state: is, answer }) => is === "placed" && !!answer && here.has(answer) }, rows => {
    placed = rows;
    tell();
    for (const { request } of rows) if (!undos.has(request)) void Promise.resolve().then(async () => {
      const undo = over ? null : await answering.undoing(request, stay);
      if (undo) { undos.set(request, undo); tell(); }
    });
  });
  return () => { over = true; stop(); };
};

export const drawRequests = (answering: Answering, around: () => Around): Draw => (screen, stay) => {
  const at = around();
  mount(at.host, screen, stay, surface => requestsView(at, answering, surface));
};
