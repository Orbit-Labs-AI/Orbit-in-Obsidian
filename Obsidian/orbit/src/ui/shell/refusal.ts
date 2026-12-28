import { Refusal, switchModule, type Name, type Orbit } from "../../kernel/index.ts";
import type { Ground } from "../component.ts";
import { toast } from "../parts/toast/toast.ts";
import type { ToastSpec } from "../parts/toast/shelf.ts";
import { fill, type Words } from "../words.ts";
import type { Pressed } from "./press.ts";

const words = {
  unsaid: ["没有完成。请检查输入，以及你在这里能做什么。", "That was not done. Check the input and what you may do here."],
  unexpected: ["这一步没有完成，可以再试一次。原因记在开发者控制台里。", "That did not work. You can try again. The developer console says why."],
  off: ["“{name}”已关闭。", "{name} is switched off."],
  on: ["开启", "Switch on"],
  failed: ["“{name}”没有启动。", "{name} did not start."],
  again: ["再试一次", "Try again"],
} satisfies Record<string, Words>;
/** The person, or the end of what he looked at, has stopped it: that needs no words. */
const QUIET = new Set(["cancelled", "stopped", "over"]);

/** The kernel gives these words to a refusal that was written for developers, and it wraps every other error in one. */
const UNSAID = new Refusal("failed", "").says.zh;
export const isUnsaid = (error: unknown) => !(error instanceof Refusal) || error.says.zh === UNSAID;

export const pair = ({ zh, en }: Name): Words => [zh, en];
export const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Says once, where the person is, why something did not happen that he asked for, and how he can go on. */
export function refusals(orbit: () => Orbit | null, pressed: Pressed) {
  const told = new WeakSet<object>();
  const specOf = (error: unknown): ToastSpec => {
    if (!(error instanceof Refusal)) return { text: words.unexpected, tone: "crit" };
    const now = orbit(), { module } = error.detail as { readonly module?: string } ?? {}, of = module === undefined ? undefined : now?.part(module).of;
    if (now && of && (error.reason === "off" || error.reason === "failed")) {
      const name = pair(of.name ?? of.words ?? { zh: of.id, en: of.id }), off = error.reason === "off";
      return { text: fill(off ? words.off : words.failed, { name }), tone: "warn", action: off
        ? { label: words.on, onPress: from => now.me.call(switchModule, { module: of.id, on: true, for: "device" }, { press: pressed(from.event) }) }
        : { label: words.again, onPress: () => now.retry(of.id) } };
    }
    if (isUnsaid(error)) return error.reason === "failed" ? { text: words.unexpected, tone: "crit" } : { text: words.unsaid, tone: "warn" };
    return { text: pair(error.says), tone: "warn" };
  };
  return (error: unknown, ground: Ground) => {
    if (typeof error === "object" && error !== null) {
      if (told.has(error)) return;
      told.add(error);
    }
    if (error instanceof Refusal && QUIET.has(error.reason)) return;
    const spec = specOf(error);
    toast(ground, { key: `refusal:${spec.text[1]}`, ...spec });
  };
}
