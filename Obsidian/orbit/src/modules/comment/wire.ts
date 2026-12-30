import { noteTitle as noteNameOf } from "../../shared/path.ts";
import { watchPoint } from "../../shared/points.ts";
import { anchors as anchorsPoint, type Anchors, type Evidence, type Span } from "../../contracts/anchor.ts";
import { commentRefusals, comments, commentSideView, commentWindowDialog, discussionPrivacy, mostPassages, openNew, openOnBlock, openThread, type CommentPassages, type SelectionKey } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { askingAgain, livePrivacy, transferGuard } from "../../contracts/guard.ts";
import { identityChanged, identityReads } from "../../contracts/identity.ts";
import { fields } from "../../contracts/editor.ts";
import { asking as askingPoint, mentionReads, type Asker, type MentionReads } from "../../contracts/mention.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Look, type Speaker, type Stay, type Stop } from "../../kernel/index.ts";
import { screens, type Host, type Picked, type Screens } from "../../ui/host.ts";
import { selectionAction } from "../../ui/selection.ts";
import type { CurrentPrivacy, PrivacyCheck } from "./privacy.ts";
import { classifyTarget, scopeOfKey } from "../../shared/privacy.ts";
import { derived, state, toast, type Life, type Words } from "../../ui/index.ts";
import { chooseBlock } from "./block/index.ts";
import { createCommentModule } from "./index.ts";
import { noteMarksOf } from "./marks/index.ts";
import type { CommentIdentity } from "./rules.ts";
import { watchPassages } from "./passages.ts";
import type { CommentPlace } from "./discussion.ts";
import { Margins } from "./margin/index.ts";
import { drawSide, type SidePlace } from "./side/index.ts";
import { commentWindow, drawWindow, type Around, type Meant, type WindowInput } from "./window/index.ts";
import { selectionsFor, type Selections } from "./selections.ts";
import { unsentOn } from "./window/sending.ts";
import { words } from "./window/words.ts";

const dialogInput = (input: WindowInput): Record<string, Json> =>
  Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null)) as Record<string, Json>;

const nameOf = ([zh, en]: Words) => ({ zh, en });
const alike = (one: Evidence, other: Evidence) => one.version === other.version && one.span?.from === other.span?.from && one.span?.to === other.span?.to && one.sum === other.sum;

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let stopWatch: (() => void) | undefined, moduleStay: Stay | undefined, meant: Meant | null = null, asking: ReturnType<typeof toast> | null = null;
  const readers = new Set<() => void>();
  const registerTick = state(0);
  const identityTick = state(0);
  const mentions = state<MentionReads | undefined>(undefined);
  watchPoint(context, mentionReads, code => { mentions.value = code; });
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
  const isRegisterReady = (): boolean => register.known && guard.known;
  const waitRegister = async (): Promise<FileRegister | undefined> => {
    while (!context.signal.aborted) {
      if (register.known && guard.known) return register.now;
      await Promise.all([register.ready, guard.ready]);
    }
    return undefined;
  };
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
    return id ? { author: wrote => id.author(wrote), byline: wrote => id.byline(wrote), mine: () => id.mine(), ...(id.proof ? { proof: wrote => id.proof!(wrote) } : {}) } : undefined;
  };
  const readPrivacy: PrivacyCheck = (target, eye, change) => isRegisterReady() ? currentPrivacy(target, change, eye) : waitRegister().then(() => currentPrivacy(target, change, eye));

  const keyFor = async (path: string, ui: Screens, eye: Look & { readonly signal?: AbortSignal }): Promise<FileKey> => {
    const reg = await waitRegister();
    if (!reg) throw new Refusal("private", discussionPrivacy(eye.by.agent || eye.by.person !== context.me ? undefined : path));
    if (reg.privacy(path, eye) === "unknown") {
      await livePrivacy(guard.now, path, eye.signal);
      if (reg.privacy(path, eye) === "unknown") throw new Refusal("private", askingAgain(discussionPrivacy(eye.by.agent || eye.by.person !== context.me ? undefined : path)));
    }
    const existing = reg.keyOf(path, eye);
    if (existing) return existing;
    if (eye.by.agent) throw new Refusal("needs-key", openNew.refuses["needs-key"]);
    const { out } = await getStay(ui).call(ensureFile, { path });
    registerTick.value += 1;
    return out.file;
  };

  const about = (on: Key, eye: Look = context): { readonly name: string; readonly path: string; readonly key: FileKey; readonly keys: readonly FileKey[]; readonly scope: ReturnType<CurrentPrivacy> } | null => {
    void registerTick.value;
    if (!register.now || !on.startsWith("file:")) return null;
    const info = register.now.about(on as FileKey, eye);
    if (info.is === "unknown" || !info.path) return null;
    return { path: info.path, name: noteNameOf(info.path), key: info.key, keys: info.keys, scope: info.is === "here" ? register.now.privacy(info.path, eye) : "unknown" };
  };

  const storedPath = (target: Key, eye: Look): string | undefined => {
    if (!target.startsWith("file:")) return undefined;
    return about(target, eye)?.path ?? eye.get(registeredFiles, target as FileKey)?.path;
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

  let local: Selections | undefined;
  const choices = () => local ??= selectionsFor(getScreens().host.keep, context, currentPrivacy, same);
  const release = (selection: SelectionKey) => {
    if (context.signal.aborted || meant && "selection" in meant && meant.selection === selection) return;
    choices().release(selection);
  };

  /** What was selected becomes what the person said it was for; otherwise a comment of its own, or the draft that he has begun on just this passage. */
  const placed = (on: FileKey, reads: readonly Evidence[], stay: Stay, wanted: Meant | null): WindowInput => {
    const picks = choices();
    const keep = (all: readonly Evidence[], selection?: SelectionKey) =>
      picks.set({ file: on, reads: all.slice(0, mostPassages), ...selection ? { selection } : {} });
    if (wanted && "thread" in wanted) return { on: wanted.on, thread: wanted.thread, selection: keep(reads), ...wanted.anchor ? { anchor: wanted.anchor } : {} };
    if (wanted) {
      const previous = picks.get(wanted.selection)?.reads ?? [];
      return { on: wanted.on, selection: keep([...previous, ...reads.filter(read => !previous.some(one => alike(one, read)))], wanted.selection) };
    }
    const begun = unsentOn(stay, picks, on, same).find(({ row }) => row?.reads.length === reads.length && row.reads.every((read, at) => alike(read, reads[at]!)));
    return { on, selection: begun?.selection ?? keep(reads) };
  };

  /** The list may be asked for before it is drawn: whoever is drawn next begins with it. */
  const sides = new Set<SidePlace>(), marginPlaces = new Set<CommentPlace>(), sideTick = state(0);
  let listing: boolean | null = null;
  const enter = (place: SidePlace) => {
    sides.add(place);
    sideTick.value += 1;
    if (listing !== null) { place.list(listing); listing = null; }
    return () => { sides.delete(place); sideTick.value += 1; };
  };
  const showComment = async (input: WindowInput) => {
    for (const place of [...[...sides].reverse(), ...marginPlaces]) if (await place.show(input)) return;
    await getScreens().open(commentWindowDialog, dialogInput(input));
  };

  /** What stands at these places of the note becomes a comment of its own, or what the person said he was choosing it for. */
  const pointedAt = async (on: FileKey, { text, spans }: Pick<Picked, "text" | "spans">, eye: Look, still?: () => boolean): Promise<WindowInput | null> => {
    const wanted = meant && asking?.open && same(meant.on, on, eye) ? meant : null, engine = await anchorsNow();
    if (!engine || !spans.length || still && !still()) return null;
    const { version } = engine.see(on, text);
    const reads = await Promise.all(spans.slice(0, mostPassages).map(async span => (await engine.read(on, version, span)).read));
    if (still && !still()) return null;
    const input = placed(on, reads, getStay(getScreens()), wanted);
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
  const open = (input: WindowInput) => { choosing?.end(); return showComment(input); };

  const pane = commentWindow({
    about,
    signal: context.signal,
    async ready() {
      getScreens();
      await waitRegister();
    },
    async capture(eye, path) {
      if (eye.by.agent && path) return { path, picked: null };
      const ui = getScreens(), current = path && ui.note.value?.path !== path ? await bring(path) : ui.note.value;
      if (!current || path && current.path !== path) return null;
      const picked = !eye.by.agent && touched || ui.notes.picked();
      if (picked === touched) touched = null;
      if (picked && picked.path !== current.path) throw new Refusal("nothing", nameOf(words.nothing));
      return { path: current.path, picked };
    },
    async here({ path, picked }, eye, still) {
      const ui = getScreens(), on = await keyFor(path, ui, eye);
      if (still && !still()) return null;
      if (!picked || eye.by.agent || currentPrivacy(on, "content", eye) !== "shared") { stopMeaning(); return { on, selected: !!picked }; }
      return await pointedAt(on, picked, eye, still) ?? { on, selected: true };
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
    toggleMargin() {
      const path = getScreens().note.value?.path;
      return path === undefined ? null : margins?.toggle(path) ?? false;
    },
    offer(what, open) {
      const said = what === "list" ? { text: words.offered, label: words.showList } : what === "block" ? { text: words.asksBlock, label: words.pickBlock } : { text: words.asksBox, label: words.openBox };
      toast(getScreens().here, { key: "comment.offered-" + what, text: said.text, action: { label: said.label, onPress: () => open() }, lasting: true, arrives: true });
    },
  });

  const trash = {
    comments: () => [...context.deletedOf(comments)],
  };

  const show = async (on: Key, span: Evidence["span"], version?: string | null, quiet = false) => {
    const path = about(on)?.path;
    if (path === undefined) throw new Refusal("no-note", nameOf(words.noteUnknown));
    const { notes, here } = getScreens(), at = await notes.show(path, span ? { span } : undefined, { quiet, current: text => !!version && anchors.now?.versionOf(text) === version });
    if (at === "gone") toast(here, { key: "comment:place", text: words.placeGone, tone: "warn" });
  };
  const choose = async (next: Meant) => {
    if (currentPrivacy(next.on) !== "shared") throw new Refusal("private", discussionPrivacy(about(next.on)?.path));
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

  const around = (screen: { readonly host?: Host | undefined }, stay: Stay): Around => {
    const ui = getScreens();
    const boundFields = context.use(fields);
    return {
      host: screen.host ?? ui.host,
      fields: boundFields,
      asker,
      mentions,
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
      picks: choices(),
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
  const keyOf = (path: string) => { void registerTick.value; return register.now?.keyOf(path, context); };
  const side: Draw = (screen, stay) => {
    const ui = getScreens();
    return drawSide({
      around: around(screen, stay), note: ui.note, enter,
      noteAt(path) {
        const key = keyOf(path) ?? null;
        return { path, key, unidentified: !key && (!register.now || register.now.privacy(path, context) === "unknown") };
      },
      isHere: element => element.ownerDocument.defaultView === ui.here.win.peek(),
    })(screen, stay);
  };

  const margins = (() => {
    if (!context.has(screens)) return null;
    const ui = getScreens();
    if (!ui.noteMargin) return null;
    const made = new Margins({
      ui, stay: getStay(ui), around: host => around({ host }, getStay(ui)),
      keyOf,
      watch: passages.watch,
      listed: derived(() => { void sideTick.value; return [...sides].some(side => side.seen.value); }),
      enter: place => { marginPlaces.add(place); return () => { marginPlaces.delete(place); }; },
      open: showComment,
    });
    context.defer(ui.noteMargin(made.setup));
    return made;
  })();

  const mayComment: PrivacyCheck = async (target, eye, change) => {
    let scope = await readPrivacy(target, eye, change);
    if (scope === "unknown" && target.startsWith("file:")) {
      const path = storedPath(target, eye);
      if (path !== undefined) await livePrivacy(guard.now, path, eye.signal);
      scope = await readPrivacy(target, eye, change);
      if (scope === "unknown") throw new Refusal("private", askingAgain(discussionPrivacy(!eye.by.agent && eye.by.person === context.me ? path : undefined)));
    }
    return scope;
  };
  return createCommentModule({ window: pane, draw, side, chosen: selection => context.has(screens) ? choices().get(selection) : undefined, privacy: mayComment, readPrivacy, registerReady: register.ready, currentPrivacy, identity, same, anchors: anchorsNow, passages, marks, register: () => waitRegister(), registerNow: () => register.now, async nameOf(on, eye) { await waitRegister(); return about(on, eye)?.name ?? null; } })(context, caller);
};

export default wireCommentModule;
