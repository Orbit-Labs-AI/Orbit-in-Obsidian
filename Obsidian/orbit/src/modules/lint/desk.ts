import { getOutline, noteMoments, patchNote, type NoteEdit, type NoteMoments, type NoteWritten } from "../../contracts/docmodel.ts";
import { fileRegister, noteScope, type FileKey, type FileRegister, type NoteScope } from "../../contracts/document.ts";
import { noteLinks, type NoteLinks } from "../../contracts/lifecycle.ts";
import {
  checkNotes,
  lintRules,
  noteRules,
  quietRules,
  setAside,
  type FoundInNote,
  type NoteFinding,
  type NoteRepair,
  type NoteRule,
  type NoteRulesCode,
} from "../../contracts/lint.ts";
import { digest, files, filesChanged, Refusal, type Caller, type Context, type Eye, type Files, type Item, type Json, type Look, type Of, type Stop, type Words } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { nameOf } from "../../shared/markdown/place.ts";
import { apply, areSafeChanges } from "../../shared/markdown/text.ts";
import type { Change, MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { createMatchIndex, type MatchIndex } from "../../shared/match/index.ts";
import { noteTitle } from "../../shared/path.ts";
import { screens } from "../../ui/index.ts";
import { asEdits } from "./edits.ts";
import type { Checked, Desk, Found, Progress, Surroundings } from "./parts.ts";
import { checkNote } from "./rules/structure.ts";

const REST_MS = 800;
const SLICE_MS = 8;
const FOLDER_PAGE = 500;
const MAX_REPAIRS = 10;
const CONFLICT_RULE = "lint.conflict";

export const asideKey = (rule: string, words: string): string => digest(`${rule}\0${words}`).slice(0, 40);

const normalizeFolder = (folder: string): string => folder.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
const isMarkdown = (path: string): boolean => /\.md$/i.test(path);
const typedPath = (asked: string): string => asked.trim().replace(/^\[\[|\]\]$/g, "").replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC");

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

function blockPlaceAt(tree: MarkdownTree, from: number, to: number): string | undefined {
  let found: string | undefined;
  for (const block of tree.blocks(from, Math.max(from, to))) {
    if (isUnit(tree, block)) found = nameOf(tree, block);
  }
  return found;
}

function localPlaces(tree: MarkdownTree): string[] {
  const names: string[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") names.push(block.title);
    for (const mark of tree.marks(block)) if (mark.kind === "id") names.push("^" + mark.value);
  }
  return names;
}

function compareChecked(a: Checked, b: Checked): number {
  const aWrong = a.findings.filter(f => f.level === "wrong" && !f.aside).length;
  const bWrong = b.findings.filter(f => f.level === "wrong" && !f.aside).length;
  if (aWrong !== bWrong) return bWrong - aWrong;
  if (a.findings.length !== b.findings.length) return b.findings.length - a.findings.length;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

const yieldSlice = (work: Context["work"], own: Context["own"]): Promise<void> => new Promise(resolve => {
  work.after(0, "lint:slice", () => resolve(), own);
});

interface LoadedRule {
  readonly id: string;
  readonly rules: readonly NoteRule[];
  readonly code: NoteRulesCode;
}

interface Watcher {
  readonly listeners: Set<(now: Checked) => void>;
  latest?: Checked;
  pending: boolean;
  running: boolean;
  again: boolean;
  seq: number;
}

export interface LintDesk extends Desk {
  check(input: Of<typeof checkNotes["input"]>, eye: Eye): Promise<Of<typeof checkNotes["output"]>>;
  allRules(): readonly NoteRule[];
  quietSet(): ReadonlySet<string>;
  asideRows(): readonly { readonly key: string; readonly rule: string; readonly words: string }[];
  edited(path: string): void;
  refresh(path?: string): void;
  ownCheck(note: { readonly path: string | null; readonly text: string }, eye: Eye): Promise<readonly NoteFinding[]>;
  dispose(): void;
}

export function createDesk(context: Context): LintDesk {
  const snapshots = new WeakMap<Checked, { readonly text: string; readonly tree: MarkdownTree }>();
  const watchers = new Map<string, Watcher>();
  const reportedFaults = new Set<string>();
  const ruleStops = new Map<string, Stop>();
  let ruleItems: readonly Item<{ readonly rules: readonly NoteRule[] }, NoteRulesCode>[] = [];
  let loadedRules: readonly LoadedRule[] = [];
  let register: FileRegister | undefined;
  let scope: NoteScope | undefined;
  let moments: NoteMoments | undefined;
  let fileIndex: MatchIndex<string> | null = null;
  let activeStops: Stop[] = [];
  let active = false;
  let disposed = false;

  const vault = (): Files | undefined => (context.has(files) ? context.use(files) : undefined);
  const links = (): NoteLinks | undefined => (context.has(noteLinks) ? context.use(noteLinks) : undefined);
  const ui = () => (context.has(screens) ? context.use(screens) : undefined);

  const quietSet = (): ReadonlySet<string> => {
    const raw = context.setting(quietRules);
    const out = new Set<string>();
    for (const id of raw) if (id !== CONFLICT_RULE) out.add(id);
    return out;
  };

  const asideMap = (look: Pick<Look, "all"> = context.own): ReadonlySet<string> => {
    const out = new Set<string>();
    for (const row of look.all(setAside)) if (row.aside) out.add(row.key);
    return out;
  };

  const asideRows = () => [...context.own.all(setAside)]
    .filter(row => row.aside)
    .map(row => ({ key: row.key, rule: row.rule, words: row.words }));

  const mayRead = (path: string, eye: Look): boolean => {
    const priv = register?.privacy(path, eye) ?? "unknown";
    return priv === "shared" || eye.readPrivate();
  };

  const fileListIndex = (): MatchIndex<string> => {
    if (fileIndex) return fileIndex;
    const all = [...(vault()?.all() ?? [])];
    const entries = all
      .filter(info => !info.folder)
      .map(info => ({
        id: info.path,
        name: noteTitle(info.path),
        alt: info.path,
        value: info.path,
      }));
    fileIndex = createMatchIndex(entries);
    return fileIndex;
  };

  const readText = async (path: string, openFirst: boolean): Promise<string | null> => {
    if (openFirst) {
      const host = ui();
      if (host) {
        const text = await host.notes.text(path);
        if (text !== null) return text;
      }
    }
    const store = vault();
    if (!store?.get(path)) return null;
    try {
      return await store.read(path);
    } catch {
      return null;
    }
  };

  const readVersion = (path: string, signal: AbortSignal): Promise<string | undefined> => {
    if (signal.aborted || disposed) return Promise.resolve(undefined);
    return new Promise(resolve => {
      let settled = false;
      let stop: Stop | undefined;
      const done = (value: string | undefined) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        void Promise.resolve().then(() => stop?.());
        resolve(value);
      };
      const onAbort = () => done(undefined);
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        stop = context.answer(
          getOutline,
          { file: path },
          out => done(out.version),
          () => done(undefined),
        );
      } catch {
        done(undefined);
      }
    });
  };

  const buildSurroundings = (eye: Look, placeCache: Map<string, Promise<readonly string[]>>): Surroundings => {
    const linkService = links();
    return {
      follow(link, from) {
        if (!linkService) return null;
        return linkService.follow(link, from, target => mayRead(target, eye));
      },
      write(path, from) {
        return linkService ? linkService.write(path, from) : path;
      },
      near(name, _from) {
        const query = name.trim();
        if (!query) return [];
        const hits = fileListIndex().search(query, { limit: 12 });
        const out: string[] = [];
        for (const hit of hits) {
          if (!mayRead(hit.id, eye)) continue;
          out.push(hit.id);
          if (out.length === 3) break;
        }
        return out;
      },
      places(path) {
        if (!mayRead(path, eye)) return Promise.resolve([]);
        let cached = placeCache.get(path);
        if (!cached) {
          cached = readText(path, true).then(text => (text === null ? [] : localPlaces(parse(text))));
          placeCache.set(path, cached);
        }
        return cached;
      },
    };
  };

  const ownCheck = async (note: { readonly path: string | null; readonly text: string }, eye: Eye): Promise<readonly NoteFinding[]> => {
    const placeCache = new Map<string, Promise<readonly string[]>>();
    return checkNote(note, buildSurroundings(eye, placeCache));
  };

  const ensureRulesLoaded = async (): Promise<readonly LoadedRule[]> => {
    if (!ruleItems.length) {
      await new Promise<void>(resolve => {
        let stop: Stop | undefined;
        let done = false;
        stop = context.items(lintRules, items => {
          ruleItems = items;
          if (!done) {
            done = true;
            void Promise.resolve().then(() => stop?.());
            resolve();
          }
        });
      });
    }
    const next: LoadedRule[] = [];
    for (const item of ruleItems) {
      try {
        const code = item.code ?? await item.load();
        next.push({ id: item.id, rules: item.data.rules, code });
      } catch (error) {
        reportOnce(item.id, error);
      }
    }
    loadedRules = next;
    return next;
  };

  const reportOnce = (id: string, error: unknown): void => {
    if (reportedFaults.has(id)) return;
    reportedFaults.add(id);
    console.warn(`[orbit:lint] rule ${id} failed:`, error);
  };

  const allRules = (): readonly NoteRule[] => {
    const seen = new Map<string, NoteRule>();
    for (const rule of noteRules) seen.set(rule.id, rule);
    for (const item of ruleItems) for (const rule of item.data.rules) if (!seen.has(rule.id)) seen.set(rule.id, rule);
    return [...seen.values()];
  };

  const ruleLevelMap = (rules: readonly LoadedRule[]): ReadonlyMap<string, "hint" | "wrong"> => {
    const map = new Map<string, "hint" | "wrong">();
    for (const rule of noteRules) map.set(rule.id, rule.level);
    for (const group of rules) for (const rule of group.rules) map.set(rule.id, rule.level);
    return map;
  };

  const runOnText = async (
    path: string | null,
    text: string,
    eye: Eye,
    filterRules: readonly string[] | undefined,
    includeRepairs: boolean,
    version: string | null,
  ): Promise<{ readonly checked: Checked; readonly tree: MarkdownTree; readonly apiFindings: readonly FoundInNote[] }> => {
    const loaded = await ensureRulesLoaded();
    const quiet = quietSet();
    const allowed = filterRules ? new Set(filterRules) : null;
    const levels = ruleLevelMap(loaded);
    const asides = asideMap(eye);
    const rawFindings: NoteFinding[] = [];

    for (const provider of loaded) {
      if (eye.signal.aborted || disposed) break;
      const activeIds = provider.rules.filter(r => {
        if (r.id === CONFLICT_RULE) return !allowed || allowed.has(r.id);
        if (allowed) return allowed.has(r.id);
        return !quiet.has(r.id);
      });
      if (!activeIds.length) continue;
      try {
        const items = await provider.code.check({ path, text }, eye);
        for (const item of items) {
          if (item.rule !== CONFLICT_RULE) {
            if (allowed && !allowed.has(item.rule)) continue;
            if (!allowed && quiet.has(item.rule)) continue;
          }
          rawFindings.push(item);
        }
      } catch (error) {
        reportOnce(provider.id, error);
      }
    }

    rawFindings.sort((a, b) => a.from - b.from || a.to - b.to || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));

    const starts = lineStarts(text);
    const tree = parse(text);
    const say = (w: Words) => context.say(w);
    const foundList: Found[] = [];
    const apiList: FoundInNote[] = [];

    for (const item of rawFindings) {
      const from = Math.max(0, Math.min(item.from, text.length));
      const to = Math.max(from, Math.min(item.to, text.length));
      const snippet = text.slice(from, to).slice(0, 500).toWellFormed();
      const line = lineAt(starts, from);
      const level = item.level ?? levels.get(item.rule) ?? "wrong";
      const at = blockPlaceAt(tree, from, to);
      const isAside = asides.has(asideKey(item.rule, snippet));
      const says = say(item.says);
      const repairs = (item.repairs ?? []).slice(0, MAX_REPAIRS);

      foundList.push({
        rule: item.rule,
        level,
        says,
        line,
        words: snippet,
        from,
        to,
        ...(at && { at }),
        ...(isAside && { aside: true }),
        repairs,
      });

      const apiRepairs: { says: string; edits?: NoteEdit[]; call?: { operation: string; input: Json } }[] = [];
      if (includeRepairs) {
        for (const r of repairs) {
          if ("changes" in r) {
            const edits = asEdits(tree, r.changes);
            if (edits?.length) apiRepairs.push({ says: say(r.says), edits: [...edits] });
          } else if ("by" in r.press) {
            apiRepairs.push({
              says: say(r.says),
              call: { operation: r.press.by.id, input: (r.press.input ?? {}) as Json },
            });
          }
        }
      }
      apiList.push({
        rule: item.rule,
        level,
        says,
        line,
        words: snippet,
        from,
        to,
        ...(at && { at }),
        ...(isAside && { aside: true }),
        ...(includeRepairs && apiRepairs.length && { repairs: apiRepairs }),
      });
    }

    const checked: Checked = { path: path ?? "", version, findings: foundList };
    snapshots.set(checked, { text, tree });
    return { checked, tree, apiFindings: apiList };
  };

  const resolveInputFile = (asked: string, eye: Look): string => {
    const store = vault();
    if (asked.startsWith("file:")) {
      const state = register?.about(asked as FileKey, eye);
      if (state?.is === "here" && mayRead(state.path, eye)) return state.path;
      throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
    }
    const clean = typedPath(asked);
    const candidate = isMarkdown(clean) ? clean : clean + ".md";
    const info = store?.get(clean) ?? store?.get(candidate);
    if (!info || info.folder || !mayRead(info.path, eye)) {
      throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
    }
    return info.path;
  };

  const folderPaths = (folder: string, eye: Look): string[] => {
    const store = vault();
    const norm = normalizeFolder(folder);
    const all = [...(store?.all() ?? [])];
    const prefix = norm ? norm + "/" : "";
    const matched = all
      .filter(info => !info.folder && isMarkdown(info.path) && (!prefix || info.path.startsWith(prefix)))
      .map(info => info.path)
      .sort();
    if (norm && !matched.length && !store?.get(norm)) {
      throw new Refusal("no-folder", { zh: "没有这个文件夹。", en: "There is no such folder." });
    }
    return matched.filter(path => (!scope || scope.why(path) === null) && mayRead(path, eye));
  };

  const check: LintDesk["check"] = async (input, eye) => {
    if ("text" in input) {
      const from = input.from ?? null;
      if (from && !mayRead(from, eye)) {
        throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
      }
      const { apiFindings } = await runOnText(from, input.text, eye, input.rules, true, null);
      return {
        notes: apiFindings.length ? [{ path: null, findings: [...apiFindings] }] : [],
        looked: 1,
        left: 0,
        unread: [],
        next: null,
      };
    }

    if ("file" in input) {
      const path = resolveInputFile(input.file, eye);
      const text = await readText(path, true);
      if (text === null) throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
      const version = await readVersion(path, eye.signal);
      const { apiFindings } = await runOnText(path, text, eye, input.rules, true, version ?? null);
      return {
        notes: apiFindings.length ? [{ path, ...(version && { version }), findings: [...apiFindings] }] : [],
        looked: 1,
        left: 0,
        unread: [],
        next: null,
      };
    }

    const allPaths = folderPaths(input.folder, eye);
    const startIdx = input.after ? allPaths.findIndex(p => p > input.after!) : 0;
    const remaining = startIdx < 0 ? [] : allPaths.slice(startIdx);
    const batch = remaining.slice(0, FOLDER_PAGE);
    const notes: { path: string; findings: FoundInNote[] }[] = [];
    const unread: string[] = [];
    let looked = 0;
    let sliceStart = performance.now();

    for (const path of batch) {
      if (eye.signal.aborted || disposed) break;
      const text = await readText(path, false);
      looked++;
      if (text === null) {
        unread.push(path);
      } else {
        const { apiFindings } = await runOnText(path, text, eye, input.rules, false, null);
        if (apiFindings.length) notes.push({ path, findings: [...apiFindings] });
      }
      if (performance.now() - sliceStart >= SLICE_MS) {
        await yieldSlice(context.work, context.own);
        sliceStart = performance.now();
      }
    }

    notes.sort((a, b) => {
      const aw = a.findings.filter(f => f.level === "wrong" && !f.aside).length;
      const bw = b.findings.filter(f => f.level === "wrong" && !f.aside).length;
      return bw - aw || b.findings.length - a.findings.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    });
    const left = Math.max(0, remaining.length - looked);
    const next = left > 0 ? batch[looked - 1] ?? null : null;
    return { notes, looked, left, unread, next };
  };

  const through: Desk["through"] = async (folder, eye, show) => {
    const allPaths = folderPaths(folder, eye);
    const notes: Checked[] = [];
    const unread: string[] = [];
    let looked = 0;
    let sliceStart = performance.now();

    show({ notes: [], looked: 0, all: allPaths.length, unread: [] });
    for (const path of allPaths) {
      if (eye.signal.aborted || disposed) break;
      const text = await readText(path, false);
      looked++;
      if (text === null) {
        unread.push(path);
      } else {
        const { checked } = await runOnText(path, text, eye, undefined, false, null);
        if (checked.findings.length) {
          notes.push(checked);
          notes.sort(compareChecked);
        }
      }
      if (performance.now() - sliceStart >= SLICE_MS) {
        show({ notes: [...notes], looked, all: allPaths.length, unread: [...unread] });
        await yieldSlice(context.work, context.own);
        sliceStart = performance.now();
      }
    }
    if (!eye.signal.aborted && !disposed) {
      show({ notes: [...notes], looked, all: allPaths.length, unread: [...unread] });
    }
  };

  const runWatcher = async (path: string, watcher: Watcher): Promise<void> => {
    if (disposed || !watchers.has(path)) return;
    if (watcher.running) {
      watcher.again = true;
      return;
    }
    watcher.running = true;
    const seq = ++watcher.seq;
    try {
      const text = await readText(path, true);
      if (disposed || !watchers.has(path) || seq !== watcher.seq) return;
      if (text === null) {
        const empty: Checked = { path, version: null, findings: [] };
        watcher.latest = empty;
        for (const show of [...watcher.listeners]) show(empty);
        return;
      }
      const version = await readVersion(path, context.signal);
      if (disposed || !watchers.has(path) || seq !== watcher.seq) return;
      const ownEye: Eye = Object.create(context, { by: { value: { person: context.me } }, signal: { value: context.signal } });
      const { checked } = await runOnText(path, text, ownEye, undefined, true, version ?? null);
      if (disposed || !watchers.has(path) || seq !== watcher.seq) return;
      watcher.latest = checked;
      for (const show of [...watcher.listeners]) show(checked);
    } finally {
      watcher.running = false;
      if (watcher.again && watchers.has(path) && !disposed) {
        watcher.again = false;
        void runWatcher(path, watcher);
      }
    }
  };

  const scheduleCheck = (path: string, delayMs: number): void => {
    const watcher = watchers.get(path);
    if (!watcher || disposed) return;
    if (delayMs <= 0) {
      watcher.pending = false;
      void runWatcher(path, watcher);
      return;
    }
    watcher.pending = true;
    context.work.after(delayMs, `lint:check:${path}`, () => {
      const current = watchers.get(path);
      if (!current || !current.pending || disposed) return;
      current.pending = false;
      void runWatcher(path, current);
    }, context.own);
  };

  const scheduleAll = (paths: readonly string[] | null, delayMs = 0): void => {
    if (paths === null) {
      for (const path of watchers.keys()) scheduleCheck(path, delayMs);
    } else {
      for (const path of paths) if (watchers.has(path)) scheduleCheck(path, delayMs);
    }
  };

  const syncRuleWatchers = (): void => {
    const keep = new Set<string>();
    for (const item of ruleItems) {
      keep.add(item.id);
      if (ruleStops.has(item.id) || !item.code?.changed) continue;
      try {
        const stop = item.code.changed(paths => scheduleAll(paths, 0));
        ruleStops.set(item.id, stop);
      } catch (error) {
        reportOnce(item.id, error);
      }
    }
    for (const [id, stop] of [...ruleStops]) {
      if (!keep.has(id)) {
        ruleStops.delete(id);
        stop();
      }
    }
  };

  const startWatching = (): void => {
    if (active || disposed) return;
    active = true;
    const stops: Stop[] = [];
    stops.push(context.items(lintRules, items => {
      ruleItems = items;
      syncRuleWatchers();
      scheduleAll(null, 0);
    }));
    stops.push(context.settings([quietRules], () => scheduleAll(null, 0)));
    stops.push(context.live(setAside, {}, () => scheduleAll(null, 0)));
    const linkService = links();
    if (linkService) stops.push(linkService.watch(() => scheduleAll(null, 0)));
    activeStops = stops;
  };

  const stopWatching = (): void => {
    if (!active) return;
    active = false;
    for (const stop of activeStops.splice(0)) stop();
    for (const [, stop] of [...ruleStops]) stop();
    ruleStops.clear();
  };

  const follow: Desk["follow"] = (path, show) => {
    if (disposed) return () => {};
    let watcher = watchers.get(path);
    const created = !watcher;
    if (!watcher) {
      watcher = { listeners: new Set(), pending: false, running: false, again: false, seq: 0 };
      watchers.set(path, watcher);
    }
    watcher.listeners.add(show);
    startWatching();
    if (watcher.latest) show(watcher.latest);
    if (created) scheduleCheck(path, 0);

    return () => {
      const current = watchers.get(path);
      if (!current) return;
      current.listeners.delete(show);
      if (!current.listeners.size) {
        current.pending = false;
        watchers.delete(path);
        if (!watchers.size) stopWatching();
      }
    };
  };

  const repair: Desk["repair"] = async (checked, repairs, caller) => {
    if (!repairs.length) {
      throw new Refusal("invalid", { zh: "没有可执行的修改。", en: "No repair was chosen." });
    }
    const changes: Change[] = [];
    for (const one of repairs) {
      if ("press" in one) {
        if (repairs.length === 1) {
          if ("by" in one.press) {
            await caller.call(one.press.by, one.press.input);
          } else {
            const host = ui();
            if (host) await host.open(one.press.opens as Parameters<typeof host.open>[0], one.press.input);
          }
          return {
            path: checked.path,
            version: checked.version ?? "",
            back: [],
            saved: true,
            already: false,
          };
        }
        continue;
      }
      changes.push(...one.changes);
    }
    if (!changes.length) {
      throw new Refusal("invalid", { zh: "没有可写入的修改。", en: "No text edits to apply." });
    }
    let snap = snapshots.get(checked);
    if (!snap) {
      const text = await readText(checked.path, true);
      if (text === null) throw new Refusal("no-note", { zh: "没有这篇笔记。", en: "There is no such note." });
      snap = { text, tree: parse(text) };
    }
    if (!areSafeChanges(snap.text, changes)) {
      throw new Refusal("overlap", { zh: "两处修改有重叠，请逐条修改。", en: "Two repairs overlap; apply them one at a time." });
    }
    const edits = asEdits(snap.tree, changes);
    if (!edits?.length) {
      throw new Refusal("invalid", { zh: "这组修改无法合并写入，请逐条修改。", en: "These repairs cannot be applied together; apply them one at a time." });
    }
    const { out } = await caller.call(patchNote, {
      file: checked.path,
      ...(checked.version && { since: checked.version }),
      edits: [...edits],
    });
    scheduleCheck(checked.path, 0);
    return out;
  };

  const edited = (path: string): void => {
    if (watchers.has(path)) scheduleCheck(path, REST_MS);
  };

  const refresh = (path?: string): void => {
    if (path) scheduleCheck(path, 0);
    else scheduleAll(null, 0);
  };

  context.defer(context.items(fileRegister, items => {
    register = items[0]?.code;
    if (!register && items[0]) void items[0].load().then(code => { if (!disposed) register = code; });
  }));
  context.defer(context.items(noteScope, items => {
    scope = items[0]?.code;
    if (!scope && items[0]) void items[0].load().then(code => { if (!disposed) scope = code; });
  }));
  context.defer(context.items(noteMoments, items => {
    moments = items[0]?.code;
    if (!moments && items[0]) void items[0].load().then(code => { if (!disposed) moments = code; });
  }));
  context.defer(context.items(lintRules, items => {
    ruleItems = items;
    if (active) syncRuleWatchers();
  }));
  context.hear(filesChanged, ({ files: changed, moved }) => {
    fileIndex = null;
    if (!watchers.size) return;
    if (moved.length || changed.some(c => c.is === "created" || c.is === "deleted")) {
      scheduleAll(null, 0);
      return;
    }
    for (const c of changed) if (watchers.has(c.path)) scheduleCheck(c.path, 0);
  });

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    stopWatching();
    watchers.clear();
    fileIndex = null;
    moments = undefined;
  };
  context.defer(dispose);

  void moments;
  void apply;

  return { follow, through, repair, check, allRules, quietSet, asideRows, edited, refresh, ownCheck, dispose };
}
