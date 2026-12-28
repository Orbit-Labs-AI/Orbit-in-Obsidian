import { signal } from "@preact/signals";
import type { End, Win } from "../../../src/ui/life.ts";
import type { Host } from "../../../src/ui/host.ts";
import type { Language } from "../../../src/ui/words.ts";

const shapes: Record<string, string> = {
  x: "M6 6l12 12M18 6L6 18", check: "M5 12.5l4.5 4.5L19 7.5", "chevron-right": "M9 6l6 6-6 6", move: "M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3",
  link: "M10 14l4-4M8 11l-2.500 2.500a3.500 3.500 0 0 0 5 5L13 16M16 13l2.500-2.500a3.500 3.500 0 0 0-5-5L11 8", archive: "M4 5h16v4H4zM6 9v10h12V9M10 13h4", pencil: "M4 20l1-4L16 5l3 3L8 19z",
  "message-square": "M4 5h16v11H9l-5 4z", "undo-2": "M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-3", "trash-2": "M5 7h14M10 7V4.500h4V7M7 7l1 12.500h8L17 7",
};

/** A host whose memory, errors and running timers the proofs can read. */
export type Watched = {
  readonly host: Host;
  readonly kept: { has(key: string): boolean; clear(): void };
  readonly errors: string[];
  readonly waiting: { readonly size: number };
  speak(next: Language): void;
  /** Where the proofs stand in a window. */
  stage(view: Document): HTMLElement;
};

/** The program around the gallery when Obsidian is not there. */
export function pageHost(language: Language = "zh"): Watched {
  const kept = new Map<string, string>(), errors: string[] = [], waiting = new Set<number>(), tongue = signal(language);
  const host: Host = {
    language: tongue,
    clock: { now: () => Date.now(), after(ms, run) { const id = window.setTimeout(() => { waiting.delete(id); run(); }, ms); waiting.add(id); return () => { window.clearTimeout(id); waiting.delete(id); }; } },
    keep: { read: key => { const text = kept.get(key); return text === undefined ? null : JSON.parse(text) as unknown; }, write(key, value) { if (value === null) kept.delete(key); else kept.set(key, JSON.stringify(value)); return true; } },
    icon(name) {
      const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      picture.setAttribute("viewBox", "0 0 24 24");
      line.setAttribute("d", shapes[name] ?? "M5 5h14v14H5z");
      picture.append(line);
      return picture;
    },
    keys(win: Win, _alone, take): End {
      const listener = (event: KeyboardEvent) => { if (take(event)) { event.preventDefault(); event.stopPropagation(); } };
      win.addEventListener("keydown", listener, true);
      return () => win.removeEventListener("keydown", listener, true);
    },
    above: target => target.closest(".above-ours") !== null,
    report: error => { errors.push(error instanceof Error ? error.message : String(error)); },
  };
  return { host, kept, errors, waiting, speak: (next: Language) => { tongue.value = next; }, stage: view => view.body };
}
