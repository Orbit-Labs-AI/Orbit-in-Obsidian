import type { App, Component } from "obsidian";
import { signal } from "@preact/signals";
import type { Clock } from "../draft.ts";
import { Life, type Win } from "../life.ts";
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

export type FieldClock = Clock;

export interface FieldFrameIds {
  readonly control: string;
  readonly label: string;
  readonly note: string;
  readonly locked: string;
  readonly problem: string;
}

export interface FieldFrameStatus {
  readonly tone: "info" | "warn" | "error";
  readonly message: string;
  readonly actions?: readonly ActionButton[];
  readonly theirs?: string;
}

export interface FieldFrame {
  readonly ids?: Partial<FieldFrameIds>;
  readonly barParent?: HTMLElement;
  onStatus?(status: FieldFrameStatus | null): boolean | void;
}

export function frameClock(win: Win | null): FieldClock {
  return {
    now: () => Date.now(),
    after(ms, run) {
      if (!win) {
        let cancelled = false;
        void Promise.resolve().then(() => {
          if (!cancelled) run();
        });
        return () => {
          cancelled = true;
        };
      }
      const deadline = Date.now() + Math.max(0, ms);
      let cancelled = false;
      const life = new Life({
        win: signal(win),
        clock: { now: () => Date.now(), after: () => () => {} },
        report: () => {},
      });
      const tick = (): void => {
        if (cancelled) return;
        if (Date.now() >= deadline) {
          life.end();
          run();
        } else {
          life.frame(tick);
        }
      };
      life.frame(tick);
      return () => {
        cancelled = true;
        life.end();
      };
    },
  };
}

export function fieldLife(node: Node | null | undefined, clock?: FieldClock, report: (error: unknown) => void = () => {}): Life {
  const win = (node?.ownerDocument?.defaultView ?? null) as Win | null;
  return new Life({
    win: signal(win as Win),
    clock: clock ?? frameClock(win),
    report,
  });
}
