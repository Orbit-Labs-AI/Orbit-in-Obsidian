import { noteTitle as noteNameOf } from "../../shared/path.ts";
import { watchPoint } from "../../shared/points.ts";
import { anchors as anchorsPoint, type Anchors, type Evidence } from "../../contracts/anchor.ts";
import { commentRefusals, comments, commentWindowDialog, forgetSelection, mostPassages, openNew, openThread, selections, setSelection, type CommentPassages, type SelectionKey } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { transferGuard, type Guard } from "../../contracts/guard.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { DRAFTS_KEPT, fields } from "../../contracts/editor.ts";
import { asking as askingPoint, type Asker } from "../../contracts/mention.ts";
import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Look, type Speaker, type Stay, type Stop } from "../../kernel/index.ts";
import { screens, type Picked, type Screens } from "../../ui/host.ts";
import { selectionAction } from "../../ui/selection.ts";
import type { CurrentPrivacy, PrivacyCheck } from "./privacy.ts";
import { classifyTarget, scopeOfKey } from "../../shared/privacy.ts";
import { state, toast, type Words } from "../../ui/index.ts";
import { createCommentModule } from "./index.ts";
import { noteMarksOf } from "./marks/index.ts";
import { taskBarrier, type CommentIdentity } from "./rules.ts";
import { draftSelections, watchPassages } from "./passages.ts";
import { commentWindow, drawWindow, type Meant, type WindowInput } from "./window/index.ts";
import { unsentOn } from "./window/sending.ts";
import { words } from "./window/words.ts";

const dialogInput = (input: WindowInput): Record<string, Json> =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null)) as Record<string, Json>;

const nameOf = ([zh, en]: Words) => ({ zh, en });
const alike = (one: Evidence, other: Evidence) => one.version === other.version && one.span?.from === other.span?.from && one.span?.to === other.span?.to && one.sum === other.sum;

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let stopWatch: (() => void) | undefined, moduleStay: Stay | undefined, meant: Meant | null = null, asking: ReturnType<typeof toast> | null = null;
  const readers = new Set<() => void>(), waiters = new Set<() => void>();
  const registerTick = state(0);
  const identityTick = state(0);
  const asker = state<Asker | null>(null);
  watchPoint(context, askingPoint, code => { asker.value = code ?? null; });
  const identityPoint = watchPoint(context, identityReads, () => { identityTick.value += 1; });
  context.hear(identityChanged, () => { identityTick.value += 1; });
  const register = watchPoint(context, fileRegister, code => {
    stopWatch?.();
    stopWatch = code?.watch(() => { registerTick.value += 1; });
    registerTick.value += 1;
  }), guard = watchPoint(context, transferGuard, () => {
    registerTick.value += 1;
  }), anchors = watchPoint(context, anchorsPoint, () => {
    registerTick.value += 1;
    for (const restart of readers) restart();
  });
  const nextTick = () => new Promise<void>(resolve => {
    if (context.signal.aborted) { resolve(); return; }
    let settled = false, initial = true;
    let stop: (() => void) | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      stop?.();
      waiters.delete(finish);
      resolve();
    };
    waiters.add(finish);
    stop = registerTick.subscribe(() => {
      if (initial) { initial = false; return; }
      finish();
    });
  });
  const registerReady = (reg: FileRegister | undefined, currentGuard: Guard | undefined, owner: boolean): boolean => {
    if (!reg || !currentGuard) return true;
    if (pagePrivacy(context.workspace, "_.md", currentGuard) !== "unknown") {
      return reg.privacy("_.md", context) !== "unknown";
    }
    if (!owner || pagePrivacy(context.workspace, "Private/_.md", currentGuard) === "unknown") return true;
    return reg.privacy("Private/_.md", context) !== "unknown";
  };
  const isRegisterReady = (eye?: Look): boolean =>
    register.known && guard.known && registerReady(register.now, guard.now, !eye?.by.agent);
  const waitRegister = async (eye?: Look): Promise<FileRegister | undefined> => {
    const owner = !eye?.by.agent;
    while (!context.signal.aborted) {
      if (!register.known || !guard.known) {
        await Promise.all([register.ready, guard.ready]);
        continue;
      }
      if (!registerReady(register.now, guard.now, owner)) {
        await nextTick();
        continue;
      }
      return register.now;
    }
    return undefined;
  };
  const anchorsNow = async (): Promise<Anchors | undefined> => { await anchors.ready; return anchors.now; };

  const stopMeaning = () => { meant = null; asking?.close(); asking = null; };
  context.defer(() => {
    stopWatch?.();
    stopWatch = undefined;
    for (const wake of [...waiters]) wake();
    waiters.clear();
    readers.clear();
    moduleStay = undefined;
    stopMeaning();
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  let touched: Picked | null = null;
  if (context.has(screens)) {
    const ui = getScreens();
    if (ui.notes.selectionBox) context.defer(selectionAction(ui, words.send, async picked => {
      if (touched) return;
      touched = picked;
      try { await getStay(ui).call(openNew, {}); }
      finally { if (touched === picked) touched = null; }
    }));
  }

  const barrierOf = (key: TaskKey, look: Pick<Look, "get">) => taskBarrier(context.workspace, key, look.get(tasks, key));
  const checkTask = (key: TaskKey, look: Pick<Look, "get">) => {
    const reason = barrierOf(key, look);
    if (reason) throw new Refusal("private", reason);
  };
  const currentPrivacy: CurrentPrivacy = (target, change, eye = context) => {
    if (target.startsWith("task:")) return barrierOf(target as TaskKey, eye) ? "unknown" : "shared";
    if (target.startsWith("decision:")) {
      const row = eye.get(decisions, target as DecisionKey);
      return !row ? "unknown" : row.$.private ? "private" : "shared";
    }
    void registerTick.value;
    const scope = classifyTarget(context.workspace, register.now, target, undefined, eye);
    if (!target.startsWith("file:")) return scope;
    const key = target as FileKey;
    const row = eye.get(registeredFiles, key);
    if (change !== "visibility") return scopeOfKey(scope, row);
    if (!row) return "unknown";
    if (register.now?.about(key, eye).is === "deleted") return row.$.private ? "private" : "shared";
    return scope;
  };
  const identity = (): CommentIdentity | undefined => {
    void identityTick.value;
    const id = identityPoint.now;
    return id ? { author: wrote => id.author(wrote), byline: wrote => id.byline(wrote), mine: () => id.mine() } : undefined;
  };
  const privacy: PrivacyCheck = (target, eye, change) => isRegisterReady(eye) ? currentPrivacy(target, change, eye) : waitRegister(eye).then(() => currentPrivacy(target, change, eye));

  const keyFor = async (path: string, ui: Screens, eye: Look): Promise<FileKey> => {
    const reg = await waitRegister(eye);
    if (!reg || reg.privacy(path, eye) === "unknown") throw new Refusal("private", commentRefusals.private);
    const existing = reg.keyOf(path, eye);
    if (existing) return existing;
    if (eye.by.agent) throw new Refusal("needs-key", openNew.refuses["needs-key"]);
    return (await getStay(ui).call(ensureFile, { path })).out.file;
  };

  const about = (on: Key, eye: Look = context): { readonly name: string; readonly path: string; readonly key: FileKey; readonly keys: readonly FileKey[]; readonly scope: ReturnType<CurrentPrivacy> } | null => {
    void registerTick.value;
    if (!register.now || !on.startsWith("file:")) return null;
    const info = register.now.about(on as FileKey, eye);
    if (info.is === "unknown" || !info.path) return null;
    return { path: info.path, name: noteNameOf(info.path), key: info.key, keys: info.keys, scope: info.is === "here" ? register.now.privacy(info.path, eye) : "unknown" };
  };

  const same = (one: Key, other: Key, eye: Look = context): boolean => {
    void registerTick.value;
    if (one === other) return true;
    if (!register.now || !one.startsWith("file:") || !other.startsWith("file:")) return false;
    return register.now.same(one as FileKey, other as FileKey, eye);
  };

  const textOf = async (on: Key): Promise<string | null> => {
    const path = about(on)?.path;
    return path === undefined ? null : getScreens().notes.text(path);
  };

  /** The text is read, and told to anchor, only for a note that has passages. */
  const watchSeen: (engine: Anchors, ...of: Parameters<Anchors["watch"]>) => Stop = (engine, file, show) => {
    let stop: Stop | undefined, ended = false;
    void (context.has(screens) ? textOf(file) : Promise.resolve(null)).then(text => {
      if (ended || context.signal.aborted) return;
      if (text !== null) engine.see(file, text);
      stop = engine.watch(file, show);
    });
    return () => { ended = true; stop?.(); };
  };

  const passages: CommentPassages = {
    watch(file, show) {
      let stop: (() => void) | undefined, turn = 0;
      const restart = () => {
        stop?.();
        const mine = ++turn;
        void anchorsNow().then(engine => {
          if (mine !== turn || context.signal.aborted) return;
          if (!engine) return show([]);
          stop = watchPassages(context, { watch: (note, tell) => watchSeen(engine, note, tell) }, same, file, show);
        });
      };
      readers.add(restart);
      restart();
      return () => { readers.delete(restart); turn++; stop?.(); };
    },
  };

  const marks = noteMarksOf(context, {
    passages,
    keyOf: path => register.now?.keyOf(path, context),
    onKeys: run => registerTick.subscribe(run),
    see: (file, text, edits) => anchors.now?.see(file, text, edits).version ?? null,
    open: thread => void getStay(getScreens()).call(openThread, { thread }),
  });

  const release = (selection: SelectionKey) => {
    if (context.signal.aborted || meant && "selection" in meant && meant.selection === selection) return;
    const row = context.get(selections, selection);
    if (row && !draftSelections(context, context.me).has(selection)) {
      void getStay(getScreens()).call(forgetSelection, { selection }, { expect: row.$.revision });
    }
  };
  context.live(selections, { where: row => row.$.made.by?.person === context.me }, (rows, _, run) => {
    if (rows.length <= DRAFTS_KEPT) return;
    const writing = draftSelections(context, context.me);
    const unused = rows.slice(0, -1).find(row => !writing.has(row.selection));
    if (unused) void run.call(forgetSelection, { selection: unused.selection }, { expect: unused.$.revision });
  });

  /** What was selected becomes what the person said it was for; otherwise a comment of its own, or the draft that he has begun on just this passage. */
  const placed = async (on: FileKey, reads: readonly Evidence[], stay: Stay, wanted: Meant | null): Promise<WindowInput> => {
    const keep = async (all: readonly Evidence[], selection?: SelectionKey) =>
      (await stay.call(setSelection, { file: on, reads: all.slice(0, mostPassages), ...selection ? { selection } : {} })).out.selection;
    if (wanted && "thread" in wanted) return { on: wanted.on, thread: wanted.thread, selection: await keep(reads), ...wanted.anchor ? { anchor: wanted.anchor } : {} };
    if (wanted) {
      const previous = stay.get(selections, wanted.selection)?.reads ?? [];
      return { on: wanted.on, selection: await keep([...previous, ...reads.filter(read => !previous.some(one => alike(one, read)))], wanted.selection) };
    }
    const begun = unsentOn(stay, on, same).find(({ row }) => row?.reads.length === reads.length && row.reads.every((read, at) => alike(read, reads[at]!)));
    return { on, selection: begun?.selection ?? await keep(reads) };
  };

  const pane = commentWindow({
    about,
    signal: context.signal,
    async ready(eye) {
      getScreens();
      await waitRegister(eye);
    },
    capture(eye) {
      const ui = getScreens(), current = ui.note.value;
      if (!current) return null;
      const picked = !eye.by.agent && touched || ui.notes.picked();
      if (picked === touched) touched = null;
      if (picked && picked.path !== current.path) throw new Refusal("nothing", nameOf(words.nothing));
      return { path: current.path, picked };
    },
    async here({ path, picked }, eye, still) {
      const ui = getScreens(), on = await keyFor(path, ui, eye), wanted = meant && asking?.open && same(meant.on, on, eye) ? meant : null;
      if (still && !still()) return null;
      if (!picked || eye.by.agent || currentPrivacy(on, "content", eye) !== "shared") { stopMeaning(); return { on, selected: !!picked }; }
      const engine = await anchorsNow();
      if (still && !still()) return null;
      if (!engine || !picked.spans.length) return { on, selected: true };
      const { version } = engine.see(on, picked.text);
      const reads = await Promise.all(picked.spans.slice(0, mostPassages).map(async span => (await engine.read(on, version, span)).read));
      if (still && !still()) return null;
      const input = await placed(on, reads, getStay(ui), wanted);
      if (still && !still()) return null;
      stopMeaning();
      return input;
    },
    async open(input) {
      await getScreens().open(commentWindowDialog, dialogInput(input));
    },
  });

  const trash = {
    comments: () => [...context.deletedOf(comments)],
  };

  const show = async (on: Key, span: Evidence["span"], version?: string | null) => {
    const path = about(on)?.path;
    if (path === undefined) throw new Refusal("no-note", nameOf(words.noteUnknown));
    const { notes, here } = getScreens(), at = await notes.show(path, span ? { span } : undefined, { current: text => !!version && anchors.now?.versionOf(text) === version });
    if (at === "gone") toast(here, { key: "comment:place", text: words.placeGone, tone: "warn" });
  };
  const choose = async (next: Meant) => {
    if (currentPrivacy(next.on) !== "shared") throw new Refusal("private", commentRefusals.private);
    await show(next.on, null);
    stopMeaning();
    meant = next;
    asking = toast(getScreens().here, {
      key: "comment.choose", text: words.select, lasting: true,
      action: { label: words.thisOne, onPress: async () => {
        if (!getScreens().notes.picked()) throw new Refusal("nothing", nameOf(words.nothing));
        await getStay(getScreens()).call(openNew, {});
      } },
    });
  };

  const draw: Draw = (screen, stay) => {
    const ui = getScreens();
    const boundFields = context.use(fields);
    return drawWindow({
      host: screen.host ?? ui.host,
      fields: boundFields,
      asker,
      about,
      same,
      device: context.device,
      identity,
      trash,
      passages,
      choose,
      show,
      privacy: currentPrivacy,
      fileOf: path => keyFor(path, ui, stay),
      release,
      versionOf: async file => {
        const text = await textOf(file);
        return text === null ? null : anchors.now?.versionOf(text) ?? null;
      },
      snapshot: async file => {
        const [engine, text] = await Promise.all([anchorsNow(), textOf(file)]);
        if (!engine || text === null) return null;
        const { version } = engine.see(file, text);
        return { version, locate: (read: Evidence) => engine.locate(file, version, read) };
      },
    })(screen, stay);
  };

  /** On a task the person reads why it can't be, not only that it can't. */
  const mayComment: PrivacyCheck = (target, eye, change) => {
    if (target.startsWith("task:")) checkTask(target as TaskKey, eye);
    return privacy(target, eye, change);
  };
  return createCommentModule({ window: pane, draw, privacy: mayComment, registerReady: register.ready, currentPrivacy, checkTask, identity, same, anchors: anchorsNow, passages, marks, register: () => waitRegister(), registerNow: () => register.now, async nameOf(on, eye) { await waitRegister(eye); return about(on, eye)?.name ?? null; } })(context, caller);
};

export default wireCommentModule;
