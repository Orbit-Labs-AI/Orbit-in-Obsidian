import { computed, signal, untracked } from "@preact/signals";
import { Component, editorInfoField, editorLivePreviewField, MarkdownRenderChild, MarkdownView, Platform, TFile, TFolder, type Editor, type Plugin, type TAbstractFile, type WorkspaceLeaf } from "obsidian";
import type { GuideSurface } from "../../contracts/system-guide.ts";
import type { LastPictures } from "../../contracts/ui.ts";
import { dialogs, fences, offer, Refusal, views, ways, type Contract, type DialogData, type FenceData, type Given, type Json, type Module, type Orbit, type Point, type ViewData } from "../../kernel/index.ts";
import { createGuideHelp, guideEnvFor } from "../guide-help.ts";
import type { LayoutHost } from "../../contracts/layout.ts";
import { belongs } from "../belongs.ts";
import { h, state, type Child, type Ground } from "../component.ts";
import { screens, type Host, type Screens } from "../host.ts";
import { Native } from "../native.ts";
import { registerLinks } from "./links.ts";
import { obsidianHost } from "../obsidian.ts";
import { sessionHost } from "./session-host.ts";
import { closeDialogs, focusDialog } from "../layers.ts";
import { openDialog } from "../parts/dialog/matter.ts";
import { GUIDE_WORD } from "../parts/page/guide.ts";
import type { From } from "../press.ts";
import { arrange, type Line } from "../parts/menu/lines.ts";
import { menu } from "../parts/menu/menu.ts";
import { countWaiting, inboxModule, inboxView } from "../../contracts/inbox.ts";
import { toast } from "../parts/toast/toast.ts";
import type { ToastSpec } from "../parts/toast/shelf.ts";
import type { Life, Win } from "../life.ts";
import { fill, inLanguage, pair, type Words } from "../words.ts";
import { blockEmbedAt, insideBlock, parseLinkLine } from "../../shared/markdown/link-line.ts";
import { caretSource } from "../note-layer/caret.ts";
import { Margins } from "./margin.ts";
import { createPastingExtension, PastingRegistry } from "../note-layer/pasting.ts";
import { createStandInsExtension } from "../note-layer/stand-ins.ts";
import { readingStandIns } from "./stand-ins.ts";
import { StandInRegistry } from "../stand-ins.ts";
import { openPasteStrip } from "./paste-strip.ts";
import { dragSelection, noteTop, openNote } from "./note.ts";
import { renderedMarks } from "../rich-field/rendered.ts";
import { guardBlock, Sections } from "./reading.ts";
import { presses } from "./press.ts";
import { absence, gone, retry, unnamed } from "./absence.ts";
import { WindowStatusBar } from "./status-bar.ts";
import { Looks } from "./looks.ts";
import { isQuiet, isUnsaid, refusals, type RefusalContext } from "./refusal.ts";
import { giftKey, NEUTRAL, stage, taken, type Declared, type Seat } from "./stage.ts";
import { standing } from "./stands.ts";
import { anyLeafShown } from "./visibility.ts";
import { besideNow, change, isBeside, rename, reveal, searchVault, substitute, toggle, typeOf, viewOf, type Around } from "./view.ts";
import { frontOf, goes, intoMenu, isSide, lacking, linesOf, placesOf, Ways, type AnyWay, type Offers, type Press } from "./ways.ts";

const notReady = () => new Refusal("off", { zh: "Orbit 还在启动，请稍后再试。", en: "Orbit is still starting. Try again in a moment." });

/** Puts on the screen of Obsidian what the modules declare, and takes it away with them. It knows none of them by name. */
export class Shell extends Component {
  readonly statusBar = new WindowStatusBar();
  readonly #pluginHost: Host;
  #session: { readonly life: Life; readonly host: Host; person: string | null; used: boolean };
  readonly #plugin: Plugin;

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
  readonly #offers = computed((): Offers | null => {
    const orbit = (this.#orbit.value, this.#turn.value, this.#running), given = this.#given.value, shell = this;
    return orbit && { orbit, note: this.#note().value?.path ?? null, notes: this.#notes, get link() { return shell.#linkAtCursor(); }, dialogs: [...this.#declared.values()].filter(({ what }) => what.to === dialogs && given?.has(giftKey(what))), open: ({ what }, input) => this.open(what, input as Json) };
  });
  /** Another value whenever tabs, windows or sidebars of Obsidian have changed. */
  readonly #layout = signal(0);
  readonly #waiting = signal(0);
  /** Whether the ribbon can be seen with the inbox in it: then the number stands there, for every page and note, and no page repeats it. */
  readonly #inboxInRibbon = signal(false);
  readonly #surfaceHears = new Set<(change: GuideSurface) => void>();
  #surface: { readonly kind: GuideSurface["kind"]; readonly id: string; readonly module: string } | null = null;
  /** The places that are there for this person; null until the kernel has said it. */
  readonly #places = computed(() => {
    const orbit = (this.#orbit.value, this.#turn.value, this.#running);
    return orbit && placesOf(this.#views, orbit);
  });
  readonly #around: Around;
  readonly pressed = presses(() => this.#running?.press());
  readonly #refused: ReturnType<typeof refusals>;
  readonly #note: ReturnType<typeof openNote>["now"];
  readonly #notes: ReturnType<typeof openNote>["notes"];
  readonly #sections = new Sections();
  readonly #margins: Margins;
  readonly #standIns: StandInRegistry;
  readonly #pasting: PastingRegistry;
  readonly #pastingExtension: ReturnType<typeof createPastingExtension>;
  #attached: AbortController | null = null;
  #pictures: LastPictures | null = null;
  #picturesWait = Promise.withResolvers<LastPictures | null>();
  readonly #openPictures = new Set<string>();
  #unloading = false;
  #restart: (() => void) | undefined;

  constructor(plugin: Plugin, modules: readonly Module[], language: Host["language"], reload?: () => unknown) {
    super();
    this.#plugin = plugin;
    this.#refused = refusals(() => this.#running, this.pressed, {
      reload,
      show: async (path, line) => {
        const before = (await this.#notes.text(path) ?? "").split("\n").slice(0, line), to = before.join("\n").length;
        await this.#notes.show(path, { from: to - (before.at(-1)?.length ?? 0), to });
      },
    });
    this.#declared = new Map(modules.flatMap(({ of }) => (of.gives ?? []).flatMap(what => "kind" in what && [views, dialogs, fences].includes(what.to as typeof views)
      ? [[what, { module: of.id, what: what as Declared["what"] }] as const] : [])));
    this.#contracts = new Map(modules.map(({ of }) => [of.id, of]));
    const guide = createGuideHelp(
      () => {
        this.#turn.value;
        const orbit = (this.#orbit.value, this.#running);
        if (!orbit || !orbit.operations().some(op => op.id === "system.open-guide")) return null;
        return {
          ...guideEnvFor(orbit.me),
          allows: when => orbit.unmet(when) === undefined,
        };
      },
      async (target, event) => {
        const orbit = this.#running;
        if (!orbit) throw notReady();
        const op = orbit.operations().find(one => one.id === "system.open-guide");
        if (!op) return;
        await orbit.me.call(op, target, { press: this.pressed(event) });
      },
    );
    this.#pluginHost = obsidianHost(plugin.app, {
      language, leaving: this.#ending.signal, guide,
      dialogSurface: change => { this.#tellSurfaces({ kind: "dialog", id: change.id, module: "", open: change.open }); },
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
      report: (error, at) => {
        if (isUnsaid(error) && !isQuiet(error)) console.error(error);
        if (at) this.#refused(error, at);
      },
    });
    this.#session = this.#makeSession();
    ({ now: this.#note, notes: this.#notes } = openNote(plugin.app, { life: this.#pluginHost.life }, this.#sections, () => this.host));
    this.#margins = new Margins(plugin.app, this.#pluginHost, this.#sections);
    this.#standIns = new StandInRegistry(error => this.#pluginHost.report(error));
    this.#pasting = new PastingRegistry(error => this.#pluginHost.report(error));
    this.#pastingExtension = createPastingExtension({
      host: this.#pluginHost,
      registry: this.#pasting,
      pathOf: state => {
        const info = state.field(editorInfoField as never, false) as { readonly file?: { readonly path?: string } | null; readonly orbitField?: true } | undefined;
        return info && !info.orbitField ? info.file?.path ?? null : null;
      },
      openStrip: (_view, place, session, onClosed) => openPasteStrip(this.#pluginHost, place, session, onClosed),
    });
    const storage: LastPictures = {
      read: async of => (await (this.#pictures ?? this.#picturesWait.promise))?.read(of) ?? null,
      write: async picture => { await this.#pictures?.write(picture); },
      forget: async of => { await this.#pictures?.forget(of); },
      keepOnly: async of => { await this.#pictures?.keepOnly(of); },
    };
    this.#around = {
      host: this.#pluginHost,
      looks: new Looks(this.#pluginHost.keep),
      pictures: {
        under: () => ({ build: this.#plugin.manifest.version, workspace: this.#plugin.app.vault.getName(), language: this.host.language.peek() }),
        storage,
        ending: () => this.#unloading,
        track: of => { this.#openPictures.add(of); return () => { this.#openPictures.delete(of); }; },
      },
      stage: this.#stage,
      places: (declared, leaf) => this.#placesFor(declared.what.id, leaf),
    };
  }

  #makeSession(): { readonly life: Life; readonly host: Host; person: string | null; used: boolean } {
    const base = this.#pluginHost;
    const life = base.life.child();
    const session: { readonly life: Life; host: Host; person: string | null; used: boolean } = {
      life,
      host: base,
      person: null,
      used: false,
    };
    session.host = sessionHost(base, life, () => session.person);
    return session;
  }

  get host(): Host { return this.#session.host; }

  get #views() { return [...this.#declared.values()].filter(({ what }) => what.to === views); }

  get #running(): Orbit | null { const now = this.#orbit.peek(); return now === null || Array.isArray(now) ? null : now as Orbit; }
  /** Whether this is for the workspace that is open. Until that is known, a block is the text that it is without us and a view names nothing. */
  readonly #belongs = ({ module, what }: Declared) => {
    const orbit = (this.#orbit.value, this.#turn.value, this.#running);
    const kind = belongs(orbit?.me.workspace.kind, id => this.#contracts.get(id) ?? (orbit?.parts().some(one => one.id === id) ? orbit.part(id).of : undefined), module, what.when);
    return kind && orbit ? !unnamed(absence(orbit, module, what.when)) : kind;
  };
  /** The window in which the person is now. */
  get here(): Ground { return { ...this.#session.host.home, win: signal(activeWindow as Win) }; }

  /** For the setup of the kernel: what a module gets that opens something itself. */
  #screensFor(session: { readonly life: Life; readonly host: Host; person: string | null; used: boolean }): Screens {
    const shell = this;
    session.used = true;
    return {
      host: session.host,
      whenAttached: run => session.life.effect(() => {
        if (this.#orbit.value && this.#running) untracked(() => run(session.life.signal));
      }),
      get here() { return { ...session.host.home, win: signal(activeWindow as Win) }; },
      get note() { return shell.#note(); },
      notes: this.#notes,
      async openFolder(path) {
        const { vault, workspace } = shell.#plugin.app;
        const folder = path ? vault.getFolderByPath(path) : vault.getRoot();
        const leaf = workspace.getLeavesOfType("file-explorer")[0];
        if (!folder || !leaf) return false;
        await workspace.revealLeaf(leaf);
        const view = leaf.view as typeof leaf.view & {
          revealInFolder?(target: TAbstractFile): void;
          fileItems?: Record<string, { setCollapsed?(closed: boolean): Promise<void> | void }>;
        };
        if (!view.revealInFolder) return false;
        view.revealInFolder(folder);
        await view.fileItems?.[folder.path]?.setCollapsed?.(false);
        return true;
      },
      searchVault: query => searchVault(this.#plugin.app, query),
      stay: until => {
        if (session.life.ended || !shell.#running) throw notReady();
        return shell.#running.stay(shell.#running.me, until);
      },
      pressed: this.pressed,
      again: module => { if (!session.life.ended && shell.#running) retry(shell.#running, module); },
      open: (what, input) => session.life.ended ? Promise.reject(notReady()) : this.open(what, input),
      visible: view => {
        if (session.life.ended) return false;
        const declared = this.#declared.get(view);
        if (!declared) return false;
        const type = (view.data as ViewData).type;
        return anyLeafShown(this.#plugin.app.workspace, [typeOf(declared), ...type ? [type] : []]);
      },
      lines: (at, about) => session.life.ended ? [] : this.#lines(at, about),
      watchSurfaces: hear => { this.#surfaceHears.add(hear); return () => { this.#surfaceHears.delete(hear); }; },
      noticeSurface: (kind, id, open) => { shell.notice(kind, id, open); },
      dragSelection: (label, press, move) => session.life.own(dragSelection(this.#plugin.app, session.host, label, press, move)),
      noteTop: setup => noteTop(this.#plugin.app, session.host, session.life, setup),
      noteMargin: setup => session.life.ended ? () => {} : session.life.own(this.#margins.keep(setup)),
      standIns: given => {
        const view = this.#standIns.register(given);
        return { again: view.again, end: session.life.own(view.end) };
      },
      pasting: given => session.life.own(this.#pasting.register(given)),
    };
  }

  get pastingExtension() { return this.#pastingExtension; }

  serviceFor() { return offer(screens, this.#screensFor(this.#session)); }

  get service() { return this.serviceFor(); }
  /** What a person's own act did not do, and nobody has taken the answer. */
  readonly refused = (error: unknown) => { this.#session.host.report(error, this.here); };

  say(text: Words, action?: ToastSpec["action"]) { toast(this.host.home, { key: text[1], text, tone: "warn", ...(action && { action }) }); }

  sayNote(path: string, text: Words, action?: ToastSpec["action"]) {
    const message = toast(this.host.home, {
      text, action, lasting: !!action, arrives: true,
      note: { title: path, onOpen: async () => { await this.#notes.show(path); } },
    });
    if (this.#attached) this.host.life.on(this.#attached.signal, "abort", message.close, { once: true });
    return message.open;
  }

  override onload() {
    const { app } = this.#plugin, registry = "viewRegistry" in app && app.viewRegistry;
    const registered = registry && typeof registry === "object" && "viewByType" in registry && registry.viewByType;
    const commands = new Ways(this.#plugin, this.host.language.peek(),
      () => this.#offersNow(), (way, event) => { this.#told(this.#press(way, undefined, event), { what: pair(way.data.name ?? way.data.invokes.name), again: from => this.#press(way, undefined, from.event) }); });
    const shown: (readonly [Declared, readonly string[]])[] = [], { life } = this.#pluginHost;
    registerLinks(this.#plugin, this.#contracts.values(), () => life.ended ? null : this.#running, words => { if (!life.ended) this.say(words); });
    for (const declared of this.#declared.values()) {
      const { what } = declared;
      if (what.to === views) {
        const { type } = what.data as ViewData;
        const types = [typeOf(declared), ...type && registered && typeof registered === "object" && !Object.hasOwn(registered, type) ? [type] : []];
        for (const one of types) {
          const View = viewOf(declared, () => this.host.language.peek(), () => this.#belongs(declared), this.#around, one);
          this.#plugin.registerView(one, leaf => new View(leaf));
        }
        shown.push([declared, types]);
      } else if (what.to === fences) life.effect(() => { this.#fence(declared, this.#belongs(declared) === true); });
    }
    this.#plugin.registerEditorExtension([caretSource(editorInfoField), this.#margins.extension]);
    this.#plugin.registerEditorExtension(this.#pastingExtension);
    this.#plugin.registerEditorExtension(createStandInsExtension({
      host: this.host,
      registry: this.#standIns,
      pathOf: state => {
        const info = state.field(editorInfoField as never, false) as { readonly file?: { readonly path?: string } | null; readonly orbitField?: true } | undefined;
        return info && !info.orbitField ? info.file?.path ?? "" : "";
      },
      isLivePreview: state => Boolean(state.field(editorLivePreviewField as never, false)),
    }));
    const read = readingStandIns(this.host, this.#standIns, (el, end) => {
      const child = new MarkdownRenderChild(el);
      child.onunload = end;
      return child;
    });
    this.#plugin.registerMarkdownPostProcessor((el, context) => {
      this.#sections.hear(el, context);
      if (context.getSectionInfo(el)) renderedMarks(app, el, true);
      read(el, context);
    });
    const names = () => { for (const [declared, types] of shown) rename(app, types, declared, this.host.language.value, this.#belongs(declared) === true); };
    life.effect(names);
    app.workspace.onLayoutReady(() => { if (!life.ended) { names(); this.#syncSurface(true); } });
    this.registerEvent(app.workspace.on("layout-change", names));
    const moved = () => { this.#layout.value += 1; this.#syncSurface(); };
    this.registerEvent(app.workspace.on("layout-change", moved));
    this.registerEvent(app.workspace.on("active-leaf-change", moved));
    this.registerEvent(app.workspace.on("resize", moved));
    if (!Platform.isMobile) this.#entry(this.#plugin.addStatusBarItem());
    life.own(() => { commands.show([]); for (const declared of [...this.#fences.keys()]) this.#fence(declared, false); });
    life.effect(() => { commands.show(this.#ways.value, this.host.language.value); });
    life.effect(() => {
      void [this.#ways.value, this.#offers.value, this.#layout.value, this.host.language.value];
      const count = this.#waiting.value, says = this.#waitingFor(inboxView.id), sign = app.workspace.containerEl.ownerDocument.querySelector<HTMLElement>('.side-dock-ribbon-action[data-orbit-way="inbox.ribbon"]');
      this.#inboxInRibbon.value = Boolean(sign?.isShown());
      if (!sign) return;
      if (says) { sign.dataset.orbitCount = count > 99 ? "99+" : String(count); sign.setAttribute("aria-description", inLanguage(says, this.host.language.value)); }
      else { delete sign.dataset.orbitCount; sign.removeAttribute("aria-description"); }
    });
    life.on(window as Win, "unhandledrejection", event => {
      if (!(event.reason instanceof Refusal)) return;
      event.preventDefault();
      this.refused(event.reason);
    });
    const menuLines = (places: readonly string[], about: Json, files: readonly TAbstractFile[]) =>
      arrange(places.flatMap(at => this.#lines(at, about, files)));
    this.registerEvent(app.workspace.on("file-menu", (menu, file) => {
      const places = file instanceof TFolder ? ["folder", "file"] : ["file"];
      intoMenu(menu, menuLines(places, { path: file.path }, [file]), this.host.language, this.#choose, [file.path]);
    }));
    this.registerEvent(app.workspace.on("files-menu", (menu, files) => {
      const paths = files.map(({ path }) => path);
      intoMenu(menu, menuLines(["files", "files-multi"], { paths }, files), this.host.language, this.#choose, paths);
    }));
    this.registerEvent(app.workspace.on("editor-menu", (menu, editor, { file }) => {
      if (!file) return;
      const line = this.#linkLineOf(editor);
      const entries = this.#lines("editor", line ? { path: file.path, line } : { path: file.path });
      const from = editor.getCursor("from"), marker = editor.getLine(from.line).indexOf("![[");
      const at = marker >= 0 && from.line === editor.getCursor("to").line
        ? blockEmbedAt(editor.getValue(), editor.posToOffset({ line: from.line, ch: marker })) : null;
      intoMenu(menu, arrange(at ? [...entries, ...this.#lines("editor-embed", { file: file.path, at })] : entries), this.host.language, this.#choose);
    }));
  }
  override onunload() {
    this.#unloading = true;
    this.#surfaceHears.clear();
    this.#surface = null;
    this.#picturesWait.resolve(null);
    this.#attached?.abort();
    this.#session.life.end(); this.#ending.abort();
  }

  #tellSurfaces(change: GuideSurface) {
    for (const hear of [...this.#surfaceHears]) { try { hear(change); } catch (error) { this.#pluginHost.report(error); } }
  }

  /** Tells whoever watches the surfaces about one that is not a view or dialog. */
  notice(kind: GuideSurface["kind"], id: string, open: boolean) {
    this.#tellSurfaces({ kind, id, module: "", open });
  }

  #syncSurface(silent = false) {
    const view = this.#plugin.app.workspace.activeLeaf?.view;
    const type = view && typeof view.getViewType === "function" ? view.getViewType() : null;
    const declared = type ? [...this.#declared.values()].find(one => one.what.to === views && (typeOf(one) === type || (one.what.data as ViewData).type === type)) : undefined;
    const next = declared && this.#belongs(declared) ? { kind: "view" as const, id: declared.what.id, module: declared.module } : null;
    const before = this.#surface;
    if (before?.kind === next?.kind && before?.id === next?.id && before?.module === next?.module) return;
    this.#surface = next;
    if (silent) return;
    if (before) this.#tellSurfaces({ ...before, open: false });
    if (next) this.#tellSurfaces({ ...next, open: true });
  }

  setPictures(pictures: LastPictures | null) {
    this.#pictures = pictures;
    if (pictures) {
      this.#picturesWait.resolve(pictures);
    } else {
      this.#picturesWait.resolve(null);
      this.#picturesWait = Promise.withResolvers<LastPictures | null>();
    }
  }

  setRestart(restart: () => void) {
    this.#restart = restart;
  }

  /** The kernel runs, or runs again. */
  attach(orbit: Orbit, layout?: LayoutHost) {
    if (this.#running !== null || (this.#session.person !== null && this.#session.person !== orbit.person)) this.detach();
    else if (this.#session.life.ended) this.#session = this.#makeSession();
    this.#session.person = orbit.person;
    void this.#pictures?.keepOnly([...this.#openPictures]).catch(() => {});
    const attached = this.#attached = new AbortController(), stay = orbit.stay(orbit.me, attached.signal), kinds = signal<Partial<Record<string, readonly string[]>>>({});
    this.#orbit.value = orbit;
    if (layout) this.statusBar.attach(stay, layout, this.#screensFor(this.#session));
    for (const declared of this.#declared.values()) if (declared.what.to === views) substitute(this.#plugin.app, declared, stay, this.refused);
    for (const point of [views, dialogs, fences] as Point[]) stay.items(point, items => {
      kinds.value = { ...kinds.peek(), [point.id]: items.map(({ id }) => giftKey({ kind: point.gives!, id })) };
      const all = Object.values(kinds.peek());
      if (all.length === 3) this.#given.value = new Set(all.flatMap(one => one ?? []));
    });
    stay.items(ways, items => { this.#ways.value = items; });
    stay.rights(() => { this.#turn.value += 1; });
    let stop: (() => void) | undefined;
    stay.modules(all => {
      this.#turn.value += 1;
      this.#broken.value = new Set(all.filter(one => one.state === "failed").map(({ of }) => of.id));
      const inbox = all.some(one => one.of.id === inboxModule.id && one.state !== "off" && one.state !== "failed");
      if (inbox && !stop) stop = stay.answer(countWaiting, {}, ({ count }) => { this.#waiting.value = count; }, () => { this.#waiting.value = 0; });
      if (!inbox && stop) {
        stop();
        stop = undefined;
        this.#waiting.value = 0;
      }
    });
  }
  /** There is no kernel now; with words, because it could not open. */
  detach(why: Words | null = null) {
    this.#attached?.abort();
    this.#attached = null;
    const endSession = this.#running !== null || this.#session.person !== null || this.#session.used || why !== null;
    if (endSession) this.#session.life.end();
    this.#waiting.value = 0;
    this.#orbit.value = why;
    this.#given.value = null;
    this.#ways.value = [];
    this.#broken.value = new Set();
    if (endSession && !this.#pluginHost.life.ended) this.#session = this.#makeSession();
    this.#syncSurface();
  }

  /** Shows a declared view or dialog, or brings it forward if it is open already. */
  async open(what: Given, input?: Json): Promise<void> {
    const declared = this.#declared.get(what);
    if (!declared) throw new Error(`${what.id} is given by no module`);
    if (!this.#belongs(declared)) throw this.#running ? gone() : notReady();
    const type = (what.data as ViewData | DialogData).input, found = taken(type, input);
    if (!found.ok) throw lacking(declared.what.name);
    if (what.to === views) { closeDialogs(this.here); await reveal(this.#plugin.app, declared, found.value, activeWindow); }
    else this.#dialog(declared, found.value);
  }

  readonly #stage = (place: HTMLElement, declared: Declared, seat: Seat) => stage(this.#pluginHost, {
    belongs: this.#belongs, orbit: this.#orbit, given: this.#given, broken: this.#broken, turn: this.#turn, go: (way, event) => this.#press(way, undefined, event),
    front: module => { const offers = this.#offers.value; return offers ? frontOf(offers, this.#ways.value, module) : undefined; },
    sessionHost: () => this.#session.host,
    restart: () => this.#restart?.(),
  }, this.pressed, place, declared, seat);

  #waitingFor(id: string) {
    const count = this.#waiting.value;
    return id === inboxView.id && count ? fill(["{count} 条待处理", "{count} waiting"], { count }) : undefined;
  }
  #placesFor(id: string, leaf: WorkspaceLeaf) {
    const { app } = this.#plugin;
    return computed(() => {
      if (id === "system.guide-view") return [];
      this.#layout.value;
      const all = this.#places.value;
      if (!all || isBeside(app, leaf)) return [];
      const more = this.#lines("places");
      if (!more.length && all.every(({ what }) => what.id === id)) return [];
      const lines = all.map((one, order): Line => {
        const { what } = one, side = isSide(one), current = side ? Boolean(besideNow(app, one)) : what.id === id;
        return {
          id: `places.${what.id}`, label: pair(what.name), icon: what.icon, current, note: this.#waitingFor(what.id), ...what.id === inboxView.id && !this.#inboxInRibbon.value && { count: this.#waiting.value },
          section: side ? "change" : "open", order,
          onPress: ({ event }) => this.#told(side ? toggle(app, one, event, activeWindow) : change(app, leaf, one, event)),
        };
      });
      return [...lines, ...more];
    });
  }
  /** A new vault shows no ribbon, but this bar: here all places can be reached from everywhere. */
  #entry(item: HTMLElement) {
    const { life } = this.#pluginHost, open = menu(() => [
      ...(this.#places.value ?? []).map((one, order): Line => ({ id: `places.${one.what.id}`, icon: one.what.icon, label: pair(one.what.name), note: this.#waitingFor(one.what.id), section: "open", order, onPress: () => this.open(one.what) })),
      ...this.#lines("places"),
    ]);
    const press = (event: Event) => { if (this.#running) open({ at: item, ground: this.here, life: this.#session.life, event }); else this.refused(notReady()); };
    item.setText("Orbit");
    item.addClass("mod-clickable");
    for (const [name, value] of Object.entries({ role: "button", tabindex: "0", "aria-haspopup": "menu" })) item.setAttribute(name, value);
    life.on(item, "click", press);
    life.on(item, "keydown", event => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); press(event); });
  }

  #dialog(declared: Declared, input: unknown) {
    const { what } = declared, given = state(pair(what.name)), heading = state<(() => Child) | null>(null), title = computed((): Words => this.#belongs(declared) ? given.value : [NEUTRAL.title, NEUTRAL.title]), ending = new AbortController(), { host, here } = this;
    const guide = host.guide, link = guide && what.feature ? guide.find([what.feature]) : null;
    const layer = openDialog(here, host.life, {
      key: input === undefined ? what.id : `${what.id}:${JSON.stringify(input)}`, width: (what.data as DialogData).size, start: {},
      ...link && guide ? { tools: () => [{ id: "guide", icon: "circle-help", label: GUIDE_WORD, onPress: (from: From) => { layer?.close("done"); return guide.open({ page: link.page, section: link.section }, from.event); } }] } : {},
      get title() { return title.value; }, heading: () => heading.value?.(),
      draw: () => h(Native, { mount: (place: HTMLElement) => this.#stage(place, declared, {
        signal: ending.signal, input, title: words => { given.value = [words, words]; }, heading: draw => { heading.value = draw as (() => Child) | null; }, close: () => layer?.close("done"),
        draw: async (code, screen, stay) => {
          await code(screen, stay);
          layer?.life.frame(() => {
            const { element, open } = layer;
            if (open && element.ownerDocument.activeElement === element) focusDialog(layer, [".orbit-dialog-title", ".orbit-dialog-body"].map(part => element.querySelector(part)), { skipOnTouch: true });
          });
        },
      }) }),
      onClose: () => { ending.abort(); if (layer) this.#tellSurfaces({ kind: "dialog", id: what.id, module: declared.module, open: false }); },
    });
    if (layer) this.#tellSurfaces({ kind: "dialog", id: what.id, module: declared.module, open: true });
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
    owner.registerMarkdownCodeBlockProcessor(fence, guardBlock((text, place, context) => {
      const ending = new AbortController(), child = new MarkdownRenderChild(place);
      const { app } = this.#plugin, cache = app.metadataCache;
      let path = context.sourcePath;
      child.register(() => ending.abort());
      child.registerEvent(app.vault.on("rename", (file, old) => { if (old === path) path = file.path; }));
      context.addChild(child);
      const stands = standing(place, context, {
        path: () => path, orbit: () => this.#running, pressed: this.pressed,
        excluded: file => "isUserIgnored" in cache && typeof cache.isUserIgnored === "function" && cache.isUserIgnored(file) === true,
      });
      this.#stage(place, declared, { signal: ending.signal, input: undefined, density: "inline", title() {}, close() {}, draw: (code, screen, stay) => code(text, { ...screen, stands }, stay) });
    }, error => {
      const orbit = this.#running;
      if (orbit) orbit.report(declared.what.id, error);
      else this.refused(error);
    }));
  }

  #linkLineOf(editor: Editor): number | null {
    const lineIndex = editor.getCursor().line;
    const text = editor.getLine(lineIndex);
    if (!parseLinkLine(text)) return null;
    return insideBlock(editor.getValue(), lineIndex) ? null : lineIndex + 1;
  }

  #linkAtCursor() {
    const view = this.#plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || view.getMode() !== "source") return null;
    const line = this.#linkLineOf(view.editor);
    return line ? { path: view.file.path, line } : null;
  }

  #offersNow(peek = false): Offers | null {
    this.#note();
    return peek ? this.#offers.peek() : this.#offers.value;
  }
  #lines(at: string, about?: Json, files?: readonly TAbstractFile[]) {
    const kinds = files?.map(file => file instanceof TFile ? file.extension === "md" ? "note" : "other" : "folder");
    const all = this.#ways.value.filter(({ data: { only } }) => !only || !kinds || kinds.some(kind => only.includes(kind))), offers = this.#offersNow();
    return offers ? linesOf(offers, all, at, about, this.#press) : [];
  }
  readonly #press: Press = async (way, about, event) => {
    const offers = this.#offersNow(true), go = offers ? goes(offers, way, about) : notReady();
    if (go instanceof Refusal) throw go;
    await go(this.pressed(event), this.here);
  };
  #told(work: Promise<unknown>, context?: RefusalContext) {
    const { here } = this;
    work.catch(error => {
      if (isUnsaid(error) && !isQuiet(error)) console.error(error);
      this.#refused(error, here, context);
    });
  }
  readonly #choose = (line: Line, event: Event) => {
    const { here } = this;
    const run = (atEvent: Event) => line.onPress({ at: here.win.peek().document.body, ground: here, life: this.#session.life, event: atEvent });
    this.#told((async () => { await run(event); })(), { what: line.label, again: from => run(from.event) });
  };
}
