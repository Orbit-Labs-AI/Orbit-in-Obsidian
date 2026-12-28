import type { Bench } from "./gallery/bench.ts";
import type { Screen } from "./kit/screen.ts";

declare const orbit: Bench;
export const CONTROLS = "button, input, select, textarea, a[href], [tabindex='0']";

/** What stands around a control while a pointer rests on it: what moved, what its words cover, whose words they are. */
export async function unfolds(screen: Screen, box: string, control: string, words: string): Promise<string[]> {
  const look = () => screen.run((box: string, CONTROLS: string) => [...document.querySelectorAll(`${box} ${CONTROLS.split(", ").join(`, ${box} `)}`)].map(element => { const at = element.getBoundingClientRect(); return [at.left, at.top, at.width, at.height].map(Math.round).join(); }), box, CONTROLS);
  await screen.move({ x: 1, y: 1 });
  await screen.rest(200);
  const before = await look(), at = await screen.at(`${box} ${control}`), found: string[] = [];
  await screen.run((CONTROLS: string) => {
    for (const other of document.querySelectorAll(CONTROLS)) { const its = other.getBoundingClientRect(), hit = document.elementFromPoint(its.left + its.width / 2, its.top + its.height / 2); other.toggleAttribute("data-reachable", hit !== null && other.contains(hit)); }
  }, CONTROLS);
  await screen.move(at);
  await screen.rest(250);
  const after = await look();
  before.forEach((place, index) => { if (place !== after[index]) found.push(`control ${index} moved from ${place} to ${after[index]}`); });
  found.push(...await screen.run((control: string, words: string, CONTROLS: string) => {
    const own = document.querySelector(control)!, shown = document.querySelector(words)!, at = shown.getBoundingClientRect(), wrong: string[] = [];
    if (at.width < 4 || getComputedStyle(shown).opacity !== "1") return ["the words are not shown"];
    for (const other of document.querySelectorAll(CONTROLS)) {
      if (own.contains(other) || other.contains(own) || !other.hasAttribute("data-reachable")) continue;
      const its = other.getBoundingClientRect();
      if (its.left < at.right - 1 && its.right > at.left + 1 && its.top < at.bottom - 1 && its.bottom > at.top + 1) wrong.push(`the words cover ${other.className || other.tagName}`);
    }
    const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    if (!own.contains(hit)) wrong.push(`a press on the words reaches ${hit?.className || hit?.tagName}`);
    return wrong;
  }, `${box} ${control}`, `${box} ${words}`, CONTROLS));
  return found;
}

/** Whether something stays open while an input method still holds the keys, and closes on the next Escape. */
export async function composes(screen: Screen, field: string, open: string): Promise<string[]> {
  const found: string[] = [], there = () => screen.run((open: string) => document.querySelector(open) !== null, open);
  await screen.run((field: string) => document.querySelector<HTMLElement>(field)!.focus(), field);
  await screen.compose("ni hao");
  await screen.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 229 });
  await screen.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", windowsVirtualKeyCode: 27 });
  await screen.rest(50);
  if (!await there()) return ["the Escape of the input method has closed it"];
  await screen.compose("");
  await screen.key("Escape");
  await screen.rest(400);
  if (await there()) found.push("a plain Escape does not close it");
  return found;
}

/** Whether anything still moves for people who asked for no movement. */
export async function moves(screen: Screen, act: () => Promise<unknown>): Promise<string[]> {
  await screen.media({ "prefers-reduced-motion": "reduce" });
  await act();
  const found = await screen.run(() => document.getAnimations().map(animation => { const target = (animation.effect as KeyframeEffect).target; return `${target?.className || target?.tagName} moves`; }));
  await screen.media({});
  return found;
}

/** What was put into the window of the program by something that stands in another one. */
export async function strays(screen: Screen, act: () => Promise<unknown>): Promise<string[]> {
  await screen.run(() => {
    const seen: string[] = [], watch = new MutationObserver(list => { for (const change of list) for (const node of change.addedNodes) seen.push(`added ${(node as Element).className || node.nodeName}`); });
    watch.observe(document.body, { childList: true, subtree: true });
    Object.assign(window, { strays: { seen, watch } });
  });
  await act();
  return screen.run(() => { const { seen, watch } = (window as unknown as { strays: { seen: string[]; watch: MutationObserver } }).strays; watch.disconnect(); return seen; });
}

/** What the engine still holds after something was opened and closed many times. The first rounds only fill caches. */
export async function remains(screen: Screen, once: () => Promise<unknown>, times = 50): Promise<string[]> {
  const count = async () => ({ ...await screen.held(), sizes: await screen.alive("ResizeObserver"), sights: await screen.alive("IntersectionObserver"), timers: await screen.run(() => orbit.waiting.size) });
  for (let round = 0; round < 4; round += 1) await once();
  const before = await count();
  for (let round = 0; round < times; round += 1) await once();
  const after = await count();
  return (Object.keys(before) as (keyof typeof before)[]).filter(kind => after[kind] > before[kind]).map(kind => `${after[kind] - before[kind]} more ${kind}`);
}
