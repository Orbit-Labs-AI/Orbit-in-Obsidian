import { computed, signal } from "@preact/signals";
import { Component, MarkdownRenderChild, type Plugin } from "obsidian";
import { dialogs, fences, offer, Refusal, statusItems, views, ways, type Contract, type DialogData, type FenceData, type Given, type Json, type Module, type Orbit, type Point, type StatusData, type ViewData } from "../../kernel/index.ts";
import { belongs } from "../belongs.ts";
import { h, state, type Ground } from "../component.ts";
import { screens, type Host } from "../host.ts";
import { Native } from "../native.ts";
import { obsidianHost } from "../obsidian.ts";
import { openDialog } from "../parts/dialog/matter.ts";
import { arrange, type Line } from "../parts/menu/lines.ts";
import { toast } from "../parts/toast/toast.ts";
import type { Win } from "../life.ts";
import type { Language, Words } from "../words.ts";
import { noteTops, openNote } from "./note.ts";
import { Sections } from "./reading.ts";
import { presses } from "./press.ts";
import { gone, pair } from "./absence.ts";
import { isUnsaid, refusals } from "./refusal.ts";
import { giftKey, NEUTRAL, stage, taken, type Declared, type Seat } from "./stage.ts";
import { rename, reveal, typeOf, viewOf } from "./view.ts";
import { frontOf, goes, intoMenu, lacking, linesOf, Ways, type AnyWay, type Offers, type Press } from "./ways.ts";

const notReady = () => new Refusal("off", { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." });

/** Puts on the screen of Obsidian what the modules declare, and takes it away with them. It knows none of them by name. */
export class Shell extends Component {
  readonly host: Host;
  readonly #plugin: Plugin;
  readonly #language: Language;
  readonly #ending = new AbortController();
  readonly #orbit = signal<Orbit | Words | null>(null);
  readonly #given = signal<ReadonlySet<string> | null>(null);
  readonly #broken = signal<ReadonlySet<string>>(new Set());
  readonly #ways = signal<readonly AnyWay[]>([]);
  /** Counts what may change an answer about rights: they themselves, and modules that come, go or start. */
  readonly #turn = signal(0);
  readonly #declared: ReadonlyMap<unknown, Declared>;
  readonly #contracts: ReadonlyMap<string, Contract>;
  readonly #fences = new Map<Declared, () => void>();
  readonly #statusEnds = new Map<string, () => void>();
  readonly #offers = computed((): Offers | null => {
    const orbit = (this.#orbit.value, this.#turn.value, this.#running), given = this.#given.value;
    return orbit && { orbit, note: this.#note().value?.path ?? null, dialogs: [...this.#declared.values()].filter(({ what }) => what.to === dialogs && given?.has(giftKey(what))), open: ({ what }, input) => this.open(what, input as Json) };
  });
  readonly #pressed = presses(() => this.#running?.press());
  readonly #refused = refusals(() => this.#running, this.#pressed);
  readonly #note: ReturnType<typeof openNote>["now"];
  readonly #notes: ReturnType<typeof openNote>["notes"];
  readonly #sections = new Sections();
  readonly #noteTop: ReturnType<typeof noteTops>;
  #attached: AbortController | null = null;

  constructor(plugin: Plugin, modules: readonly Module[], language: Language) {
    super();
    this.#plugin = plugin;
    this.#language = language;
    this.#declared = new Map(modules.flatMap(({ of }) => (of.gives ?? []).flatMap(what => "kind" in what && [views, dialogs, fences].includes(what.to as typeof views)
      ? [[what, { module: of.id, what: what as Declared["what"] }] as const] : [])));
    this.#contracts = new Map(modules.map(({ of }) => [of.id, of]));
    this.host = obsidianHost(plugin.app, {
      language: signal(language), leaving: this.#ending.signal,
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
      report: (error, at) => {
        if (isUnsaid(error)) console.error(error);
        if (at) this.#refused(error, at);
      },
    });
    ({ now: this.#note, notes: this.#notes } = openNote(plugin.app, this.host.life, this.#sections));
    this.#noteTop = noteTops(plugin.app, this.host, this.host.life);
  }

  get #running(): Orbit | null { const now = this.#orbit.peek(); return now === null || Array.isArray(now) ? null : now as Orbit; }
  /** Whether this is for the workspace that is open. Until that is known, a block is the text that it is without us and a view names nothing. */
  readonly #belongs = ({ module, what }: Declared) => {
    const orbit = (this.#orbit.value, this.#running);
    return belongs(orbit?.me.workspace.kind, id => this.#contracts.get(id) ?? (orbit?.parts().some(one => one.id === id) ? orbit.part(id).of : undefined), module, what.when);
  };
  /** The window in which the person is now. */
  get here(): Ground { return { ...this.host.home, win: signal(activeWindow as Win) }; }

  /** For the setup of the kernel: what a module gets that opens something itself. */
  get service() {
    const shell = this;
    return offer(screens, {
      host: this.host,
      get here() { return shell.here; },
      get note() { return shell.#note(); },
      notes: this.#notes,
      stay: until => {
        if (!shell.#running) throw notReady();
        return shell.#running.stay(shell.#running.me, until);
      },
      pressed: this.#pressed,
      open: (what, input) => this.open(what, input),
      lines: (at, about) => this.#lines(at, about),
      noteTop: setup => this.#noteTop(setup),
    });
  }
  /** What a person's own act did not do, and nobody has taken the answer. */
  readonly refused = (error: unknown) => { this.host.report(error, this.here); };

  say(text: Words) { toast(this.host.home, { key: text[1], text, tone: "warn" }); }

  override onload() {
    const { app } = this.#plugin, { viewRegistry } = app as unknown as { viewRegistry: { viewByType: object } }, commands = new Ways(this.#plugin, this.#language,
      () => this.#offers.value, (way, event) => { this.#told(this.#press(way, undefined, event)); });
    const shown: (readonly [Declared, readonly string[]])[] = [], { life } = this.host;
    for (const declared of this.#declared.values()) {
      const { what } = declared;
      if (what.to === views) {
        const { type } = what.data as ViewData, View = viewOf(declared, () => this.#language, () => this.#belongs(declared), this.#stage);
        const types = [typeOf(declared), ...type && !Object.hasOwn(viewRegistry.viewByType, type) ? [type] : []];
        for (const one of types) this.#plugin.registerView(one, leaf => new View(leaf));
        if (!this.#belongs(declared)) shown.push([declared, types]);
      } else if (what.to === fences) life.effect(() => { this.#fence(declared, this.#belongs(declared) === true); });
    }
    this.#plugin.registerMarkdownPostProcessor(this.#sections.hear);
    const names = () => { for (const [declared, types] of shown) rename(app, types, declared, this.#language, this.#belongs(declared) === true); };
    life.effect(names);
    app.workspace.onLayoutReady(() => { if (!life.ended) names(); });
    this.registerEvent(app.workspace.on("layout-change", names));
    life.own(() => { commands.show([]); for (const declared of [...this.#fences.keys()]) this.#fence(declared, false); });
    life.effect(() => { commands.show(this.#ways.value); });
    life.on(window as Win, "unhandledrejection", event => {
      if (!(event.reason instanceof Refusal)) return;
      event.preventDefault();
      this.refused(event.reason);
    });
    this.registerEvent(app.workspace.on("file-menu", (menu, { path }) => intoMenu(menu, arrange(this.#lines("file", { path })), this.#language, this.#choose)));
    this.registerEvent(app.workspace.on("editor-menu", (menu, _, { file }) => { if (file) intoMenu(menu, arrange(this.#lines("editor", { path: file.path })), this.#language, this.#choose); }));
  }
  override onunload() { this.#attached?.abort(); this.#ending.abort(); }

  /** The kernel runs, or runs again. */
  attach(orbit: Orbit) {
    this.detach();
    const attached = this.#attached = new AbortController(), stay = orbit.stay(orbit.me, attached.signal), kinds = signal<Partial<Record<string, readonly string[]>>>({});
    this.#orbit.value = orbit;
    for (const point of [views, dialogs, fences] as Point[]) stay.items(point, items => {
      kinds.value = { ...kinds.peek(), [point.id]: items.map(({ id }) => giftKey({ kind: point.gives!, id })) };
      const all = Object.values(kinds.peek());
      if (all.length === 3) this.#given.value = new Set(all.flatMap(one => one ?? []));
    });
    stay.items(ways, items => { this.#ways.value = items; });
    if (typeof this.#plugin.addStatusBarItem === "function") {
      stay.items(statusItems, items => {
        const active = new Set(items.map(one => one.id));
        for (const [id, end] of [...this.#statusEnds]) {
          if (!active.has(id)) { end(); this.#statusEnds.delete(id); }
        }
        for (const item of items) {
          if (this.#statusEnds.has(item.id)) continue;
          const el = this.#plugin.addStatusBarItem();
          el.classList.add("mod-clickable", "orbit-status-item");
          el.style.display = "none";
          const data = item.data as StatusData;
          const stopClick = this.host.life.on(el, "click", () => { if (data.opens) void this.open(data.opens).catch(err => this.host.report(err, this.here)); });
          const sub = new AbortController();
          const itemStay = orbit.stay(orbit.me, AbortSignal.any([attached.signal, sub.signal]));
          const show = (next: { readonly words: string; readonly tone?: "quiet" | "attention" }) => {
            el.textContent = next.words;
            el.style.display = next.words ? "" : "none";
            el.dataset["tone"] = next.tone ?? "quiet";
          };
          void (item.code ? Promise.resolve(item.code) : item.load()).then(fn => {
            if (!sub.signal.aborted && typeof fn === "function") fn(itemStay, show);
          }).catch(err => this.host.report(err, this.here));
          this.#statusEnds.set(item.id, () => { sub.abort(); stopClick(); el.remove(); });
        }
      });
    }
    stay.rights(() => { this.#turn.value += 1; });
    stay.modules(all => { this.#turn.value += 1; this.#broken.value = new Set(all.filter(one => one.state === "failed").map(({ of }) => of.id)); });
  }
  /** There is no kernel now; with words, because it could not open. */
  detach(why: Words | null = null) {
    for (const end of this.#statusEnds.values()) end();
    this.#statusEnds.clear();
    this.#attached?.abort();
    this.#orbit.value = why;
    this.#given.value = null;
    this.#ways.value = [];
    this.#broken.value = new Set();
  }

  /** Shows a declared view or dialog, or brings it forward if it is open already. */
  async open(what: Given, input?: Json): Promise<void> {
    const declared = this.#declared.get(what);
    if (!declared) throw new Error(`${what.id} is given by no module`);
    if (!this.#belongs(declared)) throw this.#running ? gone() : notReady();
    const type = (what.data as ViewData | DialogData).input, found = taken(type, input);
    if (!found.ok) throw lacking(declared.what.name);
    if (what.to === views) await reveal(this.#plugin.app, declared, found.value);
    else this.#dialog(declared, found.value);
  }

  readonly #stage = (place: HTMLElement, declared: Declared, seat: Seat) => stage(this.host, {
    belongs: this.#belongs, orbit: this.#orbit, given: this.#given, broken: this.#broken, turn: this.#turn, go: (way, event) => this.#press(way, undefined, event),
    front: module => { const offers = this.#offers.value; return offers ? frontOf(offers, this.#ways.value, module) : undefined; },
  }, this.#pressed, place, declared, seat);

  #dialog(declared: Declared, input: unknown) {
    const { what } = declared, given = state(pair(what.name)), title = computed((): Words => this.#belongs(declared) ? given.value : [NEUTRAL.title, NEUTRAL.title]), ending = new AbortController(), { host, here } = this;
    const layer = openDialog(here, host.life, {
      key: input === undefined ? what.id : `${what.id}:${JSON.stringify(input)}`, width: (what.data as DialogData).size, start: {},
      get title() { return title.value; },
      draw: () => h(Native, { mount: (place: HTMLElement) => this.#stage(place, declared, {
        signal: ending.signal, input, title: words => { given.value = [words, words]; }, close: () => layer?.close("done"),
        draw: (code, screen, stay) => code(screen, stay),
      }) }),
      onClose: () => ending.abort(),
    });
  }

  /** Obsidian takes a block back only when what registered it unloads, so each has an owner of its own. It draws the open notes anew by itself. */
  #fence(declared: Declared, stands: boolean) {
    const known = this.#fences.get(declared);
    if (stands === Boolean(known)) return;
    this.#fences.delete(declared);
    if (known) return known();
    const { fence } = declared.what.data as FenceData, ends: (() => unknown)[] = [];
    const owner = Object.create(this.#plugin, { register: { value: (end: () => unknown) => { ends.push(end); } } }) as Plugin;
    this.#fences.set(declared, () => { for (const end of ends) end(); });
    owner.registerMarkdownCodeBlockProcessor(fence, (text, place, context) => {
      const ending = new AbortController(), child = new MarkdownRenderChild(place);
      child.register(() => ending.abort());
      context.addChild(child);
      this.#stage(place, declared, { signal: ending.signal, input: undefined, density: "inline", title() {}, close() {}, draw: (code, screen, stay) => code(text, screen, stay) });
    });
  }

  #lines(at: string, about?: Json) {
    const all = this.#ways.value, offers = this.#offers.value;
    return offers ? linesOf(offers, all, at, about, this.#press) : [];
  }
  readonly #press: Press = async (way, about, event) => {
    const offers = this.#offers.peek(), go = offers ? goes(offers, way, about) : notReady();
    if (go instanceof Refusal) throw go;
    await go(this.#pressed(event));
  };
  #told(work: Promise<unknown>) { const { here } = this; work.catch(error => this.host.report(error, here)); }
  readonly #choose = (line: Line, event: Event) => {
    const { here } = this;
    this.#told((async () => { await line.onPress({ at: here.win.peek().document.body, ground: here, life: this.host.life, event }); })());
  };
}
