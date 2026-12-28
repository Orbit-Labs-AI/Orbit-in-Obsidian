import { signal } from "@preact/signals";
import type { App } from "obsidian";
import type { Host } from "../../../src/ui/host.ts";
import { obsidianHost } from "../../../src/ui/obsidian.ts";
import type { Language } from "../../../src/ui/words.ts";
import { bench } from "./bench.ts";

declare global { interface Window { orbitProof: { readonly app: App; readonly obsidian: typeof import("obsidian") } } }

/** The same bench as on the page, but on the real program: its icons, its memory, its keys, its windows. */
export function start() {
  const { app } = window.orbitProof, language = signal<Language>("zh"), errors: string[] = [], waiting = new Set<number>(), used = new Set<string>();
  const around = {
    language, report: (error: unknown) => { errors.push(error instanceof Error ? error.message : String(error)); },
    clock: { now: () => Date.now(), after(ms: number, run: () => void) { const id = window.setTimeout(() => { waiting.delete(id); run(); }, ms); waiting.add(id); return () => { window.clearTimeout(id); waiting.delete(id); }; } },
  };
  const hostUntil = (leaving: AbortSignal) => obsidianHost(app, { ...around, leaving }), host = hostUntil(new AbortController().signal);
  const keep = { read: host.keep.read, write(key: string, value: unknown) { used.add(key); return host.keep.write(key, value); } };
  const own: Host = { ...host, keep, get home() { return { ...host.home, host: own }; } };
  Object.assign(window, { hostUntil, orbit: bench({
    host: own, errors, waiting, speak: next => { language.value = next; },
    stage(view) {
      let stage = view.querySelector<HTMLElement>(".orbit-proof-stage");
      if (!stage) {
        stage = view.createElement("div");
        stage.className = "orbit-proof-stage";
        stage.style.cssText = "position:fixed;inset:60px 0 0;z-index:40;overflow:auto;background:var(--background-primary)";
        view.body.append(stage);
      }
      return stage;
    },
    kept: { has: key => keep.read(key) !== null, clear() { for (const key of used) host.keep.write(key, null); used.clear(); } },
  }) });
}
