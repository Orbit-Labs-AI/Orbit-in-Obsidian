import { computed, untracked } from "@preact/signals";
import { createElement } from "preact";
import { pictureLimits, uiWords, type LastPicture, type LastPictures } from "../../contracts/ui.ts";
import { Refusal, type Given, type Orbit, type Screen, type Stay, type Type, type ViewData } from "../../kernel/index.ts";
import { h, state, type Child, type Live } from "../component.ts";
import type { Host } from "../host.ts";
import type { Life, Win } from "../life.ts";
import { mount, type Mounted } from "../mount.ts";
import { Page } from "../parts/page/page.ts";
import type { Line } from "../parts/menu/lines.ts";
import { EmptyState } from "../parts/empty-state/empty-state.ts";
import { FailedState } from "../parts/failed-state/failed-state.ts";
import { LoadingState } from "../parts/loading-state/loading-state.ts";
import { fill, pair, type Words } from "../words.ts";
import { absence, explain, retry, type Absence } from "./absence.ts";
import { captureMarkup, drawPictureMarkup, isAtTop, pictureMatches, watchStay, widthOf } from "./picture.ts";
import type { Pressed } from "./press.ts";
import { reasonOf } from "./refusal.ts";
import type { AnyWay } from "./ways.ts";

export interface Declared { readonly module: string; readonly what: Given & { readonly name: { readonly en: string; readonly zh: string }; readonly icon: string } }
export interface Kernel {
  readonly orbit: Live<Orbit | Words | null>;
  readonly sessionHost?: () => Host;
  /** What the modules that are on give now; null until the kernel has said it once. */
  readonly given: Live<ReadonlySet<string> | null>;
  readonly broken: Live<ReadonlySet<string>>;
  readonly turn: Live<unknown>;
  belongs(declared: Declared): boolean | undefined;
  front(module: string): AnyWay | undefined;
  go(way: AnyWay, event: unknown): Promise<void>;
  restart?(): void;
}
export interface SeatPicture {
  readonly of: string;
  readonly under: LastPicture["under"];
  readonly storage: LastPictures;
  readonly keepOnEnd?: () => boolean;
  readonly onLookChange?: (listen: () => void) => () => void;
}
export interface Seat {
  readonly places?: Live<readonly Line[]>;
  readonly inView?: boolean;
  readonly signal: AbortSignal;
  readonly input: unknown;
  readonly lost?: boolean;
  readonly density?: "page" | "inline";
  readonly picture?: SeatPicture;
  title(words: string): void;
  heading?(draw: (() => unknown) | null): void;
  onReady?(): void;
  close(): void;
  draw(code: (...all: any[]) => unknown, screen: Screen, stay: Stay): unknown;
}

/** What a tab shows of something that is not for this workspace, or of which that is not known yet. */
export const NEUTRAL = { title: "Orbit", icon: "orbit-mark" } as const;

const words = {
  nothing: ["这里现在没有可以显示的内容。", "There is nothing to show here right now."],
  lost: ["之前在这里打开的内容找不到了。", "What was open here can't be found."],
  close: ["关闭", "Close"],
  failed: ["“{name}”没有打开。", "{name} did not open."],
  again: ["再试一次", "Try again"],
} satisfies Record<string, Words>;

export type Taken = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

export function taken(type: Type<unknown> | undefined, given: unknown): Taken {
  if (!type) return { ok: true, value: undefined };
  for (const one of given === undefined || given === null ? [undefined, {}] : [given]) {
    const found = type.check(one);
    if (found.ok) return found;
  }
  return { ok: false };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

export function restored(type: Type<unknown> | undefined, state: unknown): { readonly kept: Readonly<Record<string, unknown>>; readonly input: unknown; readonly lost: boolean; readonly look: string | undefined } {
  const { look: key, ...kept } = isObject(state) ? state : {}, fields = type?.fields, look = typeof key === "string" ? key : undefined;
  const given = "input" in kept ? kept.input : fields ? Object.fromEntries(Object.entries(kept).filter(([name]) => Object.hasOwn(fields, name))) : kept;
  const found = taken(type, given);
  if (found.ok) return { kept: found.value === undefined ? {} : { input: found.value }, input: found.value, lost: false, look };
  const without = taken(type, undefined);
  return { kept, input: without.ok ? without.value : undefined, lost: !without.ok, look };
}

export const giftKey = (what: Pick<Given, "kind" | "id">) => `${what.kind}:${what.id}`;
const isWords = (value: unknown): value is Words => Array.isArray(value);

export function stage(host: Host, kernel: Kernel, pressed: Pressed, place: HTMLElement, { module, what }: Declared, seat: Seat): void {
  if (what.kind === "view" || what.kind === "dialog") {
    place.dataset.orbitSurfaceKind = what.kind;
    place.dataset.orbitSurfaceFeature = what.feature;
  }
  const life = host.life.child(), again = state(0), name = pair(what.name), density = seat.density ?? "page";
  const there = computed(() => kernel.given.value?.has(giftKey(what)) ?? null), broken = computed(() => kernel.broken.value.has(module));
  const missing = (orbit: Orbit) => absence(orbit, module, what.when);
  const why = computed(() => {
    const orbit = kernel.orbit.value, found = (kernel.turn.value, orbit && !isWords(orbit) ? missing(orbit) : undefined);
    return found && (found.is === "off" ? `${found.of.id}:${found.change}` : found.unmet);
  }), front = computed(() => kernel.front(module)), ours = computed(() => kernel.belongs({ module, what }));

  const optedIn = Boolean(seat.picture && (what.data as ViewData | undefined)?.picture === true);
  const stalled = state(false);
  let gen = 0;
  let writing: Promise<void> | null = null;
  let quietStop: (() => void) | null = null;
  let stalledStop: (() => void) | null = null;
  let liveReady = false;
  let drawing = false;
  let captured = false;
  let liveHost: HTMLElement | null = null;
  let cover: Mounted | null = null;
  let pictureCover: { readonly host: HTMLElement; readonly mounted: Mounted } | null = null;

  const stopQuiet = () => { quietStop?.(); quietStop = null; };
  const stopStalled = () => { stalledStop?.(); stalledStop = null; stalled.value = false; };
  const dropPictureCover = () => {
    if (!pictureCover) return;
    pictureCover.mounted.end();
    pictureCover.host.remove();
    pictureCover = null;
  };
  const clear = () => {
    dropPictureCover();
    cover?.end();
    cover = null;
    liveHost = null;
    liveReady = false;
    drawing = false;
    captured = false;
    place.replaceChildren();
  };
  const forgetNow = () => {
    gen += 1;
    captured = false;
    stopQuiet();
    if (!optedIn) return;
    void seat.picture!.storage.forget(seat.picture!.of).catch(() => {});
  };
  const retryLoad = () => {
    const now = kernel.orbit.peek();
    stalled.value = false;
    if (now && !isWords(now)) retry(now, module);
    else kernel.restart?.();
    again.value += 1;
    if (optedIn && !liveReady) {
      stopStalled();
      stalledStop = life.after(pictureLimits.stalledMs, () => {
        if (!liveReady && !life.ended) stalled.value = true;
      });
    }
  };
  const captureNow = () => {
    if (!optedIn || !liveReady || !liveHost || life.ended || seat.signal.aborted) return;
    if (ours.peek() !== true || there.peek() !== true) return;
    if (!isAtTop(place, liveHost)) return;
    const win = place.ownerDocument.defaultView as Win | null;
    if (!win) return;
    const width = widthOf(place, win);
    const markup = captureMarkup(liveHost, pictureLimits.letters);
    if (!markup) return;
    const { of, under, storage } = seat.picture!;
    const myGen = gen;
    captured = true;
    const pic: LastPicture = { of, at: host.clock.now(), under, width, markup };
    const p = Promise.resolve(storage.write(pic))
      .catch(() => {})
      .finally(() => {
        if (writing === p) writing = null;
        if (gen !== myGen) void storage.forget(of).catch(() => {});
      });
    writing = p;
  };
  const scheduleCapture = () => {
    stopQuiet();
    if (!optedIn || !liveReady || life.ended || seat.signal.aborted) return;
    quietStop = life.after(pictureLimits.quietMs, () => {
      quietStop = null;
      captureNow();
    });
  };
  const showPicture = (markup: string) => {
    const win = place.ownerDocument.defaultView as Win | null;
    if (!win || liveReady || drawing || life.ended || seat.signal.aborted) return;
    const copy = place.ownerDocument.createElement("div");
    copy.className = "orbit orbit-picture-copy";
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("inert", "");
    copy.inert = true;
    if (!drawPictureMarkup(win, markup, copy)) return;
    cover?.end();
    cover = null;
    dropPictureCover();
    const overlay = place.ownerDocument.createElement("div");
    overlay.className = "orbit orbit-picture";
    const barHost = place.ownerDocument.createElement("div");
    barHost.className = "orbit orbit-picture-bar";
    overlay.append(barHost, copy);
    place.replaceChildren(overlay);
    const mounted = mount(host, barHost, () => {
      if (stalled.value) {
        return h(FailedState, {
          density: "inline",
          cause: pair(uiWords.stalled),
          retry: { label: words.again, onPress: retryLoad },
        });
      }
      return [
        createElement("span", { class: "orbit", "data-unseen": "", role: "status", "aria-live": "polite" }, host.language.value === "zh" ? uiWords.pictured.zh : uiWords.pictured.en),
        h(LoadingState, { kind: "line", delay: 0, deadline: 0, label: pair(uiWords.pictured) }),
      ];
    });
    pictureCover = { host: overlay, mounted };
  };

  const say = (draw: () => Child) => { clear(); cover = mount(host, place, seat.inView ? () => h(Page, { title: ours.value ? name : [NEUTRAL.title, NEUTRAL.title] }, draw()) : draw, seat.places); };
  const loading = () => {
    if (pictureCover) return;
    say(() => h(LoadingState, {
      deadline: pictureLimits.stalledMs,
      kind: density === "page" ? "skeleton" : "inline",
      onRetry: retryLoad,
    }));
  };
  const off = (orbit: Orbit, found: Absence | undefined) => {
    if (!found) return loading();
    forgetNow();
    stopStalled();
    const { kind, text, detail, icon, out } = explain(orbit, found, name, pressed, what.feature);
    say(() => h(EmptyState, { kind, density, reason: text, ...detail && { detail }, ...icon && { icon }, ...out && { primary: out } }));
    seat.onReady?.();
  };
  const lost = (way: AnyWay | undefined) => {
    forgetNow();
    stopStalled();
    say(() => h(EmptyState, {
      density, reason: words.lost, exits: [{ label: words.close, onPress: () => seat.close() }],
      ...way && { primary: { label: pair(way.data.name ?? way.data.invokes.name), onPress: from => kernel.go(way, from.event) } },
    }));
    seat.onReady?.();
  };
  const failed = (orbit: Orbit, error: unknown) => {
    forgetNow();
    stopStalled();
    say(() => h(FailedState, {
      cause: fill(words.failed, { name }), density, live: "alert", details: { raw: reasonOf(error), module },
      retry: { label: words.again, onPress: () => { retry(orbit, module); again.value += 1; } },
    }));
    seat.onReady?.();
  };
  const open = async (orbit: Orbit, turn: Life) => {
    if (!pictureCover) loading();
    const alive = await orbit.part(module).start();
    if (turn.ended) return;
    const code = alive.handlers.gives?.[what.id];
    if (typeof code !== "function") throw new Refusal("failed", `${what.id} is declared, but nothing draws it`);
    const signal = AbortSignal.any([seat.signal, turn.signal, alive.signal]);
    turn.on(alive.signal as EventTarget, "abort", () => { forgetNow(); again.value += 1; });
    const rawStay = orbit.stay(orbit.me, signal);
    const onNews = () => {
      if (turn.ended) return;
      forgetNow();
      if (liveReady) scheduleCapture();
    };
    const stay = optedIn ? watchStay(rawStay, onNews) : rawStay;
    const hadPicture = Boolean(pictureCover);
    let target: HTMLElement;
    if (hadPicture) {
      target = place.ownerDocument.createElement("div");
      target.className = "orbit-picture-live";
      place.prepend(target);
      liveHost = target;
    } else {
      clear();
      target = place;
      liveHost = place;
    }
    drawing = true;
    gen += 1;
    const finishReveal = () => {
      if (turn.ended) return;
      stopStalled();
      drawing = false;
      liveReady = true;
      gen += 1;
      dropPictureCover();
      scheduleCapture();
      seat.onReady?.();
    };
    const activeHost = kernel.sessionHost ? kernel.sessionHost() : host;
    await seat.draw(code as (...all: any[]) => unknown, {
      el: target, signal, input: seat.input, host: activeHost, pressed, title: seat.title, close: seat.close,
      ...seat.places && { places: seat.places },
      ...seat.heading && { heading: seat.heading },
    }, stay);
    if (turn.ended) return;
    if (hadPicture) turn.frame(finishReveal);
    else finishReveal();
  };

  life.own(() => {
    stopQuiet();
    stopStalled();
    clear();
  });
  life.on(place.ownerDocument as EventTarget, "visibilitychange", () => {
    if (place.ownerDocument.hidden && optedIn && liveReady && !captured) {
      stopQuiet();
      captureNow();
    }
  });
  if (optedIn && seat.picture?.onLookChange) {
    life.own(seat.picture.onLookChange(() => {
      forgetNow();
      if (liveReady) scheduleCapture();
    }));
  }
  life.on(seat.signal as EventTarget, "abort", () => {
    gen += 1;
    stopQuiet();
    stopStalled();
    if (optedIn && !seat.picture!.keepOnEnd?.()) void seat.picture!.storage.forget(seat.picture!.of).catch(() => {});
    life.end();
  });
  if (seat.signal.aborted) {
    if (optedIn && !seat.picture!.keepOnEnd?.()) void seat.picture!.storage.forget(seat.picture!.of).catch(() => {});
    return life.end();
  }

  if (optedIn) {
    const readGen = gen;
    stalledStop = life.after(pictureLimits.stalledMs, () => {
      if (!liveReady && !life.ended) stalled.value = true;
    });
    void Promise.resolve(seat.picture!.storage.read(seat.picture!.of))
      .then(pic => {
        if (!pic || life.ended || seat.signal.aborted || liveReady || drawing || readGen !== gen) return;
        if (ours.peek() === false || there.peek() === false || isWords(kernel.orbit.peek())) return;
        const win = place.ownerDocument.defaultView as Win | null;
        if (!win) return;
        if (!pictureMatches(pic, { of: seat.picture!.of, under: seat.picture!.under, width: widthOf(place, win) })) return;
        showPicture(pic.markup);
      })
      .catch(() => {});
  }

  let seenTurn = false;
  life.effect(() => {
    kernel.turn.value;
    if (!seenTurn) { seenTurn = true; return; }
    untracked(() => {
      if (optedIn && liveReady) {
        forgetNow();
        scheduleCapture();
      }
    });
  });

  life.effect(() => {
    again.value;
    const orbit = kernel.orbit.value, here = there.value, mine = ours.value, turn = life.child(), back = here && seat.lost ? front.value : undefined;
    broken.value;
    if (here === false) why.value;
    untracked(() => {
      if (isWords(orbit)) { forgetNow(); stopStalled(); say(() => h(FailedState, { cause: orbit, density })); seat.onReady?.(); }
      else if (mine === false) { forgetNow(); stopStalled(); say(() => h(EmptyState, { density, icon: NEUTRAL.icon, reason: words.nothing })); seat.onReady?.(); }
      else if (!orbit || here === null || mine === undefined) loading();
      else if (!here) off(orbit, missing(orbit));
      else if (seat.lost) lost(back);
      else void open(orbit, turn).catch(error => {
        if (turn.ended) return;
        if (error instanceof Refusal && error.reason === "off") return off(orbit, missing(orbit));
        orbit.report(what.id, error);
        failed(orbit, error);
      });
    });
    return () => turn.end();
  });
}
