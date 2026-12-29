import { Refusal, type Orbit } from "../../kernel/index.ts";
import type { Ground } from "../component.ts";
import { toast } from "../parts/toast/toast.ts";
import type { ToastSpec } from "../parts/toast/shelf.ts";
import type { From } from "../press.ts";
import { fill, pair, type Words } from "../words.ts";
import { absence, explain, retry } from "./absence.ts";
import type { Pressed } from "./press.ts";

export type RefusalContext = {
  readonly what?: Words | undefined;
  readonly again?: ((from: From) => unknown) | undefined;
};

export type RefusalOptions = {
  readonly reload?: (() => unknown) | undefined;
  readonly show?: (path: string, line: number) => Promise<void>;
};

const words = {
  unexpected: ["Orbit 遇到了意外错误，未能完成这一步。", "Orbit ran into an unexpected error and could not finish this step."],
  actFailed: ["“{what}”没有完成。", "“{what}” did not work."],
  stepFailed: ["这项操作没有完成。", "This step did not work."],
  invalidField: ["“{field}”不符合要求，没有保存。", "“{field}” is not valid and was not saved."],
  invalidAct: ["“{what}”的输入无效，没有执行。", "The input for “{what}” is not valid."],
  invalid: ["输入内容不符合要求，没有执行。", "The input is not valid."],
  deniedAct: ["你没有权限执行“{what}”。", "You do not have permission to run “{what}”."],
  denied: ["你在这里没有这项权限。", "You do not have permission for this here."],
  missingAct: ["找不到“{what}”所需的对象。", "Could not find what “{what}” needs."],
  missing: ["找不到要操作的对象。", "The target could not be found."],
  changedAct: ["内容刚刚发生变化，“{what}”没有保存。", "This changed just now; “{what}” was not saved."],
  changed: ["内容刚刚发生变化，没有保存。", "This changed just now and was not saved."],
  readOnly: ["当前为只读状态，没有保存。", "This is read-only right now and was not saved."],
  deleted: ["这项内容已被删除。", "This item has already been deleted."],
  tooLargeField: ["“{field}”超过长度限制，没有保存。", "“{field}” is over the size limit and was not saved."],
  tooLarge: ["内容超过长度限制，没有保存。", "The content is over the size limit and was not saved."],
  onItsWay: ["内容还在同步中，暂时无法处理。", "This is still syncing and not here yet."],
  notSavedAct: ["“{what}”没有确认保存。", "“{what}” could not be confirmed as saved."],
  notSaved: ["这次更改没有确认保存。", "This change could not be confirmed as saved."],
  offAct: ["相关功能尚未开启，无法执行“{what}”。", "This feature is not running, so “{what}” could not run."],
  off: ["相关功能尚未开启。", "This feature is not running right now."],
  loop: ["自动步骤循环过多，已停止。", "Automatic steps looped too many times and stopped."],
  reused: ["这项请求已经处理过了。", "This request was already handled."],
  confirm: ["这项操作需要本人确认。请亲自点击，或用键盘确认。", "Only you can confirm this change. Press the control yourself or use the keyboard."],
  failed: ["“{name}”没有启动。", "{name} did not start."],
  again: ["再试一次", "Try again"],
  reload: ["重新加载 Orbit", "Reload Orbit"],
  there: ["打开到这一行", "Open the note there"],
} satisfies Record<string, Words>;
/** The person, or the end of what he looked at, has stopped it: that needs no words. */
const QUIET = new Set(["cancelled", "stopped", "over"]);
export const isQuiet = (error: unknown) => error instanceof Refusal && QUIET.has(error.reason);

/** The kernel gives these words to a refusal that was written for developers, and it wraps every other error in one. */
const UNSAID = new Refusal("failed", "").says.zh;
const needsConfirmation = (error: Refusal) => error.reason === "person-only" && error.says.zh === UNSAID;
export const isUnsaid = (error: unknown) => !(error instanceof Refusal) || (error.says.zh === UNSAID && !needsConfirmation(error));

export const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);

const detailOf = (detail: unknown): Record<string, unknown> | null =>
  typeof detail === "object" && detail !== null && !Array.isArray(detail) ? detail as Record<string, unknown> : null;

const fieldOf = (detail: Record<string, unknown> | null): Words | undefined => {
  const raw = typeof detail?.path === "string" && detail.path.trim()
    ? detail.path.trim()
    : typeof detail?.field === "string" && detail.field.trim()
      ? detail.field.trim()
      : undefined;
  return raw ? [raw, raw] : undefined;
};

const operationName = (now: Orbit | null, detail: Record<string, unknown> | null): Words | undefined => {
  const id = typeof detail?.operation === "string" ? detail.operation : undefined;
  if (!id || !now) return undefined;
  for (const { id: moduleId } of now.parts()) {
    const ops = now.part(moduleId).of.operations;
    if (!ops) continue;
    for (const op of Object.values(ops)) if (op.id === id) return pair(op.name);
  }
  return undefined;
};

const pressOf = (context: RefusalContext | undefined, reload: (() => unknown) | undefined, allowReload: boolean): ToastSpec["action"] =>
  context?.again
    ? { label: words.again, onPress: context.again }
    : allowReload && reload
      ? { label: words.reload, onPress: () => reload() }
      : undefined;

const unsaidSpec = (error: Refusal, now: Orbit | null, context: RefusalContext | undefined, reload: (() => unknown) | undefined): ToastSpec => {
  const detail = detailOf(error.detail);
  const field = fieldOf(detail);
  const what = context?.what ?? operationName(now, detail);
  const action = (allowReload: boolean) => {
    const press = pressOf(context, reload, allowReload);
    return press ? { action: press } : {};
  };
  switch (error.reason) {
    case "invalid":
      return { text: field ? fill(words.invalidField, { field }) : what ? fill(words.invalidAct, { what }) : words.invalid, tone: "warn" };
    case "forbidden":
    case "not-allowed":
      return { text: what ? fill(words.deniedAct, { what }) : words.denied, tone: "warn" };
    case "missing":
    case "unknown":
      return { text: what ? fill(words.missingAct, { what }) : words.missing, tone: "warn" };
    case "stale":
    case "conflict":
    case "changed":
    case "plan-changed":
    case "unseen":
      return { text: what ? fill(words.changedAct, { what }) : words.changed, tone: "warn", ...action(false) };
    case "read-only":
      return { text: words.readOnly, tone: "warn" };
    case "deleted":
      return { text: words.deleted, tone: "warn" };
    case "too-large":
    case "too-long":
      return { text: field ? fill(words.tooLargeField, { field }) : words.tooLarge, tone: "warn" };
    case "on-its-way":
      return { text: words.onItsWay, tone: "warn", ...action(false) };
    case "not-saved":
    case "uncertain":
      return { text: what ? fill(words.notSavedAct, { what }) : words.notSaved, tone: "crit", ...action(true) };
    case "off":
      return { text: what ? fill(words.offAct, { what }) : words.off, tone: "warn", ...action(true) };
    case "loop":
      return { text: words.loop, tone: "warn" };
    case "reused":
      return { text: words.reused, tone: "warn" };
    case "failed":
      return { text: what ? fill(words.actFailed, { what }) : words.stepFailed, tone: "crit", ...action(true) };
    default:
      return { text: what ? fill(words.actFailed, { what }) : words.stepFailed, tone: "warn", ...action(true) };
  }
};

export function refusals(orbit: () => Orbit | null, pressed: Pressed, options?: RefusalOptions) {
  const told = new WeakSet<object>();
  const reload = options?.reload;
  const specOf = (error: unknown, context: RefusalContext | undefined): ToastSpec => {
    if (!(error instanceof Refusal)) {
      const action = pressOf(context, reload, true);
      return { text: context?.what ? fill(words.actFailed, { what: context.what }) : words.unexpected, tone: "crit", ...action && { action } };
    }
    if (needsConfirmation(error)) return { text: words.confirm, tone: "warn" };
    const now = orbit(), { module, stands } = error.detail as { readonly module?: string; readonly stands?: { readonly path: string; readonly line: number } } ?? {};
    if (now && now.parts().some(({ id }) => id === module)) {
      const { of } = now.part(module!), name = pair(of.name ?? { zh: of.id, en: of.id }), lack = error.reason === "off" ? absence(now, of.id) : undefined;
      if (lack) {
        const { text, out } = explain(now, lack, name, pressed);
        return { text, tone: "warn", ...out && { action: out } };
      }
      if (error.reason === "failed") return { text: fill(words.failed, { name }), tone: "warn", action: { label: words.again, onPress: () => retry(now, of.id) } };
    }
    if (isUnsaid(error)) return unsaidSpec(error, now, context, reload);
    return { text: pair(error.says), tone: "warn", ...stands && options?.show && { action: { label: words.there, onPress: () => options.show!(stands.path, stands.line) } } };
  };
  return (error: unknown, ground: Ground, context?: RefusalContext) => {
    if (typeof error === "object" && error !== null) {
      if (told.has(error)) return;
      told.add(error);
    }
    if (error instanceof Refusal && QUIET.has(error.reason)) return;
    const spec = specOf(error, context);
    const message = toast(ground, { key: `refusal:${spec.text[1]}`, ...spec });
    if (ground.view !== ground.host.life) ground.view.own(message.close);
  };
}
