import { Refusal, switchModule, type Contract, type Name, type Orbit, type When } from "../../kernel/index.ts";
import { belongs, standing, type Known } from "../belongs.ts";
import type { From } from "../press.ts";
import { fill, type Words } from "../words.ts";
import type { Pressed } from "./press.ts";

const words = {
  off: ["“{name}”已关闭。", "{name} is switched off."],
  on: ["开启", "Switch on"],
  device: ["“{name}”在这台设备上用不了。", "{name} does not work on this device."],
  gone: ["这一项现在用不了。", "That can't be used here now."],
  elsewhere: ["“{name}”在这里用不了。", "{name} is not available here."],
} satisfies Record<string, Words>;
export const pair = ({ zh, en }: Name): Words => [zh, en];

/** Why something is not there: a condition that nobody changes here, or a module that is switched off and whether this person may switch it on. */
export type Absence = { readonly is: "elsewhere"; readonly unmet: keyof When } | { readonly is: "off"; readonly of: Contract; readonly change: boolean };

const knownTo = (orbit: Orbit): Known => { const ids = new Set(orbit.parts().map(({ id }) => id)); return id => ids.has(id) ? orbit.part(id).of : undefined; };

/** Why this module, or what it gives on this condition, is not there now. */
export function absence(orbit: Orbit, module: string, when?: When): Absence | undefined {
  const known = knownTo(orbit), all = standing(known, module, when);
  if (!belongs(orbit.me.workspace.kind, known, module, when)) return { is: "elsewhere", unmet: "workspace" };
  for (const one of [when, ...all.map(of => of.when)]) {
    const unmet = orbit.unmet(one);
    if (unmet && !(unmet === "module" && all.some(of => of.id === one!.module!.id))) return { is: "elsewhere", unmet };
  }
  const of = all.find(({ id }) => !orbit.part(id).on);
  return of && { is: "off", of, change: orbit.me.may(switchModule, { module: of.id, on: true, for: "device" }).yes };
}

/** It is not for this workspace, or not for somebody who is alone in it: its name is not said either. */
export const unnamed = (found: Absence | undefined) => found?.is === "elsewhere" && (found.unmet === "workspace" || found.unmet === "alone");

/** For what is not offered any more, or not to this person: it names nothing. */
export const gone = () => new Refusal("off", { zh: words.gone[0], en: words.gone[1] });

/** One sentence for each reason, and a way out only where the person has one. */
export function explain(orbit: Orbit, found: Absence, name: Words, pressed: Pressed): { readonly text: Words; readonly out?: { readonly label: Words; onPress(from: From): unknown } } {
  if (found.is === "elsewhere") return { text: unnamed(found) ? words.gone : fill(found.unmet === "device" ? words.device : words.elsewhere, { name }) };
  const { of: { id, name: called, words: said }, change } = found, text = fill(words.off, { name: called ?? said ? pair((called ?? said)!) : name });
  return change ? { text, out: { label: words.on, onPress: from => orbit.me.call(switchModule, { module: id, on: true, for: "device" }, { press: pressed(from.event) }) } } : { text };
}

/** Lets a module start again, and with it what it stands on. */
export function retry(orbit: Orbit, module: string): void {
  for (const { id } of standing(knownTo(orbit), module)) if (orbit.part(id).failure) orbit.retry(id);
}
