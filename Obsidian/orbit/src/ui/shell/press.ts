import type { Gesture } from "../../kernel/index.ts";

export type Pressed = (event: unknown) => Gesture | undefined;

const sample = new Event("press");
/** A browser keeps it on the event itself, Node on its class. */
const trusted = (Object.getOwnPropertyDescriptor(sample, "isTrusted") ?? Object.getOwnPropertyDescriptor(Event.prototype, "isTrusted"))!.get!;
function byPerson(event: unknown): event is Event {
  try { return trusted.call(event) === true; } catch { return false; }
}

/** One press of a person is one gesture, however often it is asked for. The browser says whether it was one, not a field that anybody can write. */
export function presses(press: () => Gesture | undefined): Pressed {
  const known = new WeakMap<Event, Gesture>();
  return event => {
    if (!byPerson(event)) return undefined;
    const gesture = known.get(event) ?? press();
    if (gesture) known.set(event, gesture);
    return gesture;
  };
}
