import type { MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import { parseLinkLine, protectedLines } from "../../shared/markdown/link-line.ts";
import { state } from "../component.ts";
import type { Host, StandPlace, TextLink } from "../host.ts";
import type { End } from "../life.ts";
import { mount } from "../mount.ts";
import { calloutSection } from "../note-layer/stand-ins.ts";
import { afterCleaning, type StandInRegistry } from "../stand-ins.ts";

type Section = Pick<MarkdownPostProcessorContext, "sourcePath" | "getSectionInfo" | "addChild">;
type RenderChild = (element: HTMLElement, end: End) => MarkdownRenderChild;

function alone(anchor: Element, step: "previousSibling" | "nextSibling"): boolean {
  for (let node = anchor[step]; node; node = node[step]) {
    if (node.nodeType === 3 && !node.textContent?.trim()) continue;
    if (node.nodeType !== 1) return false;
    const el = node as Element;
    if (el.matches("br, ul, ol")) break;
    if (!el.matches(".list-bullet, .list-collapse-indicator, .collapse-indicator, .task-list-item-checkbox")) return false;
  }
  return true;
}

function currentLine(context: Section, section: HTMLElement, link: TextLink): number | null {
  const info = context.getSectionInfo(section) ?? calloutSection(section, context.sourcePath);
  if (!info) return null;
  const lines = info.text.split(/\r\n?|\n/);
  const end = Math.min(info.lineEnd ?? lines.length - 1, lines.length - 1);
  const blocked = protectedLines(info.text, end + 1);
  let line: number | null = null;
  for (let i = Math.max(0, info.lineStart); i <= end; i++) {
    if (blocked[i]) continue;
    const raw = parseLinkLine(lines[i]!);
    if (!raw || raw.to !== link.to || (raw.title ?? "") !== link.title) continue;
    if (line !== null) return null;
    line = i + 1;
  }
  return line;
}

export function readingStandIns(host: Host, registry: StandInRegistry, child: RenderChild) {
  return (section: HTMLElement, context: Section): void => {
    const anchors = Array.from(section.querySelectorAll<HTMLAnchorElement>("a.external-link")).filter(a =>
      a.parentElement?.matches("p, li") && alone(a, "previousSibling") && alone(a, "nextSibling"));
    if (!anchors.length) return;

    function start(field: boolean) {
      const win = section.ownerDocument.defaultView;
      if (!win) return;
      const path = context.sourcePath;
      const paper = Boolean(section.closest("[data-orbit-paper]"));
      const at = { path, in: paper ? "paper" as const : "reading" as const };
      const life = host.life.child();
      life.on(win, "unload", () => life.end());
      context.addChild(child(section, () => life.end()));
      let clear: End | undefined;
      function refresh() {
        clear?.();
        if (life.ended) return;
        const drawing = life.child();
        clear = () => drawing.end();
        for (const anchor of anchors) {
          const to = anchor.getAttribute("href");
          if (!to || !anchor.parentElement) continue;
          const hint = anchor.ariaLabel;
          const title = anchor.title || (hint === "card" || hint === "nocard" ? hint : "");
          const label = anchor.textContent;
          const link = { to, title, label: label === to ? null : label, isNote: false };
          const stand = registry.resolve(link, at);
          if (!stand) continue;
          const box = section.ownerDocument.createElement("div");
          box.className = "orbit-stand-in-ground";
          anchor.replaceWith(box);
          drawing.own(() => box.replaceWith(anchor));
          const room = state(box.clientWidth || 680);
          const place: StandPlace = {
            ...at, link, room, isEdited: state(false),
            line: () => field || paper || !path || !path.endsWith(".md") || drawing.ended
              ? null : currentLine(context, section, link),
          };
          const ground = { ...host.home, win: state(win!), view: drawing };
          const mounted = mount(host, box, stand.draw(place, ground, drawing));
          drawing.own(mounted.end);
          drawing.size(box, ({ width, height }) => {
            if (width > 0) room.value = width;
            if (height > 0) stand.measured?.(height, room.peek());
          });
        }
      }
      life.own(registry.watch(refresh));
      refresh();
    }
    if (!afterCleaning(section, () => start(true))) start(false);
  };
}
