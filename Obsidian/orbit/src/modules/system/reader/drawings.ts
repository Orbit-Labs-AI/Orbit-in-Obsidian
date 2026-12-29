import type { GuideBody, GuideLanguage } from "../../../shared/guide/index.ts";

function pickDrawingName(rawSrc: string, drawings: Readonly<Record<string, string>>, language: GuideLanguage): string | null {
  const clean = rawSrc.trim().replace(/^app:\/\/[^/]+\//i, "").replace(/^\.\//, "").split(/[?#]/, 1)[0]!;
  if (!clean.toLowerCase().endsWith(".svg") || clean.includes("/")) return null;
  const base = clean.replace(/\.zh-CN\.svg$/i, ".svg");
  const zhName = base.replace(/\.svg$/i, ".zh-CN.svg");
  if (language === "zh") {
    if (drawings[zhName]) return zhName;
    if (drawings[clean]) return clean;
    if (drawings[base]) return base;
    return null;
  }
  if (drawings[base]) return base;
  if (drawings[clean]) return clean;
  return null;
}

function prefixSelectors(css: string, prefix: string): string {
  return css.replace(/([^{}]+)\{([^{}]*)\}/g, (_, rawSelectors: string, body: string) => {
    const scoped = rawSelectors
      .split(",")
      .map(sel => sel.trim())
      .filter(Boolean)
      .map(sel => `${prefix} ${sel}`)
      .join(",");
    return scoped ? `${scoped}{${body}}` : "";
  });
}

export function scopeSvgThemeCss(css: string, scopeClass: string): string {
  const darkBlocks: string[] = [];
  const lightCss = css.replace(
    /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/gi,
    (_, inner: string) => {
      darkBlocks.push(inner);
      return "";
    },
  );
  const scopedLight = prefixSelectors(lightCss, `.${scopeClass}`);
  const scopedDark = darkBlocks.map(block => prefixSelectors(block, `.theme-dark .${scopeClass}`)).join("");
  return scopedLight + scopedDark;
}

function sanitizeSvgTree(svg: Element): void {
  const blocked = [...svg.querySelectorAll("script, foreignObject, iframe, object, embed")];
  for (const node of blocked) node.remove();
  const all = [svg, ...svg.querySelectorAll("*")];
  for (const node of all) {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "xlink:href") && /^\s*javascript:/i.test(attr.value))) {
        node.removeAttribute(attr.name);
      }
    }
  }
}

export function inlineGuideDrawings(container: HTMLElement, body: GuideBody, language: GuideLanguage): number {
  const doc = container.ownerDocument;
  const win = doc.defaultView as (Window & { DOMParser?: typeof DOMParser }) | null;
  const Parser = win?.DOMParser;
  if (!Parser) return 0;
  let replaced = 0;

  const images = [...container.querySelectorAll("img, .internal-embed[src], .internal-embed[data-src]")];
  for (const img of images) {
    const src = img.getAttribute("src") ?? img.getAttribute("data-src") ?? "";
    const picked = pickDrawingName(src, body.drawings, language);
    if (!picked) continue;
    const rawSvg = body.drawings[picked];
    if (!rawSvg) continue;

    const parsed = new Parser().parseFromString(rawSvg, "image/svg+xml");
    const svg = parsed.documentElement;
    if (!svg || svg.tagName.toLowerCase() !== "svg" || parsed.querySelector("parsererror")) continue;

    sanitizeSvgTree(svg);
    const scopeClass = `orbit-guide-svg-${replaced + 1}-${picked.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "img"}`;
    svg.classList.add("orbit-guide-svg", scopeClass);
    for (const styleEl of [...svg.querySelectorAll("style")]) {
      styleEl.textContent = scopeSvgThemeCss(styleEl.textContent ?? "", scopeClass);
    }
    const alt = img.getAttribute("alt")?.trim();
    if (alt && !svg.querySelector("title")) {
      const titleEl = parsed.createElementNS("http://www.w3.org/2000/svg", "title");
      titleEl.textContent = alt;
      svg.prepend(titleEl);
    }

    const figure = doc.createElement("figure");
    figure.className = "orbit orbit-guide-drawing";
    figure.dataset.drawing = picked;
    figure.append(doc.importNode(svg, true));
    img.replaceWith(figure);
    replaced += 1;
  }

  return replaced;
}
