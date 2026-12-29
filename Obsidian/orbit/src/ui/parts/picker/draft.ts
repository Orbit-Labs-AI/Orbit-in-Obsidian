import { Refusal } from "../../../kernel/index.ts";
import { uiWords, type Changes } from "../../../contracts/ui.ts";
import { state } from "../../component.ts";
import { fill, pair, type Words } from "../../words.ts";

interface DraftSpec {
  readonly selected: readonly string[];
  readonly multiple: boolean;
  readonly missing?: ReadonlySet<string>;
  readonly nobody?: string;
  readonly most?: number | undefined;
  readonly required?: boolean;
  readonly apply: (change: Changes<string>, event: Event) => unknown;
}

const failed: Words = ["未能保存选择，请重试。", "Could not save the selection. Try again."];

export class PickerDraft {
  readonly #spec: DraftSpec;
  readonly #before: ReadonlySet<string>;
  readonly ids = state<ReadonlySet<string>>(new Set());
  readonly busy = state(false);
  readonly error = state<Words | null>(null);

  constructor(spec: DraftSpec) {
    this.#spec = spec;
    this.#before = this.ids.value = new Set(spec.selected);
  }

  chosen(id: string): boolean {
    return id === this.#spec.nobody ? this.ids.value.size === 0 : this.ids.value.has(id);
  }

  limit(id: string): Words | undefined {
    const { multiple, most, nobody } = this.#spec;
    if (!multiple || most === undefined || id === nobody || this.chosen(id) || this.ids.value.size < most) return undefined;
    return fill(pair(uiWords.full), { most });
  }

  pick(id: string): void {
    if (this.busy.peek() || this.limit(id)) return;
    const { multiple, nobody, missing } = this.#spec;
    const next = new Set(multiple ? this.ids.peek() : []);
    if (id === nobody) {
      for (const one of next) if (!missing?.has(one)) next.delete(one);
    } else if (!next.delete(id)) next.add(id);
    this.ids.value = next;
    this.error.value = null;
  }

  async finish(event: Event): Promise<boolean> {
    if (this.busy.peek()) return false;
    const ids = this.ids.peek(), { apply, required } = this.#spec;
    const add = [...ids].filter(id => !this.#before.has(id)), remove = [...this.#before].filter(id => !ids.has(id));
    if (!add.length && !remove.length) return true;
    if (required && !ids.size) {
      this.error.value = ["至少选择一项。", "Choose at least one."];
      return false;
    }
    this.busy.value = true;
    try {
      const result = await apply({ add, remove }, event);
      if (result instanceof Refusal) throw result;
      if (result !== false) return true;
      this.error.value = failed;
    } catch (error) {
      this.error.value = error instanceof Refusal ? pair(error.says) : failed;
      if (!(error instanceof Refusal)) throw error;
    } finally {
      this.busy.value = false;
    }
    return false;
  }
}
