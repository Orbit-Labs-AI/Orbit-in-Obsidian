import type { Operation } from "./declare.ts";
import type { Act, By, Change } from "./store/act.ts";
import type { Archive, Look } from "./store/record.ts";
import type { Of, Words } from "./store/schema.ts";
import type { Tx } from "./store/tx.ts";

export interface Plan { readonly private?: true; readonly says: Words; readonly records: readonly Change[]; readonly destroys: boolean; readonly reaches: boolean; readonly exact: boolean; readonly changes: readonly { what: string; after: string }[]; readonly seal: string }
export type May = { readonly yes: true; readonly notice?: Words } | { readonly yes: false; readonly code: string; readonly says: Words; readonly decides?: string; readonly module?: string };

export interface Eye extends Look, Archive {
  importProgress?(count: unknown): void;
  readonly signal: AbortSignal;
  readonly by: By;
  /** What the gate would say to this caller now, the limits of its run included. It takes no input, so the answer tells nothing about a record. */
  may(operation: Operation): May;
}

// A registry holds different operations. The gate checks each input and output against the selected declaration.
export interface Doing<I = Of<Operation["input"]>, O = Of<Operation["output"]>, P = unknown, S = unknown> {
  checkUndo?(act: Act, eye: Eye): Promise<void>;
  direct?(input: I): boolean;
  prepare?(input: I): { operation: Operation; input: unknown } | undefined;
  look?(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>;
  do(tx: Tx, input: I, seen: S): O;
}
export type Looking<I, O, P> = Doing<I, O, P> & Required<Pick<Doing<I, O, P>, "look">>;
export const looking = <I, O = void, P = never, S = unknown>(doing: { look(input: I, eye: Eye): Promise<S> | AsyncGenerator<P, S, void>; do(tx: Tx, input: I, seen: S): O }): Looking<I, O, P> => doing;
