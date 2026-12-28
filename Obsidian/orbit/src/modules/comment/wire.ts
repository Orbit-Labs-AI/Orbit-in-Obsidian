import { anchors as anchorsPoint, type Anchors, type Evidence } from "../../contracts/anchor.ts";
import { commentRefusals, commentWindowDialog, mostPassages, openNew, selections, setSelection, type CommentPassages, type SelectionKey } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { fields } from "../../contracts/editor.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Point, type Speaker, type Stay } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/host.ts";
import { state, toast, type Words } from "../../ui/index.ts";
import { createCommentModule, type TargetPrivacy } from "./index.ts";
import { watchPassages } from "./passages.ts";
import { commentWindow, drawWindow, type Meant, type WindowInput } from "./window/index.ts";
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
function latest<Code>(context: Context, point: Point<Record<string, never>, Code>, changed: (code: Code | undefined) => void) {
  let now: Code | undefined, turn = 0, known = false, tell = () => {};
  const ready = new Promise<void>(resolve => { tell = resolve; });
  const set = (code: Code | undefined) => {
    known = true;
    if (now !== code) { now = code; changed(code); }
    tell();
  };
  const stop = context.items(point, items => {
    const mine = ++turn, [item] = items;
    if (!item || item.code) return set(item?.code);
    if (now) { now = undefined; changed(undefined); }
    void item.load().then(code => { if (mine === turn && !context.signal.aborted) set(code); else tell(); }, () => { if (mine === turn) set(undefined); });
  });
  if (context.signal.aborted) tell();
  context.defer(() => { turn += 1; stop(); tell(); });
  return { ready, get now() { return now; }, get known() { return known || context.signal.aborted; } };
}

export function classifyTarget(
  workspace: Context["workspace"] | undefined,
  register: FileRegister | undefined,
  target: Key | null,
): TargetPrivacy {
  if (workspace?.kind !== "solo" || !register) return "unknown";
  if (target === null) return "shared";
  if (!target.startsWith("file:")) return "unknown";
  const info = register.about(target as FileKey);
  if (info.is !== "here" || !info.path) return "unknown";
  return "shared";
}

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let stopWatch: (() => void) | undefined, moduleStay: Stay | undefined, meant: Meant | null = null, asking: ReturnType<typeof toast> | null = null;
  const registerTick = state(0);
  const register = latest(context, fileRegister, code => {
    stopWatch?.();
    stopWatch = code?.watch(() => { registerTick.value += 1; });
    registerTick.value += 1;
  }), anchors = latest(context, anchorsPoint, () => { registerTick.value += 1; });
  const anchorsNow = async (): Promise<Anchors | undefined> => { await anchors.ready; return anchors.now; };

  const stopMeaning = () => { meant = null; asking?.close(); asking = null; };
  context.defer(() => {
    stopWatch?.();
    stopWatch = undefined;
    moduleStay = undefined;
    stopMeaning();
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  const privacy = (target: Key): TargetPrivacy | Promise<TargetPrivacy> => {
    if (register.known) return classifyTarget(context.workspace, register.now, target);
    return register.ready.then(() => classifyTarget(context.workspace, register.now, target));
  };

  const keyFor = async (path: string, ui: Screens): Promise<FileKey> => {
    await register.ready;
    const existing = register.now?.keyOf(path);
    if (existing) return existing;
    if (classifyTarget(context.workspace, register.now, null) !== "shared") throw new Refusal("private", commentRefusals.private);
    return (await getStay(ui).call(ensureFile, { path })).out.file;
  };

  const about = (on: Key): { readonly name: string; readonly path: string; readonly keys: readonly FileKey[] } | null => {
    void registerTick.value;
    if (!register.now || !on.startsWith("file:")) return null;
    const info = register.now.about(on as FileKey);
    if (info.is === "unknown" || !info.path) return null;
    return { path: info.path, name: noteNameOf(info.path), keys: info.keys };
  };

  const same = (one: Key, other: Key): boolean => {
    void registerTick.value;
    if (one === other) return true;
    if (!register.now || !one.startsWith("file:") || !other.startsWith("file:")) return false;
    return register.now.same(one as FileKey, other as FileKey);
  };

  const textOf = async (on: Key): Promise<string | null> => {
    const path = about(on)?.path;
    return path === undefined ? null : getScreens().notes.text(path);
  };

  const passages: CommentPassages = {
    watch(file, show) {
      let stop: (() => void) | undefined, ended = false;
      void anchorsNow().then(async engine => {
        if (!engine || ended) return show([]);
        stop = watchPassages(context, engine, same, file, show);
        const text = context.has(screens) ? await textOf(file) : null;
        if (text !== null && !ended) engine.see(file, text);
      });
      return () => { ended = true; stop?.(); };
    },
  };

  /** What was selected becomes what the person said it was for; otherwise a comment of its own, or the draft that he has begun on just this passage. */
  const placed = async (on: FileKey, reads: readonly Evidence[], stay: Stay, wanted: Meant | null): Promise<WindowInput> => {
    const keep = async (all: readonly Evidence[], selection?: SelectionKey) =>
      (await stay.call(setSelection, { file: on, reads: all.slice(0, mostPassages), ...selection ? { selection } : {} })).out.selection;
    if (wanted && "thread" in wanted) return { on: wanted.on, thread: wanted.thread, selection: await keep(reads), ...wanted.anchor ? { anchor: wanted.anchor } : {} };
    const before = wanted && stay.get(selections, wanted.selection);
    if (before) return { on: wanted.on, selection: await keep([...before.reads, ...reads.filter(read => !before.reads.some(one => alike(one, read)))], wanted.selection) };
    const begun = unsentOn(stay, on, same).find(({ row }) => row.reads.length === reads.length && row.reads.every((read, at) => alike(read, reads[at]!)));
    return { on, selection: begun?.row.selection ?? await keep(reads) };
  };

  const pane = commentWindow({
    async here() {
      const ui = getScreens(), current = ui.note.value;
      if (!current) return null;
      const picked = ui.notes.picked(), on = await keyFor(current.path, ui), wanted = meant && asking?.open && same(meant.on, on) ? meant : null;
      if (!picked) { stopMeaning(); return { on, selected: false }; }
      const engine = await anchorsNow();
      if (!engine || !picked.spans.length) return { on, selected: true };
      const { version } = engine.see(on, picked.text);
      const reads = await Promise.all(picked.spans.slice(0, mostPassages).map(async span => (await engine.read(on, version, span)).read));
      const input = await placed(on, reads, getStay(ui), wanted);
      stopMeaning();
      return input;
    },
    async open(input) {
      await getScreens().open(commentWindowDialog, dialogInput(input));
    },
  });

  const show = async (on: Key, span: { readonly from: number; readonly to: number } | null) => {
    const path = about(on)?.path;
    if (path === undefined) throw new Refusal("no-note", nameOf(words.noteUnknown));
    await getScreens().notes.show(path, span ?? undefined);
  };
  const choose = async (next: Meant) => {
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
      about,
      same,
      passages,
      choose,
      show,
      textOf,
    })(screen, stay);
  };

  return createCommentModule({ window: pane, draw, privacy, same, anchors: anchorsNow, passages })(context, caller);
};

export default wireCommentModule;
