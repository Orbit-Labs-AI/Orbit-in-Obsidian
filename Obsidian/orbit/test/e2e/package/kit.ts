import type { WalkWindow } from "./window.ts";
import { createHash } from "node:crypto";
import { cpSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { readStore } from "../../../../orbit-testkit/old-stores/index.mjs";
import { openOrbitApp, type OrbitAppSession } from "../app.ts";
import { Hand } from "../hand.ts";

declare const window: WalkWindow;

export const ENTER = ["Enter", "Enter", 13] as const, ESCAPE = ["Escape", "Escape", 27] as const, MOD = 4, wait = (ms: number) => new Promise(done => setTimeout(done, ms));
export type State = Record<string, Record<string, unknown>>;
const kinds = ["task.tasks", "comment.comments", "comment.threads", "document.files", "document.snapshot", "config.settings", "config.device-settings", "config.start", "decision.decisions", "detail.blanks", "editor.drafts", "board.looks", "project.projects", "ops.questions", "anchor.passages", "identity.known", "identity.devices"];
const OPEN = ".orbit-dialog, .orbit-pdf-dialog, .modal-container .modal, [role=grid], .orbit-margin-card[data-open]:not([data-card='new'])", COMMENT_ROW = ".orbit-dialog .orbit-list-line[data-kind='row'], .orbit-dialog .orbit-item-link, .orbit-margin .orbit-margin-brief, .orbit-margin .orbit-margin-mark", files = ["main.js", "styles.css", "manifest.json"];
export const button = (within: string, name: string) => [...document.querySelectorAll<HTMLElement>(within)].flatMap(one => [...one.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], [role=tab], [role=menuitem], [role=option]")]).filter(one => one.getClientRects().length && (one.innerText.trim() === name || one.getAttribute("aria-label") === name)).at(-1);
export const words = (within: string, words: string) => [...document.querySelectorAll<HTMLElement>(within + " *")].filter(one => one.getClientRects().length && one.innerText?.includes(words)).at(-1);
export const shows = (within: string, words: string) => [...document.querySelectorAll<HTMLElement>(within)].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
export const named = (title: string) => [...document.querySelectorAll<HTMLElement>(".orbit-page *")].filter(one => one.getClientRects().length && one.innerText?.trim() === title && !one.matches("input, textarea")).at(-1);

export function previous() {
  const dir = process.env.ORBIT_PREVIOUS_BUILD;
  if (!dir)
    throw Error("The previous package is required");
  return dir;
}

export function oldTeam(): Record<string, Buffer> {
  return Object.fromEntries([...readStore("team-dev23").files].filter(([path]) => !path.startsWith(".git/")));
}
const nothing = (one: unknown) => one === undefined || one === null || typeof one === "object" && !Object.keys(one).length;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const alike = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) ||
  record(a) && record(b) && Object.keys({ ...a, ...b }).every(field => JSON.stringify(a[field]) === JSON.stringify(b[field]) || nothing(a[field]) && nothing(b[field]));
export const differs = (a: State, b: State, skip: string[] = []) => Object.keys(a).filter(kind => !["who", ...skip].includes(kind)).flatMap(kind => Object.keys({ ...a[kind], ...b[kind] }).filter(key => !alike(a[kind]?.[key], b[kind]?.[key])).map(key => kind + " " + key + ": " + JSON.stringify(a[kind]?.[key])?.slice(0, 260) + " is now " + JSON.stringify(b[kind]?.[key])?.slice(0, 260)));
export const moved = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter(path => a.get(path) !== b.get(path)).map(path => (a.has(path) ? b.has(path) ? "changed " : "gone " : "new ") + path);

export function observe(session: OrbitAppSession) {
  const hand = new Hand((method, params) => (session.host.cdp!).send(method, params), undefined, 15000);
  const evidence: Promise<void>[] = [];
  let failed = 0;
  const ok = (what: string, good: unknown, more: unknown = "") => {
    const detail = more instanceof Error ? more.message : typeof more === "string" ? more : JSON.stringify(more);
    console.log((good ? "ok   " : "FAIL ") + what + (detail ? ": " + detail.slice(0, 1500) : ""));
    if (!good) {
      failed++;
      if (evidence.length < 3)
        evidence.push(hand.failure(what, more instanceof Error ? more : new Error(detail || what)));
    }
    return Boolean(good);
  };
  const finish = async () => {
    try {
      await Promise.all(evidence);
    }
    finally {
      const { dirGone, allPidsGone, allPortsClosed } = await session.close();
      if (!dirGone || !allPidsGone || !allPortsClosed) {
        console.error("FAIL Obsidian did not end cleanly");
        failed++;
      }
    }
    console.log(failed ? failed + " points do not hold" : "Everything holds.");
    process.exitCode = failed ? 1 : 0;
  };
  return { hand, ok, finish };
}

export async function person(name: string, seedFiles: Record<string, string | Buffer>, deadlineMs = 290000) {
  const session = await openOrbitApp({ name, deadlineMs, seedFiles: { ".obsidian/appearance.json": JSON.stringify({ showRibbon: false }), ...seedFiles } });
  const fresh = join(session.root, "new");
  cpSync(session.pluginDir, fresh, { recursive: true });
  let pictures = 0;
  const { hand, ok, finish } = observe(session);
  const it = {
    session,
    hand,
    fresh,
    ok,
    say(what: string, more: unknown) { console.log("     " + what + ": " + JSON.stringify(more)?.slice(0, 1500)); },
    install(from: string) { for (const file of files)
      cpSync(join(from, file), join(session.pluginDir, file)); },
    async shot(step: string) { await hand.picture(String(++pictures).padStart(2, "0") + "-" + step); },
    call: (name: string, input: unknown): Promise<unknown> => hand.run(async (name: string, input: unknown) => { const { orbit } = window.app.plugins.plugins.orbit.running; return (await orbit.me.call(orbit.named(name), input)).out; }, name, input),
    command: (id: string) => hand.run(id => { if (!window.app.commands.executeCommandById(id))
      throw new Error("no command " + id); }, id),
    async until(label: string, test: () => Promise<unknown>, ms = 12000) {
      for (const end = Date.now() + ms; Date.now() < end; await wait(100))
        if (await test())
          return true;
      return it.ok(label, false, "never came");
    },
    async leave() {
      for (let turn = 0; turn < 6 && await hand.run(open => !!document.querySelector(open), OPEN); turn += 1) {
        await hand.run(() => {
          if (!document.querySelector(".orbit-dialog, .orbit-pdf-dialog, .modal-container .modal, [role=grid]")) {
            const card = document.querySelector<HTMLElement>(".orbit-margin-card[data-open]:not([data-card='new'])");
            if (card && !card.contains(document.activeElement)) card.focus({ preventScroll: true });
          }
        });
        await hand.key(...ESCAPE);
        await wait(250);
      }
    },
    press: (name: string, within = ".orbit-dialog") => hand.reach("the button " + name, button, within, name),
    said: () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".notice, .orbit-toast, .orbit-dialog, [role=alert], [role=status]")].filter(one => one.getClientRects().length || one.matches("[role=status], [role=alert]")).map(one => one.innerText.replace(/\s+/g, " ").trim()).filter(Boolean)),
    async openNote(path: string) {
      await hand.run(async (path) => {
        const { app } = window;
        await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
      }, path);
      await hand.until("the note is open", path => window.app.workspace.activeEditor?.file?.path === path, path);
    },
    async comments(path: string) {
      await it.openNote(path);
      await it.command("orbit:comment.open-new");
      await hand.until("the comments of the note", () => document.querySelector(".orbit-dialog .orbit-composer, .orbit-margin-card[data-open] .orbit-composer")?.contains(document.activeElement));
      await wait(500);
    },
    async threadOf(path: string) {
      await it.comments(path);
      if (await hand.run((sel: string) => !document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]") && !!document.querySelector(sel), COMMENT_ROW)) {
        await hand.reach("the thread in the list", (sel: string) => document.querySelector(sel), COMMENT_ROW);
        await hand.until("its entries", () => document.querySelector(".orbit-dialog [data-entry], .orbit-margin-card[data-open] [data-entry]"));
      }
    },
    composer: () => hand.run(() => { const field = document.querySelector(".orbit-dialog .orbit-composer .cm-content, .orbit-margin-card[data-open] .orbit-composer .cm-content")?.cloneNode(true) as HTMLElement | undefined; field?.querySelectorAll(".cm-placeholder").forEach(one => one.remove()); return field?.textContent?.trim() ?? null; }),
    async into(label: string, selector: string, at = 0) {
      await hand.reach(label, (selector: string, at: number) => document.querySelectorAll(selector)[at], selector, at);
      await hand.until(label + " can be written in", (selector: string, at: number) => document.querySelectorAll(selector)[at]?.contains(document.activeElement), selector, at);
    },
    async writing() {
      await hand.run(() => { window.app.vault.setConfig("settingsPopoutWindow", false); });
      await it.command("orbit:config.open");
      await hand.until("the settings", shows, ".setting-item", "Writing and export");
      await hand.reach("the page on writing", words, ".vertical-tab-content", "Writing and export");
      await wait(500);
    },
    async openTask(title: string) {
      await it.command("orbit:board.open");
      await hand.reach("the row of " + title, named, title);
      await hand.until("the task as a dialog", () => document.querySelectorAll(".orbit-dialog .orbit-text").length > 1);
      await wait(300);
    },
    state: (): Promise<State> => hand.run(async (kinds: string[]) => {
      const { orbit } = window.app.plugins.plugins.orbit.running, out: State = {};
      await orbit.still();
      out.parts = {};
      for (const { id } of orbit.parts())
        await orbit.part(id).start().then(() => { }, (error: unknown) => { (out.parts!)[id] = String(error).slice(0, 200); });
      await orbit.still();
      for (const id of kinds)
        if (orbit.store.has({ id }))
          out[id] = Object.fromEntries([...orbit.store.table({ id }).all()].map(row => { const plain = JSON.parse(JSON.stringify(row, (name, value) => name === "$" ? undefined : value)); return [plain.key ?? String(Object.values(plain)[0]), { ...plain, private: row.$?.private ?? false }]; }));
      out.words = Object.fromEntries(await Promise.all(Object.keys(out["task.tasks"] ?? {}).map(async (task) => [task, (await orbit.me.call(orbit.named("task.get-description"), { task })).out?.text ?? ""])));
      out.trash = Object.fromEntries(((await orbit.me.call(orbit.named("task.list-deleted"), {})).out.tasks ?? []).map(one => [one.key ?? one.task, one.title]));
      out.who = { person: orbit.person, device: orbit.host.device?.id ?? null, kind: orbit.me.workspace?.kind ?? null, unwritten: orbit.health().unwritten ?? orbit.store.log.waiting, problems: orbit.problems.map(one => one.where + " " + String(one.error)) };
      return out;
    }, kinds),
    counts: (all: State) => Object.fromEntries(Object.entries(all).map(([kind, rows]) => [kind, kind === "who" || kind === "parts" ? rows : Object.keys(rows).length])),
    disk() { const all = new Map<string, string>(); for (const one of readdirSync(session.vault, { recursive: true, withFileTypes: true }))
      if (one.isFile()) {
        const path = join(one.parentPath, one.name), short = relative(session.vault, path);
        if (!/^\.obsidian\/(plugins\/orbit\/|workspace|app|appearance|core-plugins|community-plugins|graph|types)/.test(short))
          all.set(short, createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 12));
      } return all; },
    holding: (word: string, but: string[] = []) => [...it.disk().keys()].filter(path => !but.includes(path) && (path + "\n" + readFileSync(join(session.vault, path), "utf8")).includes(word)),
    errors(when: string) {
      const found = session.host.consoleErrors.splice(0);
      it.ok("no error in the console, " + when, !found.length, found.slice(0, 3));
    },
    runs: () => hand.until("Orbit runs", () => window.app?.plugins?.plugins?.orbit?.running && window.app.commands.commands["orbit:board.open"]),
    async start(first = false) {
      await session.launch({ enableOrbit: first });
      await it.runs();
    },
    folders: () => ["Orbit-Ob", ...readdirSync(join(session.vault, "Orbit-Ob"), { recursive: true, withFileTypes: true }).filter(one => one.isDirectory()).map(one => relative(session.vault, join(one.parentPath, one.name)))].map(path => join(session.vault, path)),
    async step(name: string, work: () => Promise<void>) {
      try {
        await work();
      }
      catch (error) {
        ok(name, false, error);
      }
    },
    async all(work: () => Promise<void>, before: () => void = () => { }) {
      try {
        await work();
      }
      catch (error) {
        ok("the check goes to its end", false, error);
      }
      finally {
        try {
          before();
        }
        catch (error) {
          ok("undo the write restriction", false, error);
        }
        await finish();
      }
    },
  };
  return it;
}
