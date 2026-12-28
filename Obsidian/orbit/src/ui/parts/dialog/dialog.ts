import { computed, untracked } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, h, state, type Child, type Ground, type Live, type State } from "../../component.ts";
import { drag } from "../../drag.ts";
import { Draft, type Plain, type Values } from "../../draft.ts";
import type { Host } from "../../host.ts";
import { composing, openLayer, roomOf, tabbable, type Layer, type Reason } from "../../layers.ts";
import type { Life } from "../../life.ts";
import { clamp, fit, px, stretch, type Box, type Edge } from "../../place.ts";
import { s } from "../../schema.ts";
import { fill, inLanguage, type Words } from "../../words.ts";
import { IconButton } from "../icon-button/icon-button.ts";

const WIDTH_PX = { small: 420, medium: 640, large: 920 }, LEAST = { width: 300, height: 180 };
const PAGE_BELOW_PX = 600, SHORT_BELOW_EM = 26, EDGE_PX = 8, STEP_PX = 16;
const EDGES: readonly Edge[] = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];
type Kept = { readonly dx: number; readonly top: number; readonly width: number; readonly height: number | null };

/** One line above the content: something that holds now. */
export type News = {
  readonly key: string;
  readonly text: Words;
  readonly tone?: "danger" | "notice";
  /** It answers a press of the member, so he has to see it wherever he has scrolled to. */
  readonly answers?: true;
  /** What others have written, as it stands there. */
  readonly quote?: string;
  readonly actions?: Child;
};

const isKept = (value: unknown): value is Kept => typeof value === "object" && value !== null
  && ["dx", "top", "width"].every(name => Number.isFinite((value as Record<string, unknown>)[name]));

/** The window of a dialog: moved, stretched and remembered on a desktop, the whole page on a phone. */
export const Dialog = component({
  id: "dialog",
  name: ["对话框", "Dialog"],
  purpose: ["一件事自己的窗口：可以移动、调整大小，下次还在原处；在手机上占满整页。", "A window for one matter: it moves, changes its size and comes back where it was; on a phone it takes the page."],
  props: {
    title: s.words(),
    /** The name under which place and size are remembered. */
    place: s.text(),
    width: s.preset(s.choice("small", "medium", "large"), "medium"),
    layer: s.own<Layer>(),
    news: s.preset(s.own<readonly News[]>(), []),
    foot: s.optional(s.slot()),
    children: s.optional(s.slot()),
  },
  words: {
    close: ["关闭", "Close"],
    move: ["移动窗口：方向键移动，按住 Shift 改变大小", "Move the window: arrow keys move it, with Shift they change its size"],
  },
  role: "dialog",
  keys: [
    { press: "Escape", does: ["关闭；没有保存的内容会留着", "Closes it; what is not saved is kept"] },
    { press: "Tab", does: ["在窗口内移动", "Moves within the window"] },
  ],
  states: {
    rest: ["平时", "At rest"],
    long: ["内容比窗口长", "More content than space"],
    trouble: ["没有保存成功", "Could not be saved"],
    restored: ["找回了上次没有保存的内容", "Brought back what was not saved"],
    both: ["别人也改了同一处", "Somebody else has changed the same"],
  },
}, ui => {
  const { layer, place, width } = ui.props.peek(), { life, host } = ui, { win } = ui.ground;
  const frame = createRef<HTMLElement>(), head = createRef<HTMLElement>(), body = createRef<HTMLElement>();
  const answer = createRef<HTMLElement>();
  const key = `place:${place}`, found = host.keep.read(key), kept = isKept(found) ? found : null;
  const room = state(roomOf(win.peek())), letter = state(16), page = computed(() => room.value.width < PAGE_BELOW_PX);
  const middle = (at: Box) => at.left + at.width / 2;
  const box = state<Box>({ left: 0, top: 0, width: kept?.width ?? WIDTH_PX[width], height: 0 });
  const height = state(kept?.height ?? null), placed = state(false);
  const least = () => ({ width: Math.min(LEAST.width, room.peek().width), height: Math.min(LEAST.height, room.peek().height) });
  const seen = computed(() => fit({ ...box.value, height: height.value ?? 0 }, room.value, { width: LEAST.width, height: height.value === null ? 0 : LEAST.height }, EDGE_PX));

  const remember = () => {
    const at = box.peek();
    host.keep.write(key, { dx: middle(at) - middle(room.peek()), top: at.top - room.peek().top, width: at.width, height: height.peek() } satisfies Kept);
  };
  const real = (): Box => { const at = frame.current!.getBoundingClientRect(); return { left: at.left, top: at.top, width: at.width, height: at.height }; };
  const move = (from: Box, dx: number, dy: number) => { box.value = fit({ ...from, left: from.left + dx, top: from.top + dy }, room.peek(), least(), EDGE_PX); };
  const pull = (from: Box, edge: Edge, dx: number, dy: number) => { const to = stretch(from, edge, dx, dy, room.peek(), least()); box.value = to; height.value = to.height; };
  const gesture = (change: (from: Box, dx: number, dy: number) => void) => () => {
    if (page.peek()) return null;
    const from = real(), before = [box.peek(), height.peek()] as const;
    return { move: (dx: number, dy: number) => change(from, dx, dy), drop: remember, cancel: () => { [box.value, height.value] = before; } };
  };
  const byKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-STEP_PX, 0], ArrowRight: [STEP_PX, 0], ArrowUp: [0, -STEP_PX], ArrowDown: [0, STEP_PX] }[event.key];
    if (!step || page.peek()) return;
    event.preventDefault();
    if (event.shiftKey) pull(real(), "se", step[0]!, step[1]!); else move(real(), step[0]!, step[1]!);
    remember();
  };

  const look = () => { room.value = roomOf(win.peek()); letter.value = parseFloat(win.peek().getComputedStyle(layer.element).fontSize); };
  life.effect(() => {
    const { visualViewport: seenPart } = win.value, ends = [life.on(win.value, "resize", look), ...seenPart ? ["resize", "scroll"].map(type => life.on(seenPart as EventTarget, type, look)) : []];
    untracked(look);
    return () => { for (const end of ends) end(); };
  });
  let begun = false, focused = false, answered: string | undefined;
  ui.drawn(() => {
    const said = answer.current?.textContent ?? undefined;
    if (said !== answered && said) answer.current!.scrollIntoView({ block: "nearest" });
    answered = said;
    const { activeElement, body: page } = layer.element.ownerDocument;
    if (focused && layer.open && activeElement === page) layer.element.focus({ preventScroll: true });
    if (placed.peek() && !focused && frame.current?.style.visibility === "visible") {
      focused = true;
      const inside = body.current!, touch = win.peek().matchMedia("(hover: none)").matches;
      (touch ? layer.element : inside.querySelector<HTMLElement>("[data-first]") ?? tabbable(inside)[0] ?? layer.element).focus({ preventScroll: true });
    }
    if (begun || !frame.current || !head.current) return;
    begun = true;
    const { left, top, width: wide, height: high } = room.peek(), own = frame.current.offsetHeight, across = frame.current.offsetWidth;
    box.value = { left: left + (wide - across) / 2 + (kept?.dx ?? 0), top: top + (kept?.top ?? Math.max(EDGE_PX, (high - own) * 0.4)), width: box.peek().width, height: own };
    placed.value = true;
    layer.element.setAttribute("aria-labelledby", ui.id("title"));
    drag(ui.ground, life, head.current, event => (event.target as Element).closest("button") ? null : gesture(move)());
    for (const edge of frame.current.querySelectorAll<HTMLElement>("[data-edge]")) drag(ui.ground, life, edge, gesture((from, dx, dy) => pull(from, edge.dataset.edge as Edge, dx, dy)));
  });

  let armed = false;
  return ({ title, news, foot, children }) => {
    const { left, top, width: wide } = page.value ? room.value : seen.value;
    const high = page.value ? room.value.height : height.value === null ? null : seen.value.height;
    const most = high ?? clamp(room.value.top + room.value.height - EDGE_PX - top, LEAST.height, room.value.height);
    const short = most < SHORT_BELOW_EM * letter.value, first = news.find(({ answers }) => answers);
    const style = { left: px(left), top: px(top), width: px(wide), height: high === null ? "auto" : px(high), maxHeight: px(most), visibility: placed.value ? "visible" : "hidden" };
    return [
      createElement("div", { ...ui.at("cover"), onPointerDown: () => { armed = true; }, onClick: () => { if (armed) layer.close("outside"); } }),
      createElement("section", { ...ui.at(undefined, { page: page.value, short }), ref: frame, style },
        createElement("div", ui.at("inside"),
          createElement("header", { ...ui.at("head"), ref: head },
            createElement("h2", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
            !page.value && createElement("div", { ...ui.at("move"), onKeyDown: byKey }, h(IconButton, { icon: "move", label: [ui.say("move"), ui.say("move")], toward: "start", onPress: () => {} })),
            h(IconButton, { icon: "x", label: [ui.say("close"), ui.say("close")], toward: "start", onPress: () => layer.close("closed") })),
          news.map(one => createElement("div", { ...ui.at("news", { tone: one.tone }), key: one.key, ref: one === first ? answer : undefined, role: one.tone ? "alert" : "status" },
            createElement("p", ui.at("said"), ui.say(one.text)),
            one.quote !== undefined && createElement("blockquote", ui.at("quote"), one.quote),
            one.actions && createElement("div", ui.at("choice"), one.actions))),
          createElement("div", { ...ui.at("body"), ref: body }, children)),
        foot && createElement("footer", ui.at("foot"), foot),
        !page.value && EDGES.map(edge => createElement("i", { ...ui.at("edge", { edge }), key: edge }))),
    ];
  };
});

export type Form<V extends Values> = Pick<Draft<V>, "values" | "changed" | "busy"> & { readonly fields: { readonly [K in keyof V]: State<V[K]> }; readonly layer: Layer };

export type DialogSpec<V extends Values> = {
  /** What it is about, such as `task:T-42`. The same matter is never open twice, and its draft goes by this name. */
  readonly key: string;
  readonly title: Words;
  /** What is stored. As a live value it also brings what others write while the dialog is open. */
  readonly start: V | Live<V>;
  readonly draw: (form: Form<V>) => Child;
  readonly save?: {
    readonly label: Words;
    /**
     * `changes` holds only what the member has typed: writing that alone never undoes the work of others. It runs only when he
     * has decided about every field that others have changed too. If it rejects, nothing may have been stored.
     */
    readonly run: (values: V, changes: Partial<V>) => Promise<unknown>;
    readonly refuse?: (values: V) => Words | null;
  };
  readonly width?: "small" | "medium" | "large";
  readonly onClose?: (reason: Reason) => void;
};

const words = {
  unsaved: ["没有保存。{where}", "Not saved. {where}"],
  failed: ["没有保存成功：{reason}。{where}", "Could not be saved: {reason}. {where}"],
  kept: ["输入的内容还留着。", "What you typed is kept."],
  unkept: ["这台设备存不下输入的内容，关闭程序后它就没有了。请先保存或复制。", "This device has no room for what you typed; it is gone when the program closes. Save it or copy it first."],
  newer: ["已保存；之后输入的内容还没有保存。", "Saved; what you typed since is not saved yet."],
  restored: ["这是上次没有保存的内容。", "This is what was not saved last time."],
  both: ["别人也改了你正在写的内容。", "Somebody has changed what you are writing."],
  bothTo: ["别人也改了你正在写的内容，现在是：", "Somebody has changed what you are writing. It now says:"],
  choose: ["先选好用哪一份，再保存。", "Choose which version to keep, then save."],
  mine: ["用我的", "Keep mine"],
  theirs: ["用对方的", "Take theirs"],
  saving: ["正在保存…", "Saving…"],
  again: ["重新打开", "Open again"],
  discard: ["放弃这些内容", "Discard it"],
} satisfies Record<string, Words>;

/** One matter: its draft and the dialog that shows it now. It lives as long as one of them, or words that only it still holds, are needed. */
type Matter<V extends Values> = {
  readonly draft: Draft<V>;
  readonly restored: State<boolean>;
  /** The last write took what was typed before it, and more was typed since. */
  readonly newer: State<boolean>;
  /** The member wanted to save, and something has to be put right first. */
  readonly held: State<boolean>;
  layer: Layer | null;
};
type Desk = { readonly matters: Map<string, Matter<Values>>; readonly messages: Map<string, Layer> };
const desks = new WeakMap<Host, Desk>();
const MESSAGE_MS = 10_000;
const isLive = <V extends Values>(start: V | Live<V>): start is Live<V> => typeof (start as Live<V>).peek === "function";
const quoteOf = (value: Plain) => typeof value === "string" || typeof value === "number" ? String(value) : undefined;

function deskOf(host: Host) {
  let desk = desks.get(host);
  if (!desk) desks.set(host, desk = { matters: new Map(), messages: new Map() });
  return desk;
}

/** Opens the dialog of one matter. However it closes, what was typed and not stored is still there next time. */
export function openDialog<V extends Values>(ground: Ground, owner: Life, spec: DialogSpec<V>): Layer | null {
  const { host } = ground, { matters, messages } = deskOf(host), start = isLive(spec.start) ? spec.start.peek() : spec.start;
  const known = matters.get(spec.key) as Matter<V> | undefined;
  if (known?.layer?.open) { known.layer.focus(); return known.layer; }
  messages.get(spec.key)?.close();
  known?.draft.follow(start);
  const make = (): Matter<V> => { const draft = new Draft(spec.key, start, host.keep, host.clock); return { draft, restored: state(draft.restored), newer: state(false), held: state(false), layer: null }; };
  const matter = known ?? make(), { draft, restored, newer, held } = matter, resumed = known !== undefined;
  const release = () => {
    if (!matter.layer?.open && !draft.busy.peek() && !draft.unkept.peek() && matters.get(spec.key) === matter as unknown as Matter<Values>) matters.delete(spec.key);
  };
  const where = () => draft.unkept.peek() ? words.unkept : words.kept;
  const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

  /** Said beside the page after the dialog has closed. It stays if the words would be lost with the program. */
  const tell = (text: Words) => {
    if (owner.ended) return;
    const lasting = draft.unkept.peek(), message = openLayer(ground, owner, { kind: "message", onClose: () => { if (messages.get(spec.key) === message) messages.delete(spec.key); }, draw: layer => [
      createElement("span", { class: "orbit" }, inLanguage(text, host.language.value), " "),
      h(IconButton, { icon: "undo-2", label: words.again, words: "shown", onPress: () => { layer.close(); openDialog(ground, owner, spec); } }),
      lasting && h(IconButton, { icon: "trash-2", label: words.discard, words: "shown", onPress: () => { draft.discard(); layer.close(); release(); } }),
    ] });
    if (!message) return;
    messages.set(spec.key, message);
    if (!lasting) message.life.after(MESSAGE_MS, () => message.close());
  };

  const save = async () => {
    if (!spec.save) return;
    if (spec.save.refuse?.(draft.values.peek())) { held.value = true; return; }
    if (!draft.busy.peek()) newer.value = false;
    const began = matter.layer, outcome = await draft.save(spec.save.run);
    if (outcome === "busy") return;
    held.value = outcome === "overtaken";
    if (outcome === "overtaken") return;
    restored.value = false;
    newer.value = outcome === "stored, but newer input waits";
    const now = matter.layer?.open ? matter.layer : null, failure = draft.failure.peek();
    if (failure) host.report(failure.error);
    if (outcome === "stored" && now === began) now?.close("done");
    if (outcome !== "stored" && !now) tell(failure ? fill(words.failed, { reason: reason(failure.error), where: where() }) : words.newer);
    release();
  };

  /** Everything that holds now, each for itself, so that no line hides another. */
  const news = (): News[] => {
    const lines: News[] = [], failure = draft.failure.value, refused = held.value ? spec.save?.refuse?.(draft.values.value) : null, both = draft.overtaken.value;
    if (refused) lines.push({ key: "refused", tone: "danger", answers: true, text: refused });
    if (held.value && both.length) lines.push({ key: "choose", tone: "danger", answers: true, text: words.choose });
    if (failure) lines.push({ key: "failed", tone: "danger", answers: true, text: fill(words.failed, { reason: reason(failure.error), where: draft.unkept.value ? ["", ""] : words.kept }) });
    for (const name of both) {
      const field = draft.fields[name], quote = quoteOf(field.stored.value);
      lines.push({ key: `both:${name}`, tone: "notice", text: quote === undefined ? words.both : words.bothTo, ...quote === undefined ? {} : { quote }, actions: [
        h(IconButton, { icon: "check", label: words.mine, words: "shown", onPress: () => field.insist() }),
        h(IconButton, { icon: "undo-2", label: words.theirs, words: "shown", onPress: () => field.yield() }),
      ] });
    }
    if (draft.unkept.value) lines.push({ key: "unkept", tone: "danger", text: words.unkept });
    if (newer.value && draft.changed.value) lines.push({ key: "newer", text: words.newer });
    if (resumed && draft.busy.value) lines.push({ key: "saving", text: words.saving });
    if (restored.value && draft.changed.value) lines.push({ key: "restored", text: words.restored, actions: h(IconButton, { icon: "trash-2", label: words.discard, words: "shown", onPress: () => draft.discard() }) });
    return lines;
  };

  const layer = openLayer(ground, owner, {
    kind: "dialog",
    draw: layer => h(Dialog, {
      title: spec.title, layer, place: spec.key.split(":")[0]!, width: spec.width, news: news(),
      foot: spec.save && h(IconButton, { icon: "check", label: spec.save.label, words: "shown", tone: "strong", onPress: save }),
    }, spec.draw({ fields: draft.fields, values: draft.values, changed: draft.changed, busy: draft.busy, layer })),
    onClose: reason => {
      draft.flush();
      if (reason !== "done" && reason !== "window" && !draft.busy.peek() && draft.changed.peek()) tell(fill(words.unsaved, { where: where() }));
      release();
      spec.onClose?.(reason);
    },
  });
  if (!layer) return null;
  matter.layer = layer;
  matters.set(spec.key, matter as unknown as Matter<Values>);
  const { start: stored } = spec;
  if (isLive(stored)) layer.life.effect(() => { draft.follow(stored.value); });
  layer.life.on(layer.element, "keydown", event => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || composing(event)) return;
    event.preventDefault();
    void save();
  });
  return layer;
}
