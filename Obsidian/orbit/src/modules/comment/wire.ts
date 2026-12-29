import { commentRefusals, commentWindowDialog } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { fields } from "../../contracts/editor.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Speaker, type Stay } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/host.ts";
import { classifyTarget, type TargetPrivacy } from "../../shared/privacy.ts";
import { state } from "../../ui/index.ts";
import { createCommentModule } from "./index.ts";
import { commentWindow, drawWindow, type WindowInput } from "./window/index.ts";

const noteNameOf = (path: string): string => {
  const file = path.split("/").at(-1) ?? path;
  return file.endsWith(".md") ? file.slice(0, -3) : file;
};

const dialogInput = (input: WindowInput): Record<string, Json> => {
  const payload: Record<string, Json> = {};
  if (input.on !== undefined && input.on !== null) payload.on = input.on;
  if (input.selected !== undefined && input.selected !== null) payload.selected = input.selected;
  if (input.thread !== undefined && input.thread !== null) payload.thread = input.thread;
  if (input.comment !== undefined && input.comment !== null) payload.comment = input.comment;
  return payload;
};

export { classifyTarget };

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let register: FileRegister | undefined;
  let stopWatch: (() => void) | undefined;
  let moduleStay: Stay | undefined;
  let generation = 0;
  let readySettled = false;
  let resolveReady: (() => void) | undefined;
  const registerTick = state(0);

  const markReady = () => {
    if (readySettled) return;
    readySettled = true;
    resolveReady?.();
    resolveReady = undefined;
  };
  const registerReady = new Promise<void>(resolve => {
    resolveReady = resolve;
  });
  if (context.signal.aborted) markReady();

  const setRegister = (next: FileRegister | undefined) => {
    if (register === next) return;
    stopWatch?.();
    stopWatch = undefined;
    register = next;
    if (register) {
      stopWatch = register.watch(() => {
        registerTick.value += 1;
      });
    }
    registerTick.value += 1;
  };

  const stopRegister = context.items(fileRegister, items => {
    const turn = ++generation;
    const item = items[0];
    if (!item) {
      setRegister(undefined);
      markReady();
      return;
    }
    if (item.code) {
      setRegister(item.code);
      markReady();
      return;
    }
    setRegister(undefined);
    void item.load().then(
      code => {
        if (turn === generation && !context.signal.aborted) setRegister(code);
        markReady();
      },
      () => {
        markReady();
      },
    );
  });

  context.defer(() => {
    generation += 1;
    stopRegister();
    stopWatch?.();
    stopWatch = undefined;
    register = undefined;
    moduleStay = undefined;
    markReady();
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  const currentPrivacy = (target: Key): TargetPrivacy => {
    void registerTick.value;
    const scope = classifyTarget(context.workspace, register, target, undefined, pagePrivacy);
    if (scope === "unknown" || !target.startsWith("file:")) return scope;
    const row = context.get(registeredFiles, target as FileKey);
    return row?.$.private === (scope === "private") ? scope : "unknown";
  };
  const privacy = (target: Key) => readySettled ? currentPrivacy(target) : registerReady.then(() => currentPrivacy(target));

  const keyFor = async (path: string, ui: Screens): Promise<FileKey> => {
    await registerReady;
    if (!register || context.workspace.kind !== "solo" || pagePrivacy(context.workspace, path) === "unknown") throw new Refusal("private", commentRefusals.private);
    const existing = register.keyOf(path);
    if (existing) return existing;
    return (await getStay(ui).call(ensureFile, { path })).out.file;
  };

  const about = (on: Key): { readonly name: string; readonly path: string; readonly key: FileKey; readonly keys: readonly FileKey[] } | null => {
    void registerTick.value;
    if (!register || !on.startsWith("file:")) return null;
    const info = register.about(on as FileKey);
    if (info.is === "unknown" || !info.path) return null;
    return { path: info.path, name: noteNameOf(info.path), key: info.key, keys: info.keys };
  };

  const same = (one: Key, other: Key): boolean => {
    void registerTick.value;
    if (one === other) return true;
    if (!register || !one.startsWith("file:") || !other.startsWith("file:")) return false;
    return register.same(one as FileKey, other as FileKey);
  };

  const pane = commentWindow({
    async here() {
      const ui = getScreens();
      const current = ui.note.value;
      if (!current) return null;
      return { on: await keyFor(current.path, ui), selected: current.selected };
    },
    async open(input) {
      await getScreens().open(commentWindowDialog, dialogInput(input));
    },
  });

  const draw: Draw = (screen, stay) => {
    const ui = getScreens();
    const boundFields = context.use(fields);
    return drawWindow({
      host: screen.host ?? ui.host,
      fields: boundFields,
      about,
      same,
      privacy: currentPrivacy,
    })(screen, stay);
  };

  return createCommentModule({ window: pane, draw, privacy, currentPrivacy, same })(context, caller);
};

export default wireCommentModule;
