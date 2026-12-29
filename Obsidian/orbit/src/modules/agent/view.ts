import { isActive, reasons, requests, requestsBy, requestsOn, states, type RequestSeen, type RequestsShown } from "../../contracts/agent.ts";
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
  undone: ["回答已撤销", "The answer was taken back"],
  asks: ["等你决定", "Waits for you"],
  replace: ["替换原文", "Replace the passage"],
  place: ["写入回答", "Put it in its place"],
  drop: ["丢弃", "Throw it away"],
  part: ["已写出的部分", "What was written so far"],
  now: ["原处现在的文字", "What stands there now"],
} as const satisfies Record<string, Words>;
const MARKS = { working: "running", publishing: "running", answered: "done", failed: "failed", stopped: "canceled" } as const;

function requestsView({ fields }: Around, answering: Answering, { screen, stay, life, watch, live }: Surface<any, Stay>): () => Child {
  const { on, done, end } = screen.input as RequestsShown, port = requestsBy(stay, () => undefined);
  const found = watch<readonly RequestSeen[]>(show => requestsOn(stay, on, show), []);
  const ids = derived(() => found.value.map(({ request }) => request).join(" "));
  const kept = live<KeptAnswer>(answers, () => { const mine = new Set(ids.value.split(" ")); return { where: (row: KeptAnswer) => row.state === "kept" && mine.has(row.request) }; });
  const undos = state<ReadonlyMap<RequestKey, TakeBack | "undone">>(new Map()), looks = state<ReadonlyMap<RequestKey, Looked>>(new Map());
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
    if (done) for (const { request, state: is } of found.value) if (is === "answered" && !undos.peek().has(request)) {
      afterDrawing(async () => {
        const undo = await answering.undoing(request, stay);
        if (undo && !life.ended) undos.value = new Map(undos.peek()).set(request, undo);
      });
    }
  });
  const act = (request: RequestKey, work: (press: Gesture | undefined) => PromiseLike<unknown>) => async ({ event }: From): Promise<void> => {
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

  const keptPart = ({ request, text, whole, why, $: { revision } }: KeptAnswer): Child[] => {
    const seen = looks.value.get(request), asks = why === "asks", body = markdown(`text ${revision}`, text);
    return [
      whole ? body : h(Disclosure, { key: `part ${request}`, title: words.part, place: `agent.${request}` }, body),
      seen && seen.now !== null && seen.now !== seen.was && h(Disclosure, { key: `now ${request}`, title: words.now, place: `agent.now.${request}` }, markdown(`now ${seen.seen}`, seen.now)),
      h(ActionRow, { key: `decide ${request}`, label: words.about },
        seen?.seen && h(Button, { key: "place", label: asks ? words.replace : words.place, onPress: act(request, press => stay.call(placeAnswer, { request, seen: seen.seen! }, { press })) }),
        h(Button, { key: "drop", label: words.drop, onPress: act(request, () => stay.call(dropAnswer, { request }, { expect: revision })) })),
    ];
  };
  const one = ({ request, state: is, why }: RequestSeen): Child[] => {
    const waits = kept.value.find(row => row.request === request), undo = undos.value.get(request), said = trouble.value?.request === request && trouble.value.says;
    const asks = waits?.why === "asks", isDone = is === "answered" && !waits;
    if (isDone && !done) return [];
    const label = fill(words.is, { state: asks ? words.asks : isDone && undo === "undone" ? words.undone : both(states[is]) });
    const reason = said || (waits?.says ? both(waits.says) : waits?.why && waits.why !== "broken" ? both(keptWhys[waits.why]) : why && both(reasons[why]));
    return [
      h(ActionRow, { key: request, label: words.about },
        h(StateMark, { state: asks ? "waiting" : MARKS[is], label }),
        reason && sentence(["{reason}", "{reason}"], { reason }, "side"),
        is === "working" && h(Button, { key: "stop", icon: "circle-stop", label: words.stop, onPress: act(request, () => port.stop(request)) }),
        isDone && typeof undo === "function" && h(Button, { key: "undo", icon: "undo-2", label: words.undo, onPress: act(request, async press => {
          await undo(press);
          undos.value = new Map(undos.peek()).set(request, "undone");
        }) }),
        end && h(Button, { key: "end", label: both(end.name), onPress: () => { end.run(); } })),
      isActive(is) && growing(request),
      ...waits ? keptPart(waits) : [],
    ];
  };
  return () => found.value.toSorted((a, b) => a.at < b.at ? -1 : 1).flatMap(one);
}

/** In a thread the answer has a name of its own, and Undo stands beside it. */
export const undoBeside = (answering: Answering): NonNullable<BelowCode["acts"]> => (stay, show) => {
  const acts = new Map<Key, readonly CommentAct[]>(), tell = (): void => { if (!over) show(new Map(acts)); };
  let over = false;
  const stop = stay.live(requests, { where: row => row.state === "answered" }, rows => {
    for (const { request, answer } of rows) if (answer && !acts.has(answer)) void Promise.resolve().then(async () => {
      const undo = await answering.undoing(request, stay);
      if (!undo) return;
      acts.set(answer, [{ id: "undo-answer", icon: "undo-2", name: { zh: words.undo[0], en: words.undo[1] }, async run(press) { await undo(press); acts.delete(answer); tell(); } }]);
      tell();
    });
  });
  return () => { over = true; stop(); };
};

export const drawRequests = (answering: Answering, around: () => Around): Draw => (screen, stay) => {
  const at = around();
  mount(at.host, screen, stay, surface => requestsView(at, answering, surface));
};
