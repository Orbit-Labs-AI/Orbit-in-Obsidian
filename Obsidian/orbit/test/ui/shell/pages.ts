import { dialogs, views, type Contract, type Json, type Orbit, type Point } from "../../../src/kernel/index.ts";
import { state } from "../../../src/ui/component.ts";
import type { Host } from "../../../src/ui/host.ts";
import { giftKey, stage, type Declared, type Kernel, type Seat } from "../../../src/ui/shell/stage.ts";

/** Opens the pages and dialogs of a running kernel on the stage of the shell, without Obsidian around them. */
export class Pages {
  readonly #orbit: Orbit;
  readonly #host: Host;
  readonly #kernel: Kernel;
  readonly #closing = new AbortController();

  constructor(orbit: Orbit, host: Host) {
    const given = state<ReadonlySet<string> | null>(null), turn = state(0), stay = orbit.stay(orbit.me, this.#closing.signal), all = new Map<Point, readonly string[]>();
    for (const point of [views, dialogs] as Point[]) stay.items(point, items => {
      all.set(point, items.map(({ id }) => giftKey({ kind: point.gives!, id })));
      if (all.size === 2) given.value = new Set([...all.values()].flat());
    });
    stay.rights(() => { turn.value += 1; });
    this.#orbit = orbit;
    this.#host = host;
    this.#kernel = { orbit: state(orbit), given, broken: state(new Set<string>()), turn, belongs: () => true, front: () => undefined, go: async () => {} };
  }

  /** Gives back what closes the page again. */
  open(place: HTMLElement, { id: module }: Contract, what: Declared["what"], seat: Partial<Pick<Seat, "input" | "close" | "heading">> & { readonly look?: unknown; readonly keep?: (look: Json) => void } = {}): () => void {
    const { look, keep, ...rest } = seat, tab = new AbortController();
    stage(this.#host, this.#kernel, () => this.#orbit.press(), place, { module, what }, {
      input: undefined, title() {}, close: () => tab.abort(), ...rest, signal: AbortSignal.any([tab.signal, this.#closing.signal]), draw: (code, screen, stay) => code({ ...screen, look, keep }, stay),
    });
    return () => { tab.abort(); };
  }
  end(): void { this.#closing.abort(); }
}
