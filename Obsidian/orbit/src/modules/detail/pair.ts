import type { Key } from "../../kernel/index.ts";
import type { Desk } from "./desk.ts";

export type Opening = Parameters<Desk["open"]>[0] & { readonly beside?: boolean | null };
type Answer = "dialog" | "side" | "offered";
/** One dialog, or what is held at the side, with the items one after the other in it. */
export interface Seat {
  readonly desk: Desk;
  /** Somebody can see it. */
  readonly open: boolean;
  /** A second dialog fits beside it. */
  readonly roomy: boolean;
  front(): void;
}

/** Where an item opens: at the side while somebody can see it, else in the dialog in use, or in a second one beside it. Never a third, and never the same item twice. */
export class Pair {
  readonly #make: (near: () => Seat | null) => Seat;
  readonly #seats: Seat[] = [];
  #used: Seat | null = null;
  side: Seat | null = null;

  constructor(make: (near: () => Seat | null) => Seat) { this.#make = make; }

  #seat(at: 0 | 1): Seat { return this.#seats[at] ??= this.#make(() => this.#seats.find((seat, n) => n !== at && seat.open) ?? null); }
  /** The dialog in which somebody worked last, as long as it is open. */
  get used(): Seat { return [this.#used, ...this.#seats].find(seat => seat?.open) ?? this.#seat(0); }
  use(desk: Desk): void { this.#used = this.#seats.find(seat => seat.desk === desk) ?? this.#used; }
  /** What stands open in the other dialog once this one no longer shows anything. */
  left(desk: Desk): Desk | null { return this.#seats.find(seat => seat.desk !== desk && seat.open)?.desk ?? null; }

  async open({ beside, ...input }: Opening, byAgent = false, from?: Desk): Promise<Answer> {
    const side = this.side?.open ? this.side : null, seats = [...side ? [side] : [], ...this.#seats.filter(seat => seat.open)], holding = [...this.side ? [this.side] : [], ...seats].find(({ desk }) => desk.holds(input.item));
    if (byAgent && seats[0]) return seats[0].desk.open(input, true);
    const own = seats.find(({ desk }) => desk === from) ?? (side && !this.#seats.some(seat => seat.open) ? side : this.used), seat = holding ?? (beside ? this.#beside(own) : own);
    const shown = await seat.desk.open(input, byAgent);
    if (seat !== own) seat.front();
    return shown === "dialog" && seat === this.side ? "side" : shown;
  }
  /** Beside what is held at the side stands the dialog. */
  #beside(own: Seat): Seat {
    if (own === this.side || !own.open) return this.used;
    const at = own === this.#seats[0] ? 1 : 0;
    return this.#seats[at]?.open || own.roomy ? this.#seat(at) : own;
  }
  holds(item: Key): boolean { return this.#seats.some(({ open, desk }) => open && desk.holds(item)); }
}
