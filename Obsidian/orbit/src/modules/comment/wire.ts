import { anchors as anchorsPoint, type Anchors, type Evidence, type Span } from "../../contracts/anchor.ts";
import { commentRefusals, comments, commentSideView, commentWindowDialog, forgetSelection, mostPassages, openNew, openOnBlock, openThread, selections, setSelection, type CommentPassages, type SelectionKey } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { DRAFTS_KEPT, fields } from "../../contracts/editor.ts";
import { asking as askingPoint, type Asker } from "../../contracts/mention.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Look, type Point, type Speaker, type Stay, type Stop } from "../../kernel/index.ts";
import { screens, type Picked, type Screens } from "../../ui/host.ts";
import type { CurrentPrivacy, PrivacyCheck } from "./privacy.ts";
import { classifyTarget, scopeOfKey } from "../../shared/privacy.ts";
import { state, toast, type Life, type Words } from "../../ui/index.ts";
import { chooseBlock } from "./block/index.ts";
import { createCommentModule } from "./index.ts";
import { noteMarksOf } from "./marks/index.ts";
import type { CommentIdentity } from "./rules.ts";
import { draftSelections, watchPassages } from "./passages.ts";
import { placesBefore } from "./places.ts";
import { drawSide, type SidePlace } from "./side/index.ts";
import { commentWindow, drawWindow, type Around, type Meant, type WindowInput } from "./window/index.ts";
import { unsentOn } from "./window/sending.ts";
import { words } from "./window/words.ts";

const noteNameOf = (path: string): string => {
  const file = path.split("/").at(-1) ?? path;
  return file.endsWith(".md") ? file.slice(0, -3) : file;
};

const dialogInput = (input: WindowInput): Record<string, Json> =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null)) as Record<string, Json>;

const nameOf = ([zh, en]: Words) => ({ zh, en });
const alike = (one: Evidence, other: Evidence) => one.version === other.version && one.span?.from === other.span?.from && one.span?.to === other.span?.to && one.sum === other.sum;

/** The one code that a point has now. `ready` settles once it is known whether there is any. */
function latest<Data, Code>(context: Context, point: Point<Data, Code>, changed: (code: Code | undefined) => void, matches: (data: Data) => boolean = () => true) {
  let now: Code | undefined, turn = 0, known = false, tell = () => {};
  const ready = new Promise<void>(resolve => { tell = resolve; });
  const set = (code: Code | undefined) => {
    known = true;
    if (now !== code) { now = code; changed(code); }
    tell();
  };
  const stop = context.items(point, items => {
    const mine = ++turn, item = items.find(item => matches(item.data));
    if (!item || item.code) return set(item?.code);
    if (now) { now = undefined; changed(undefined); }
    void item.load().then(code => { if (mine === turn && !context.signal.aborted) set(code); else tell(); }, () => { if (mine === turn) set(undefined); });
  });
  if (context.signal.aborted) tell();
  context.defer(() => { turn += 1; stop(); tell(); });
  return { ready, get now() { return now; }, get known() { return known || context.signal.aborted; } };
}

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let stopWatch: (() => void) | undefined, moduleStay: Stay | undefined, meant: Meant | null = null, asking: ReturnType<typeof toast> | null = null;
  const readers = new Set<() => void>();
  const registerTick = state(0);
  const identityTick = state(0);
  const asker = state<Asker | null>(null);
  latest(context, askingPoint, code => { asker.value = code ?? null; });
  const identityPoint = latest(context, identityReads, () => { identityTick.value += 1; });
  context.hear(identityChanged, () => { identityTick.value += 1; });
  const register = latest(context, fileRegister, code => {
    stopWatch?.();
    stopWatch = code?.watch(() => { registerTick.value += 1; });
    registerTick.value += 1;
  }), anchors = latest(context, anchorsPoint, () => {
    registerTick.value += 1;
    for (const restart of readers) restart();
  });
  const anchorsNow = async (): Promise<Anchors | undefined> => { await anchors.ready; return anchors.now; };

  const stopMeaning = () => { meant = null; asking?.close(); asking = null; };
  context.defer(() => {
    stopWatch?.();
    stopWatch = undefined;
    readers.clear();
    moduleStay = undefined;
    stopMeaning();
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  const currentPrivacy: CurrentPrivacy = (target, change, eye = context) => {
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
  const privacy: PrivacyCheck = (target, eye, change) => register.known ? currentPrivacy(target, change, eye) : register.ready.then(() => currentPrivacy(target, change, eye));

  const keyFor = async (path: string, ui: Screens, eye: Look): Promise<FileKey> => {
    await register.ready;
    if (!register.now || register.now.privacy(path, eye) === "unknown") throw new Refusal("private", commentRefusals.private);
    const existing = register.now.keyOf(path, eye);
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

  /** The list may be asked for before it is drawn: whoever is drawn next begins with it. */
  const sides = new Set<SidePlace>();
  let listing: boolean | null = null;
  const enter = (place: SidePlace) => {
    const leave = places.enter(place);
    sides.add(place);
    if (listing !== null) { place.list(listing); listing = null; }
    return () => { sides.delete(place); leave(); };
  };
  const places = placesBefore({ async show(input) { await getScreens().open(commentWindowDialog, dialogInput(input)); return true; } });

  /** What stands at these places of the note becomes a comment of its own, or what the person said he was choosing it for. */
  const pointedAt = async (on: FileKey, { text, spans }: Pick<Picked, "text" | "spans">, eye: Look): Promise<WindowInput | null> => {
    const wanted = meant && asking?.open && same(meant.on, on, eye) ? meant : null, engine = await anchorsNow();
    if (!engine || !spans.length) return null;
    const { version } = engine.see(on, text);
    const reads = await Promise.all(spans.slice(0, mostPassages).map(async span => (await engine.read(on, version, span)).read));
    const input = await placed(on, reads, getStay(getScreens()), wanted);
    stopMeaning();
    return input;
  };
  /** The note at this path is the open one from now on. */
  const bring = async (path?: string | null) => {
    const ui = getScreens();
    if (path && ui.note.value?.path !== path) await ui.notes.show(path);
    return ui.note.value;
  };
  /** Somebody is choosing a block now. */
  let choosing: Life | null = null;
  const open = (input: WindowInput) => { choosing?.end(); return places.show(input); };

  const pane = commentWindow({
    about,
    async here(eye, path) {
      const ui = getScreens(), current = eye.by.agent && path ? { path } : await bring(path);
      if (!current) return null;
      const picked = ui.notes.picked(), on = await keyFor(current.path, ui, eye);
      if (!picked || eye.by.agent || currentPrivacy(on, "content", eye) !== "shared") { stopMeaning(); return { on, selected: !!picked }; }
      return await pointedAt(on, picked, eye) ?? { on, selected: true };
    },
    open,
    async choose(path) {
      const ui = getScreens(), current = await bring(path);
      if (!current) throw new Refusal("no-note", openOnBlock.refuses["no-note"]);
      const on = await keyFor(current.path, ui, context);
      if (currentPrivacy(on) !== "shared") return open({ on, selected: true });
      choosing?.end();
      choosing = ui.host.life.child();
      const pointing = ui.notes.point?.(current.path, choosing);
      const taken = (text: string, span: Span) => { void pointedAt(on, { text, spans: [span] }, context).then(input => open(input ?? { on, selected: true })).catch(error => { ui.host.report(error, ui.here); }); };
      if (!pointing || !chooseBlock(ui.host, pointing, taken)) await open({ on });
    },
    async list({ all, path }) {
      const ui = getScreens();
      await bring(path);
      if (sides.size) for (const side of sides) side.list(all === true); else listing = all === true;
      await ui.open(commentSideView);
    },
    offer(what, open) {
      const said = what === "list" ? { text: words.offered, label: words.showList } : { text: words.asksBlock, label: words.pickBlock };
      toast(getScreens().here, { key: "comment.offered-" + what, text: said.text, action: { label: said.label, onPress: () => open() }, lasting: true });
    },
  });

  const trash = {
    comments: () => [...context.deletedOf(comments)],
  };

  const show = async (on: Key, span: Evidence["span"], version?: string | null, quiet = false) => {
    const path = about(on)?.path;
    if (path === undefined) throw new Refusal("no-note", nameOf(words.noteUnknown));
    await getScreens().notes.show(path, span ?? undefined, text => !!version && anchors.now?.versionOf(text) === version, quiet);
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

  const around = (screen: Parameters<Draw>[0], stay: Stay): Around => {
    const ui = getScreens();
    const boundFields = context.use(fields);
    return {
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
        const { version, text: words } = engine.see(file, text);
        return { version, text: words, locate: (read: Evidence) => engine.locate(file, version, read) };
      },
    };
  };
  const draw: Draw = (screen, stay) => drawWindow(around(screen, stay))(screen, stay);
  const side: Draw = (screen, stay) => {
    const ui = getScreens();
    return drawSide({
      around: around(screen, stay), note: ui.note, enter,
      keyOf: path => { void registerTick.value; return register.now?.keyOf(path, context); },
      isHere: element => element.ownerDocument.defaultView === ui.here.win.peek(),
    })(screen, stay);
  };

  return createCommentModule({ window: pane, draw, side, privacy, currentPrivacy, identity, same, anchors: anchorsNow, passages, marks, async register() { await register.ready; return register.now; }, async nameOf(on, eye) { await register.ready; return about(on, eye)?.name ?? null; } })(context, caller);
};

export default wireCommentModule;
