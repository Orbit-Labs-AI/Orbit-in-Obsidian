import { Refusal, switchModule, type Contract, type Name, type Orbit, type When } from "../../kernel/index.ts";
import { belongs, standing, type Known } from "../belongs.ts";
import { insteadOn, worksOn } from "../frame.ts";
import type { From } from "../press.ts";
import { fill, pair, type Words } from "../words.ts";
import type { Pressed } from "./press.ts";

const words = {
  off: ["“{name}”已关闭。", "{name} is switched off."],
  on: ["开启", "Switch on"],
  gone: ["这一项现在用不了。", "That can't be used here now."],
  elsewhere: ["“{name}”在这里用不了。", "{name} is not available here."],
} satisfies Record<string, Words>;

export type Absence =
  | { readonly is: "elsewhere"; readonly unmet: keyof When; readonly on?: "computer" | "phone" | undefined }
  | { readonly is: "off"; readonly of: Contract; readonly change: boolean };

const knownTo = (orbit: Orbit): Known => { const ids = new Set(orbit.parts().map(({ id }) => id)); return id => ids.has(id) ? orbit.part(id).of : undefined; };

export function absence(orbit: Orbit, module: string, when?: When): Absence | undefined {
  const known = knownTo(orbit), all = standing(known, module, when);
  if (!belongs(orbit.me.workspace.kind, known, module, when)) return { is: "elsewhere", unmet: "workspace" };
  for (const one of [when, ...all.map(of => of.when)]) {
    const unmet = orbit.unmet(one);
    if (unmet && !(unmet === "module" && all.some(of => of.id === one!.module!.id))) {
      return { is: "elsewhere", unmet, ...(unmet === "device" && one?.device ? { on: one.device } : {}) };
    }
  }
  const of = all.find(({ id }) => !orbit.part(id).on);
  return of && { is: "off", of, change: orbit.me.may(switchModule, { module: of.id, on: true, for: "device" }).yes };
}

export const unnamed = (found: Absence | undefined) => found?.is === "elsewhere" && (found.unmet === "workspace" || found.unmet === "alone");

export const gone = () => new Refusal("off", { zh: words.gone[0], en: words.gone[1] });

export function deviceNotice(name: Words, on: "computer" | "phone", feature?: string): Words {
  const main = worksOn({ name, on }), detail = insteadOn(feature, on);
  return detail ? [`${main[0]}${detail[0]}`, `${main[1]} ${detail[1]}`] : main;
}

export function deviceRefusal(name: Words, on: "computer" | "phone", feature?: string): Refusal {
  const [zh, en] = deviceNotice(name, on, feature);
  return new Refusal("off", { zh, en });
}

export function explain(orbit: Orbit, found: Absence, name: Words, pressed: Pressed, feature?: string): {
  readonly kind: "off" | "elsewhere";
  readonly text: Words;
  readonly detail?: Words | undefined;
  readonly icon?: string | undefined;
  readonly out?: { readonly label: Words; onPress(from: From): unknown } | undefined;
} {
  if (found.is === "elsewhere") {
    if (unnamed(found)) return { kind: "off", text: words.gone };
    if (found.unmet === "device") {
      const on = found.on ?? "computer", detail = insteadOn(feature, on);
      return { kind: "elsewhere", icon: on === "computer" ? "monitor" : "smartphone", text: worksOn({ name, on }), ...detail && { detail } };
    }
    return { kind: "elsewhere", text: fill(words.elsewhere, { name }) };
  }
  const { of: { id, name: called, words: said }, change } = found, text = fill(words.off, { name: called ?? said ? pair((called ?? said)!) : name });
  return change ? { kind: "off", text, out: { label: words.on, onPress: from => orbit.me.call(switchModule, { module: id, on: true, for: "device" }, { press: pressed(from.event) }) } } : { kind: "off", text };
}

/** Lets a module start again, and with it what it stands on. */
export function retry(orbit: Orbit, module: string): void {
  for (const { id } of standing(knownTo(orbit), module)) if (orbit.part(id).failure) orbit.retry(id);
}
