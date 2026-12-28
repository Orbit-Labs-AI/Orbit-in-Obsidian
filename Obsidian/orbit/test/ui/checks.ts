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

export type Approach = { readonly name: string; readonly moved: readonly string[]; readonly covered: readonly string[]; readonly under: readonly string[]; readonly words: string; readonly on: "the control" | "a slip" | "nothing" };

/** Where the words of a control can be read now, and over which others a slip with them lies. */
const read = (screen: Screen, box: string, index: number) => screen.run((box: string, index: number, CONTROLS: string) => {
  const all = [...document.querySelectorAll<HTMLElement>(box + " :is(" + CONTROLS + ")")].filter(element => getComputedStyle(element).visibility === "visible"), control = all[index]!, words = control.querySelector<HTMLElement>("span:not(.orbit-icon)");
  const at = words?.getBoundingClientRect(), hit = at && document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2), slip = document.querySelector(".orbit-layer[data-kind=hint]:not([data-leaving])");
  if (words && at && at.width > 4 && hit && control.contains(hit)) return { words: words.textContent!, on: "the control" as const, under: [] };
  if (!slip) return { words: "", on: "nothing" as const, under: [] };
  const its = slip.getBoundingClientRect(), under = all.filter(other => { const { left, right, top, bottom } = (other.querySelector(".orbit-icon") ?? other).getBoundingClientRect(); return other !== control && left < its.right - 1 && right > its.left + 1 && top < its.bottom - 1 && bottom > its.top + 1; });
  return { words: slip.textContent!, on: "a slip" as const, under: under.map(other => other.textContent!) };
}, box, index, CONTROLS);

/** The keyboard goes through all controls of a group. For each: its own words, those that can be read, and what they lie over. */
export async function focuses(screen: Screen, box: string): Promise<readonly Omit<Approach, "moved" | "covered">[]> {
  await screen.move({ x: 1, y: 1 });
  await screen.key("Tab");
  const names = await screen.run((box: string) => [...document.querySelectorAll<HTMLElement>(box + " button")].filter(button => getComputedStyle(button).visibility === "visible").map(button => button.textContent!), box), found: Omit<Approach, "moved" | "covered">[] = [];
  for (const [index, name] of names.entries()) {
    await screen.run((box: string, index: number) => { [...document.querySelectorAll<HTMLElement>(box + " button")].filter(button => getComputedStyle(button).visibility === "visible")[index]!.focus(); }, box, index);
    await screen.rest(240);
    found.push({ name, ...await read(screen, box, index) });
  }
  return found;
}

/** A pointer goes from one control of a group straight to the next. For each: who moved, whom it can no longer press, and where its words can be read. */
export async function approaches(screen: Screen, box: string): Promise<readonly Approach[]> {
  const look = () => screen.run((box: string, CONTROLS: string) => [...document.querySelectorAll<HTMLElement>(box + " :is(" + CONTROLS + ")")].filter(element => getComputedStyle(element).visibility === "visible").map(element => {
    const middle = (of: Element) => { const { left, top, width, height } = of.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; };
    const at = element.getBoundingClientRect(), spots = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.15], [0.5, 0.85]].map(([x, y]) => document.elementFromPoint(at.left + at.width * x!, at.top + at.height * y!));
    return { name: element.textContent!, place: [at.left, at.top, at.width, at.height].map(Math.round).join(), reach: spots.filter(spot => spot && element.contains(spot)).length, ...middle(element.querySelector(".orbit-icon") ?? element) };
  }), box, CONTROLS);
  await screen.move({ x: 1, y: 1 });
  await screen.rest(260);
  const before = await look(), found: Approach[] = [];
  for (const [index, own] of before.entries()) {
    await screen.move(own);
    await screen.rest(240);
    const after = await look(), moved: string[] = [], covered: string[] = [];
    before.forEach((one, at) => {
      if (one.place !== after[at]?.place) moved.push(`${one.name}: ${one.place} to ${after[at]?.place}`);
      if (at !== index && after[at] && after[at].reach < one.reach) covered.push(one.name);
    });
    let shown = await read(screen, box, index);
    if (shown.on === "nothing") { await screen.rest(300); shown = await read(screen, box, index); }
    found.push({ name: own.name, moved, covered, ...shown });
  }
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
