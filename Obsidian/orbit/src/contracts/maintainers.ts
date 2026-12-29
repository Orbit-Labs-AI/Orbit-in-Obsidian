import { point, type Stamp } from "../kernel/index.ts";

/** Who looks after a team. Module `guard` keeps the one list and gives this; everybody else asks and keeps none. */
export interface Maintainers {
  /** Null: not known yet, or it can't be proven on this device. That never counts as yes. Alone it is the person of this device. */
  maintains(person: string): boolean | null;
  /** The same for the moment at which this was written, so that a rule still holds after its writer has left. */
  maintained(wrote: Stamp): boolean | null;
  /** Whom to ask where nobody else is in charge. */
  people(): readonly string[];
  administrator(): string | null;
  watch(changed: () => void): () => void;
}
export const maintainers = point<Record<string, never>, Maintainers>({
  id: "guard.maintainers", feature: "guard.maintainer-chain", eager: true, name: { zh: "团队的维护者", en: "Maintainers of the team" },
});
