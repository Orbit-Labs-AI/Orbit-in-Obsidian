import { commentRefusals, comments, commentWindowDialog, threads } from "../../contracts/comment.ts";
import { ensureFile, fileRegister, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { fields, triggers, type TriggerCode } from "../../contracts/editor.ts";
import { asking, type Asker } from "../../contracts/mention.ts";
import { tasks } from "../../contracts/task.ts";
import { Refusal, type Context, type Draw, type Json, type Key, type Speaker, type Stamp, type Stay } from "../../kernel/index.ts";
import { screens, type Screens } from "../../ui/host.ts";
import { classifyTarget, type TargetPrivacy } from "../../shared/privacy.ts";
import { state } from "../../ui/index.ts";
import { taskBarrier } from "./rules.ts";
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

export function agentNameFrom(
  trigger: TriggerCode | undefined,
  wrote: Stamp,
  signal: AbortSignal,
): string | null {
  const id = wrote.by?.agent?.id;
  if (!id || !trigger) return null;
  const asking = { query: "", note: "", where: "short" as const, sends: false, inside: [] as readonly unknown[], signal };
  try {
    const found = trigger.find(asking);
    if (!Array.isArray(found)) return null;
    for (const row of found as readonly Record<string, unknown>[]) {
      const raw = trigger.value?.(row);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { readonly target?: { readonly to?: string; readonly agent?: string } };
          if (parsed.target?.to === "agent" && parsed.target.agent === id) {
            if (typeof row.name === "string" && row.name.trim()) return row.name.trim();
            const label = trigger.text(row, asking)?.replace(/^@/, "").trim();
            if (label) return label;
          }
        } catch {}
      }
    }
  } catch {}
  return null;
}

export { classifyTarget };

export const wireCommentModule = (context: Context, caller: Speaker) => {
  let register: FileRegister | undefined;
  let stopWatch: (() => void) | undefined;
  let moduleStay: Stay | undefined;
  let generation = 0;
  let readySettled = false;
  let resolveReady: (() => void) | undefined;
  const registerTick = state(0), asker = state<Asker | null>(null);
  let asked = 0;
  context.items(asking, ([one]) => {
    const turn = ++asked;
    if (!one || one.code) { asker.value = one?.code ?? null; return; }
    void one.load().then(code => { if (turn === asked && !context.signal.aborted) asker.value = code; });
  });
  let mentionTrigger: TriggerCode | undefined;
  let triggerGeneration = 0;
  const triggerTick = state(0);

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

  const stopTriggers = context.items(triggers, items => {
    const turn = ++triggerGeneration;
    const item = items.find(one => one.data.opens === "@");
    if (!item) {
      mentionTrigger = undefined;
      triggerTick.value += 1;
      return;
    }
    if (item.code) {
      mentionTrigger = item.code;
      triggerTick.value += 1;
      return;
    }
    void item.load().then(
      code => {
        if (turn === triggerGeneration && !context.signal.aborted) {
          mentionTrigger = code;
          triggerTick.value += 1;
        }
      },
      () => {},
    );
  });

  context.defer(() => {
    generation += 1;
    triggerGeneration += 1;
    stopRegister();
    stopTriggers();
    stopWatch?.();
    stopWatch = undefined;
    register = undefined;
    mentionTrigger = undefined;
    moduleStay = undefined;
    markReady();
  });

  const getScreens = (): Screens => context.use(screens);
  const getStay = (ui: Screens): Stay => (moduleStay ??= ui.stay(context.signal));

  const privacy = (target: Key): TargetPrivacy | Promise<TargetPrivacy> => {
    if (readySettled) return classifyTarget(context.workspace, register, target);
    return registerReady.then(() => classifyTarget(context.workspace, register, target));
  };

  const keyFor = async (path: string, ui: Screens): Promise<FileKey> => {
    await registerReady;
    const existing = register?.keyOf(path);
    if (existing) return existing;
    if (classifyTarget(context.workspace, register, null) !== "shared") throw new Refusal("private", commentRefusals.private);
    return (await getStay(ui).call(ensureFile, { path })).out.file;
  };

  const about = (on: Key): { readonly name: string; readonly path: string; readonly keys: readonly FileKey[] } | null => {
    void registerTick.value;
    if (!register || !on.startsWith("file:")) return null;
    const info = register.about(on as FileKey);
    if (info.is === "unknown" || !info.path) return null;
    return { path: info.path, name: noteNameOf(info.path), keys: info.keys };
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

  const agentName = (wrote: Stamp): string | null => {
    void triggerTick.value;
    return agentNameFrom(mentionTrigger, wrote, context.signal);
  };

  const trash = {
    comments: () => [...context.deletedOf(comments)],
    threads: () => [...context.deletedOf(threads)],
  };

  const draw: Draw = (screen, stay) => {
    const ui = getScreens();
    const boundFields = context.use(fields);
    return drawWindow({
      host: screen.host ?? ui.host,
      fields: boundFields,
      asker,
      fileOf: path => keyFor(path, ui),
      about,
      same,
      trash,
      agentName,
    })(screen, stay);
  };

  return createCommentModule({
    window: pane, draw, privacy, same,
    checkTask(key, look) {
      const reason = taskBarrier(context.workspace, key, look.get(tasks, key));
      if (reason) throw new Refusal("private", reason);
    },
  })(context, caller);
};

export default wireCommentModule;
