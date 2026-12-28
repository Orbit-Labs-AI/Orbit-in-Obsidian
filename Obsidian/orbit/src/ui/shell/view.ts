import { ItemView, type App, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { Type, ViewData } from "../../kernel/index.ts";
import { inLanguage, type Language } from "../words.ts";
import type { Declared, Seat } from "./stage.ts";

export type Taken = { readonly ok: true; readonly value: unknown } | { readonly ok: false };
export type Stage = (place: HTMLElement, declared: Declared, seat: Seat) => void;

/** Input that was given or kept, if the surface still takes it. One that takes everything as optional opens without any. */
export function taken(type: Type<unknown> | undefined, given: unknown): Taken {
  if (!type) return { ok: true, value: undefined };
  for (const one of given === undefined || given === null ? [undefined, {}] : [given]) {
    const found = type.check(one);
    if (found.ok) return found;
  }
  return { ok: false };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const dataOf = ({ what }: Declared) => what.data as ViewData;
export const typeOf = (declared: Declared) => `orbit-${declared.what.id}`;

/** The views of one declaration, for the leaves of Obsidian. Their layout keeps only the name of the view and its input. Obsidian asks for the name before the view is complete. */
export function viewOf(declared: Declared, language: () => Language, stage: Stage) {
  const { icon, name } = declared.what, data = dataOf(declared);
  return class extends ItemView {
    override icon = icon;
    override navigation = data.place === "main";
    /** The head of the view, which the types of Obsidian leave out. */
    declare readonly titleEl?: HTMLElement;
    title: string | undefined;
    #shown: AbortController | null = null;
    #input: unknown;

    getViewType() { return typeOf(declared); }
    getDisplayText() { return this.title ?? inLanguage([name.zh, name.en], language()); }
    override getState() { return { ...super.getState(), ...this.#input === undefined ? {} : { input: this.#input } }; }

    override async setState(state: unknown, result: ViewStateResult) {
      await super.setState(state, result);
      const kept = typeof state === "object" && state !== null ? state as { readonly input?: unknown } : {};
      const found = ["input" in kept ? kept.input : kept, undefined].map(one => taken(data.input, one)).find(({ ok }) => ok), input = found?.ok ? found.value : undefined;
      if (!this.#shown || !same(this.#input, input)) this.#show(input);
    }

    protected override async onOpen() {
      const start = taken(data.input, undefined);
      if (!this.#shown && start.ok) this.#show(start.value);
    }
    protected override async onClose() { this.#shown?.abort(); }

    #show(input: unknown) {
      this.#shown?.abort();
      this.#shown = new AbortController();
      this.#input = input;
      this.title = undefined;
      stage(this.contentEl, declared, {
        signal: this.#shown.signal, input,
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
