import { ItemView, Keymap, type App, type View, type ViewState, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { Live } from "../component.ts";
import type { Line } from "../parts/menu/lines.ts";
import type { LastPicture, LastPictures } from "../../contracts/ui.ts";
import { Refusal, views, type Json, type Stay, type ViewData } from "../../kernel/index.ts";
import { viewType } from "../host.ts";
import { inLanguage, type Language } from "../words.ts";
import type { Look, Looks } from "./looks.ts";
import { NEUTRAL, restored, taken, type Declared, type Seat } from "./stage.ts";
import { whenTabVisible, type VisibilityAround } from "./visibility.ts";

export interface AroundPictures {
  under(): LastPicture["under"];
  readonly storage: LastPictures;
  ending(): boolean;
  track(of: string): () => void;
}
/** What the shell gives the views: their page, their look, and places for the title of a main view, until it is told to end. */
export interface Around {
  readonly host: VisibilityAround;
  readonly looks: Looks;
  readonly pictures?: AroundPictures;
  stage(place: HTMLElement, declared: Declared, seat: Seat): void;
  places(declared: Declared, leaf: WorkspaceLeaf): Live<readonly Line[]>;
}
/** Whether what stands in this tab may make way for another place: Back brings it again as it was. */
export const givesWay = (view: View) => (view as { givesWay?: boolean }).givesWay === true;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const dataOf = ({ what }: Declared) => what.data as ViewData;
export const typeOf = (declared: Declared) => viewType(declared.what.id);
const titleTarget = (view: View) => view.containerEl.querySelector<HTMLElement>(".orbit-page-title button") ?? view.containerEl.querySelector<HTMLElement>(".orbit-page-title");


/** The views of one declaration, for the leaves of Obsidian. Their layout keeps only the name of the view and its input. Obsidian asks for the name before the view is complete. */
export function viewOf(declared: Declared, language: () => Language, belongs: () => boolean | undefined, { host, looks, pictures, stage, places }: Around, registeredAs = typeOf(declared)) {
  const { icon, name } = declared.what, data = dataOf(declared), restoredAs = new WeakMap<object, string>();
  return class extends ItemView {
    override navigation = data.place === "main";
    /** The head of the view, which the types of Obsidian leave out. */
    declare readonly titleEl?: HTMLElement;
    title: string | undefined;
    #shown: AbortController | null = null;
    #wait: (() => void) | null = null;
    #input: unknown;
    #lost = false;
    #kept: Readonly<Record<string, unknown>> = {};
    #look: Look | null = null;
    #untrack: (() => void) | null = null;
    #ready = false;
    #focusTitle = false;
    givesWay = true;

    getViewType() { return restoredAs.get(this) ?? (data.keepLayout ? registeredAs : typeOf(declared)); }
    restoreAs(type: string | null) { if (type === null) restoredAs.delete(this); else restoredAs.set(this, type); }
    getDisplayText() { return belongs() ? this.title ?? inLanguage([name.zh, name.en], language()) : NEUTRAL.title; }
    override getIcon() { return belongs() ? icon : NEUTRAL.icon; }
    override getState() { const look = this.#look?.key; return { ...super.getState(), ...this.#kept, ...look !== undefined && { look } }; }

    override async setState(state: unknown, result: ViewStateResult) {
      await super.setState(state, result);
      const { kept, input, lost, look } = restored(data.input, state);
      this.#kept = data.localInput ? {} : data.keepLayout && state && typeof state === "object" && !Array.isArray(state)
        ? state as Record<string, unknown> : kept;
      if (!this.#shown || this.#lost !== lost || !same(this.#input, input) || this.#look?.key !== look) this.#show(input, lost, look);
    }

    protected override async onOpen() {
      this.contentEl.addClass("orbit-view");
      this.contentEl.tabIndex = -1;
      const start = taken(data.input, undefined);
      if (!this.#shown && start.ok) this.#show(start.value, false);
    }
    focusTitle() {
      this.#focusTitle = !this.#ready;
      titleTarget(this)?.focus({ preventScroll: true });
    }
    protected override async onClose() { this.#wait?.(); this.#wait = null; this.#untrack?.(); this.#untrack = null; this.#shown?.abort(); this.#look?.end(); this.#ready = false; this.#focusTitle = false; }

    #show(input: unknown, lost: boolean, known?: string) {
      this.#wait?.();
      this.#wait = null;
      this.#untrack?.();
      this.#untrack = null;
      this.#shown?.abort();
      this.#look?.end();
      const lookListeners = new Set<() => void>();
      const renamed = () => { this.app.workspace.requestSaveLayout(); }, look = this.#look = looks.open(known, renamed, () => { for (const fn of lookListeners) fn(); });
      const shown = this.#shown = new AbortController();
      this.#input = input;
      this.#lost = lost;
      this.title = undefined;
      this.givesWay = true;
      this.#ready = false;
      this.#focusTitle = false;
      const leafId = (this.leaf as WorkspaceLeaf & { id?: string }).id;
      const pictureOf = data.picture === true && pictures ? `${declared.what.id}:${look.key ?? leafId ?? "tab"}` : undefined;
      if (pictureOf && pictures) this.#untrack = pictures.track(pictureOf);
      const place = this.contentEl;
      this.#wait = whenTabVisible(host, place, () => {
        this.#wait = null;
        if (shown.signal.aborted) return;
        stage(place, declared, {
          inView: true, ...data.place === "main" && { places: places(declared, this.leaf) },
          signal: shown.signal, input, lost,
          ...pictureOf && pictures && {
            picture: {
              of: pictureOf,
              under: pictures.under(),
              storage: pictures.storage,
              keepOnEnd: pictures.ending,
              onLookChange: fn => { lookListeners.add(fn); return () => lookListeners.delete(fn); },
            },
          },
          title: words => {
            this.title = words;
            this.titleEl?.setText(words);
            (this.leaf as WorkspaceLeaf & { updateHeader?(): void }).updateHeader?.();
          },
          onReady: () => {
            this.#ready = true;
            if (!this.#focusTitle) return;
            this.#focusTitle = false;
            const doc = place.ownerDocument, active = doc.activeElement;
            if (active && active !== doc.body && active !== place && active !== this.containerEl && !active.closest(".orbit-page-title")) return;
            titleTarget(this)?.focus({ preventScroll: true });
          },
          close: () => this.leaf.detach(),
          draw: (code, screen, stay) => {
            this.givesWay = false;
            return code({ ...screen, look: look.value, keep: (value: Json) => { this.givesWay = true; if (this.#look === look) look.keep(value); } }, stay);
          },
        });
      });
    }
  };
}

const saved = new WeakMap<View, { readonly title: string; readonly icon: string }>();
/** Gives the tabs of these types the name and the sign that they may show now. One that nobody has looked at yet is not a view of ours: Obsidian shows it with those of the last time. */
export function rename({ workspace }: App, types: readonly string[], { what: { icon, name } }: Declared, language: Language, belongs: boolean) {
  for (const leaf of types.flatMap(type => workspace.getLeavesOfType(type)) as (WorkspaceLeaf & { updateHeader?(): void })[]) {
    const view = leaf.view as View & { title: string; titleEl?: HTMLElement };
    if (leaf.isDeferred) {
      if (!belongs) {
        if (view.title === NEUTRAL.title) continue;
        saved.set(view, { title: view.title, icon: view.icon });
        Object.assign(view, NEUTRAL);
      } else {
        const original = saved.get(view) ?? view;
        const title = original.title && original.title !== NEUTRAL.title && original.title !== name.zh && original.title !== name.en
          ? original.title : name[language];
        if (view.title === title) continue;
        Object.assign(view, { title, icon: original.icon === NEUTRAL.icon ? icon : original.icon });
      }
    } else {
      if (view.titleEl?.textContent === view.getDisplayText()) continue;
      view.titleEl?.setText(view.getDisplayText());
    }
    leaf.updateHeader?.();
  }
}

type Inside = WorkspaceLeaf & { readonly activeTime?: number; readonly parent: { readonly currentTab?: number; readonly children: readonly unknown[] } };
const splitOf = (leaf: WorkspaceLeaf, { leftSplit, rightSplit }: App["workspace"]) => { const root = leaf.getRoot(); return root === leftSplit ? leftSplit : root === rightSplit ? rightSplit : null; };
export const isBeside = ({ workspace }: App, leaf: WorkspaceLeaf) => splitOf(leaf, workspace) !== null;
const selected = (leaf: Inside) => {
  const { currentTab, children } = leaf.parent;
  return currentTab === undefined || children[currentTab] === leaf;
};
/** The leaf in a sidebar that shows this view and can be seen now, however it was opened or closed. */
export function besideNow({ workspace }: App, declared: Declared) {
  for (const leaf of workspace.getLeavesOfType(typeOf(declared)) as Inside[]) {
    const split = splitOf(leaf, workspace);
    if (split && !split.collapsed && selected(leaf)) return split;
  }
  return null;
}

export function substitute(app: App, declared: Declared, stay: Stay, report: (error: unknown) => void) {
  const instead = dataOf(declared).instead;
  if (!instead) return;
  const { workspace } = app, type = typeOf(declared);
  const left = (name: string) => workspace.getLeavesOfType(name).find(leaf => leaf.getRoot() === workspace.leftSplit);
  let original: ViewState | undefined, ready = false, present = false, wanted: boolean | undefined, running = false;
  const waiters: (() => void)[] = [];
  const settle = () => { if (!running && wanted === undefined) for (const done of waiters.splice(0)) done(); };
  const set = async (on: boolean) => {
    const ours = left(type);
    if (on) {
      if (stay.signal.aborted) return;
      const native = left(instead.type);
      if (!native) return;
      if (ours) {
        if (!selected(native as Inside)) native.detach();
        return;
      }
      original = native.getViewState();
      await native.setViewState({ type, active: false, state: {} });
    } else if (ours) {
      const view = ours.view as (View & { restoreAs?(type: string | null): void }) | undefined;
      if (left(instead.type)) {
        view?.restoreAs?.(instead.type);
        ours.detach();
      } else {
        const pending = ours.setViewState({ ...original, type: instead.type, active: false });
        view?.restoreAs?.(instead.type);
        try { await pending; }
        finally { if (view && ours.view === view) view.restoreAs?.(null); }
      }
      original = undefined;
    }
  };
  const pump = () => {
    if (running || wanted === undefined) { settle(); return; }
    const on = wanted;
    wanted = undefined;
    running = true;
    void set(on).catch(report).finally(() => { running = false; pump(); });
  };
  const move = () => {
    if (!ready) return;
    wanted = present && stay.setting(instead.when);
    pump();
  };
  const stopItems = stay.items(views, items => { present = items.some(item => item.id === declared.what.id); move(); });
  const stopSettings = stay.settings([instead.when], move);
  // Obsidian can restore its own tab after layout-ready. A native tab in use stays until another tab takes its place.
  const changed = () => {
    if (ready && present && stay.setting(instead.when) && left(instead.type) && left(type)) move();
  };
  const heard = [workspace.on("layout-change", changed), workspace.on("active-leaf-change", changed)];
  workspace.onLayoutReady(() => { if (!stay.signal.aborted) { ready = true; move(); } });
  stay.leaving(() => {
    for (const ref of heard) workspace.offref(ref);
    stopItems();
    stopSettings();
    wanted = false;
    pump();
    return running || wanted !== undefined ? new Promise<void>(done => waiters.push(done)) : Promise.resolve();
  });
}

export async function searchVault({ workspace }: App, query: string) {
  const leaf = workspace.getLeavesOfType("search")[0] ?? workspace.getLeftLeaf(false);
  if (!leaf) throw new Refusal("off", { zh: "无法打开 Obsidian 搜索。", en: "Obsidian Search is not available." });
  const state = leaf.getViewState();
  await leaf.setViewState({ type: "search", active: true, state: { ...state.type === "search" && state.state, query } });
  await bringForward(workspace, leaf);
}

async function show({ workspace }: App, leaf: WorkspaceLeaf, declared: Declared, input?: unknown) {
  await leaf.setViewState({ type: typeOf(declared), active: true, state: input === undefined ? {} : { input } });
  await bringForward(workspace, leaf);
}
async function bringForward(workspace: App["workspace"], leaf: WorkspaceLeaf) {
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
  leaf.getContainer().win.focus();
  if (splitOf(leaf, workspace)) leaf.view.containerEl.querySelector<HTMLElement>("[data-first]")?.focus();
}

/** For a command, a sign and a link. What is open with this input comes forward: in the window one is in, else the one used last. Else a view beside the notes takes its place there and one for the middle a tab. */
const revealing = new WeakMap<App, Map<string, Promise<void>>>();

async function revealNow(app: App, declared: Declared, input: unknown, win: Window): Promise<void> {
  const { workspace } = app, side = dataOf(declared).place, open = workspace.getLeavesOfType(typeOf(declared)) as Inside[];
  if (declared.what.id === "system.guide-view" && workspace.containerEl?.ownerDocument?.querySelector(".modal.mod-settings")) {
    const host: App & { setting?: { close?(): void } } = app;
    host.setting?.close?.();
  }
  const here = (leaf: WorkspaceLeaf) => Number(leaf.getContainer().win === win);
  const resume = dataOf(declared).localInput && same(input, {});
  const [known] = open.filter(leaf => resume || same(leaf.getViewState().state?.input, input)).sort((a, b) => here(b) - here(a) || (b.activeTime ?? 0) - (a.activeTime ?? 0));
  if (known) return bringForward(workspace, known);
  const empty = workspace.getMostRecentLeaf()?.view.getViewType() === "empty", leaf = side === "main" ? workspace.getLeaf(empty ? false : "tab")
    : open[0] ?? (side === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false));
  if (leaf) await show(app, leaf, declared, input);
}

export async function reveal(app: App, declared: Declared, input: unknown, win: Window): Promise<void> {
  const type = typeOf(declared);
  let byType = revealing.get(app);
  if (!byType) revealing.set(app, byType = new Map());
  const prior = byType.get(type) ?? Promise.resolve();
  const next = prior.catch(() => {}).then(() => revealNow(app, declared, input, win));
  byType.set(type, next);
  try { await next; } finally { if (byType.get(type) === next) byType.delete(type); }
}

const byKeyboard = (event: Event | undefined) => event !== undefined && "detail" in event && event.detail === 0;
/** For a press in the line on what stands beside the notes: it opens, with the keyboard in it if that has pressed, and closes when it can be seen already. */
export async function toggle(app: App, declared: Declared, event: Event | undefined, win: Window): Promise<void> {
  const split = besideNow(app, declared);
  if (split) return split.collapse();
  await reveal(app, declared, undefined, win);
  if (byKeyboard(event)) (app.workspace.getLeavesOfType(typeOf(declared))[0]?.view as ItemView | undefined)?.contentEl.focus({ preventScroll: true });
}

/** For a press in the line above `from`: the page changes in this tab, and Obsidian's Back brings back what stood there. A tab of its own where the tab is pinned, the page cannot come back as it was, or the press asks for one. */
export async function change(app: App, from: WorkspaceLeaf, declared: Declared, event: Event | undefined): Promise<void> {
  const { workspace } = app, asked = event ? Keymap.isModEvent(event as MouseEvent) : false, pinned = from.getViewState().pinned === true;
  if (!asked && from.view.getViewType() === typeOf(declared)) return;
  workspace.setActiveLeaf(from);
  const leaf = asked || pinned || !givesWay(from.view) ? workspace.getLeaf(asked || "tab") : from;
  await show(app, leaf, declared);
  if (byKeyboard(event)) {
    const view = leaf.view as View & { focusTitle?(): void };
    if (view.focusTitle) view.focusTitle();
    else titleTarget(leaf.view)?.focus({ preventScroll: true });
  }
}
