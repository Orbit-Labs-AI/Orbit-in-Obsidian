import type { PdfSettings } from "../../../platform/export-adapter.ts";
import { ICONS, PRINTED_LINE_PX, fitZoom, mm, num, tplContent, type PageGeometry } from "./layout.ts";
import { clamp } from "./settings.ts";

export interface PropertyRenderHost {
  getPropertyType(key: string, value: unknown): { type: string; icon?: string } | null;
  setIcon(el: HTMLElement, icon: string): void;
  t(key: string, values?: Record<string, string | number>): string;
}

export interface PageRuleHost {
  formatDateNow(): { date: string; time: string };
  getVaultName(): string;
}

export function makeEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  parent: Node | null,
  tag: K,
  cls?: string,
  attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}

function renderPropertyValue(doc: Document, parent: HTMLElement, value: unknown): void {
  const text = value && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
  const link = /^\s*\[\[([^\[\]|]+)(?:\|([^\[\]]+))?\]\]\s*$/.exec(text);
  if (link?.[1]) {
    makeEl(doc, parent, "a", "internal-link", { "data-href": link[1].trim() }).textContent = (link[2] || link[1]).trim();
  } else if (/^https?:\/\/\S+$/i.test(text)) {
    makeEl(doc, parent, "a", "external-link", { href: text }).textContent = text;
  } else {
    parent.textContent = text;
  }
}

export function renderPropertiesBlock(
  doc: Document,
  hdr: HTMLElement,
  fm: Record<string, unknown>,
  host: PropertyRenderHost,
): void {
  const keys = Object.keys(fm).filter(key => key !== "position");
  if (!keys.length) return;
  const mk = <K extends keyof HTMLElementTagNameMap = "div">(
    parent: HTMLElement,
    suffix: string,
    tag?: K,
    attrs?: Record<string, string>,
  ): HTMLElementTagNameMap[K] => makeEl(doc, parent, (tag ?? "div") as K, "metadata-" + suffix, attrs);
  const box = mk(hdr, "container pp", "div", { "data-property-count": String(keys.length) });
  mk(mk(box, "properties-heading"), "properties-title").textContent = host.t("Properties");
  const list = mk(mk(box, "content"), "properties");
  for (const key of keys) {
    const value = fm[key];
    const info = host.getPropertyType(key, value);
    let type = info?.type || "";
    const icon = info?.icon || "";
    if (!type) {
      type = key === "tags" || key === "aliases"
        ? key
        : Array.isArray(value)
          ? "multitext"
          : typeof value === "boolean"
            ? "checkbox"
            : typeof value === "number"
              ? "number"
              : "text";
    }
    const row = mk(list, "property", "div", { "data-property-key": key, "data-property-type": type });
    const keyEl = mk(row, "property-key");
    const valEl = mk(row, "property-value", "div", { "data-property-type": type });
    host.setIcon(mk(keyEl, "property-icon", "span"), icon || "lucide-" + (ICONS[type] || "text"));
    mk(keyEl, "property-key-input", "input", { type: "text", value: key, readonly: "" });
    if (Array.isArray(value)) {
      const pills = makeEl(doc, valEl, "div", "multi-select-container");
      for (const item of value) {
        renderPropertyValue(doc, makeEl(doc, makeEl(doc, pills, "div", "multi-select-pill"), "div", "multi-select-pill-content"), item);
      }
    } else if (typeof value === "boolean") {
      mk(valEl, "input-checkbox", "input", value ? { type: "checkbox", checked: "" } : { type: "checkbox" });
    } else {
      renderPropertyValue(doc, mk(valEl, "input-longtext"), value);
    }
  }
}

export function fitWideContent(win: Window, root: HTMLElement, wrapCode: boolean): void {
  const shrink = (node: HTMLElement, room: number, measureWidth: () => number) => {
    fitZoom(room, zoom => {
      node.style.setProperty("zoom", String(zoom));
      return measureWidth();
    });
    node.classList.add("fit");
  };
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>("table"))) {
    const parent = table.parentElement;
    const style = parent && !parent.closest(".fit") ? win.getComputedStyle(parent) : null;
    const room = style ? parent!.clientWidth - num(style.paddingLeft, 0) - num(style.paddingRight, 0) : 0;
    if (!(room > 0 && table.offsetWidth > room + 1)) continue;
    const ownVal = table.style.getPropertyValue("width");
    const ownPrio = table.style.getPropertyPriority("width");
    const maxCells = Math.max(0, ...Array.from(table.rows).map(row => row.cells.length));
    const lines = 1 + maxCells;
    table.style.setProperty("width", "min-content", "important");
    shrink(table, room - lines * PRINTED_LINE_PX, () => table.getBoundingClientRect().width);
    table.style.setProperty("width", ownVal, ownPrio);
  }
  const selector = wrapCode ? ".math-block" : ".math-block,pre:not(.frontmatter)";
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
    const room = el.clientWidth;
    if (!el.closest(".fit") && room > 0 && el.scrollWidth > room + 1) {
      shrink(el, room, () => (room * el.scrollWidth) / el.clientWidth);
    }
  }
}

export function measurePrintedHeight(win: Window, root: HTMLElement): number {
  const saved: [HTMLElement, string, string, string, string][] = [];
  for (const table of Array.from(root.querySelectorAll<HTMLElement>("table.fit"))) {
    const width = PRINTED_LINE_PX / num(table.style.getPropertyValue("zoom"), 1) + "px";
    for (const cell of Array.from(table.querySelectorAll<HTMLElement>("td,th"))) {
      const current = win.getComputedStyle(cell);
      for (const side of ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"]) {
        if (num(current.getPropertyValue(side), 0) > 0) {
          saved.push([cell, side, width, cell.style.getPropertyValue(side), cell.style.getPropertyPriority(side)]);
        }
      }
    }
  }
  for (const [cell, side, width] of saved) cell.style.setProperty(side, width, "important");
  const { height } = root.getBoundingClientRect();
  for (const [cell, side, , prevVal, prevPrio] of saved) cell.style.setProperty(side, prevVal, prevPrio);
  return height;
}

export function buildPageRuleCss(
  settings: PdfSettings,
  geom: PageGeometry,
  title: string,
  host: PageRuleHost,
  fontFamily: string,
  probe: (value: string) => string,
): string {
  const { date, time } = host.formatDateNow();
  const vars = { title, date, time, vault: host.getVaultName() };
  const hfPt = Math.round(clamp(num(settings.hfFontSize, 9), 5, 24) * 100) / 100;
  const boxStyle = "font:400 " + hfPt + "pt/1.3 " + fontFamily + ";color:" + probe("var(--text-muted)") + ";";
  let pageCss =
    "@page{size:" + mm(geom.width) + " " + mm(geom.pageHeight)
    + ";margin:" + [geom.top, geom.right, geom.bottom, geom.left].map(mm).join(" ") + ";"
    + (settings.pageBackground ? "background:" + probe("var(--background-primary)") + ";" : "");
  const edges: readonly [string, "header" | "footer"][] = [["top", "header"], ["bottom", "footer"]];
  const aligns: readonly [string, "Left" | "Center" | "Right"][] = [["left", "Left"], ["center", "Center"], ["right", "Right"]];
  for (const [edge, prefix] of edges) {
    for (const [align, suffix] of aligns) {
      const key = (prefix + suffix) as keyof PdfSettings;
      const content = tplContent(settings[key], vars);
      if (content) pageCss += "@" + edge + "-" + align + "{content:" + content + ";text-align:" + align + ";" + boxStyle + "}";
    }
  }
  return pageCss + "}";
}
