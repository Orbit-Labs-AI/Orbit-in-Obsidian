import { Refusal, type Orbit } from "../../kernel/index.ts";
import type { Ground } from "../component.ts";
import { toast } from "../parts/toast/toast.ts";
import type { ToastSpec } from "../parts/toast/shelf.ts";
import { fill, pair, type Words } from "../words.ts";
import { absence, explain, retry } from "./absence.ts";
import type { Pressed } from "./press.ts";

const words = {
  unsaid: ["没有完成。请检查输入，以及你在这里能做什么。", "That was not done. Check the input and what you may do here."],
  unexpected: ["这一步没有完成，请再试一次。如果仍不成功，请重新打开 Orbit。", "That did not work. Try again. If it still fails, reopen Orbit."],
  confirm: ["这项操作需要本人确认。请亲自点击，或用键盘确认。", "Only you can confirm this change. Press the control yourself or use the keyboard."],
  failed: ["“{name}”没有启动。", "{name} did not start."],
  again: ["再试一次", "Try again"],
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

/** Says once, where the person is, why something did not happen that he asked for, and how he can go on. */
export function refusals(orbit: () => Orbit | null, pressed: Pressed, show: (path: string, line: number) => Promise<void>) {
  const told = new WeakSet<object>();
  const specOf = (error: unknown): ToastSpec => {
    if (!(error instanceof Refusal)) return { text: words.unexpected, tone: "crit" };
    if (needsConfirmation(error)) return { text: words.confirm, tone: "warn" };
    const now = orbit(), { module, stands } = error.detail as { readonly module?: string; readonly stands?: { readonly path: string; readonly line: number } } ?? {};
    if (now && now.parts().some(({ id }) => id === module)) {
      const { of } = now.part(module!), name = pair(of.name ?? of.words ?? { zh: of.id, en: of.id }), lack = error.reason === "off" ? absence(now, of.id) : undefined;
      if (lack) {
        const { text, out } = explain(now, lack, name, pressed);
        return { text, tone: "warn", ...out && { action: out } };
      }
      if (error.reason === "failed") return { text: fill(words.failed, { name }), tone: "warn", action: { label: words.again, onPress: () => retry(now, of.id) } };
    }
    if (isUnsaid(error)) return error.reason === "failed" ? { text: words.unexpected, tone: "crit" } : { text: words.unsaid, tone: "warn" };
    return { text: pair(error.says), tone: "warn", ...stands && { action: { label: words.there, onPress: () => show(stands.path, stands.line) } } };
  };
  return (error: unknown, ground: Ground) => {
    if (typeof error === "object" && error !== null) {
      if (told.has(error)) return;
      told.add(error);
    }
    if (error instanceof Refusal && QUIET.has(error.reason)) return;
    const spec = specOf(error);
    const message = toast(ground, { key: `refusal:${spec.text[1]}`, ...spec });
    if (ground.view !== ground.host.life) ground.view.own(message.close);
  };
}
