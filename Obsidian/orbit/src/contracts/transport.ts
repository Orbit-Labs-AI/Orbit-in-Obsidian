import type { AnyOperation, Moment, Name } from "../kernel/index.ts";

export interface Piece {
  readonly path: string;
  readonly bytes: number;
  readonly sum: string;
}

export type Arrived = "yes" | "not-yet" | "never";

export type LeftOut = "type-off" | "too-large" | "hidden" | "excluded" | "private" | "full" | "name";

export interface CarrierState {
  readonly phase: "not-set-up" | "settled" | "working" | "offline" | "paused" | "stopped" | "failed";
  readonly waiting: number;
  readonly since: Moment | null;
  readonly says: Name | null;
  readonly way?: AnyOperation;
}

export interface Carrier {
  readonly kind: "git" | "obsidian-sync" | "folder" | "none";
  readonly most: number;
  start(port: CarrierPort, signal: AbortSignal): Promise<void>;
  carries(path: string, bytes: number): { readonly yes: true } | { readonly yes: false; readonly why: LeftOut; readonly says: Name; readonly way?: AnyOperation };
  arrived(piece: Piece): Arrived;
  nudge(): void;
  hold(why: Name, signal: AbortSignal): Promise<void>;
  readonly state: CarrierState;
}

export interface CarrierPort {
  brought(files: readonly { readonly path: string; readonly gone?: true; readonly author?: string }[], whole: boolean): void;
  clashed(path: string, base: Uint8Array | null, ours: Uint8Array, theirs: Uint8Array): void;
  proven(): void;
  state(now: CarrierState): void;
}

export interface Version {
  readonly id: string;
  readonly at: Moment;
  readonly author: string;
  readonly bytes: number;
}

export interface Recorder {
  record(signal: AbortSignal): Promise<"recorded" | "nothing-new" | "behind">;
  versions(path: string, signal: AbortSignal): AsyncIterable<Version>;
  read(path: string, version: string, signal: AbortSignal): Promise<Uint8Array>;
}
