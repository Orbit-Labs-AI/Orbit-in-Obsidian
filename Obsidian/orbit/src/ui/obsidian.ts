import { signal } from "@preact/signals";
import { addIcon, removeIcon, Component, MarkdownRenderer, Platform, PopoverSuggest, Scope, TFile, TFolder, getIcon, parseFrontMatterAliases, type App, type Hotkey } from "obsidian";
import { canRegisterPath } from "../contracts/document.ts";
import { formatDeviceKey, type GuideDeviceHotkeys, type GuidePlatform } from "../shared/guide/index.ts";
import type { Ground } from "./component.ts";
import type { Clock, Keep } from "./draft.ts";
import type { GuideHelp } from "./guide-help.ts";
import { signs } from "./brand.ts";
import { deviceWords } from "./unsent.ts";
import type { Host } from "./host.ts";
import { keyboardPx, watchInput } from "./layers.ts";
import { px } from "./place.ts";
import { deviceHands, joinBack } from "./program.ts";
import { Life, type End, type Win } from "./life.ts";

const KEPT = "orbit-ui:";

class BrandIcons {
  #hosts = 0;

  mount(life: Life): void {
    if (this.#hosts++ === 0) for (const [name, drawing] of Object.entries(signs)) addIcon(name, drawing);
    life.own(() => {
      if (--this.#hosts === 0) for (const name of Object.keys(signs)) removeIcon(name);
    });
  }
}

const brands = new BrandIcons();
/** Always drawn above a layer of ours, by their own z-index. */
const HIGHER = ".menu, .suggestion-container, .notice-container, .tooltip";
const NAVBAR = ".mobile-navbar", TABBAR = ".workspace-split.mod-root .workspace-tab-header-container, .workspace-tab-header-container", BARS = `${NAVBAR}, .mobile-toolbar`, DIALOG = ".modal, .prompt", FRONT = `${DIALOG}, .menu, .suggestion-container, .notice, ${BARS}`;
const PRESSES = ".clickable-icon, .modal-close-button, .vertical-tab-nav-item, .checkbox-container, .menu-item, .suggestion-item, .tree-item-self, .notice, .mobile-navbar-action, .mobile-toolbar-option";

export function vaultKeep(app: App, report: (error: unknown) => void): Keep {
  const holds = (key: string, value: unknown) => JSON.stringify(app.loadLocalStorage(KEPT + key)) === JSON.stringify(value);
  const storage = () => app.workspace?.containerEl?.ownerDocument?.defaultView?.localStorage;
  return {
    read(key) {
      try { return app.loadLocalStorage(KEPT + key) ?? null; } catch (error) { report(error); return undefined; }
    },
    write(key, value) {
      try {
        app.saveLocalStorage(KEPT + key, value);
        if (!holds(key, value) && value !== null && value !== undefined && !value) {
          const appId = (app as App & { readonly appId?: string }).appId, kept = storage();
          if (appId !== undefined && kept) kept.setItem(appId + "-" + KEPT + key, JSON.stringify(value));
        }
        if (holds(key, value)) return true;
        throw new Error(`This device did not keep ${key}`);
      } catch (error) {
        report(error);
        return false;
      }
    },
  };
}
/**
 * Obsidian as the program around the interface. Its memory says nothing when it is full, so what was written is read again. Taken from it: its icons, its memory of this device and its Scope, without
 * which it would get every key before us. Not taken: Modal, which closes on the Escape of an input method and cannot be
 * moved, and Menu for our own lists; a menu that other plugins add to stays Obsidian's.
 */
interface CommandInternals extends App {
  readonly commands?: { readonly commands?: Readonly<Record<string, { readonly id: string; readonly name?: string; readonly hotkeys?: readonly Hotkey[] }>> };
  readonly hotkeyManager?: {
    readonly customKeys?: Readonly<Record<string, readonly Hotkey[] | undefined>>;
    readonly defaultKeys?: Readonly<Record<string, readonly Hotkey[] | undefined>>;
    getHotkeys?(id: string): readonly Hotkey[] | undefined;
    getDefaultHotkeys?(id: string): readonly Hotkey[] | undefined;
  };
}

function detectPlatform(): GuidePlatform {
  if (Platform.isPhone) return "phone";
  if (Platform.isTablet) return "tablet";
  if (Platform.isMacOS) return "mac";
  if (Platform.isWin) return "windows";
  return "linux";
}

function deviceHotkeys(app: App): GuideDeviceHotkeys {
  const inside: CommandInternals = app;
  const commands = inside.commands?.commands ?? {};
  const manager = inside.hotkeyManager;
  const mac = Platform.isMacOS;
  const byName = new Map<string, string>();
  const register = (key: string, formatted: string) => {
    const norm = key.trim().toLowerCase();
    if (norm && !byName.has(norm)) byName.set(norm, formatted);
  };
  for (const [id, cmd] of Object.entries(commands)) {
    const custom = manager?.customKeys?.[id] ?? manager?.getHotkeys?.(id);
    const defaults = cmd.hotkeys ?? manager?.defaultKeys?.[id] ?? manager?.getDefaultHotkeys?.(id);
    const list = custom !== undefined ? custom : defaults;
    if (list === undefined) continue;
    const formatted = list.length > 0 ? formatDeviceKey(mac, [...list[0]!.modifiers, list[0]!.key].join("+")) : "";
    register(id, formatted);
    if (cmd.name) {
      register(cmd.name, formatted);
      const colon = cmd.name.indexOf(": ");
      if (colon >= 0) register(cmd.name.slice(colon + 2), formatted);
    }
  }
  return {
    forCommand(nameOrId) {
      const value = byName.get(nameOrId.trim().toLowerCase());
      return value === undefined ? undefined : value;
    },
  };
}

export function obsidianHost(app: App, around: { readonly language: Host["language"]; readonly clock: Clock; readonly leaving: AbortSignal; readonly guide?: GuideHelp; readonly dialogSurface?: Host["dialogSurface"]; report(error: unknown, pressed?: Ground): void }): Host {
  const first = { win: signal(app.workspace.containerEl.ownerDocument.defaultView as Win), clock: around.clock, report: (error: unknown) => around.report(error) }, life = new Life(first);
  if (around.leaving.aborted) life.end(); else life.on(around.leaving as EventTarget, "abort", () => life.end());
  if (!life.ended) brands.mount(life);
  const win = first.win.peek(), hands = signal(deviceHands(Platform, false, 0)), css = signal(0);
  const cssRef = app.workspace.on("css-change", () => { css.value += 1; });
  life.own(() => app.workspace.offref(cssRef));
  const mobile = Platform.isMobile || Platform.isPhone || Platform.isTablet;
  if (!life.ended) watchBar(win, life, "--orbit-tabbar", () => win.document.querySelector(TABBAR));
  if (mobile && !life.ended) watchBar(win, life, "--orbit-navbar", () => win.document.querySelector(NAVBAR));
  let typed = false;
  const update = (pressed: boolean) => {
    if (!mobile) return;
    const height = keyboardPx(win);
    if (height > 0) typed = Platform.isIosApp && height <= 100;
    else if (pressed) typed = true;
    const next = deviceHands(Platform, typed, height);
    if (hands.peek().form !== next.form || hands.peek().keyboard !== next.keyboard) hands.value = next;
  };
  const steps = new WeakMap<Window, () => void>();
  const host: Host = {
    hands,
    back(win, step) {
      steps.set(win, step);
      const end = whenActive(app, around.clock, win, () => joinBack(app, win, PopoverSuggest, () => steps.get(activeWindow)?.()));
      return () => { steps.delete(win); end(); };
    },
    get home() { return { ...first, host, view: life }; },
    life,
    language: around.language,
    css,
    mod: Platform.isMacOS || Platform.isIosApp ? "⌘" : "Ctrl",
    pageWarning: signal(null),
    writing: signal(null),
    *notes() {
      const pending = [app.vault.getRoot().children.values()];
      while (pending.length) {
        const next = pending.at(-1)!.next();
        if (next.done) { pending.pop(); continue; }
        const file = next.value;
        if (file instanceof TFolder) {
          if (canRegisterPath(file.path)) pending.push(file.children.values());
        } else if (file instanceof TFile && file.extension.toLowerCase() === "md" && canRegisterPath(file.path)) {
          const also = parseFrontMatterAliases(app.metadataCache.getFileCache(file)?.frontmatter);
          yield {
            get path() { return app.vault.getFileByPath(file.path) === file ? file.path : ""; },
            get headings() {
              return app.metadataCache.getFileCache(file)?.headings?.map(h => ({ name: h.heading, from: h.position.start.offset })) ?? [];
            },
            changed: file.stat.mtime, ...(also?.length && { also }),
          };
        }
      }
    },
    clock: around.clock,
    report: (error, pressed) => around.report(error, pressed),
    get unsent() { return deviceWords(app); },
    keep: vaultKeep(app, first.report),
    icon: name => getIcon(name),
    keys(win, alone, take) {
      const scope = alone ? new Scope() : new Scope(app.scope);
      scope.register(null, null, event => take(event) ? false : undefined);
      return whenActive(app, around.clock, win, () => { app.keymap.pushScope(scope); return () => app.keymap.popScope(scope); }, take);
    },
    front: win => ({ elements: [...win.document.querySelectorAll(FRONT)], presses: PRESSES, bars: [...win.document.querySelectorAll(`${BARS}, .status-bar`)], main: win.document.querySelector(".workspace-split.mod-root"), dialog: win.document.querySelector(DIALOG) !== null }),
    clearDrawers(win) {
      if (win.document.body.classList.contains("is-sidebar-web-view")) return;
      if (!Platform.isPhone && !win.document.body.classList.contains("is-phone")) return;
      for (const split of [app.workspace.leftSplit, app.workspace.rightSplit]) {
        if (split && !split.collapsed) split.collapse();
      }
    },
    above(target, layer) {
      if (target.closest(HIGHER)) return true;
      const dialog = target.closest(".modal-container");
      return dialog !== null && Boolean(layer.compareDocumentPosition(dialog) & layer.DOCUMENT_POSITION_FOLLOWING);
    },
    ...(around.guide ? { guide: around.guide } : {}),
    ...(around.dialogSurface ? { dialogSurface: around.dialogSurface } : {}),
    platform: detectPlatform(),
    hotkeys: () => deviceHotkeys(app),
    async renderMarkdown(markdown, container, renderLife) {
      const comp = new Component();
      comp.load();
      renderLife.own(() => comp.unload());
      await MarkdownRenderer.render(app, markdown, container, "", comp);
    },
  };
  watchInput(host, win, () => update(true));
  for (const type of ["resize", "keyboardDidShow", "keyboardDidHide", "focus"]) life.on(win as EventTarget, type, () => update(false));
  return host;
}

function watchBar(win: Win, life: Life, variable: string, find: () => Element | null) {
  const { body, documentElement } = win.document, style = documentElement.style;
  const clear = () => style.removeProperty(variable);
  let bar: Element | null = null, parent: Element | null = null, stop: End | undefined, stopParent: End | undefined;
  const attach = () => {
    const next = find();
    if (next === bar) return;
    stop?.();
    bar = next;
    if (!next) { clear(); return; }
    const measure = () => style.setProperty(variable, px(next.getBoundingClientRect().height));
    measure();
    stop = life.size(next, measure);
    if (next.parentElement && next.parentElement !== parent) {
      stopParent?.();
      parent = next.parentElement;
      stopParent = life.observe(parent, { childList: true }, attach);
    }
  };
  life.own(clear);
  life.observe(body, { childList: true }, attach);
  const container = win.document.querySelector(".app-container");
  if (container) life.observe(container, { childList: true }, attach);
  attach();
}

/**
 * Obsidian puts a scope on the window that is active at that moment, so one for another window has to wait for it. The window
 * that comes forward because another one was closed gets no focus event, and Obsidian names it only after it has told of the closing.
 * The window of its settings closes without telling: until the scope stands, a key pressed in our window goes to `take` directly.
 */
function whenActive(app: App, clock: Clock, win: Win, start: () => End, take?: (event: KeyboardEvent) => boolean): End {
  if (activeWindow === win) return start();
  let end: End | null = null, waits: End | null = null;
  const key = (event: KeyboardEvent) => {
    if (activeWindow === win) begin();
    if (!take?.(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const stop = () => { win.removeEventListener("focus", begin); win.removeEventListener("keydown", key, true); app.workspace.offref(closed); waits?.(); };
  const begin = () => { stop(); end = start(); };
  const closed = app.workspace.on("window-close", () => { waits?.(); waits = clock.after(0, () => { if (activeWindow === win) begin(); }); });
  win.addEventListener("focus", begin);
  win.addEventListener("keydown", key, true);
  return () => { stop(); end?.(); };
}
