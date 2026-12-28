import { switchModule, type Contract, type Name, type Orbit, type When } from "../../kernel/index.ts";
import type { From } from "../press.ts";
import { fill, type Words } from "../words.ts";
import type { Pressed } from "./press.ts";

const words = {
  off: ["“{name}”已关闭。", "{name} is switched off."],
  on: ["开启", "Switch on"],
  device: ["“{name}”在这台设备上用不了。", "{name} does not work on this device."],
  workspace: ["“{name}”不用于这个工作区。", "{name} is not for this workspace."],
  elsewhere: ["“{name}”在这里用不了。", "{name} is not available here."],
} satisfies Record<string, Words>;
export const pair = ({ zh, en }: Name): Words => [zh, en];

/** Why something is not there: a condition that nobody changes here, or a module that is switched off and whether this person may switch it on. */
export type Absence = { readonly is: "elsewhere"; readonly unmet: keyof When } | { readonly is: "off"; readonly of: Contract; readonly change: boolean };

/** The modules of these IDs with all that they stand on, the lowest first. What this build does not hold is left out. */
function standing(orbit: Orbit, ids: readonly string[]): Contract[] {
  const known = new Set(orbit.parts().map(({ id }) => id)), found = new Map<string, Contract>(), seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id) || !known.has(id)) return;
    seen.add(id);
    const { of } = orbit.part(id);
    for (const { id } of [...of.needs ?? [], ...of.when?.module ? [of.when.module] : []]) visit(id);
    found.set(id, of);
  };
  ids.forEach(visit);
  return [...found.values()];
}

/** Why this module, or what it gives on this condition, is not there now. */
export function absence(orbit: Orbit, module: string, when?: When): Absence | undefined {
  const all = standing(orbit, [module, ...when?.module ? [when.module.id] : []]);
  for (const one of [when, ...all.map(of => of.when)]) {
    const unmet = orbit.unmet(one);
    if (unmet && !(unmet === "module" && all.some(of => of.id === one!.module!.id))) return { is: "elsewhere", unmet };
  }
  const of = all.find(({ id }) => !orbit.part(id).on);
  return of && { is: "off", of, change: orbit.me.may(switchModule, { module: of.id, on: true, for: "device" }).yes };
}

/** One sentence for each reason, and a way out only where the person has one. */
export function explain(orbit: Orbit, found: Absence, name: Words, pressed: Pressed): { readonly text: Words; readonly out?: { readonly label: Words; onPress(from: From): unknown } } {
  if (found.is === "elsewhere") return { text: fill(found.unmet === "device" || found.unmet === "workspace" ? words[found.unmet] : words.elsewhere, { name }) };
  const { of: { id, name: called, words: said }, change } = found, text = fill(words.off, { name: called ?? said ? pair((called ?? said)!) : name });
  return change ? { text, out: { label: words.on, onPress: from => orbit.me.call(switchModule, { module: id, on: true, for: "device" }, { press: pressed(from.event) }) } } : { text };
}

/** Lets a module start again, and with it what it stands on. */
export function retry(orbit: Orbit, module: string): void {
  for (const { id } of standing(orbit, [module])) if (orbit.part(id).failure) orbit.retry(id);
}
