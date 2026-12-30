import { getIdentity, join, update } from "../../../contracts/identity.ts";
import type { Gesture, Stay } from "../../../kernel/index.ts";
import { h, PlainField, popover, state, type From, type Words } from "../../../ui/index.ts";
import type { Doing } from "./commenting.ts";

export interface Asking extends Doing {
  /** Where the step stands: what it asks opens there. */
  readonly from: Omit<From, "event">;
  /** The press or the key itself, for what only a person may do. */
  readonly pressed: (event: Event | undefined) => { readonly press: Gesture | undefined };
}

const label: Words = ["你的名字", "Your name"];

export async function commitName(stay: Stay, name: string, options: { readonly press: Gesture | undefined }): Promise<void> {
  const next = name.trim();
  if (!next) return;
  if (stay.workspace.kind === "team") await stay.call(join, { name: next }, options);
  else await stay.call(update, { called: next }, options);
}

export async function sayName({ stay, from, pressed }: Asking): Promise<unknown> {
  const { out: { called } } = await stay.call(getIdentity, {}), value = state(called);
  return popover({
    title: label, head: "heard",
    draw: close => h(PlainField, {
      label, value, kind: "words", place: "slip", first: true,
      onCommit: (name, event) => commitName(stay, name, pressed(event)),
      onDone: () => close(),
    }),
  })(from);
}
