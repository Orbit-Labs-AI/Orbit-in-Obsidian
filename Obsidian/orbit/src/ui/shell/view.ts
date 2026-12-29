import { ItemView, type App, type View, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ViewData } from "../../kernel/index.ts";
import { inLanguage, type Language } from "../words.ts";
import { NEUTRAL, restored, taken, type Declared, type Seat } from "./stage.ts";

export type Stage = (place: HTMLElement, declared: Declared, seat: Seat) => void;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const dataOf = ({ what }: Declared) => what.data as ViewData;
export const typeOf = (declared: Declared) => `orbit-${declared.what.id}`;

/** The views of one declaration, for the leaves of Obsidian. Their layout keeps only the name of the view and its input. Obsidian asks for the name before the view is complete. */
export function viewOf(declared: Declared, language: () => Language, belongs: () => boolean | undefined, stage: Stage, registeredAs = typeOf(declared)) {
  const { icon, name } = declared.what, data = dataOf(declared);
  return class extends ItemView {
    override navigation = data.place === "main";
    /** The head of the view, which the types of Obsidian leave out. */
    declare readonly titleEl?: HTMLElement;
    title: string | undefined;
    #shown: AbortController | null = null;
    #input: unknown;
    #lost = false;
    #kept: Readonly<Record<string, unknown>> = {};

    getViewType() { return data.keepLayout ? registeredAs : typeOf(declared); }
    getDisplayText() { return belongs() ? this.title ?? inLanguage([name.zh, name.en], language()) : NEUTRAL.title; }
    override getIcon() { return belongs() ? icon : NEUTRAL.icon; }
    override getState() { return { ...super.getState(), ...this.#kept }; }

    override async setState(state: unknown, result: ViewStateResult) {
      await super.setState(state, result);
      const { kept, input, lost } = restored(data.input, state);
      this.#kept = data.keepLayout && state && typeof state === "object" && !Array.isArray(state)
        ? state as Record<string, unknown> : kept;
      if (!this.#shown || this.#lost !== lost || !same(this.#input, input)) this.#show(input, lost);
    }

    protected override async onOpen() {
      const start = taken(data.input, undefined);
      if (!this.#shown && start.ok) this.#show(start.value, false);
    }
    protected override async onClose() { this.#shown?.abort(); }

    #show(input: unknown, lost: boolean) {
      this.#shown?.abort();
      this.#shown = new AbortController();
      this.#input = input;
      this.#lost = lost;
      this.title = undefined;
      stage(this.contentEl, declared, {
        signal: this.#shown.signal, input, lost,
        title: words => {
          this.title = words;
          this.titleEl?.setText(words);
          (this.leaf as WorkspaceLeaf & { updateHeader?(): void }).updateHeader?.();
        },
        close: () => this.leaf.detach(),
        draw: (code, screen, stay) => code(screen, stay),
      });
    }
  };
}

const saved = new WeakMap<View, { readonly title: string; readonly icon: string }>();
/** Gives the tabs of these types the name and the sign that they may show now. One that nobody has looked at yet is not a view of ours: Obsidian shows it with those of the last time. */
export function rename({ workspace }: App, types: readonly string[], { what: { icon, name } }: Declared, language: Language, belongs: boolean) {
  for (const leaf of types.flatMap(type => workspace.getLeavesOfType(type)) as (WorkspaceLeaf & { updateHeader?(): void })[]) {
    const view = leaf.view as View & { title: string; titleEl?: HTMLElement };
    if (leaf.isDeferred) {
      if ((view.title !== NEUTRAL.title) === belongs) continue;
      if (!belongs) saved.set(view, { title: view.title, icon: view.icon });
      Object.assign(view, belongs ? saved.get(view) ?? { title: inLanguage([name.zh, name.en], language), icon } : NEUTRAL);
    } else {
      if (view.titleEl?.textContent === view.getDisplayText()) continue;
      view.titleEl?.setText(view.getDisplayText());
    }
    leaf.updateHeader?.();
  }
}

/** One leaf for one input: what is open already comes forward, else a view beside the notes takes its place there and one for the middle a tab. */
export async function reveal({ workspace }: App, declared: Declared, input: unknown): Promise<void> {
  const type = typeOf(declared), side = dataOf(declared).place === "side", open = workspace.getLeavesOfType(type);
  const known = open.find(leaf => same(leaf.getViewState().state?.input, input));
  const empty = workspace.getMostRecentLeaf()?.view.getViewType() === "empty";
  const leaf = known ?? (side ? open[0] ?? workspace.getRightLeaf(false) : workspace.getLeaf(empty ? false : "tab"));
  if (!leaf) return;
  if (!known) await leaf.setViewState({ type, active: true, state: input === undefined ? {} : { input } });
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
}
