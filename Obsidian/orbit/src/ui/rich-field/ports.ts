import type { App, Component } from "obsidian";
import { signal } from "@preact/signals";
import type { ActionButton, DraftKey, DraftRecord, EditorClockPort as FieldClock, EditorDraftPort, FieldShape } from "../../contracts/editor.ts";
import { Life, type Win } from "../life.ts";

export type { ActionButton, EditorClockPort as FieldClock, FieldFrame, FieldFrameIds, FieldFrameStatus } from "../../contracts/editor.ts";

export interface DraftStore extends Omit<EditorDraftPort, "get"> {
  get(key: DraftKey): Promise<DraftRecord | null | undefined>;
}

export type MergeThree = (base: string, mine: string, theirs: string) => string | null;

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
  shape: FieldShape,
  note: string,
  owner: Component,
) => void | Promise<void>;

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
