import { copyLink, openItem, sends, type Act, type Seen, type Step } from "../../contracts/detail.ts";
import { comments, openThread, threads } from "../../contracts/comment.ts";
import { fields } from "../../contracts/editor.ts";
import { remember } from "./seen.ts";
import { oldLineIn, reviewStates, versionOf, type ReviewCheckOutput } from "../../contracts/review.ts";
import { Refusal, undo, type ActId, type AnyOperation, type Context, type Name } from "../../kernel/index.ts";
import {
  ActionRow, asWritten, Button, counted, derived, fill, h, ItemLink, lastPress, menu, Native, popover, sentence, state, StateMark, toast, Tooltip, UnfoldingAction,
  type Child, type From, type Ground, type Life, type Line, type Live, type Opens, type Screens, type Words,
} from "../../ui/index.ts";
import { comparedWith, shownWords } from "./diff.ts";
import type { ReviewDraftOpener } from "./draft-place.ts";
import { checked, follow, type News } from "./follow.ts";
import { lookerOf, stateMarkOf } from "./page.ts";
import type { Names } from "./names.ts";
import type { Reviews } from "./read.ts";
import { offeredOf } from "./steps.ts";
import type { Remark } from "./threads.ts";
import { seatsSentence, shortToldOf, toldOf } from "./told.ts";

const pair = ({ zh, en }: Name): Words => [zh, en];
const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["无法保存审阅状态，请重试。", "Could not save the review state. Try again."];
const words = {
  label: ["审阅状态", "Review status"], more: ["更多", "More"], undo: ["撤销", "Undo"], details: ["详情", "Details"], changes: ["有什么变化", "What changed"], link: ["复制链接", "Copy link"], linked: ["已复制链接", "Link copied"],
  kept: ["之后又有修改，所以未撤销。", "It changed after that, so nothing was undone."], other: ["另一台设备也有结论", "Another device also decided"],
} as const satisfies Record<string, Words>;
/** Below this width the sentence has two lines, and only what is waited for stands beside it. */
const NARROW_PX = 560;

/** What an act is called where there is little room. */
const short: Readonly<Record<string, Words>> = { revise: ["已改好", "Revised"], changes: ["变化", "Changes"] };

interface Doing { readonly id: string; readonly icon: string; readonly label: Words; readonly note?: Words; readonly onPress: ((from: From) => unknown) | Opens }

/** One line above a note under review: how it stands for the one who looks, and what he can do about it. */
export function attachReviewLine(context: Context, ui: Screens, reads: Reviews, names: Names, opener?: ReviewDraftOpener): () => void {
  if (!ui.noteTop) return () => {};
  const stay = ui.stay(context.signal);
  const send = sends(stay, ui.pressed), hearing = new Set<(news: News) => void>(), talk = state(0);
  const hear = (tell: (news: News) => void) => { hearing.add(tell); return () => { hearing.delete(tell); }; };
  const stops = [follow(stay, news => { for (const tell of [...hearing]) tell(news); }), ...[threads, comments].map(of => stay.live(of, {}, () => { talk.value = talk.peek() + 1; }))];
  const stop = ui.noteTop((path, ground, life) => drawLine({ path, ground, life }));

  function drawLine({ path, ground, life }: { readonly path: Live<string>; readonly ground: Ground; readonly life: Life }): () => Child {
    const now = checked(reads.versions, stay, life, () => path.peek() ? { path: path.peek() } : null, tell => {
      const quiet = hear(tell), end = life.effect(() => { path.value; tell(null); });
      return () => { quiet(); end(); };
    });
    const room = state(0), crowded = state(false), narrow = derived(() => room.value > 0 && room.value < NARROW_PX);
    const seen = state(false), remarks = state<readonly Remark[]>([]), anchorEl = state<HTMLElement | null>(null);
    const tell = (key: string, text: Words, more: { readonly tone?: "crit" | "warn"; readonly action?: { readonly label: Words; readonly onPress: (from: From) => unknown } } = {}) => { toast(ground, { key: `review:${key}`, text, ...more }); };

    const undoing = (act: ActId) => async ({ event }: From) => {
      const { undone } = (await send({ by: undo, input: { act } }, event)).out;
      if (!undone) tell("undo", words.kept, { tone: "warn" });
    };
    const doing = async ({ by, input, expect }: Act, after: Name, event: Event | null) => {
      const { act } = await send({ by, input, expect }, event);
      tell("done", pair(after), act ? { action: { label: words.undo, onPress: undoing(act) } } : {});
    };
    const call = async (by: AnyOperation, input: object, event: Event | null, after?: Words) => {
      try { await send({ by, input }, event); if (after) tell("done", after); } catch (error) { tell("failed", why(error), { tone: "crit" }); }
    };
    const calls = (by: AnyOperation, input: object, after?: Words) => ({ event }: From) => call(by, input, event, after);
    const inWords = (step: Step): Opens => popover({ title: pair(step.words!.name), draw: close => h(Native, { mount: (element: HTMLElement, own: Life) => {
      const label = stay.say(step.words!.name), press = lastPress(element, own), name = stay.say(step.name);
      const { field } = context.use(fields)(own).composer(element, {
        shape: "short", label, hint: label, draft: ["review", stay.me, stay.workspace.name, step.item.key, step.id], sendLabel: name, ...!step.words!.needed && { sendEmpty: name }, onCancel: close,
        send: async said => {
          try { await doing(step.act({ words: said, along: [] }), step.after, press()); } catch (error) { return { failed: why(error)[ground.host.language.peek() === "zh" ? 0 : 1] }; }
          close();
          return { done: true };
        },
      });
      own.frame(() => { field.focus(); });
    } }) });
    const pressOf = (step: Step): Doing["onPress"] => {
      const plainly = async ({ event }: From) => { try { await doing(step.act({ words: "", along: [] }), step.after, event); } catch (error) { tell("failed", why(error), { tone: "crit" }); } };
      return step.words ? inWords(step) : plainly;
    };
    const saidOf = ({ says }: Step): Words | undefined => says?.[0] && fill(pair(says[0].words), says[0].with ?? {});

    /** The one thing that everybody waits for from him, else the way into the review where there is room; the rest is behind More. Who has judged this note before looks at what has changed first. */
    const offers = (out: ReviewCheckOutput): { readonly first: Doing | null; readonly main: boolean; readonly rest: readonly Doing[] } => {
      const review = out.review!, item: Seen = { key: review, title: out.title, revision: out.revision! };
      const hasRemarks = remarks.value.some(one => one.writers.has(stay.me));
      const { steps, next } = offeredOf({ ...out, review, hasRemarks }, item, lookerOf(context, stay, names), by => stay.may(by).yes);
      const by = stay.workspace.kind === "solo" ? [stay.me] : out.people.filter(one => one.is === "sent-back").map(one => one.person);
      const open = out.state === "sent-back" ? remarks.value.filter(one => !one.resolved && by.some(who => one.writers.has(who))) : [], compare: Doing | null = !comparedWith(out) ? null : { id: "changes", icon: "git-compare-arrows", label: words.changes, onPress: calls(openItem, { item: review, at: "changes" }) };
      const said: Doing | null = open[0] ? { id: "comments", icon: "message-square", label: counted(open.length, "段讨论", "thread", "threads"), onPress: calls(openThread, { thread: open[0].thread }) } : null;
      const details: Doing = { id: "details", icon: "panel-top-open", label: words.details, onPress: calls(openItem, { item: review }) };
      const acts = steps.map((step): Doing => ({ id: step.id, icon: step.icon, label: pair(step.name), ...step.says && { note: saidOf(step)! }, onPress: pressOf(step) }));
      const first = (next === "approve" ? compare : null) ?? acts.find(one => one.id === next) ?? compare ?? (narrow.value ? null : details);
      const link: Doing | null = !stay.may(copyLink).yes ? null : { id: "link", icon: "link", label: words.link, onPress: calls(copyLink, { item: review }, words.linked) };
      return { first, main: next !== undefined, rest: [details, compare, said, ...acts, link].filter(one => one !== null && one !== first) as Doing[] };
    };
    const rest = menu(() => { const out = now.value; return !out?.review ? [] : offers(out).rest.map((one): Line => ({ id: `review.${one.id}`, icon: one.icon, label: one.label, ...one.note && { note: one.note }, section: one.id === "link" ? "share" : ["changes", "comments", "details"].includes(one.id) ? "open" : "change", onPress: one.onPress })); });

    life.effect(() => {
      talk.value;
      const out = now.value, visible = seen.value;
      void reads.register().then(register => {
        if (life.ended || now.peek() !== out || seen.peek() !== visible) return;
        remarks.value = visible && out?.file && out.round && (out.state === "sent-back" || out.can.includes("send-back")) ? reads.remarks(stay, register, out.file, out.round) : [];
      });
    });

    /** What stands on the screen now, with the words that aren't saved yet, is what he has seen; nothing in a hidden tab or window. */
    const look = async (top: HTMLElement | null) => {
      const out = now.peek(), at = path.peek(), text = out?.exists ? await ui.notes.text(at) : null;
      if (life.ended || now.peek() !== out) return;
      const old = text === null ? null : oldLineIn(text);
      top?.toggleAttribute("data-orbit-old-line", old !== null && out?.state !== "withdrawn" && !/^ {0,3}>/.test(text!.slice(old.from).split("\n")[1] ?? ""));
      if (text === null || !out?.file || !out.currentVersion || !seen.peek() || ground.win.peek().document.visibilityState !== "visible") return;
      if (versionOf(text) === (out.textVersion ?? out.currentVersion)) await remember(context, out.file, out.currentVersion);
    };
    if (opener) {
      life.effect(() => {
        const want = opener.pending.value, out = now.value, el = anchorEl.value;
        if (!want || !out?.exists || !out.review || !out.revision || !out.state || out.state === "withdrawn") return;
        if (out.review !== want.review || out.path !== path.value || !el?.isConnected) return;
        const item: Seen = { key: out.review, title: out.title, revision: out.revision };
        const step = offeredOf({ ...out, review: out.review }, item, lookerOf(context, stay, names), by => stay.may(by).yes).steps.find(one => one.id === want.step && one.words);
        if (!step) return;
        let tries = 0;
        const openWhenClear = () => {
          if (life.ended || !el.isConnected || opener.pending.peek()?.serial !== want.serial) return;
          const doc = el.ownerDocument;
          if (doc.querySelector(".orbit-dialog") && tries < 20) { tries += 1; life.frame(openWhenClear); return; }
          if (!opener.take(want.serial)) return;
          const top = el.closest<HTMLElement>(".orbit-note-top") ?? el;
          const target = top.querySelector<HTMLElement>("button, [role=button]") ?? top;
          inWords(step)({ at: target, ground, life, event: doc.createEvent("Event") });
        };
        life.frame(openWhenClear);
      });
    }
    const watch = (element: HTMLElement, own: Life) => {
      const top = element.closest<HTMLElement>(".orbit-note-top"), again = () => { void look(top).catch(error => { ground.host.report(error, ground); }); };
      anchorEl.value = top ?? element;
      if (top) {
        own.size(top, ({ width }) => {
          room.value = width;
          top.toggleAttribute("data-orbit-narrow", narrow.peek());
        });
        own.effect(() => {
          ground.host.language.value;
          ground.host.css?.value;
          crowded.value = false;
          if (!room.value || narrow.value || !now.value?.note) return;
          return own.frame(() => {
            const request = top.querySelector<HTMLElement>('.orbit-sentence-pattern[data-size="side"]:has(.orbit-item-link)');
            crowded.value = !!request && (request.scrollHeight > request.clientHeight + 1 || request.scrollWidth > request.clientWidth + 1);
          });
        });
        own.seen(top, is => { seen.value = is; });
      }
      own.on(element.ownerDocument, "visibilitychange", again);
      own.effect(() => { now.value; seen.value; again(); });
      own.own(() => { if (anchorEl.peek() === (top ?? element)) anchorEl.value = null; top?.removeAttribute("data-orbit-old-line"); });
    };

    return (): Child => {
      const out = now.value;
      if (!out?.exists || !out.review || !out.revision || !out.state || out.state === "withdrawn") return null;
      /* When another note has come into this pane, the line keeps its height until the answer for that one is there, and offers nothing for the one before. */
      const looker = lookerOf(context, stay, names), full = toldOf(out, looker)!, told = narrow.value || crowded.value ? shortToldOf(out, looker)! : full, { first, main } = offers(out), current = out.path === path.value;
      const seats = current ? seatsSentence(out.seats, looker) : null;
      /* Where there is no room for all the words, a press on them opens the review, in which they stand in full. */
      const whole = (text: string): Child => h(ItemLink, { title: text, to: "message", bare: true, onOpen: () => { void call(openItem, { item: out.review! }, null); } });
      const asks = current && (out.state === "waiting" || out.state === "revised") ? out.note.split("\n").find((line: string) => line.trim())?.trim() : undefined;
      const summary = asks && told !== full
        ? h(Tooltip, { says: fill(pair(full.words), full.with) }, h(StateMark, { state: stateMarkOf(out.state), label: fill(pair(told.words), told.with) }))
        : [h(StateMark, { state: stateMarkOf(out.state), label: pair(reviewStates[out.state]), words: "hidden" }),
          sentence(pair(told.words), Object.fromEntries(Object.entries(told.with).map(([name, value]): [string, Words | Child] => [name, typeof value !== "string" ? [value.zh.trim(), value.en] : name === "reason" ? whole(value) : asWritten(value)])))];
      return h(ActionRow, {
        label: words.label,
        end: current && [
          first && h(Button, { key: first.id, ...narrow.value ? { label: short[first.id] ?? first.label } : { label: first.label, icon: first.icon }, tone: main ? "main" : "quiet", onPress: first.onPress }),
          h(UnfoldingAction, { key: "more", icon: "ellipsis", label: words.more, words: "icon", toward: "start", onPress: rest }),
        ],
      },
        summary,
        shownWords(out, true),
        asks && sentence(["{asks}", "{asks}"], { asks: whole(asks) }, "side"),
        current && first?.note && sentence(first.note, {}, "side"),
        seats && sentence(pair(seats), {}, "side"),
        out.others.length > 0 && sentence(words.other, {}, "side"),
        h(Native, { key: "watch", mount: watch }));
    };
  }
  return () => { stop(); for (const end of stops) end(); };
}
