import { question, type Question } from "../../../contracts/search.ts";
import type { Screen } from "../../../kernel/index.ts";
import { h, PlainField, type Life, type State, type Words } from "../../../ui/index.ts";

export const title: Words = ["搜索", "Search"];

export function start(input: unknown, look: unknown): { ask: Question; top: number } {
  const { with: _, ...given } = (input ?? {}) as Record<string, unknown>;
  const kept = look as { ask?: unknown; top?: unknown } | null;
  const fresh = Object.keys(given).length > 0;
  const checked = question.check(fresh ? { words: "", ...given } : kept?.ask);
  const top = kept?.top;
  return {
    ask: checked.ok ? checked.value : { words: "" },
    top: !fresh && checked.ok && typeof top === "number" && Number.isFinite(top) && top > 0 ? top : 0,
  };
}

export const hasTerms = (ask: Question) => Boolean(ask.words.trim() || ask.kinds?.length || ask.changed || ask.path);

export const field = (words: State<string>) => h(PlainField, {
  label: title, value: words, kind: "words", place: "cell", first: true,
  placeholder: ["搜索笔记和条目", "Find notes and items"], icon: "search",
});

export function keys({ el }: Screen, life: Life, first: (beside: boolean) => void) {
  life.on(el, "keydown", event => {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    const input = el.querySelector(".orbit-page-title input") as HTMLInputElement | null;
    if (!input) return;
    if (event.target === input && event.key === "ArrowDown") {
      const row = el.querySelector<HTMLElement>(".orbit-list-line[tabindex='0'], .orbit-list-guard");
      if (!row) return;
      row.focus();
    } else if (event.target === input && event.key === "Enter") first(event.metaKey || event.ctrlKey);
    else if (event.key === "Escape" && (event.target as Element).closest(".orbit-list")) input.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
}
