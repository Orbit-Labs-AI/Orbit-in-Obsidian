import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals";
import { Component, createContext, createElement, type ComponentChildren, type ComponentClass, type VNode } from "preact";
import { Field } from "./draft.ts";
import type { Host } from "./host.ts";
import type { Line } from "./parts/menu/lines.ts";
import { Life, type Around } from "./life.ts";
import type { Drawn, Given, Props } from "./schema.ts";
import { assertWords, inLanguage, type NonBlank, type NonEmptyWords, type Words } from "./words.ts";

/** What a module may place in a slot: components, nothing, or a list of them — never a bare string. */
export type Child = VNode<any> | null | undefined | boolean | readonly Child[];
type Dictionary = Readonly<Record<string, Words>>;
type States = Readonly<Record<string, string | number | boolean | null | undefined>>;
type Key = { readonly press: string; readonly does: Words };

/** Everything that is known about a component, written once: types, gallery, checks, wiki and agents read it here. */
export type Declaration<P extends Props = Props, W extends Dictionary = Dictionary> = {
  /** Also the name of its class: `orbit-<id>`. */
  readonly id: string;
  readonly name: Words;
  readonly purpose: Words;
  readonly props: P;
  /** Words that the component itself says. */
  readonly words: W;
  /** What it is for a screen reader. */
  readonly role: string;
  readonly keys: readonly Key[];
  /** The states it can be in; every one is shown by at least one example. */
  readonly states: Dictionary;
};

/** Where a tree of components stands: its program and its window. */
export type Ground = Around & {
  readonly host: Host;
  readonly places?: Live<readonly Line[]>;
  /** Ends with the view. It owns a dialog, which stays when the button that opened it is drawn no longer. */
  readonly view: Life;
};

/** Written once: the gallery shows it, the checks run on it, the wiki prints it. */
export type Example = {
  readonly name: Words;
  /** The states of the component that can be seen here. */
  readonly shows: readonly string[];
  readonly draw: (ground: Ground, life: Life) => Child;
  /** The component itself comes after a press on the first button. */
  readonly press?: true;
  /** Height of the view into which the example is mounted, as a pane has one. */
  readonly height?: string;
  /** A person opens a second column beside the first one here, which the one-centre check allows from 900 px on. */
  readonly beside?: true;
};
export const Standing = createContext<Ground | null>(null);

export function brokenView(ground: Ground, retry: () => void): VNode {
  const language = ground.host.language.value;
  return createElement("p", { class: "orbit orbit-broken", role: "alert" },
    inLanguage(["这一部分没有显示出来。", "This part could not be shown."], language),
    createElement("button", { type: "button", class: "orbit orbit-broken-again", onClick: retry }, inLanguage(["再试一次", "Try again"], language)));
}

export type Ui<P extends Props, W extends Dictionary> = {
  readonly life: Life;
  readonly ground: Ground;
  readonly host: Host;
  /** The current properties, for code outside the drawing. */
  readonly props: ReadonlySignal<Drawn<P>>;
  say(words: Words | (keyof W & string)): string;
  /** A pair of its own words, for a component below it. */
  words(name: keyof W & string): Words;
  id(part: string): string;
  /** The class of a part and its states as data attributes. */
  at(part?: string, states?: States): { readonly class: string };
  /** Runs after every drawing, when the page is up to date. */
  drawn(run: () => void): void;
};

export type Part<G> = ComponentClass<G> & { readonly declaration: Declaration };

let drawing: string | null = null;
let serial = 0;

/** A value that can be written, and one that can only be read. What reads its `value` while drawing is drawn again when it changes. */
export type State<T> = Signal<T>;
export type Live<T> = ReadonlySignal<T>;

/** A value that follows from others. */
export const derived = <T>(work: () => T): Live<T> => computed(work);
/** Several changes that are seen as one. */
export const together = <T>(change: () => T): T => batch(change);

/** A value that the interface follows. It belongs into the setup: made while drawing it would be new, and empty, every time. */
export function state<T>(start: T): State<T> {
  if (drawing) throw new Error(`${drawing}: state() belongs into the setup, not into the drawing`);
  return signal(start);
}

/** Runs `setup` once for each place where the component stands; what it returns draws whenever something it read has changed. */
export function component<const P extends Props, const W extends Dictionary>(
  declaration: Declaration<P, W>,
  setup: (ui: Ui<P, W>) => (props: Drawn<P>) => ComponentChildren,
): Part<Given<P>> {
  const root = `orbit-${declaration.id}`;
  const entries = Object.entries(declaration.props);
  const presets = entries.filter(([, schema]) => "default" in schema);
  const wordsProps = entries.filter(([, schema]) => schema["x-orbit"] === "words").map(([name]) => name);
  const iconProps = entries.filter(([, schema]) => schema["x-orbit"] === "icon").map(([name]) => name);
  const boundProps = entries.filter(([, schema]) => schema["x-orbit"] === "bound").map(([name]) => name);
  /** A control with a label tells the field of a draft how the member knows it. */
  const call = (props: Record<string, unknown>) => {
    if (!wordsProps.includes("label") || !props.label) return;
    for (const name of boundProps) { const field = props[name]; if (field instanceof Field && !field.called.peek()) field.called.value = props.label as Words; }
  };
  const complete = (given: Given<P>) => {
    const props: Record<string, unknown> = { ...given };
    for (const [name, schema] of presets) if (props[name] === undefined) props[name] = schema.default;
    for (const name of wordsProps) if (props[name] !== undefined) assertWords(props[name] as Words, `${declaration.id}.${name}`);
    for (const name of iconProps) if (props[name] !== undefined && (typeof props[name] !== "string" || !props[name].trim())) throw new Error(`${declaration.id}.${name}: icon must not be empty`);
    return props as Drawn<P>;
  };

  class Instance extends Component<Given<P>> {
    static override contextType = Standing;
    static override displayName = declaration.id;
    static declaration = declaration;
    readonly #ground: Ground;
    readonly #props: Signal<Drawn<P>>;
    readonly #name: string;
    #life: Life;
    #after: (() => void)[] = [];
    #draw: ((props: Drawn<P>) => ComponentChildren) | null = null;
    #broken = false;
    #raw: Given<P>;

    constructor(given: Given<P>, context: Ground | null) {
      super(given, context);
      if (!context) throw new Error(`${declaration.id} stands outside of mount()`);
      this.#ground = context;
      this.#name = `${root}-${++serial}`;
      this.#life = new Life(context);
      this.#raw = given;
      let initial: Drawn<P> | null = null;
      try { initial = complete(given); } catch (error) {
        this.#props = signal(given as unknown as Drawn<P>);
        this.#fail(error);
        return;
      }
      this.#props = signal(initial);
      this.#start();
    }

    #start() {
      this.#after = [];
      const { host } = this.#ground;
      try {
        this.#draw = setup({
          life: this.#life, ground: this.#ground, host, props: computed(() => this.#props.value),
          say: words => inLanguage(typeof words === "string" ? declaration.words[words]! : words, host.language.value),
          words: name => declaration.words[name]!,
          id: part => `${this.#name}-${part}`,
          at: (part, states) => attributes(part ? `${root}-${part}` : root, states),
          drawn: run => { this.#after.push(run); },
        });
        this.#broken = false;
      } catch (error) {
        this.#fail(error);
      }
    }

    #fail(error: unknown) {
      this.#life.end();
      this.#after = [];
      this.#draw = null;
      this.#broken = true;
      this.#ground.report(error);
    }

    #retry = () => {
      this.#life = new Life(this.#ground);
      try { this.#props.value = complete(this.#raw); } catch (error) {
        this.#fail(error);
        this.forceUpdate();
        return;
      }
      this.#start();
      this.forceUpdate();
    };

    override componentWillReceiveProps(next: Given<P>) {
      this.#raw = next;
      try { this.#props.value = complete(next); } catch (error) { this.#fail(error); }
    }
    override componentDidMount() { if (!this.#broken) this.#drawn(); }
    override componentDidUpdate() { if (!this.#broken) this.#drawn(); }
    override componentWillUnmount() { this.#life.end(); }

    override render(): ComponentChildren {
      if (this.#broken || !this.#draw) return brokenView(this.#ground, this.#retry);
      const outer = drawing;
      drawing = declaration.id;
      try { return this.#draw(this.#props.peek()); }
      catch (error) {
        this.#fail(error);
        return brokenView(this.#ground, this.#retry);
      } finally { drawing = outer; }
    }

    #drawn() {
      call(this.#props.peek());
      for (const run of this.#after) try { run(); } catch (error) { this.#ground.report(error); }
    }
  }
  return Instance as unknown as Part<Given<P>>;
}

function attributes(name: string, states: States = {}) {
  const all: Record<string, unknown> = { class: `orbit ${name}` };
  for (const [state, value] of Object.entries(states)) all[`data-${state}`] = value === true ? "" : value === false ? null : value;
  return all as { class: string };
}

type Kids<G> = "children" extends keyof G ? readonly Child[] : readonly [];
type CheckedProp<K, Expected, Value> =
  [Exclude<Expected, undefined>] extends [Words]
    ? Value extends readonly [string, string] ? NonEmptyWords<Value> : Expected
    : K extends "icon"
      ? Value extends string ? NonBlank<Value> : Expected
      : Expected;
type CheckedProps<G extends object, P> = {
  readonly [K in keyof P]: K extends keyof Omit<G, "children">
    ? CheckedProp<K, Omit<G, "children">[K], P[K]>
    : K extends "key"
      ? string | number | undefined
      : never;
};

/**
 * Puts components together. Modules get only this: it takes components, no tags, so what a member sees
 * is made of the design system or does not compile.
 */
export const h = createElement as unknown as <
  G extends object,
  const P extends Omit<G, "children"> & { readonly key?: string | number },
>(part: Part<G>, props: P & CheckedProps<G, P>, ...children: Kids<G>) => VNode;
