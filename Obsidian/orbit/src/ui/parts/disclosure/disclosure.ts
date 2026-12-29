import { createElement, createRef } from "preact";
import { component, state, type Child, type State } from "../../component.ts";
import type { Host } from "../../host.ts";
import { Icon } from "../../icon.ts";
import { s } from "../../schema.ts";
import type { Words } from "../../words.ts";

export type Fold = {
  readonly id: string;
  /** What is in it, in words, so that nobody has to open it to know: "3 subtasks, 1 done". */
  readonly says: Words;
  readonly draw: () => Child;
  /** Something in it still has to be done: it stands open until the person has pressed anything in this line. */
  readonly waits?: boolean | undefined;
};
/** What stands open: a part, or null where the person has folded all. Undefined: he hasn't chosen yet. */
export type Opened = string | null | undefined;

const remembered = new WeakMap<Host, Map<string, State<Opened>>>(), keyOf = (place: string) => `open:${place}`;
/** What a person has opened stays open for him: on the next item of the same kind, and after a restart. */
function openAt(host: Host, place: string): State<Opened> {
  let all = remembered.get(host);
  if (!all) remembered.set(host, all = new Map());
  let open = all.get(place);
  if (!open) {
    const kept = host.keep.read(keyOf(place)) as { readonly at?: unknown } | null | undefined, at = kept?.at;
    all.set(place, open = state<Opened>(typeof at === "string" || at === null ? at : undefined));
  }
  return open;
}

export const Disclosure = component({
  id: "disclosure",
  name: ["折叠行", "Folded line"],
  purpose: ["主要内容之外的一切收成一行，每个词说出里面有什么：“3 个子任务，完成 1 个”“2 条评论”。按一下就在下面打开，同时只开一处，并为这个人一直开着。", "Everything besides the main thing, as one line whose words say what is inside: “3 subtasks, 1 done”, “2 comments”. One press opens it below, one at a time, and it stays open for this person."],
  props: {
    /** What the line belongs to; read aloud, not shown. */
    label: s.words(),
    folds: s.own<readonly Fold[]>(),
    /** The name under which this person's choice is kept, such as `detail.task`: the same for all things of a kind. */
    place: s.text(),
    /** What the view opens instead, such as the comment to which a link leads; the next press takes over again. */
    open: s.optional(s.bound(s.own<Opened>())),
  },
  words: {},
  role: "group",
  keys: [{ press: "Enter", does: ["打开或收起", "Opens or folds it"] }, { press: " ", does: ["打开或收起", "Opens or folds it"] }],
  states: {
    folded: ["收起，一行话说出里面有什么", "Folded; one line says what is inside"],
    open: ["打开一处，其余仍收着", "One of them open, the others still folded"],
  },
}, ui => {
  const { place } = ui.props.peek(), own = openAt(ui.host, place);
  /** What stood open because it waited stays where it is while one looks, also when the last of it is done. */
  let stood: string | null = null;
  const root = createRef<HTMLElement>();
  let opened = false;
  ui.drawn(() => {
    if (!opened) return;
    opened = false;
    ui.life.frame(() => { root.current?.scrollIntoView({ block: "nearest" }); });
  });
  return ({ label, folds, open }) => {
    const has = (at: Opened) => at === null || folds.some(({ id }) => id === at), led = open?.value, chosen = own.value;
    if (stood === null || !has(stood)) stood = folds.find(({ waits }) => waits)?.id ?? null;
    const at = led !== undefined && has(led) ? led : chosen !== undefined && has(chosen) ? chosen : stood, shown = folds.find(({ id }) => id === at);
    const press = (id: string) => () => {
      opened = id !== at;
      own.value = id === at ? null : id;
      ui.host.keep.write(keyOf(place), { at: own.value });
      if (open) open.value = undefined;
    };
    return folds.length > 0 && createElement("div", { ...ui.at(undefined, { open: shown !== undefined }), ref: root, role: "group", "aria-labelledby": ui.id("label") },
      createElement("span", { class: "orbit", id: ui.id("label"), hidden: true }, ui.say(label)),
      createElement("div", ui.at("line"), folds.map(({ id, says }) => createElement("button", {
        ...ui.at("word", { open: id === at }), key: id, type: "button", id: ui.id(`word-${id}`), "data-fold": id, "aria-expanded": id === at, "aria-controls": id === at ? ui.id("body") : undefined, onClick: press(id),
      }, createElement("span", ui.at("says"), ui.say(says)), createElement(Icon, { name: "chevron-right" })))),
      shown && createElement("div", { ...ui.at("body"), key: shown.id, id: ui.id("body"), role: "region", "aria-labelledby": ui.id(`word-${shown.id}`) }, shown.draw()));
  };
});
