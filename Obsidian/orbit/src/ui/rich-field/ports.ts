import type { App, Component } from "obsidian";
import type { Draft, DraftKey, Shape } from "./types.ts";

export interface DraftStore {
  get(key: DraftKey): Promise<Draft | null | undefined>;
  put(draft: Draft): Promise<void>;
  delete(key: DraftKey): Promise<void>;
  list(): Promise<readonly Draft[]>;
}

export type MergeThree = (base: string, mine: string, theirs: string) => string | null;

export interface ActionButton {
  readonly label: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly icon?: string;
  readonly ariaLabel?: string;
  readonly onClick: () => void;
}

export interface BannerHost {
  show(
    parent: HTMLElement,
    options: {
      readonly tone: "info" | "warn" | "error";
      readonly message: string;
      readonly actions?: readonly ActionButton[];
    },
  ): HTMLElement;
}

export interface ButtonHost {
  create(parent: HTMLElement, action: ActionButton): HTMLButtonElement;
}

export type RenderPreview = (
  app: App,
  parent: HTMLElement,
  text: string,
  shape: Shape,
  note: string,
  owner: Component,
) => void | Promise<void>;

export interface FieldClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const defaultFieldClock: FieldClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: handle => {
    globalThis.clearTimeout(handle as number);
  },
};
