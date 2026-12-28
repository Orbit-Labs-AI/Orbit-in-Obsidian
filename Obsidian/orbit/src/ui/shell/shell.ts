import { computed, signal } from "@preact/signals";
import { Component, MarkdownRenderChild, type Plugin } from "obsidian";
import { dialogs, fences, offer, Refusal, views, ways, type DialogData, type FenceData, type Given, type Json, type Module, type Orbit, type Point, type ViewData } from "../../kernel/index.ts";
import { h, state, type Ground } from "../component.ts";
import { screens, type Host } from "../host.ts";
import { Native } from "../native.ts";
import { obsidianHost } from "../obsidian.ts";
import { openDialog } from "../parts/dialog/matter.ts";
import { arrange, type Line } from "../parts/menu/lines.ts";
import { toast } from "../parts/toast/toast.ts";
import type { Win } from "../life.ts";
import type { Language, Words } from "../words.ts";
import { openNote } from "./note.ts";
import { presses } from "./press.ts";
import { isUnsaid, pair, refusals } from "./refusal.ts";
import { giftKey, stage, taken, type Declared, type Seat } from "./stage.ts";
import { reveal, typeOf, viewOf } from "./view.ts";
import { intoMenu, linesOf, runs, Ways, type AnyWay, type Offers } from "./ways.ts";

const missing: Words = ["打开它还缺少内容：{what}", "Something is missing to open it: {what}"];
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
  readonly #declared: ReadonlyMap<unknown, Declared>;
  readonly #pressed = presses(() => this.#running?.press());
  readonly #refused = refusals(() => this.#running, this.#pressed);
  readonly #note: ReturnType<typeof openNote>;
  #attached: AbortController | null = null;

  constructor(plugin: Plugin, modules: readonly Module[], language: Language) {
    super();
    this.#plugin = plugin;
    this.#language = language;
    this.#declared = new Map(modules.flatMap(({ of }) => (of.gives ?? []).flatMap(what => "kind" in what && [views, dialogs, fences].includes(what.to as typeof views)
      ? [[what, { module: of.id, what: what as Declared["what"] }] as const] : [])));
    this.host = obsidianHost(plugin.app, {
      language: signal(language), leaving: this.#ending.signal,
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
      report: (error, at) => {
        if (isUnsaid(error)) console.error(error);
        if (at) this.#refused(error, at);
      },
    });
    this.#note = openNote(plugin.app, this.host.life);
  }

  get #running(): Orbit | null { const now = this.#orbit.peek(); return now === null || Array.isArray(now) ? null : now as Orbit; }
  /** The window in which the person is now. */
  get here(): Ground { return { ...this.host.home, win: signal(activeWindow as Win) }; }

  /** For the setup of the kernel: what a module gets that opens something itself. */
  get service() {
    return offer(screens, { for: ({ signal }) => {
      const shell = this;
      return {
        host: this.host,
        get here() { return shell.here; },
        get note() { return shell.#note(); },
        stay: until => {
          if (!shell.#running) throw notReady();
          return shell.#running.stay(shell.#running.me, AbortSignal.any([until, signal]));
        },
        pressed: this.#pressed,
        open: (what, input) => this.open(what, input),
        lines: (at, about) => this.#lines(at, about),
      };
    } });
  }
  /** What a person's own act did not do, and nobody has taken the answer. */
  readonly refused = (error: unknown) => { this.host.report(error, this.here); };

  say(text: Words) { toast(this.host.home, { key: text[1], text, tone: "warn" }); }

  override onload() {
    const { app } = this.#plugin, { viewRegistry } = app as unknown as { viewRegistry: { viewByType: object } }, commands = new Ways(this.#plugin, this.#language,
      way => { const offers = this.#offers; return offers !== null && runs(offers, way) !== null; }, (way, event) => { void this.#run(way, event); });
    for (const declared of this.#declared.values()) {
      const { what } = declared;
      if (what.to === views) {
        const { type } = what.data as ViewData, View = viewOf(declared, () => this.#language, this.#stage);
        for (const one of [typeOf(declared), ...type && !Object.hasOwn(viewRegistry.viewByType, type) ? [type] : []]) this.#plugin.registerView(one, leaf => new View(leaf));
      } else if (what.to === fences) this.#fence(declared);
    }
    const { life } = this.host;
    life.own(() => commands.show([]));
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
    stay.modules(all => { this.#broken.value = new Set(all.filter(one => one.state === "failed").map(({ of }) => of.id)); });
  }
  /** There is no kernel now; with words, because it could not open. */
  detach(why: Words | null = null) {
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
    const type = (what.data as ViewData | DialogData).input, found = taken(type, input);
    if (!found.ok) throw new Refusal("invalid", { zh: missing[0].replace("{what}", declared.what.name.zh), en: missing[1].replace("{what}", declared.what.name.en) });
    if (what.to === views) await reveal(this.#plugin.app, declared, found.value);
    else this.#dialog(declared, found.value);
  }

  readonly #stage = (place: HTMLElement, declared: Declared, seat: Seat) => stage(this.host, { orbit: this.#orbit, given: this.#given, broken: this.#broken }, this.#pressed, place, declared, seat);

  #dialog(declared: Declared, input: unknown) {
    const { what } = declared, title = state(pair(what.name)), ending = new AbortController(), { host, here } = this;
    const layer = openDialog(here, host.life, {
      key: input === undefined ? what.id : `${what.id}:${JSON.stringify(input)}`, width: (what.data as DialogData).size, start: {},
      get title() { return title.value; },
      draw: () => h(Native, { mount: (place: HTMLElement) => this.#stage(place, declared, {
        signal: ending.signal, input, title: words => { title.value = [words, words]; }, close: () => layer?.close("done"),
        draw: (code, screen, stay) => code(screen, stay),
      }) }),
      onClose: () => ending.abort(),
    });
  }

  #fence(declared: Declared) {
    const { fence } = declared.what.data as FenceData;
    this.#plugin.registerMarkdownCodeBlockProcessor(fence, (text, place, context) => {
      const ending = new AbortController(), child = new MarkdownRenderChild(place);
      child.register(() => ending.abort());
      context.addChild(child);
      this.#stage(place, declared, { signal: ending.signal, input: undefined, density: "inline", title() {}, close() {}, draw: (code, screen, stay) => code(text, screen, stay) });
    });
  }

  get #offers(): Offers | null {
    const orbit = this.#running;
    return orbit && { orbit, note: this.#note().peek()?.path ?? null, dialogs: [...this.#declared.values()].filter(({ what }) => what.to === dialogs && this.#given.peek()?.has(giftKey(what))), open: ({ what }, input) => this.open(what, input as Json) };
  }
  #lines(at: string, about?: Json) {
    const all = this.#ways.value, offers = this.#offers;
    return offers ? linesOf(offers, all, at, about, this.#pressed) : [];
  }
  async #run(way: AnyWay, event: unknown) {
    const { here } = this, offers = this.#offers, go = offers && runs(offers, way);
    try { await go?.(this.#pressed(event)); } catch (error) { this.host.report(error, here); }
  }
  readonly #choose = (line: Line, event: Event) => {
    const { here } = this, { life } = this.host;
    void (async () => { await line.onPress({ at: here.win.peek().document.body, ground: here, life, event }); })().catch(error => this.host.report(error, here));
  };
}
