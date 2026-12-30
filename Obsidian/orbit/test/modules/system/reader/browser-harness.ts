import { createElement } from "preact";
import { switchModule, type ModuleState, type Screen, type Stay } from "../../../../src/kernel/index.ts";
import { guideFeature, guideTop } from "../../../../src/contracts/system-reader.ts";
import { parseGuideLink, type GuideBody, type GuideMeta, type GuideTarget, type GuideWhenEnv, type PackedGuide } from "../../../../src/shared/guide/index.ts";
import { inlineGuideDrawings } from "../../../../src/modules/system/reader/drawings.ts";
import { drawGuideView } from "../../../../src/modules/system/reader/view.ts";
import { guideSign } from "../../../../src/ui/parts/page/guide.ts";
import {
  Advanced,
  createGuideHelp,
  EmptyState,
  guideUnpackCounts,
  mount,
  setGuidePackForTest,
  state,
  withSurfacePlace,
  type Host,
  type Language,
} from "../../../../src/ui/index.ts";

export {
  Advanced,
  createElement,
  createGuideHelp,
  drawGuideView,
  EmptyState,
  guideSign,
  guideTop,
  guideUnpackCounts,
  inlineGuideDrawings,
  mount,
  parseGuideLink,
  setGuidePackForTest,
  state,
  switchModule,
  withSurfacePlace,
};

export interface MockGuideSurfaceHandle {
  readonly root: HTMLElement;
  readonly kept: unknown[];
  readonly switched: unknown[];
  readonly setModules: (next: readonly ModuleState[]) => void;
  readonly end: () => void;
}

export function mountGuideSurfaceForTest(
  baseHost: Host,
  options: {
    readonly workspace: { readonly kind: "solo" | "team"; readonly name: string };
    readonly language: Language;
    readonly modules?: readonly ModuleState[];
    readonly look?: unknown;
    readonly initial?: { readonly page?: string; readonly section?: string };
    readonly customMarkdownRenderer?: (markdown: string, container: HTMLElement) => void;
  },
): MockGuideSurfaceHandle {
  const root = document.createElement("div");
  root.className = "orbit-guide-test-box";
  root.dataset.orbitSurfaceKind = "view";
  root.dataset.orbitSurfaceFeature = guideFeature;
  root.style.cssText = "height:720px;width:100%;display:block;";
  document.body.append(root);

  const kept: unknown[] = [];
  const switched: unknown[] = [];
  const moduleListeners = new Set<(all: readonly ModuleState[]) => void>();
  let currentModules: readonly ModuleState[] = options.modules ?? [];
  const ending = new AbortController();

  const host: Host = {
    ...baseHost,
    language: state<Language>(options.language),
    platform: "mac",
    hotkeys: () => ({ forCommand: name => name === "Open the board" ? "⌘⇧B" : null }),
    async renderMarkdown(markdown, container) {
      if (options.customMarkdownRenderer) {
        options.customMarkdownRenderer(markdown, container);
        return;
      }
      container.replaceChildren();
      for (const raw of markdown.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith("## ")) {
          const h2 = container.ownerDocument.createElement("h2");
          h2.textContent = line.slice(3);
          container.append(h2);
          continue;
        }
        const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line);
        if (imgMatch) {
          const img = container.ownerDocument.createElement("img");
          img.setAttribute("alt", imgMatch[1]!);
          img.setAttribute("src", `app://obsidian.md/${imgMatch[2]!}`);
          container.append(img);
          continue;
        }
        const p = container.ownerDocument.createElement("p");
        const parts = line.split(/(\[[^\]]+\]\([^)]+\))/g);
        for (const part of parts) {
          const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
          if (link) {
            const a = container.ownerDocument.createElement("a");
            a.textContent = link[1]!;
            a.setAttribute("href", `app://obsidian.md/${link[2]!}`);
            a.setAttribute("data-href", link[2]!);
            p.append(a);
          } else {
            p.append(container.ownerDocument.createTextNode(part));
          }
        }
        container.append(p);
      }
    },
  };

  const screen: Screen & { readonly host: Host } = {
    el: root,
    input: options.initial,
    signal: ending.signal,
    host,
    look: options.look,
    keep: value => { kept.push(value); },
    title: () => {},
    close: () => { ending.abort(); },
    pressed: () => ({ at: 0 } as never),
  };

  const stay: Stay = {
    signal: ending.signal,
    workspace: options.workspace,
    leaving: () => {},
    setting: (of: { readonly normal: unknown }) => of.normal as never,
    settings: () => () => {},
    live: () => () => {},
    rights: () => () => {},
    items: (_point: unknown, show: (items: never[]) => void) => {
      show([]);
      return () => {};
    },
    may: () => ({ yes: true }),
    answer: () => () => {},
    call: async (op: unknown, input: unknown) => {
      if (op === switchModule) switched.push(input);
      return { out: {} } as never;
    },
    running: () => () => {},
    modules: (show: (all: readonly ModuleState[]) => void) => {
      moduleListeners.add(show);
      show(currentModules);
      return () => { moduleListeners.delete(show); };
    },
  } as unknown as Stay;

  const mounted = drawGuideView(screen, stay);
  return {
    root,
    kept,
    switched,
    setModules(next) {
      currentModules = next;
      for (const listener of moduleListeners) listener(next);
    },
    end() {
      ending.abort();
      mounted.end();
      root.remove();
    },
  };
}

export type { GuideBody, GuideMeta, GuideTarget, GuideWhenEnv, PackedGuide };
