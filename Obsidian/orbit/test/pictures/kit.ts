import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { openOrbitApp, type OrbitAppSession } from "../e2e/app.ts";
import { Hand } from "../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders, type Asking } from "../kit/accounts.ts";
import { ensureTeamGuard } from "../kit/two-host/team-guard.ts";
import { targetOf, type Plate } from "./plates.ts";

export type Language = "zh" | "en";
export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export type Files = Readonly<Record<string, string | Buffer>>;
interface StageOptions {
  readonly language: Language;
  /** Where the pictures go: one PNG for each window, twice as many pixels as the plate has. */
  readonly out: string;
  readonly deadlineMs?: number;
}

/** Builds the plugin once for all stages of this run. */
export async function built<T>(work: () => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "orbit-pictures-"));
  try {
    await promisify(execFile)("npm", ["run", "build", "--", "--out", folder], { cwd: resolve(import.meta.dirname, "../../../.."), maxBuffer: 8 << 20 });
    process.env["ORBIT_APP_BUILD"] = folder;
    return await work();
  } finally { await rm(folder, { recursive: true, force: true }); }
}

/** The page in the open tab, without the tab bar and the line of the pane. */
export const VIEW = ".workspace-leaf.mod-active .view-content";
export const DIALOG = ".orbit-dialog";
/** What comes up by itself and is never the subject of a picture taken with `shot`. */
const NOTICES = ".notice, .orbit-toast-card, .orbit-coach-card";
/** The pane of AlphainO; its tab carries the same data-type. */
export const CHAT = '.workspace-leaf-content[data-type="orbit-alphaino.chat"]';

const CLOCK = "orbit-pictures-clock", PROFILE = "orbit:profile", QUIET_MS = 200, DIALOG_EDGE = 8, GROUND = 16;

declare global {
  interface Window { orbitPictureLines: typeof pictureLines }
}

function* pictureLines(root: Element, clip?: Rect) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim(), parent = node.parentElement;
    if (!text || !parent || parent.closest("script, style, [hidden]")) continue;
    const style = getComputedStyle(parent);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    if (style.clipPath === "inset(50%)" || /^inset\([^)]*\b100%/.test(style.clipPath)) continue;
    const body = clip && parent.closest(".orbit-page-body")?.getBoundingClientRect();
    const header = clip && parent.closest(".setting-page-content")?.parentElement?.querySelector(".setting-page-title")?.parentElement;
    const heading = header && getComputedStyle(header).position === "sticky" ? header.getBoundingClientRect().bottom : -Infinity;
    const top = Math.max(clip?.y ?? -Infinity, body?.top ?? -Infinity, heading);
    const bottom = Math.min(clip ? clip.y + clip.height : Infinity, body?.bottom ?? Infinity);
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width || !rect.height || rect.bottom <= top + 0.5 || rect.top >= bottom - 0.5) continue;
      if (clip && (rect.right <= clip.x || rect.left >= clip.x + clip.width)) continue;
      const cutY = rect.top < top - 1 || rect.bottom > bottom + 1;
      const cutX = !!clip && (rect.left < clip.x - 1 || rect.right > clip.x + clip.width + 1);
      yield { rect, text, style, cutX, cutY };
    }
  }
}

/** Runs in the window before anything else: the story has a day of its own, so a picture taken again next month shows the same week. */
const storyClock = (key: string) => {
  const Real = Date, begun = Real.now(), stored = Number(localStorage.getItem(key));
  let at = stored || begun, from = begun;
  const now = () => at + (Real.now() - from);
  const Story: DateConstructor = new Proxy(Real, {
    construct: (target, all: unknown[], made): Date => Reflect.construct(target, all.length ? all : [now()], made === Story ? target : made) as Date,
    apply: () => new Real(now()).toString(),
    get: (target, name) => name === "now" ? now : Reflect.get(target, name) as unknown,
  });
  window.Date = Story;
  (window as any).storyClock = (next: number) => { at = next; from = Real.now(); localStorage.setItem(key, String(next)); };
};

/** One Obsidian with one vault, in which a story is told and photographed. Everything in it is done by operations of Orbit or by a hand in the window. */
export class Stage {
  readonly language: Language;
  readonly session: OrbitAppSession;
  readonly hand: Hand;
  readonly out: string;
  readonly providers = new StandInProviders();
  #server: { readonly port: number; close(): Promise<void> } | undefined;
  #who = "";

  private constructor(session: OrbitAppSession, options: StageOptions) {
    this.session = session;
    this.language = options.language;
    this.out = options.out;
    this.hand = new Hand((method, params) => this.send(method, params), undefined, 6_000);
  }

  static async open(options: StageOptions): Promise<Stage> {
    const session = await openOrbitApp({
      name: "pictures-" + options.language,
      vaultName: options.language === "zh" ? "笔记" : "Notes", deadlineMs: options.deadlineMs ?? 420_000,
      seedFiles: { ".obsidian/appearance.json": JSON.stringify({ showRibbon: false, theme: "moonstone" }) },
    });
    const stage = new Stage(session, options);
    try {
      await session.launch({ enableOrbit: true });
      await stage.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${storyClock})(${JSON.stringify(CLOCK)}); window.orbitPictureLines = ${pictureLines};` });
      await stage.send("Emulation.setScrollbarsHidden", { hidden: true });
      return stage;
    } catch (error) { await session.close(); throw error; }
  }

  send(method: string, params?: Record<string, unknown>): Promise<any> { return this.session.host.cdp!.send(method, params); }
  say<T>(zh: T, en: T): T { return this.language === "zh" ? zh : en; }

  /** A new vault with these files, seen for the first time at this moment, in local time. The first start of Orbit happens in the language and on the day of the story, so nothing that it writes comes from another day. */
  async begin(now: string, files: Files, firstWindow = false): Promise<void> {
    await this.hand.run(async (profile: string) => {
      const { plugins, workspace } = (window as any).app, plugin = plugins.plugins.orbit;
      workspace.iterateAllLeaves((leaf: any) => { if (leaf.getRoot() === workspace.rootSplit || /^orbit/.test(leaf.view.getViewType())) leaf.detach(); });
      await plugins.disablePlugin("orbit");
      await plugin?.close?.();
      for (const { name } of await indexedDB.databases()) if (name === profile || name?.startsWith("seat:")) await new Promise<void>((done, failed) => {
        const asking = indexedDB.deleteDatabase(name);
        asking.onsuccess = () => done();
        asking.onerror = () => failed(asking.error);
      });
    }, PROFILE);
    this.#who = "";
    const { vault } = this.session;
    for (const one of await readdir(vault)) if (one !== ".obsidian") await rm(join(vault, one), { recursive: true, force: true });
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(vault, path)), { recursive: true });
      await writeFile(join(vault, path), text);
    }
    await this.hand.run((language: string, key: string, at: number) => {
      localStorage.setItem("language", language);
      localStorage.setItem(key, String(at));
      (window as any).app.vault.setConfig("settingsPopoutWindow", false);
    }, this.language, CLOCK, Date.parse(now));
    await this.reload(firstWindow);
  }

  /** Obsidian itself takes its language only when its window loads. */
  async reload(firstWindow = false): Promise<void> {
    const before = await this.hand.run(() => performance.timeOrigin);
    await this.hand.run(() => { setTimeout(() => location.reload(), 0); });
    await this.#until("the window has loaded again", (before: number) => performance.timeOrigin !== before && !!(window as any).app?.workspace?.layoutReady, before);
    await this.hand.run(async () => { await (window as any).app.plugins.enablePlugin("orbit"); });
    if (!firstWindow) await this.#runs();
  }
  async #runs(): Promise<void> {
    await this.#until("Orbit runs", () => !!(window as any).app?.plugins?.plugins?.orbit?.running && "orbit:board.open" in (window as any).app.commands.commands);
    await this.call("config.finish-start", { settings: [] }).catch(() => {});
    await this.still();
    let quietFrom = Date.now();
    for (const end = Date.now() + 8000; Date.now() < end;) {
      const open = await this.hand.run(() => !!document.querySelector(".orbit-dialog:not([data-leaving])"));
      if (open) {
        await this.hand.key("Escape", "Escape", 27);
        await wait(200);
        quietFrom = Date.now();
      } else if (Date.now() - quietFrom >= 1600) break;
      await wait(150);
    }
    await this.still();
  }
  async #until<A extends unknown[]>(label: string, test: (...all: A) => unknown, ...all: A): Promise<void> {
    for (const end = Date.now() + 40_000; Date.now() < end; await wait(100)) if (await this.hand.run(test, ...all).catch(() => false)) return;
    throw new Error(label + ": never");
  }

  /** The clock of the story goes on to this moment. */
  async at(moment: string): Promise<void> { await this.hand.run((at: number) => { (window as any).storyClock(at); }, Date.parse(moment)); }

  /** Another person sits down at a device of their own, with the same vault. What each of them keeps on the device stays there for the next time. The first one takes the device on which the vault was opened. */
  async as(who: string): Promise<void> {
    this.#who ||= who;
    if (who === this.#who) return;
    await this.hand.run(async (profile: string, leaves: string, comes: string) => {
      const { plugins, workspace } = (window as any).app, plugin = plugins.plugins.orbit;
      await plugin.running.orbit.still();
      workspace.iterateAllLeaves((leaf: any) => { if (/^orbit/.test(leaf.view.getViewType())) leaf.detach(); });
      await plugins.disablePlugin("orbit");
      await plugin?.close?.();
      const done = <T>(asking: IDBRequest<T>) => new Promise<T>((yes, no) => { asking.onsuccess = () => yes(asking.result); asking.onerror = () => no(asking.error); });
      const move = async (from: string, to: string) => {
        if (!(await indexedDB.databases()).some(({ name }) => name === from)) return;
        const source = await done(indexedDB.open(from)), names = [...source.objectStoreNames], asking = indexedDB.open(to, 1);
        asking.onupgradeneeded = () => { for (const name of names) asking.result.createObjectStore(name); };
        const target = await done(asking);
        for (const name of names) {
          const store = source.transaction(name).objectStore(name), [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
          const into = target.transaction(name, "readwrite"), ends = new Promise<void>((yes, no) => { into.oncomplete = () => yes(); into.onabort = () => no(into.error); });
          keys.forEach((key, at) => { into.objectStore(name).put(values[at], key); });
          await ends;
        }
        source.close();
        target.close();
        await done(indexedDB.deleteDatabase(from));
      };
      await move(profile, "seat:" + leaves);
      await move("seat:" + comes, profile);
      await plugins.enablePlugin("orbit");
    }, PROFILE, this.#who, who);
    this.#who = who;
    await this.#runs();
    const fresh = await this.hand.run(() => {
      const { running } = (window as any).app.plugins.plugins.orbit;
      if (!running.pendingIdentity) return false;
      setTimeout(() => { void running.pendingIdentity.choose("new"); }, 0);
      return true;
    });
    if (!fresh) return;
    await this.#until(who + " has a device", () => { const { running } = (window as any).app.plugins.plugins.orbit; return !!running && !running.pendingIdentity && running.host.person.id !== "unclaimed"; });
    await this.#runs();
  }

  /** An operation of Orbit, pressed by the person at this device. `seen` is the revision of a record on which the person decides. */
  async call<T = any>(name: string, input: unknown = {}, seen: string | null = null): Promise<T> {
    return this.hand.run(async (name: string, input: unknown, seen: string | null) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...seen && { expect: seen } })).out;
    }, name, input, seen) as Promise<T>;
  }
  /** The same, but done by the AlphainO of the person at this device. */
  async agent<T = any>(name: string, input: unknown, seen: string | null = null): Promise<T> {
    return this.hand.run(async (name: string, input: unknown, seen: string | null) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      return (await orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent").call(orbit.named(name), input, { ...seen && { expect: seen } })).out;
    }, name, input, seen) as Promise<T>;
  }
  /** Whoever sits here starts the team, as its first administrator, and names the folder that stays private. Until then nothing in the vault counts as shared. */
  async found(privateFolder: string): Promise<void> {
    const { found } = await ensureTeamGuard(async (operation, input) => {
      try { return { ok: true, value: await this.call(operation, input) }; }
      catch (error) { return { ok: false, error: String(error) }; }
    }, { folder: privateFolder });
    if (!found) throw new Error("this vault already had a team");
    await this.still();
  }
  async command(id: string): Promise<void> {
    await this.hand.run((id: string) => { if (!(window as any).app.commands.executeCommandById(id)) throw new Error("no command " + id); }, id);
  }

  async still(): Promise<void> {
    await this.hand.run(async () => {
      await (window as any).app.plugins.plugins.orbit?.running?.orbit.still();
      await document.fonts.ready;
      let calm = 0;
      for (const end = performance.now() + 2500; calm < 4 && performance.now() < end;) {
        await new Promise(done => requestAnimationFrame(done));
        calm = document.getAnimations().some(one => one.playState === "running" && one.effect?.getComputedTiming().iterations !== Infinity) ? 0 : calm + 1;
      }
    });
    await wait(QUIET_MS);
  }

  /** Notices and guide cards go, unless they are the subject. */
  async quiet(): Promise<void> {
    await this.hand.run(() => {
      for (const one of document.querySelectorAll<HTMLElement>(".notice")) one.click();
      for (const card of document.querySelectorAll<HTMLElement>(".orbit-toast-card, .orbit-coach-card")) {
        const buttons = [...card.querySelectorAll<HTMLElement>("button")];
        (buttons.find(one => /^(?:关闭|Close)$/.test(one.getAttribute("aria-label") ?? "")) ?? buttons.at(-1))?.click();
      }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      getSelection()?.removeAllRanges();
    });
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  }

  async size(width: number, height: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width: Math.round(width), height: Math.round(height), deviceScaleFactor: 2, mobile: false });
    await this.still();
  }

  async write(path: string, text: string): Promise<void> {
    await this.hand.run(async (path: string, text: string) => {
      const { vault } = (window as any).app, there = vault.getAbstractFileByPath(path);
      const parts = path.split("/");
      for (let at = 1; at < parts.length; at += 1) { const folder = parts.slice(0, at).join("/"); if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder); }
      if (there) await vault.modify(there, text); else await vault.create(path, text);
    }, path, text);
  }

  /** Only the tab that was opened last, without the panes at the sides and the status bar. */
  async bare(): Promise<void> {
    await this.hand.run(() => {
      const { workspace, statusBar } = (window as any).app, tabs: any[] = [], stays = workspace.getMostRecentLeaf(workspace.rootSplit);
      statusBar.containerEl.style.display = "none";
      workspace.leftSplit.collapse();
      workspace.rightSplit.collapse();
      workspace.iterateRootLeaves((leaf: any) => { tabs.push(leaf); });
      for (const leaf of tabs) if (leaf !== stays) leaf.detach();
    });
  }
  /** The board in one layout, alone in the window. */
  async board(layout: "today" | "list" | "table" | "columns" | "graph", more: Readonly<Record<string, unknown>> = {}): Promise<void> {
    await this.call("board.open", { view: { layout, ...more } });
    await this.bare();
    await this.still();
  }
  /** Takes what an item, or whatever `shown` opens, shows in its dialog, as high as its words make it, and gives this height for the windows beside it. Beside a longer dialog it ends lower, with empty ground below its last line. */
  async dialog(name: string, shown: string | (() => Promise<unknown>), width: number, atLeast = 0): Promise<number> {
    await this.size(width + 2 * DIALOG_EDGE, 1000);
    await (typeof shown === "string" ? this.call("detail.open", { item: shown }) : shown());
    await this.hand.until("the dialog", (dialog: string) => document.querySelector(dialog), DIALOG);
    await this.still();
    await this.hand.run((dialog: string, atLeast: number) => {
      const shown = document.querySelector<HTMLElement>(dialog)!;
      shown.style.minHeight = Math.ceil(Math.max(atLeast, shown.getBoundingClientRect().height)) + "px";
    }, DIALOG, atLeast);
    await this.still();
    const at = await this.rect(DIALOG);
    if (at.width !== width) throw new Error(`the dialog is ${at.width} px wide, not ${width}`);
    await this.shot(name, at);
    await this.close(DIALOG);
    return at.height;
  }
  /** Unfolds what is folded in here, but opens no list of a field. */
  async unfold(selector: string): Promise<void> {
    await this.hand.until("something to unfold", (selector: string) => document.querySelector(selector + ' [aria-expanded="false"]:not([aria-haspopup])'), selector);
    await this.hand.run((selector: string) => { for (const one of document.querySelectorAll<HTMLElement>(selector + ' [aria-expanded="false"]:not([aria-haspopup])')) one.click(); }, selector);
    await this.still();
  }
  async close(selector: string): Promise<void> {
    await this.hand.key("Escape", "Escape", 27);
    await this.hand.until("it closes", (selector: string) => !document.querySelector(selector), selector);
  }
  async openNote(path: string, mode: "source" | "preview" = "source"): Promise<void> {
    await this.hand.run(async (path: string, mode: string) => {
      const { workspace, vault } = (window as any).app, file = vault.getAbstractFileByPath(path);
      if (!file) throw new Error("no note " + path);
      await workspace.getLeaf(false).openFile(file, { active: true, state: { mode, source: false } });
    }, path, mode);
    await this.still();
  }

  /** A place in a note, as Orbit keeps it for whoever points at it. */
  async passage(path: string, words: string): Promise<{ readonly at: string; readonly since: string; readonly span: { readonly from: number; readonly to: number } }> {
    const { file } = await this.call<{ file: string }>("document.ensure-key", { path });
    return this.hand.run(async (path: string, words: string, file: string) => {
      const { app } = window as any, { orbit } = app.plugins.plugins.orbit.running, text = await app.vault.adapter.read(path) as string, from = text.indexOf(words);
      if (from < 0) throw new Error("these words don't stand in " + path + ": " + words);
      const engine = await new Promise<any>(found => { orbit.me.items(orbit.part("anchor").of.points.find((one: any) => one.id === "anchor.anchors"), (items: any[]) => { if (items[0]?.code) found(items[0].code); }); });
      return { at: file, since: engine.see(file, text).version as string, span: { from, to: from + words.length } };
    }, path, words, file);
  }

  /** What a selector finds, cut at its own edges. */
  rect(selector: string): Promise<Rect> {
    return this.hand.run((selector: string) => {
      const found = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).at(-1);
      if (!found) throw new Error("nothing to photograph at " + selector);
      const { left, top, right, bottom } = found.getBoundingClientRect();
      const x = Math.round(left), y = Math.round(top);
      return { x, y, width: Math.round(right) - x, height: Math.round(bottom) - y };
    }, selector);
  }

  /** The window gets the size at which `selector` measures exactly this, so the picture is neither scaled nor cropped. */
  async fit(selector: string, width: number, height: number): Promise<Rect> {
    let [wide, high] = [width, height];
    for (let turn = 0; turn < 5; turn += 1) {
      await this.size(wide, high);
      const at = await this.rect(selector);
      if (at.width === width && at.height === height) return at;
      wide += width - at.width;
      high += height - at.height;
    }
    const at = await this.rect(selector);
    throw new Error(`${selector} measures ${at.width} x ${at.height}, not ${width} x ${height}`);
  }

  /** A page at the right side of the window, this wide, as high as it has to be for nothing in it to scroll, and at least `height`. */
  async side(selector: string, width: number, height: number): Promise<Rect> {
    let [wide, high] = [width, height];
    for (let turn = 0; turn < 8; turn += 1) {
      await this.size(width + 700, high);
      await this.hand.run((width: number) => { const { rightSplit } = (window as any).app.workspace; rightSplit.expand(); rightSplit.setSize(width); }, wide);
      await this.still();
      const at = await this.rect(selector), fits = at.width === width && at.height === height, hidden = fits ? await this.hidden(selector) : 0;
      if (fits && !hidden) return at;
      height += hidden;
      wide += width - at.width;
      high += height - at.height;
    }
    throw new Error(selector + " does not take its size at the side");
  }

  /** The least height, from `height` on, at which a window with a note ends in empty ground: no line, row or card stands on its lower edge. */
  async clear(width: number, height: number): Promise<number> {
    await this.size(width, height + 400);
    return this.hand.run((height: number, ground: number) => {
      const ink: DOMRect[] = [];
      for (const page of document.querySelectorAll<HTMLElement>(".markdown-source-view .cm-content, .markdown-preview-view")) {
        ink.push(...[...page.querySelectorAll("tr, img, svg, .orbit-card-box")].map(one => one.getBoundingClientRect()));
        for (const { rect } of window.orbitPictureLines(page)) ink.push(rect);
      }
      let edge = height;
      for (const { top, bottom } of ink.filter(one => one.width && one.height).sort((a, b) => a.top - b.top)) if (top < edge && bottom + ground > edge) edge = Math.ceil(bottom + ground);
      return edge;
    }, height, GROUND);
  }

  /** How many pixels of what stands in here have to be scrolled into view. */
  hidden(selector: string): Promise<number> {
    return this.hand.run((selector: string) => {
      const place = [...document.querySelectorAll<HTMLElement>(selector)].filter(one => one.getClientRects().length).at(-1);
      if (!place) throw new Error("nothing at " + selector);
      return Math.max(0, ...[place, ...place.querySelectorAll<HTMLElement>("*")].map(one => /auto|scroll/.test(getComputedStyle(one).overflowY) ? one.scrollHeight - one.clientHeight : 0));
    }, selector);
  }

  /** As high as it has to be for nothing in it to scroll, and at least `height`. */
  async full(selector: string, width: number, height: number): Promise<Rect> {
    for (let turn = 0, high = height; turn < 6; turn += 1) {
      const at = await this.fit(selector, width, high), hidden = await this.hidden(selector);
      if (!hidden) return at;
      high += hidden;
    }
    throw new Error(selector + " goes on scrolling");
  }

  /** `open`: a list that is open at the cursor stays there. */
  async writeShot(name: string, data: string): Promise<void> {
    const file = join(this.out, this.language, name + ".png");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(data, "base64"));
  }

  /** Takes one window as PNG under OUT/<language>/<name>.png. \`open\`: a list that is open at the cursor stays there. */
  async shot(name: string, clip?: Rect, open = false): Promise<void> {
    const noticed = () => this.hand.run((notices: string) => [...document.querySelectorAll<HTMLElement>(notices)].some(one => one.getClientRects().length > 0), NOTICES);
    let data = "";
    for (let turn = 0; !data; turn += 1) {
      if (turn === 8) throw new Error(name + ": notices keep coming");
      if (!open || await noticed()) await this.quiet();
      await this.still();
      if (await noticed()) continue;
      const taken = await this.send("Page.captureScreenshot", { format: "png", ...clip && { clip: { ...clip, scale: 1 } } }) as { data: string };
      if (!await noticed()) data = taken.data;
    }
    await this.writeShot(name, data);
    console.log(`${this.language} ${name}${clip ? ` ${clip.width} x ${clip.height}` : ""}`);
  }

  /** AlphainO gets an account whose provider stands on this machine. What it answers is written in the story; everything around the answer is real. */
  async model(): Promise<void> {
    this.#server ??= await this.providers.serve();
    await this.hand.run(routeToStandIn, this.#server.port, Object.values(hosts));
    await this.hand.run(async (key: string, label: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) => orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...plan && { plan } });
      const entry = await new Promise<any>(found => { orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) found(items[0]); }); });
      const { account } = await (await entry.load()).connect({ provider: "anthropic", label, key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "claude" })).out, { model, levels: [level] } = models.find((one: any) => /sonnet/i.test(one.model)) ?? models[0];
      await press("model.choose", { model, ...level && { level } });
      await press("model.choose-account", { account });
      const { notice } = (await orbit.me.call(orbit.named("model.status"), {})).out.terms;
      const { plan } = await orbit.me.call(orbit.named("model.create-consent"), { account, model, notice }, { dry: true });
      await press("model.create-consent", { account, model, notice }, plan.seal);
    }, sampleKeys.anthropic, this.say("我的密钥", "My key"));
  }
  /** Types a question about a note into a new chat and sends it, as soon as the line with model, account and destination stands there. `along`: other notes that go with it. */
  async ask(words: string, path: string, sidebar: number, along: readonly string[] = []): Promise<Asking> {
    const chat = CHAT;
    const about = [];
    for (const one of along.length ? [path, ...along] : []) about.push({ on: { to: "file", file: (await this.call<{ file: string }>("document.ensure-key", { path: one })).file }, seen: null, words: null, why: one === path ? "here" : "chosen" });
    await this.call("alphaino.open-new", about.length ? { about } : { path });
    await this.hand.run((width: number) => { (window as any).app.workspace.rightSplit.setSize(width); }, sidebar);
    await this.hand.until("the line with the model", (chat: string) => document.querySelector<HTMLElement>(chat)?.innerText.includes("Claude"), chat);
    await this.still();
    return this.followUp(words);
  }

  async followUp(words: string): Promise<Asking> {
    await this.hand.clickOn(CHAT + " .cm-content");
    await this.hand.type(words);
    await this.still();
    await this.hand.key("Enter", "Enter", 13);
    return this.asked();
  }
  /** The next question that reaches the provider. */
  async asked(): Promise<Asking> {
    const end = new AbortController();
    try { return await Promise.race([this.providers.next(), wait(8_000, undefined, { signal: end.signal }).then(() => { throw new Error("no question reached the provider"); })]); }
    finally { end.abort(); }
  }

  async end(): Promise<void> {
    const { allPidsGone, dirGone } = await this.session.close();
    await this.#server?.close();
    if (!allPidsGone || !dirGone) throw new Error("Obsidian did not end");
  }
}

export async function stationRepository(stage: Stage, folder: string) {
  const { vault } = stage.session;
  const server = join(folder, "server.git");
  const env = { PATH: process.env["PATH"], HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  const git = (cwd: string, args: readonly string[], day?: string) => promisify(execFile)("git", args, { cwd, timeout: 20_000, env: { ...env, ...day && { GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day } } });
  const person = async (cwd: string) => {
    for (const [key, value] of [["user.name", stage.say("林青", "Qing Lin")], ["user.email", "qing@station.invalid"], ["commit.gpgSign", "false"]] as const) await git(cwd, ["config", key, value]);
  };
  await git(folder, ["init", "-q", "--bare", "-b", "main", server]);
  await git(vault, ["init", "-q", "-b", "main"]);
  await person(vault);
  await git(vault, ["remote", "add", "origin", server]);
  return { git, server, person };
}

export async function pageRows(stage: Stage, selector: string) {
  await quietNotices(stage);
  return stage.hand.run((selector: string) => {
    const view = [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.getClientRects().length);
    const body = view?.querySelector<HTMLElement>(".orbit-page-body");
    if (!view || !body || body.scrollTop) throw new Error("expected the top of the page at " + selector);
    const page = view.getBoundingClientRect(), viewport = body.getBoundingClientRect();
    const rows = [...body.querySelectorAll<HTMLElement>('[role="row"][data-id]')].filter(row => row.getClientRects().length).map(row => {
      const box = row.getBoundingClientRect();
      return { id: row.dataset["id"]!, top: box.top - page.top, bottom: box.bottom - page.top, padding: parseFloat(getComputedStyle(row).paddingTop) };
    });
    if (!rows.length) throw new Error("no rows at " + selector);
    return { rows, top: viewport.top - page.top, end: viewport.bottom - page.top, inset: page.bottom - viewport.bottom };
  }, selector);
}

export async function checkPageEnd(stage: Stage, selector: string, through?: string): Promise<void> {
  const { rows, top, end } = await pageRows(stage, selector);
  const last = through ?? rows.at(-1)!.id;
  const shown = rows.filter(row => row.top + row.padding < end - 0.5);
  if (shown.at(-1)?.id !== last || shown.some(row => row.top < top - 0.5 || row.bottom > end + 0.5)) {
    throw new Error(`${selector} must end after the whole row ${last}; saw ${JSON.stringify(shown.at(-1))} at ${end}`);
  }
}

export async function openSettingsPage(stage: Stage, pagePath: readonly string[] = []): Promise<void> {
  await stage.hand.run((pagePath: readonly string[]) => {
    const { app } = window as any;
    app.vault.setConfig("settingsPopoutWindow", false);
    app.setting.open();
    if (pagePath.length && typeof app.setting.openPagePath === "function") {
      app.setting.openPagePath("orbit", [...pagePath], true);
    } else {
      app.setting.openTabById("orbit");
    }
  }, pagePath);
  await stage.hand.until("Orbit settings tab open", () => !!document.querySelector(".modal.mod-settings .vertical-tab-content"));
  await stage.still();
}

export async function pressLabel(stage: Stage, label: string, scope = "body"): Promise<void> {
  await stage.hand.until("button " + label, (scope: string, label: string) => {
    const root = document.querySelector(scope) ?? document.body;
    return [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=tab], [role=radio], [role=menuitem], [role=menuitemradio], [role=option], .orbit-segmented-option")].some(
      el => el.getClientRects().length && (el.innerText.trim() === label || el.getAttribute("aria-label") === label),
    );
  }, scope, label);
  await stage.hand.run((scope: string, label: string) => {
    const root = document.querySelector(scope) ?? document.body;
    const el = [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=tab], [role=radio], [role=menuitem], [role=menuitemradio], [role=option], .orbit-segmented-option")].find(
      el => el.getClientRects().length && (el.innerText.trim() === label || el.getAttribute("aria-label") === label),
    );
    el?.scrollIntoView({ block: "center" });
    el?.click();
  }, scope, label);
  await stage.still();
}

export async function closeModals(stage: Stage): Promise<void> {
  await stage.hand.run(() => {
    (window as any).app.setting?.close?.();
    for (const sel of [".workspace", ".status-bar", ".app-ribbon"]) document.querySelectorAll<HTMLElement>(sel).forEach(el => { el.style.visibility = ""; });
  });
  for (let i = 0; i < 4; i += 1) {
    const open = await stage.hand.run(() => !!document.querySelector(".orbit-dialog:not([data-leaving]), .modal.mod-settings"));
    if (!open) break;
    await stage.hand.key("Escape", "Escape", 27);
    await wait(150);
  }
}

export const COACH = ".orbit-layer[data-kind='popover'] .orbit-popover";

export const COACH_ASIDE = COACH + " .orbit-popover-aside";

export const COACH_NEXT = COACH + " .orbit-button[data-tone='main']";

export async function boardGuide(stage: Stage, view: { layout: "today" | "list"; filters?: { project: string[] } }): Promise<void> {
  await stopCoach(stage);
  await stage.call("config.update", { for: "device", set: { "system.module-guides": true } });
  await stage.call("system.reset-module-guides", {});
  await stage.hand.run(() => {
    const ws = (window as any).app.workspace;
    for (const leaf of [...ws.getLeavesOfType("orbit-board.main")]) leaf.detach();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await stage.call("board.open", { view });
  await stage.hand.until("coach card over the board", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length > 0 && e.innerText.trim().length > 0), COACH);
  await stage.still();
}

export async function stopCoach(stage: Stage): Promise<void> {
  await stage.call("system.reset-module-guides", {}).catch(() => {});
  await stage.call("config.update", { for: "device", set: { "system.module-guides": false } }).catch(() => {});
  await stage.hand.run(() => {
    for (const el of document.querySelectorAll<HTMLElement>(".orbit-layer[data-kind='popover']")) { el.style.display = "none"; }
    document.querySelectorAll(".orbit-guide-pointed").forEach(el => el.classList.remove("orbit-guide-pointed"));
  });
  await stage.still();
}

export async function quietNotices(stage: Stage): Promise<void> {
  await stage.hand.run(() => {
    for (const n of document.querySelectorAll<HTMLElement>(".notice")) n.click();
    for (const card of document.querySelectorAll<HTMLElement>(".orbit-toast-card")) {
      card.querySelector<HTMLElement>("button.orbit-unfolding-action")?.click();
    }
  });
  await stage.still();
}

interface AuditInfo {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly minFontPx: number;
  readonly notices: number;
  readonly cutY: number;
  readonly overflowX: number;
  readonly chars: number;
  readonly sample: string;
}

async function snap(
  stage: Stage,
  name: string,
  clip: Rect,
  options: { readonly keepCoach?: boolean; readonly keepFocus?: boolean; readonly rootSelector?: string } = {},
): Promise<AuditInfo> {
  if (!options.keepCoach && !options.keepFocus) {
    await stage.quiet();
  } else {
    await stage.hand.run((keepFocus: boolean) => {
      for (const one of document.querySelectorAll<HTMLElement>(".notice, .orbit-toast-card")) one.click();
      if (!keepFocus && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }, Boolean(options.keepFocus));
    await stage.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  }
  const auditClip = async () => {
    const audit = await stage.hand.run((clip: Rect) => {
      const notices = [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast-card")].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > clip.x && r.left < clip.x + clip.width && r.bottom > clip.y && r.top < clip.y + clip.height;
      }).length;
      return notices;
    }, clip);
    return audit;
  };
  let data = "";
  for (let turn = 0; turn < 8; turn++) {
    await stage.still();
    if (await auditClip() > 0 && turn < 7) { await stage.quiet(); continue; }
    const shot = await stage.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { ...clip, scale: 1 } }) as { data: string };
    if ((await auditClip()) === 0 || turn === 7) { data = shot.data; break; }
  }
  const audit = await stage.hand.run(({ clip, rootSelector }: { clip: Rect; rootSelector?: string | undefined }) => {
    const scopeEl = rootSelector ? document.querySelector<HTMLElement>(rootSelector) ?? document.body : document.body;
    const fonts: number[] = [];
    let overflowX = 0;
    const texts: string[] = [];
    const within = (r: DOMRect) => r.width > 0 && r.height > 0 && r.right > clip.x && r.left < clip.x + clip.width && r.bottom > clip.y && r.top < clip.y + clip.height;
    for (const el of scopeEl.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (!within(r)) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0") continue;
      if (el.scrollWidth > el.clientWidth + 2 && (cs.overflowX === "auto" || cs.overflowX === "scroll")) overflowX++;
      for (const node of el.childNodes) {
        if (node.nodeType === 3 && node.textContent && node.textContent.trim().length > 0) {
          const fs = parseFloat(cs.fontSize);
          if (Number.isFinite(fs) && fs > 0) fonts.push(fs);
          texts.push(node.textContent.trim());
        }
      }
    }
    const notices = [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast-card")].filter(e => within(e.getBoundingClientRect())).length;
    let cutY = 0;
    for (const line of window.orbitPictureLines(scopeEl, clip)) if (line.cutY) cutY++;
    const joined = texts.join(" ").replace(/\s+/g, " ").trim();
    return {
      day: new Date().toISOString().slice(0, 10),
      minFontPx: fonts.length ? Math.round(Math.min(...fonts) * 10) / 10 : 0,
      notices,
      cutY,
      overflowX,
      chars: joined.length,
      sample: joined.slice(0, 140),
    };
  }, { clip, rootSelector: options.rootSelector });

  await stage.writeShot(name, data);
  const info: AuditInfo = { name, width: clip.width, height: clip.height, ...audit };
  console.log(`SHOT ${stage.language} ${name} ${clip.width}x${clip.height} day=${(audit as any).day} minFont=${audit.minFontPx} notices=${audit.notices} cutY=${audit.cutY} ovX=${audit.overflowX} chars=${audit.chars} | ${audit.sample.slice(0, 72)}`);
  return info;
}

export async function shoot(stage: Stage, name: string, clip: Rect): Promise<{ cutY: number; cutX: number; minFont: number; notices: number }> {
  await quietNotices(stage);
  await stage.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await stage.hand.run(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await stage.still();
  await stage.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await stage.still();
  const size = await stage.hand.run(() => ({ w: innerWidth, h: innerHeight }));
  if (clip.x < -0.5 || clip.y < -0.5 || clip.x + clip.width > size.w || clip.y + clip.height > size.h) {
    throw new Error(name + ": clip " + JSON.stringify(clip) + " leaves viewport " + JSON.stringify(size));
  }
  await quietNotices(stage);
  await stage.still();
  const shot = await stage.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } }) as { data: string };
  await stage.writeShot(name, shot.data);
  const a = await auditShot(stage, clip);
  console.log("SHOT " + stage.language + " " + name + " " + clip.width + "x" + clip.height + " cutY=" + a.cutY + " cutX=" + a.cutX + " minFont=" + a.minFont + " notices=" + a.notices);
  return a;
}

async function auditShot(stage: Stage, clip: Rect): Promise<{ cutY: number; cutX: number; minFont: number; notices: number }> {
  return stage.hand.run((clip: Rect) => {
    const fonts: number[] = [];
    let cutY = 0, cutX = 0;
    for (const line of window.orbitPictureLines(document.body, clip)) {
      if (line.cutY) cutY++;
      if (line.cutX) cutX++;
      fonts.push(parseFloat(line.style.fontSize));
    }
    const notices = [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast-card")].filter(e => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > clip.x && r.left < clip.x + clip.width && r.bottom > clip.y && r.top < clip.y + clip.height;
    }).length;
    return { cutY, cutX, minFont: fonts.length ? Math.round(Math.min(...fonts) * 10) / 10 : 0, notices };
  }, clip);
}

export async function tryPart(label: string, stage: Stage, fn: () => Promise<unknown>): Promise<boolean> {
  try { await fn(); return true; }
  catch (error) {
    const info = await stage.hand.run(() => {
      const vis = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).slice(-3).map(e => e.innerText.replace(/\s+/g, " ").slice(0, 260));
      return {
        types: [...document.querySelectorAll<HTMLElement>(".workspace-leaf-content[data-type]")].map(e => e.dataset["type"]).slice(0, 12),
        dialogs: vis(".orbit-dialog, [role=dialog]"),
        pages: vis(".orbit-page"),
        toasts: vis(".orbit-toast-card"),
      };
    }).catch(() => ({}));
    console.error("PART_RED " + stage.language + " " + label + ": " + String(error instanceof Error ? error.message : error).slice(0, 380) + " | " + JSON.stringify(info).slice(0, 1000));
    await closeModals(stage).catch(() => {});
    await stage.bare().catch(() => {});
    return false;
  }
}

interface Interval { readonly t: number; readonly b: number }
export async function measureIntervals(stage: Stage, scope: string, boxSel = ""): Promise<{ intervals: Interval[]; rect: Rect }> {
  return stage.hand.run(({ scope, boxSel }: { scope: string; boxSel: string }) => {
    const root = [...document.querySelectorAll<HTMLElement>(scope)].filter(e => e.getClientRects().length).at(-1);
    if (!root) throw new Error("nothing visible at " + scope);
    const rr = root.getBoundingClientRect(), intervals: { t: number; b: number }[] = [];
    for (const { rect } of window.orbitPictureLines(root)) intervals.push({ t: rect.top, b: rect.bottom });
    if (boxSel) for (const el of root.querySelectorAll<HTMLElement>(boxSel)) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.height >= 8) intervals.push({ t: r.top, b: r.bottom });
    }
    const x = Math.round(rr.left), y = Math.round(rr.top);
    return { intervals, rect: { x, y, width: Math.round(rr.width), height: Math.round(rr.height) } };
  }, { scope, boxSel });
}

export function cleanAt(iv: readonly Interval[], x: number, y: number, w: number, h: number, extra: readonly Interval[] = []): boolean {
  for (const list of [iv, extra]) for (const { t, b } of list) {
    if (b <= y + 0.5 || t >= y + h - 0.5) continue;
    if (t < y - 1 || b > y + h + 1) return false;
  }
  return true;
}

export async function snapBox(
  stage: Stage,
  plate: Plate,
  paneName: string,
  selector = ".orbit-dialog",
  minHeight = 0,
): Promise<AuditInfo> {
  const { width } = targetOf(plate, paneName);
  await stage.size(width + 200, Math.max(minHeight + 300, 1000));
  await stage.hand.run((sel: string, w: number, mh: number) => {
    const dlg = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1);
    if (!dlg) throw new Error("no dialog at " + sel);
    dlg.style.width = w + "px";
    dlg.style.minWidth = w + "px";
    dlg.style.maxWidth = w + "px";
    dlg.style.height = "auto";
    dlg.style.minHeight = mh > 0 ? mh + "px" : "0px";
    dlg.style.maxHeight = "none";
  }, selector, width, minHeight);
  await stage.still();
  const r = await stage.rect(selector);
  await stage.size(width + 200, Math.ceil(r.y + r.height) + 120);
  await stage.still();
  const r2 = await stage.rect(selector);
  return snap(stage, plate + "-" + paneName, { x: Math.round(r2.x), y: Math.round(r2.y), width, height: Math.round(r2.height) }, { rootSelector: selector });
}

export async function fitRect(stage: Stage, selector: string, width: number, height: number, side: "left" | "right" | "main" = "main"): Promise<Rect> {
  let splitSize = width, high = height + 140, wide = side === "main" ? width : width + 820;
  for (let turn = 0; turn < 8; turn += 1) {
    await stage.size(wide, high);
    await stage.hand.run(({ side, sz }: { side: string; sz: number }) => {
      const ws = (window as any).app.workspace;
      if (side === "left" || side === "right") {
        const sp = ws[side + "Split"];
        sp?.expand?.();
        sp?.setSize?.(sz);
      } else {
        ws.leftSplit?.collapse?.();
        ws.rightSplit?.collapse?.();
      }
    }, { side, sz: splitSize });
    await stage.still();
    const r = await stage.rect(selector);
    if (Math.abs(r.width - width) <= 1 && Math.abs(r.height - height) <= 1) {
      return { x: Math.round(r.x), y: Math.round(r.y), width, height };
    }
    splitSize += width - r.width;
    high += height - r.height;
  }
  throw new Error("could not fit " + selector + " to " + width + "x" + height + "; measured " + JSON.stringify(await stage.rect(selector)));
}

export async function boxesCut(stage: Stage, clip: Rect, boxSel: string): Promise<number> {
  if (!boxSel) return 0;
  return stage.hand.run(({ clip, boxSel }: { clip: Rect; boxSel: string }) => {
    let cut = 0;
    for (const el of document.querySelectorAll<HTMLElement>(boxSel)) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height < 8) continue;
      if (r.bottom <= clip.y + 1 || r.top >= clip.y + clip.height - 1) continue;
      if (r.right <= clip.x || r.left >= clip.x + clip.width) continue;
      if ((r.top < clip.y - 1 && r.bottom > clip.y) || (r.bottom > clip.y + clip.height + 1 && r.top < clip.y + clip.height)) cut++;
    }
    return cut;
  }, { clip, boxSel });
}

export async function settingsWindow(stage: Stage, page: string, setting: string, width: number): Promise<void> {
  await openSettingsAt(stage, page, setting);
  await stage.size(Math.max(900, width + 260), 1600);
  await stage.hand.run(({ width }: { width: number }) => {
    const modal = [...document.querySelectorAll<HTMLElement>(".modal.mod-settings")].filter(e => e.getClientRects().length).at(-1)!;
    const content = [...modal.querySelectorAll<HTMLElement>(".vertical-tab-content")].filter(e => e.getClientRects().length).at(-1)!;
    let el: HTMLElement | null = content;
    while (el && el !== document.body) { el.scrollTop = 0; el = el.parentElement; }
    const nav = modal.querySelector<HTMLElement>(".vertical-tab-header");
    if (nav) nav.style.display = "none";
    modal.style.position = "fixed";
    modal.style.left = "0px";
    modal.style.top = "0px";
    modal.style.margin = "0px";
    modal.style.transform = "none";
    modal.style.width = width + "px";
    modal.style.minWidth = width + "px";
    modal.style.maxWidth = width + "px";
    modal.style.height = "auto";
    modal.style.maxHeight = "none";
    modal.style.padding = "0px";
    modal.style.border = "0px";
    modal.style.boxShadow = "none";
    modal.style.borderRadius = "0px";
    const body = modal.querySelector<HTMLElement>(".modal-content") ?? modal;
    if (body !== modal) { body.style.height = "auto"; body.style.maxHeight = "none"; body.style.overflow = "visible"; }
    content.style.width = width + "px";
    content.style.maxWidth = width + "px";
    content.style.height = "auto";
    content.style.maxHeight = "none";
    content.style.paddingTop = "0";
    content.style.paddingBottom = "0px";
    content.style.overflow = "hidden";
    content.style.position = "static";
  }, { width });
  await stage.still();
}

export async function openSettingsAt(stage: Stage, page: string, setting?: string): Promise<void> {
  await closeModals(stage);
  await stage.call("config.open", { page, ...(setting ? { setting } : {}) });
  for (let t = 0; t < 100; t += 1) {
    const ready = await stage.hand.run(() => {
      const m = document.querySelector<HTMLElement>(".modal.mod-settings");
      return !!m && m.getClientRects().length > 0 && !document.querySelector(".modal.mod-settings .setting-page.is-sliding");
    });
    if (ready) { await stage.still(); return; }
    await wait(100);
  }
  throw new Error("settings did not settle");
}

export async function fitClean(stage: Stage, name: string, selector: string, width: number, height: number, side: "left" | "right" | "main" = "main", boxSel = ""): Promise<{ clip: Rect; cutY: number }> {
  await fitRect(stage, selector, width, height, side);
  const scrollerInfo = await stage.hand.run((sel: string) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1)!;
    let best: HTMLElement | null = null;
    for (const one of [el, ...el.querySelectorAll<HTMLElement>("*")]) {
      const cs = getComputedStyle(one);
      if (/auto|scroll/.test(cs.overflowY) && one.scrollHeight > one.clientHeight + 2 && (!best || one.clientHeight > best.clientHeight)) best = one;
    }
    if (best) { best.setAttribute("data-pic-scroll", "1"); return { found: true, top: best.scrollTop }; }
    el.setAttribute("data-pic-scroll", "1");
    return { found: false, top: el.scrollTop };
  }, selector);
  const base = scrollerInfo.top;
  const deltas = [0, ...Array.from({ length: 90 }, (_, i) => (i + 1) * 2)];
  let bestY = 999, bestBox = 999;
  for (const d of deltas) {
    if (d > 0 && !scrollerInfo.found) break;
    await stage.hand.run(({ d, base, found }: { d: number; base: number; found: boolean }) => {
      const el = document.querySelector<HTMLElement>("[data-pic-scroll='1']");
      if (el) el.scrollTop = found ? base + d : base - d;
    }, { d, base, found: scrollerInfo.found }).catch(() => {});
    await stage.still();
    const c = await stage.rect(selector);
    const clip: Rect = { x: Math.round(c.x), y: Math.round(c.y), width, height };
    const a = await auditShot(stage, clip), bc = await boxesCut(stage, clip, boxSel);
    if (a.cutY === 0 && bc === 0) {
      await shoot(stage, name, clip);
      return { clip, cutY: 0 };
    }
    if (a.cutY + bc < bestY + bestBox) { bestY = a.cutY; bestBox = bc; }
  }
  throw new Error(name + ": could not align without cut rows at " + width + "x" + height + "; best cutY=" + bestY + " boxesCut=" + bestBox);
}

export async function prepareNote(stage: Stage, path: string, width: number, margin = 24): Promise<void> {
  await closeModals(stage);
  await stage.bare();
  await stage.size(width, 1600);
  await stage.openNote(path, "preview");
  await stage.hand.run(({ width, margin }: { width: number; margin: number }) => {
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content");
    if (!view) throw new Error("no active note view");
    view.style.setProperty("overflow", "hidden", "important");
    const pv = view.querySelector<HTMLElement>(".markdown-preview-view");
    if (pv) {
      pv.style.setProperty("padding", margin + "px", "important");
      pv.style.setProperty("overflow", "visible", "important");
      pv.style.setProperty("min-height", "0", "important");
    }
    const sizer = view.querySelector<HTMLElement>(".markdown-preview-sizer");
    if (sizer) {
      sizer.style.setProperty("max-width", "none", "important");
      sizer.style.setProperty("width", width - 2 * margin + "px", "important");
      sizer.style.setProperty("margin", "0", "important");
      sizer.style.setProperty("padding-bottom", "0", "important");
      sizer.style.setProperty("min-height", "0", "important");
    }
  }, { width, margin });
  await stage.still();
}

export async function noteContentHeight(stage: Stage): Promise<number> {
  return stage.hand.run(() => {
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content")!;
    const sizer = view.querySelector<HTMLElement>(".markdown-preview-sizer");
    if (!sizer) throw new Error("no sizer in the open note");
    const kids = [...sizer.children].filter(one => one.getClientRects().length);
    const top = Math.min(sizer.getBoundingClientRect().top, ...kids.map(one => one.getBoundingClientRect().top));
    const bottom = Math.max(sizer.getBoundingClientRect().bottom, ...kids.map(one => one.getBoundingClientRect().bottom));
    return Math.ceil(bottom - top);
  });
}

export async function captureNote(stage: Stage, name: string, width: number, options: { readonly height?: number; readonly margin?: number } = {}): Promise<number> {
  const margin = options.margin ?? 24;
  const content = await noteContentHeight(stage);
  const natural = content + 2 * margin;
  const height = Math.max(options.height ?? 0, natural);
  await stage.size(width, Math.max(height + 160, 400));
  await stage.still();
  const clip = await stage.hand.run(({ width, height, margin }: { width: number; height: number; margin: number }) => {
    const view = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content")!;
    const sizer = view.querySelector<HTMLElement>(".markdown-preview-sizer")!;
    const kids = [...sizer.children].filter(one => one.getClientRects().length);
    const top = Math.min(sizer.getBoundingClientRect().top, ...kids.map(one => one.getBoundingClientRect().top));
    const vr = view.getBoundingClientRect();
    const y = Math.round(top - margin);
    return { x: Math.round(vr.left), y, width, height };
  }, { width, height, margin });
  const info = await snap(stage, name, clip);
  if (info.cutY > 0) console.error("NOTE CUT " + stage.language + " " + name + " cutY=" + info.cutY + " natural=" + natural + " height=" + height);
  if (info.overflowX > 0) console.error("NOTE OVERFLOW " + stage.language + " " + name + " ovX=" + info.overflowX);
  return height;
}

export async function snapClip(stage: Stage, name: string, clip: Rect, options: { readonly keepCoach?: boolean; readonly keepFocus?: boolean; readonly rootSelector?: string } = {}): Promise<AuditInfo> {
  return snap(stage, name, clip, options);
}

export async function untilLong(stage: Stage, label: string, fn: () => Promise<boolean>, ms = 30_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try { if (await fn()) return; } catch {}
    await wait(300);
  }
  throw new Error(label + ": timed out after " + Math.round(ms / 1000) + "s");
}
