import { computed } from "@preact/signals";
import { createElement, createRef } from "preact";
import { component, h, state, type Child, type Ground } from "../../component.ts";
import { drag } from "../../drag.ts";
import { Draft, type Values } from "../../draft.ts";
import type { Host } from "../../host.ts";
import { openLayer, roomOf, tabbable, type Layer, type Reason } from "../../layers.ts";
import type { Life } from "../../life.ts";
import { clamp, fit, px, stretch, type Box, type Edge } from "../../place.ts";
import { s } from "../../schema.ts";
import { fill, type Words } from "../../words.ts";
import { IconButton } from "../icon-button/icon-button.ts";

const WIDTH_PX = { small: 420, medium: 640, large: 920 }, LEAST = { width: 300, height: 180 };
const PAGE_BELOW_PX = 600, EDGE_PX = 8, STEP_PX = 16;
const EDGES: readonly Edge[] = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];
type Kept = { readonly dx: number; readonly top: number; readonly width: number; readonly height: number | null };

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
    news: s.optional(s.slot()),
    trouble: s.preset(s.flag(), false),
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
  },
}, ui => {
  const { layer, place, width } = ui.props.peek(), { life, host } = ui, win = ui.ground.win.peek();
  const frame = createRef<HTMLElement>(), head = createRef<HTMLElement>(), body = createRef<HTMLElement>();
  const key = `place:${place}`, found = host.keep.read(key), kept = isKept(found) ? found : null;
  const room = state(roomOf(win)), page = computed(() => room.value.width < PAGE_BELOW_PX);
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

  const look = () => { room.value = roomOf(win); };
  life.on(win, "resize", look);
  if (win.visualViewport) for (const type of ["resize", "scroll"]) life.on(win.visualViewport as EventTarget, type, look);
  let begun = false, focused = false;
  ui.drawn(() => {
    if (placed.peek() && !focused && frame.current?.style.visibility === "visible") {
      focused = true;
      const inside = body.current!, touch = win.matchMedia("(hover: none)").matches;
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
  return ({ title, news, trouble, foot, children }) => {
    const { left, top, width: wide } = page.value ? room.value : seen.value;
    const high = page.value ? room.value.height : height.value === null ? null : seen.value.height;
    const most = high ?? clamp(room.value.top + room.value.height - EDGE_PX - top, LEAST.height, room.value.height);
    const style = { left: px(left), top: px(top), width: px(wide), height: high === null ? "auto" : px(high), maxHeight: px(most), visibility: placed.value ? "visible" : "hidden" };
    return [
      createElement("div", { ...ui.at("cover"), onPointerDown: () => { armed = true; }, onClick: () => { if (armed) layer.close("outside"); } }),
      createElement("section", { ...ui.at(undefined, { page: page.value }), ref: frame, style },
        createElement("header", { ...ui.at("head"), ref: head },
          createElement("h2", { ...ui.at("title"), id: ui.id("title") }, ui.say(title)),
          !page.value && createElement("span", { onKeyDown: byKey }, h(IconButton, { icon: "move", label: [ui.say("move"), ui.say("move")], toward: "start", onPress: () => {} })),
          h(IconButton, { icon: "x", label: [ui.say("close"), ui.say("close")], toward: "start", onPress: () => layer.close("outside") })),
        news && createElement("div", { ...ui.at("news", { tone: trouble ? "danger" : null }), role: trouble ? "alert" : "status" }, news),
        createElement("div", { ...ui.at("body"), ref: body }, children),
        foot && createElement("footer", ui.at("foot"), foot),
        !page.value && EDGES.map(edge => createElement("i", { ...ui.at("edge", { edge }), key: edge }))),
    ];
  };
});

export type Form<V extends Values> = Pick<Draft<V>, "fields" | "values" | "changed" | "busy"> & { readonly layer: Layer };

export type DialogSpec<V extends Values> = {
  /** What it is about, such as `task:T-42`. The same matter is never open twice, and its draft goes by this name. */
  readonly key: string;
  readonly title: Words;
  readonly start: V;
  readonly draw: (form: Form<V>) => Child;
  readonly save?: { readonly label: Words; readonly run: (values: V) => Promise<unknown>; readonly refuse?: (values: V) => Words | null };
  readonly width?: "small" | "medium" | "large";
  readonly onClose?: (reason: Reason) => void;
};

const words = {
  kept: ["没有保存，输入的内容还留着。", "Not saved; what you typed is kept."],
  failed: ["没有保存成功：{reason}。输入的内容还留着。", "Could not be saved: {reason}. What you typed is kept."],
  newer: ["已保存；之后输入的内容还没有保存。", "Saved; what you typed since is not saved yet."],
  restored: ["这是上次没有保存的内容。", "This is what was not saved last time."],
  again: ["重新打开", "Open again"],
  discard: ["放弃这些内容", "Discard it"],
} satisfies Record<string, Words>;

const opened = new WeakMap<Host, Map<string, Layer>>();
const MESSAGE_MS = 10_000;

/** Opens the dialog of one matter. However it closes, what was typed and not stored is still there next time. */
export function openDialog<V extends Values>(ground: Ground, owner: Life, spec: DialogSpec<V>): Layer | null {
  const { host } = ground;
  let all = opened.get(host);
  if (!all) opened.set(host, all = new Map());
  const there = all.get(spec.key);
  if (there?.open) { there.focus(); return there; }

  const draft = new Draft(spec.key, spec.start, host.keep, host.clock);
  const news = state<Words | null>(draft.restored ? words.restored : null), trouble = state(false);
  const tell = (text: Words) => {
    if (owner.ended) return;
    const message = openLayer(ground, owner, { kind: "message", draw: layer => [
      createElement("span", { class: "orbit" }, text[host.language.value === "zh" ? 0 : 1], " "),
      h(IconButton, { icon: "undo-2", label: words.again, words: "shown", onPress: () => { layer.close(); openDialog(ground, owner, spec); } }),
    ] });
    message?.life.after(MESSAGE_MS, () => message.close());
  };
  const save = async (layer: Layer) => {
    const refused = spec.save?.refuse?.(draft.values.peek());
    if (!spec.save || refused) { if (refused) { news.value = refused; trouble.value = true; } return; }
    news.value = null;
    trouble.value = false;
    const outcome = await draft.save(spec.save.run);
    if (outcome === "busy") return;
    if (outcome === "stored") { if (layer.open) layer.close("done"); return; }
    const failure = draft.failure.peek(), reason = failure instanceof Error ? failure.message : String(failure);
    const text = outcome === "failed" ? fill(words.failed, { reason }) : words.newer;
    if (outcome === "failed") host.report(failure);
    if (!layer.open) return tell(text);
    news.value = text;
    trouble.value = outcome === "failed";
  };

  const layer = openLayer(ground, owner, {
    kind: "dialog",
    draw: layer => h(Dialog, {
      title: spec.title, layer, place: spec.key.split(":")[0]!, width: spec.width, trouble: trouble.value,
      news: news.value && [
        createElement("span", { class: "orbit" }, news.value[host.language.value === "zh" ? 0 : 1]),
        news.value === words.restored && h(IconButton, { icon: "trash-2", label: words.discard, words: "shown", onPress: () => { draft.discard(); news.value = null; } }),
      ],
      foot: spec.save && h(IconButton, { icon: "check", label: spec.save.label, words: "shown", tone: "strong", onPress: () => save(layer) }),
    }, spec.draw({ fields: draft.fields, values: draft.values, changed: draft.changed, busy: draft.busy, layer })),
    onClose: reason => {
      draft.flush();
      if (reason !== "done" && !draft.busy.peek() && draft.changed.peek() && reason !== "window") tell(words.kept);
      spec.onClose?.(reason);
    },
  });
  if (!layer) return null;
  all.set(spec.key, layer);
  layer.life.own(() => { if (all.get(spec.key) === layer) all.delete(spec.key); });
  let first = true;
  layer.life.effect(() => { draft.values.value; if (first) first = false; else draft.touch(); });
  layer.life.on(layer.element, "keydown", event => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
    event.preventDefault();
    void save(layer);
  });
  return layer;
}
