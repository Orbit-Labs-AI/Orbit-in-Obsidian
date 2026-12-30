import { answerAskBack, askBacks, belowAnswer, BUILT_IN, desk, isActive, reasons, requests, requestsBy, requestsOn, resumeRequest, states, stopRequest, type AskBackRow, type RequestRow, type RequestSeen, type RequestsShown } from "../../contracts/agent.ts";
import { programKinds, stopPart, swarmParts, type ProgramKind, type SwarmPartRow } from "../../contracts/crew.ts";
import { answerRefusals, answers, answerStates, canRetryUndo, confirmAnswer, dropAnswer, keptWhys, placeAnswer, viewAnswer, type Answering, type KeptAnswer, type TakeBack } from "../../contracts/answer.ts";
import type { BelowCode, CommentAct } from "../../contracts/comment.ts";
import type { FieldsService } from "../../contracts/editor.ts";
import type { RequestKey } from "../../contracts/mention.ts";
import { Refusal, type Draw, type Gesture, type Item, type Key, type Name, type Of, type Stay } from "../../kernel/index.ts";
import {
  ActionRow, Button, Contribution, Disclosure, Native, StateMark, UnfoldingAction, derived, fill, h, mount, sentence, state, toast, WritingField, type Child, type From, type Host, type KernelScreen, type Life, type Screens, type State, type Surface, type Words,
} from "../../ui/index.ts";
import { totalCost } from "./cost.ts";
import { partRows } from "./swarm-view.ts";
import { checkNote, isNote } from "./note.ts";
import { compare, drawPieces, type Compared, type Piece } from "./compare.ts";

type Shown = Compared | { readonly alike: "empty"; readonly goes: null; readonly comes: readonly [Piece] };
type Looked = Of<typeof viewAnswer.output> & { readonly compared?: Shown | undefined };
export interface Around { readonly host: Host; readonly fields: FieldsService; readonly screens?: Pick<Screens, "again" | "pressed" | "stay"> }
type LiveAnswering = Answering & { watchOverlay?(request: RequestKey, show: (active: boolean) => void): () => void };

const both = ({ zh, en }: Name): Words => [zh, en];
const words = {
  is: ["{agent} · {state}", "{agent} · {state}"],
  about: ["{agent} 的请求", "Request to {agent}"],
  noBelow: ["回答下方的内容未能显示，回答已保留。", "What belongs below the answer could not be shown. The answer is still here."],
  stop: ["停止", "Stop"],
  resume: ["继续", "Resume"],
  resumeQuestionLabel: ["重新输入问题", "Re-enter question"],
  resumeQuestionPlaceholder: ["请输入问题以继续", "Enter question to resume"],
  cancel: ["取消", "Cancel"],
  answerNow: ["立即回答", "Answer now"],
  undo: ["撤销回答", "Undo the answer"],
  copy: ["复制回答", "Copy the answer"],
  copied: ["回答已复制", "Answer copied"],
  cannotCopy: ["无法访问剪贴板。请选中回答手动复制。", "The clipboard is unavailable. Select the answer and copy it manually."],
  check: ["查看笔记", "Check the note"],
  checking: ["笔记“{path}”中的现有文字", "Current text in {path}"],
  excerpt: ["这里只显示部分内容。请先在笔记中核对原处。", "Only part of the note is shown. Check the original place in the note before deciding."],
  found: ["回答在这里", "It is there"],
  absent: ["回答不在这里", "It isn’t there"],
  confirm: ["确认只会更新这里的记录，不会修改笔记。", "Confirming changes this record only, not the note."],
  undone: ["回答已撤销", "The answer was taken back"],
  dropped: ["回答已丢弃", "The answer was thrown away"],
  asks: ["等你决定", "Waits for your decision"],
  askBackLabel: ["你的回答", "Your answer"],
  askBackSend: ["回答并继续", "Answer and continue"],
  unreadOne: ["有 1 条更新的回复没有读到", "1 newer reply wasn’t read"],
  unread: ["有 {n} 条更新的回复没有读到", "{n} newer replies weren’t read"],
  partial: ["已停止，未完成的回答已写入", "Stopped; the unfinished answer was added"],
  drop: ["丢弃", "Throw it away"],
  part: ["已写出的部分", "What was written so far"],
  late: ["此回答的撤销记录已过期。", "The Undo record for this answer has expired."],
  busy: ["笔记正忙，请稍后重试。", "The note is busy. Try again."],
  reopen: ["暂时无法访问笔记。请重新打开笔记后重试。", "The note is unavailable. Reopen it and try again."],
  retry: ["暂时无法撤销这份回答。请稍后重试。", "Undo is unavailable right now. Try again."],
  over: ["位置在“{over}”下方；这部分不会修改", "The place is below “{over}”, which stays as it is"],
  beside: ["回答会放在这段文字下方；这段文字不会修改", "The answer goes below this passage, which stays as it is"],
  goes: ["将删去的文字", "This will be removed"],
  comes: ["将写入的文字", "This will stand there instead"],
  writes: ["将写入的文字", "This will be written there"],
  empty: ["原处现在是空的", "This place is empty"],
  same: ["两段文字相同", "Both texts are the same"],
  partly: ["划掉的文字会消失，带下划线的文字是新写入的", "Crossed-out words go away; underlined words are new"],
  hardly: ["整段文字都会被换掉", "The whole passage is replaced"],
  looks: ["回答显示时的样子", "How the answer will look"],
  changed: ["提问之后这段原文已有修改，请先核对两段文字再替换", "The passage has changed since the question; compare both texts before you replace it"],
} as const satisfies Record<string, Words>;
const presses = {
  replace: [["替换原文", "Replace the passage"], ["用未完成的回答替换原文", "Replace the passage with partial answer"]],
  review: [["核对后替换", "Compare and replace"], ["核对后用未完成的回答替换", "Compare and replace with partial answer"]],
  reviewed: [["替换现在的文字", "Replace what stands there now"], ["用未完成的回答替换现在的文字", "Replace what stands there with partial answer"]],
  below: [["插入段落下方", "Insert below the paragraph"], ["把未完成的回答插入段落下方", "Insert partial answer below the paragraph"]],
  end: [["加到笔记末尾", "Add at the end of the note"], ["把未完成的回答加到笔记末尾", "Add partial answer at the end of the note"]],
  turn: [["写入对话", "Add to chat"], ["把未完成的回答写入对话", "Add partial answer to chat"]],
  reply: [["发送回复", "Post reply"], ["发送未完成的回复", "Post partial reply"]],
  comment: [["发表为评论", "Post as a comment"], ["把未完成的回答发表为评论", "Post partial answer as a comment"]],
} as const satisfies Record<string, readonly [whole: Words, partial: Words]>;
const MARKS = { waiting: "waiting", working: "running", publishing: "running", answered: "done", failed: "failed", stopped: "canceled" } as const;

export function comparedOf({ how, now, text }: Pick<Looked, "how" | "now" | "text">): Shown | undefined {
  if (how !== "instead" || now === null) return undefined;
  return now === "" ? { alike: "empty", goes: null, comes: [{ text, differs: false }] } : compare(now, text);
}

/** The press that a kept answer offers. A passage that is no longer the one of the question is replaced only after the person has looked at just that text. */
export function pressOf({ how, whole, was, now, over, seen }: Pick<Looked, "how" | "whole" | "was" | "now" | "over" | "seen">, reviewed?: string): { readonly does: "place" | "review"; readonly seen: string; readonly label: Words } | null {
  if (!seen || !how) return null;
  const pick = whole ? 0 : 1;
  if (how !== "instead") return { does: "place", seen, label: presses[how === "below" && !now ? "end" : how][pick] };
  if (now === was && over === null) return { does: "place", seen, label: presses.replace[pick] };
  return reviewed === seen ? { does: "place", seen, label: presses.reviewed[pick] } : { does: "review", seen, label: presses.review[pick] };
}
export const unreadSays = (replies: number): Words | null => replies === 0 ? null : replies === 1 ? words.unreadOne : fill(words.unread, { n: replies });
/** What the line at a request says: what became of the answer, and only without that how the run ended. */
export const lineOf = (is: RequestSeen["state"], answer: { readonly state: KeptAnswer["state"]; readonly why?: KeptAnswer["why"] } | undefined): { readonly mark: "waiting" | typeof MARKS[keyof typeof MARKS]; readonly says: Words } =>
  answer?.why === "unclear" ? { mark: "failed", says: both(answerRefusals[answer.state === "undoing" ? "undo-uncertain" : "uncertain"]) }
  : answer?.state === "writing" || answer?.state === "undoing" ? { mark: "running", says: both(answerStates[answer.state]) }
  : answer?.state === "kept" && answer.why === "asks" ? { mark: "waiting", says: words.asks }
  : answer?.state === "dropped" || answer?.state === "undone" ? { mark: "canceled", says: words[answer.state] }
  : { mark: MARKS[is], says: answer?.state === "placed" && is === "stopped" ? words.partial : both(states[is]) };
/** Undo keeps nothing of the answer: what can be taken back is asked for at the press. */
const undoAt = (answering: Pick<Answering, "undoing">, request: RequestKey, stay: Stay, retire: () => void): TakeBack => async press => {
  try {
    const undo = await answering.undoing(request, stay, "press");
    if (!undo) throw new Refusal("no-undo", { zh: words.late[0], en: words.late[1] });
    await undo(press);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    if (canRetryUndo(error.code)) {
      const [zh, en] = error.code === "busy" ? words.busy : error.code === "no-note" ? words.reopen : words.retry;
      throw new Refusal(error.code, { zh, en });
    }
    retire();
    throw error;
  }
};
const isProgram = (agent: string): agent is ProgramKind => Object.hasOwn(programKinds, agent);
const agentOf = (agent: string): Words => isProgram(agent) ? both(programKinds[agent]) : agent === BUILT_IN ? ["AlphainO", "AlphainO"] : [agent, agent];
const nameOf = (over: string): Words => { const name = over.replace(/^#+\s+/, ""); const short = name.length > 200 ? `${name.slice(0, 200).toWellFormed()}…` : name; return [short, short]; };

function requestsView({ fields, screens }: Around, answering: LiveAnswering, { screen, stay, life, watch, live, ground, items }: Surface<KernelScreen, Stay>): () => Child {
  const { on, done, stops, beside, end, again } = screen.input as RequestsShown, port = requestsBy(stay, () => undefined);
  const contributions = items<Item<{ readonly order: number }, { readonly draw: Draw }>>(belowAnswer);
  const below = (request: RequestKey): Child[] => !screens ? [] : contributions.value.toSorted((a, b) => a.data.order - b.data.order).map(item =>
    h(Contribution, { key: `${item.id} ${request}`, of: { module: item.module, load: async () => (await item.load()).draw }, ui: screens, input: { request }, cause: words.noBelow, density: "inline" }));
  const found = watch<readonly RequestSeen[]>(show => requestsOn(stay, on, show), []);
  const currentSession = watch<string | null>(show => stay.items(desk, ([here]) => show(here?.code?.session ?? null)), null);
  const otherWorking = live<RequestRow>(requests, () => {
    const activeSession = currentSession.value;
    const mine = new Set(found.value.map(r => r.request));
    return { where: (row: RequestRow) => activeSession !== null && row.session === activeSession && row.state === "working" && !mine.has(row.request) };
  });
  const became = live<KeptAnswer>(answers, () => {
    const mine = new Map(found.value.map(({ request, state }) => [request, state]));
    return { where: (row: KeptAnswer) => mine.has(row.request) && (row.whole || mine.get(row.request) !== "working") };
  });
  const parts = live<SwarmPartRow>(swarmParts, () => {
    const roots = new Set(found.value.map(row => row.request));
    return { where: (row: SwarmPartRow) => roots.has(row.root) && !!row.title };
  });
  const waitingQuestions = live<AskBackRow>(askBacks, () => {
    const mine = new Set(found.value.map(row => row.request));
    return { where: (row: AskBackRow) => mine.has(row.request) && row.state === "waiting" };
  });
  const askDrafts = new Map<string, State<string>>();
  const askDraftFor = (row: AskBackRow): State<string> => {
    let draft = askDrafts.get(row.askBack);
    if (!draft) {
      draft = state(row.defaultAnswer);
      askDrafts.set(row.askBack, draft);
    }
    return draft;
  };
  const kept = derived(() => became.value.filter(({ state }) => state === "kept"));
  const undos = state<ReadonlySet<RequestKey>>(new Set()), looks = state<ReadonlyMap<RequestKey, Looked>>(new Map()), reviewed = new Map<RequestKey, string>();
  const inspection = state<{ readonly request: RequestKey; readonly revision: string; readonly note: Awaited<ReturnType<typeof checkNote>> } | null>(null);
  const trouble = state<{ readonly request: RequestKey; readonly says: Words } | null>(null);
  const reenter = state<ReadonlyMap<RequestKey, State<string>>>(new Map());
  const setReenter = (request: RequestKey, open: boolean): void => {
    const cur = reenter.peek();
    if (cur.has(request) === open) return;
    const next = new Map(cur);
    if (open) next.set(request, state("")); else next.delete(request);
    reenter.value = next;
  };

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
      looks.value = new Map(looks.peek()).set(request, { ...out, compared: comparedOf(out) });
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
        if (await answering.undoing(request, stay) && !life.ended) undos.value = new Set(undos.peek()).add(request);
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
  const retire = (request: RequestKey) => (): void => {
    const remaining = new Set(undos.peek());
    remaining.delete(request);
    undos.value = remaining;
  };
  /** At the end of a question there is no room for a reason: it is told like every other act that is done or not done at once. */
  const takeBack = (request: RequestKey) => async ({ event }: From): Promise<void> => {
    try { await undoAt(answering, request, stay, retire(request))(screen.pressed(event) as Gesture | undefined); } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return void toast(ground, { key: `undo ${request}`, text: [error.says.zh, error.says.en], tone: "warn" });
    }
    toast(ground, { key: `undo ${request}`, text: words.undone });
  };
  const markdown = (key: string, text: string): Child => h(Native, { key, mount: (element: HTMLElement, own: Life) => { fields(own).show(element, { text, shape: "short" }); } });
  const growing = (request: RequestKey): Child => h(Native, { key: `growing ${request}`, mount: (element: HTMLElement, own: Life) => {
    const inNotePanel = Boolean(element.closest(".orbit-note-panel"));
    const shown = fields(own).show(element, { text: "", shape: "short" });
    let latest = "", drawn = "", drawing = false, masked = false;
    const draw = async (): Promise<void> => {
      if (drawing) return;
      drawing = true;
      try {
        while (!own.ended) {
          const want = masked ? "" : latest;
          if (drawn === want) break;
          await shown.update(drawn = want);
        }
      } finally { drawing = false; }
    };
    if (inNotePanel && answering.watchOverlay) {
      own.own(answering.watchOverlay(request, active => {
        masked = active;
        element.hidden = active;
        void draw();
      }));
    }
    own.own(answering.follow(request, whole => { latest = whole ?? latest; void draw(); }));
  } });

  const keptPart = (row: KeptAnswer, about: Words): Child[] => {
    const { request, text, whole, state, why, $: { revision } } = row;
    const settled = state === "kept" && why !== "unclear";
    const check = why === "unclear" && isNote(row.to), inspected = inspection.value;
    const note = check && inspected?.request === request && inspected.revision === revision ? inspected.note : null;
    const confirm = (present: boolean) => act(request, by => {
      inspection.value = null;
      return stay.call(confirmAnswer, { request, present, seen: note!.seen }, { press: by });
    });
    const seen = settled ? looks.value.get(request) : undefined, press = seen && pressOf(seen, reviewed.get(request));
    const compared = seen?.why === "unsafe" ? undefined : seen?.compared, isOther = seen !== undefined && seen.now !== null && (seen.over !== null || seen.now !== seen.was);
    const preview = seen?.text ?? text, suffix = preview.slice(text.length), body = markdown(`text ${revision} ${suffix}`, preview);
    return [
      compared && isOther && trouble.value?.request !== request && sentence(words.changed, {}, "side"),
      !!seen?.over && sentence(words.over, { over: nameOf(seen.over) }, "side"),
      ...compared ? [
        sentence(words[compared.alike], {}, "side"),
        ...compared.goes ? [sentence(words.goes, {}), h(Native, { key: `goes ${seen!.now}\n${seen!.text}`, mount: drawPieces(compared.goes, "del") })] : [],
        sentence(compared.goes ? words.comes : words.writes, {}), h(Native, { key: `comes ${seen!.now}\n${seen!.text}`, mount: drawPieces(compared.comes, "ins") }),
      ] : seen?.now && isOther ? [sentence(words.beside, {}, "side"), markdown(`now ${seen.now}`, seen.now)] : [],
      ...suffix && !compared ? [
        sentence(words.writes, {}),
        h(Native, { key: `closed ${revision}`, mount: drawPieces([{ text, differs: false }, { text: suffix, differs: true }], "ins") }),
      ] : [],
      whole && !compared && !suffix ? body : h(Disclosure, { key: `part ${request}`, label: words.part, place: "agent.answer", folds: [{ id: "part", says: compared || suffix ? words.looks : words.part, draw: () => body }] }),
      ...note ? [
        sentence(words.checking, { path: [note.path, note.path] }),
        h(Native, { key: note.seen, mount: drawPieces([{ text: note.text, differs: false }], "ins") }),
        note.partial && sentence(words.excerpt, {}, "side"),
        sentence(words.confirm, {}, "side"),
      ] : [],
      h(ActionRow, { key: `decide ${request}`, label: about },
        check && !note && h(Button, { key: "check", label: words.check, onPress: act(request, async () => {
          const current = await checkNote(stay, row);
          if (!life.ended) inspection.value = { request, revision, note: current };
        }) }),
        note && h(Button, { key: "there", label: words.found, onPress: confirm(true) }),
        note && h(Button, { key: "absent", label: words.absent, onPress: confirm(false) }),
        press && h(Button, { key: press.does, label: press.label, tone: "main", onPress: act(request, async by => {
          if (press.does === "place") return stay.call(placeAnswer, { request, seen: press.seen }, { press: by });
          reviewed.set(request, press.seen);
          return look(request);
        }) }),
        h(Button, { key: "copy", icon: "copy", label: words.copy, onPress: act(request, async () => {
          try {
            const clipboard = ground.win.peek().navigator?.clipboard;
            if (!clipboard?.writeText) throw new Error("clipboard unavailable");
            await clipboard.writeText(text);
          } catch { throw new Refusal("no-clipboard", { zh: words.cannotCopy[0], en: words.cannotCopy[1] }); }
          toast(ground, { key: `copy ${request}`, text: words.copied });
        }) }),
        settled && seen && seen.why !== "unsafe" && h(Button, { key: "drop", label: words.drop, onPress: act(request, () => stay.call(dropAnswer, { request }, { expect: revision })) })),
    ];
  };
  const one = (row: RequestSeen): Child[] => {
    const { request, state: is, why, unread } = row, agent = agentOf(row.agent), about = fill(words.about, { agent }), answer = became.value.find(row => row.request === request), waits = answer?.state === "kept" && answer, now = waits && (looks.value.get(request) ?? waits);
    const missed = unreadSays(unread), { mark, says } = lineOf(is, answer), undo = answer?.state === "placed" && undos.value.has(request), said = trouble.value?.request === request && trouble.value.says;
    const jobs = parts.value.filter(part => part.root === request).sort((a, b) => a.$.made.n - b.$.made.n);
    const progress = jobs.length ? partRows(jobs, totalCost(jobs), part => act(request, press => stay.call(stopPart, { part }, { press }))) : null;
    if (row.answer === on && on.startsWith("comment:")) return answer?.state === "placed" ? [...below(request), progress] : [];
    if (!done && !missed && is === "answered" && ["placed", "undone"].includes(answer?.state ?? "placed")) return progress ? [progress] : [];
    const pending = answer?.state === "writing" || answer?.state === "undoing" || answer?.why === "unclear";
    const reason = said || (!pending && (now && now.says ? both(now.says) : now && now.why && now.why !== "broken" ? both(keptWhys[now.why]) : why && both(reasons[why])));
    const canAgain = Boolean(again && is === "failed" && !answer && why !== "unclear" && (!again.ready || again.ready()));
    const canResumeNow = row.resumable && is === "failed" && !pending;
    const runningOther = is === "waiting" ? otherWorking.value[0] : undefined;
    return [
      h(ActionRow, { key: request, label: about, end: end && h(UnfoldingAction, { icon: "x", words: "icon", label: both(end.name), onPress: ({ event }: From) => { end.run(event); } }) },
        h(StateMark, { state: mark, label: fill(words.is, { agent, state: says }) }),
        reason && sentence(["{reason}", "{reason}"], { reason }, "side"),
        missed && sentence(missed, {}, "side"),
        runningOther && h(Button, { key: "answer-now", tone: "main", label: words.answerNow, onPress: act(request, async () => {
          for (;;) try {
            await stay.call(stopRequest, { request: runningOther.request, next: request });
            return;
          } catch (error) { if (!(error instanceof Refusal && error.code === "stale")) throw error; }
        }) }),
        (is === "waiting" || is === "working" && !stops) && h(Button, { key: "stop", icon: "circle-stop", label: progress ? ["全部停止", "Stop all"] : words.stop, onPress: act(request, () => port.stop(request)) }),
        canResumeNow && !reenter.value.has(request) && h(Button, { key: "resume", tone: "main", label: words.resume, onPress: act(request, async press => {
          try {
            await stay.call(resumeRequest, { request }, { press });
          } catch (error) {
            if (error instanceof Refusal && error.code === "need-question") {
              setReenter(request, true);
              trouble.value = { request, says: [error.says.zh, error.says.en] };
              return;
            }
            throw error;
          }
        }) }),
        undo && h(Button, { key: "undo", icon: "undo-2", label: words.undo, onPress: act(request, undoAt(answering, request, stay, () => {
          const remaining = new Set(undos.peek());
          remaining.delete(request);
          undos.value = remaining;
        })) }),
        canAgain && h(Button, { key: "again", label: both(again!.name), onPress: ({ event }: From) => { again!.run(event); } }),
      ),
      progress,
      ...(canResumeNow && reenter.value.has(request) ? (() => {
        const draft = reenter.value.get(request)!;
        return [
          h(WritingField, { key: `reenter-field ${request}`, label: words.resumeQuestionLabel, value: draft, placeholder: words.resumeQuestionPlaceholder }),
          h(ActionRow, { key: `reenter-act ${request}`, label: words.resumeQuestionLabel },
            h(Button, { key: "resume-submit", tone: "main", label: words.resume, onPress: act(request, async press => {
              await stay.call(resumeRequest, { request, question: draft.peek() }, { press });
              setReenter(request, false);
            }) }),
            h(Button, { key: "resume-cancel", label: words.cancel, onPress: () => { setReenter(request, false); trouble.value = null; } }),
          ),
        ];
      })() : []),
      ...waitingQuestions.value.filter(q => q.request === request).flatMap(q => {
        const draft = askDraftFor(q);
        return [
          sentence(["{question}", "{question}"], { question: [q.question, q.question] }),
          h(WritingField, { key: `ask-field ${q.askBack}`, label: words.askBackLabel, value: draft, placeholder: [q.defaultAnswer, q.defaultAnswer] }),
          h(ActionRow, { key: `ask-act ${q.askBack}`, label: words.askBackLabel },
            ...q.options.map(option => h(Button, { key: `opt-${option}`, label: [option, option], onPress: () => { draft.value = option; } })),
            h(Button, { key: "answer", tone: "main", label: words.askBackSend, onPress: act(request, press => stay.call(answerAskBack, { askBack: q.askBack, answer: draft.peek() }, { press })) }),
          ),
        ];
      }),
      isActive(is) && !pending && growing(request),
      ...answer && (waits || pending) ? keptPart(answer, about) : [],
      ...done && answer?.state === "placed" && !row.answer?.startsWith("turn:") && !row.answer?.startsWith("comment:") ? below(request) : [],
    ];
  };
  const sign = ({ request }: RequestSeen): Child => undos.value.has(request) && became.value.some(row => row.request === request && row.state === "placed") && h(UnfoldingAction, { key: request, icon: "undo-2", label: words.undo, onPress: takeBack(request) });
  return () => found.value.toSorted((a, b) => a.at < b.at ? -1 : 1).flatMap(beside ? sign : one);
}

/** In a thread the answer has a name of its own, and Undo stands beside it. */
export const undoBeside = (answering: Pick<Answering, "undoing">): NonNullable<BelowCode["acts"]> => (stay, on, show) => {
  const here = new Set<Key>(on), undos = new Set<RequestKey>();
  let placed: readonly KeptAnswer[] = [], over = false;
  const tell = (): void => {
    if (!over) show(new Map(placed.flatMap(({ request, answer }) => undos.has(request)
      ? [[answer!, [{ id: "undo-answer", icon: "undo-2", name: { zh: words.undo[0], en: words.undo[1] }, run: undoAt(answering, request, stay, () => { if (undos.delete(request)) tell(); }) }]] as const] : [])));
  };
  const stop = stay.live(answers, { where: ({ state: is, answer }) => is === "placed" && !!answer && here.has(answer) }, rows => {
    placed = rows;
    tell();
    for (const { request } of rows) if (!undos.has(request)) void Promise.resolve().then(async () => {
      if (!over && await answering.undoing(request, stay)) { undos.add(request); tell(); }
    });
  });
  return () => { over = true; stop(); };
};

export const drawRequests = (answering: LiveAnswering, around: () => Around): Draw => (screen, stay) => {
  const at = around();
  mount(at.host, screen, stay, surface => requestsView(at, answering, surface));
};
