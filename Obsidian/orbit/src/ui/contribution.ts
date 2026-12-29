import { createElement, createRef } from "preact";
import type { Draw, Screen } from "../kernel/index.ts";
import { component, state } from "./component.ts";
import type { Host, Screens } from "./host.ts";
import type { Life } from "./life.ts";
import { Native } from "./native.ts";
import { FailedState, type FailedExit } from "./parts/failed-state/failed-state.ts";
import { LoadingState } from "./parts/loading-state/loading-state.ts";
import { s } from "./schema.ts";

/** A place in a view of ours where another module draws, with a stay of its own: whatever the drawing follows ends when the place goes, not when the view does. */
export const Contribution = component({
  id: "contribution",
  name: ["其他模块画的内容", "Drawn by another module"],
  purpose: ["在自己的视图里留一处，由另一个模块来画；它还在准备或没能画出来时，这里说明情况，周围照常。", "A place in a view where another module draws. While that module starts, or when it could not draw, the place says so and what stands around it goes on."],
  props: {
    /** What the kernel gives for a contribution. Another one needs another `key`. */
    of: s.own<{ readonly module: string; load(): Promise<Draw> }>(),
    ui: s.own<Pick<Screens, "again" | "pressed" | "stay">>(),
    /** What the drawing finds as `screen.input`. */
    input: s.optional(s.own<unknown>()),
    /** Said when nothing could be drawn: what is missing and what is still there. */
    cause: s.words(),
    density: s.preset(s.choice("page", "inline"), "page"),
    exits: s.optional(s.own<readonly FailedExit[]>()),
    onClose: s.optional(s.act()),
  },
  words: { again: ["再试一次", "Try again"] },
  role: "group",
  keys: [],
  states: { rest: ["画好了", "Drawn"], loading: ["那个模块还在准备", "The other module is starting"], failed: ["没有画出来，周围照常", "Nothing could be drawn; what stands around it goes on"] },
}, ui => {
  const root = createRef<HTMLElement>(), started = state(false), failed = state<{ readonly why: unknown } | null>(null);
  const mount = (el: HTMLElement, life: Life) => {
    const { of, ui: program, input } = ui.props.peek(), { host } = ui.ground, end = new AbortController();
    const screen: Screen & { readonly host: Host } = { el, signal: end.signal, input, host, title() {}, close: () => { ui.props.peek().onClose?.(); }, pressed: event => program.pressed(event) };
    life.own(() => { end.abort(); });
    void of.load().then(draw => {
      if (end.signal.aborted) return;
      started.value = true;
      return draw(screen, program.stay(end.signal));
    }).catch((why: unknown) => {
      if (end.signal.aborted) return;
      host.report(why);
      failed.value = { why };
    });
  };
  const again = () => {
    const { of, ui: program } = ui.props.peek();
    root.current?.focus({ preventScroll: true });
    program.again(of.module);
    started.value = false;
    failed.value = null;
  };
  return ({ of, cause, density, exits }) => createElement("div", { ...ui.at(undefined, { density }), ref: root, tabIndex: -1 }, failed.value
    ? createElement(FailedState, {
      cause, density, live: "alert", details: { raw: failed.value.why instanceof Error ? failed.value.why.message : String(failed.value.why), module: of.module },
      retry: { label: ui.words("again"), onPress: again }, ...exits && { exits },
    })
    : [!started.value && createElement(LoadingState, { key: "loading", deadline: 0, kind: density === "page" ? "skeleton" : "inline" }), createElement(Native, { key: "place", mount })]);
});
