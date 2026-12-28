import type { Draft, DraftKey } from "./types.ts";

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
