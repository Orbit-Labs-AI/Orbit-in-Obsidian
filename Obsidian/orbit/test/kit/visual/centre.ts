export type CentreKind = "page" | "dialog";
export type CentreMetric = "levels" | "bars" | "actions" | "lineKinds" | "columns" | "accent";

export interface CentreLimits {
  readonly levels: number;
  readonly bars: number;
  readonly actions: number;
  readonly lineKinds: number;
  readonly columns: number;
  readonly accent: number;
}

export interface CentreItem {
  readonly words: string;
  readonly detail?: string | undefined;
}

export interface CentreMetricResult {
  readonly count: number;
  readonly limit: number;
  readonly items: readonly CentreItem[];
}

export interface CentreMeasure {
  readonly kind: CentreKind;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly metrics: Readonly<Record<CentreMetric, CentreMetricResult>>;
  readonly excesses: readonly CentreExcess[];
}

export interface CentreExcess {
  readonly metric: CentreMetric;
  readonly count: number;
  readonly limit: number;
  readonly items: readonly CentreItem[];
}

export interface MeasureCentreOptions {
  readonly page?: string | undefined;
  readonly kind?: CentreKind | undefined;
  readonly openedBeside?: boolean | undefined;
  readonly clipToViewport?: boolean | undefined;
  readonly viewportWidth?: number | undefined;
  readonly viewportHeight?: number | undefined;
}

export interface BaselineEntry {
  readonly page: string;
  readonly size: string;
  readonly owner: string;
  readonly metric: CentreMetric;
  readonly count: number;
  readonly limit: number;
  readonly why?: string;
}

export interface MeasuredSurface {
  readonly page: string;
  readonly size: string;
  readonly owner: string;
  readonly measure: CentreMeasure;
}

export interface BaselineCheckResult {
  readonly unreasoned: readonly BaselineEntry[];
  readonly regressions: readonly {
    readonly page: string;
    readonly size: string;
    readonly owner: string;
    readonly metric: CentreMetric;
    readonly count: number;
    readonly limit: number;
    readonly baseline: number | null;
    readonly items: readonly CentreItem[];
  }[];
  readonly improvements: readonly {
    readonly page: string;
    readonly size: string;
    readonly owner: string;
    readonly metric: CentreMetric;
    readonly count: number;
    readonly limit: number;
    readonly baseline: number;
  }[];
}

export const CENTRE_SIZES = [
  { name: "1100x800", width: 1100, height: 800, touch: false },
  { name: "390x844", width: 390, height: 844, touch: true },
] as const;

export const CENTRE_METRICS: readonly CentreMetric[] = [
  "levels",
  "bars",
  "actions",
  "lineKinds",
  "columns",
  "accent",
];

export function measureCentre(root: Element, options: MeasureCentreOptions = {}): CentreMeasure {
  type RGBA = readonly [number, number, number, number];
  type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number };

  const doc = root.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error("measureCentre requires an element in a window");

  const vpW = options.viewportWidth ?? win.innerWidth;
  const vpH = options.viewportHeight ?? win.innerHeight;
  const clipToViewport = options.clipToViewport ?? true;
  const detectedKind: CentreKind = options.kind ?? (
    root.getAttribute("role") === "dialog"
    || root.getAttribute("role") === "alertdialog"
    || root.getAttribute("aria-modal") === "true"
    || root.tagName === "DIALOG"
      ? "dialog"
      : "page"
  );
  const wide = vpW >= 900;
  /** Settings pages and Identity hold title, intro, section headings, explained rows, state banners and Advanced together (look-bar.md, Settings; #24797). */
  const isSettingsSurface = detectedKind === "page"
    && (options.page === "settings" || options.page === "identity" || Boolean(options.page?.startsWith("settings/")));
  const isThingDialog = detectedKind === "dialog" && (options.page === "dialog/task" || options.page === "dialog/decision" || options.page === "dialog/comment");
  const limits: CentreLimits = detectedKind === "dialog"
    // A dialog of one thing (task, decision, comment) holds title, facts, text, tabs and acts: 5 kinds by the user's order of 16:22 (#25314); every other dialog keeps 4.
    ? { levels: 1, bars: 2, actions: 6, lineKinds: isThingDialog ? 5 : 4, columns: 1, accent: 1 }
    : { levels: 2, bars: 2, actions: wide ? 8 : 5, lineKinds: isSettingsSurface ? 6 : 4, columns: options.openedBeside && wide ? 2 : 1, accent: 2 };

  const styleCache = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element): CSSStyleDeclaration => {
    let cs = styleCache.get(el);
    if (!cs) {
      cs = win.getComputedStyle(el);
      styleCache.set(el, cs);
    }
    return cs;
  };

  let canvasCtx: CanvasRenderingContext2D | null | undefined;
  const colorCache = new Map<string, RGBA>();
  const parseRgba = (raw: string | null | undefined): RGBA => {
    if (!raw) return [0, 0, 0, 0];
    const key = raw.trim();
    if (!key || key === "none" || key === "transparent") return [0, 0, 0, 0];
    const cached = colorCache.get(key);
    if (cached) return cached;

    let out: RGBA | null = null;
    const rgbMatch = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(key);
    if (rgbMatch) {
      const a = rgbMatch[4] === undefined ? 1 : rgbMatch[5] === "%" ? Number(rgbMatch[4]) / 100 : Number(rgbMatch[4]);
      out = [Math.round(Number(rgbMatch[1])), Math.round(Number(rgbMatch[2])), Math.round(Number(rgbMatch[3])), Math.max(0, Math.min(1, a))];
    }
    if (!out) {
      if (canvasCtx === undefined) {
        try {
          const canvas = doc.createElement("canvas");
          canvas.width = 1;
          canvas.height = 1;
          canvasCtx = canvas.getContext("2d", { willReadFrequently: true });
        } catch {
          canvasCtx = null;
        }
      }
      if (canvasCtx) {
        canvasCtx.clearRect(0, 0, 1, 1);
        canvasCtx.fillStyle = "rgba(0, 0, 0, 0)";
        canvasCtx.fillStyle = key;
        canvasCtx.fillRect(0, 0, 1, 1);
        const data = canvasCtx.getImageData(0, 0, 1, 1).data;
        out = [data[0]!, data[1]!, data[2]!, data[3]! / 255];
      }
    }
    if (!out) {
      const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(key);
      if (hex) {
        const h = hex[1]!;
        if (h.length === 3) {
          out = [parseInt(h[0]! + h[0]!, 16), parseInt(h[1]! + h[1]!, 16), parseInt(h[2]! + h[2]!, 16), 1];
        } else if (h.length === 6) {
          out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
        } else {
          out = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16) / 255];
        }
      }
    }
    const result: RGBA = out ?? [0, 0, 0, 0];
    colorCache.set(key, result);
    return result;
  };

  const blend = (fg: RGBA, bg: RGBA): RGBA => {
    const a = fg[3];
    if (a <= 0.001) return bg;
    if (a >= 0.999) return [fg[0], fg[1], fg[2], 1];
    return [
      Math.round(fg[0] * a + bg[0] * (1 - a)),
      Math.round(fg[1] * a + bg[1] * (1 - a)),
      Math.round(fg[2] * a + bg[2] * (1 - a)),
      1,
    ];
  };

  const rgbDist = (a: RGBA, b: RGBA): number =>
    Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const chromaOf = (c: RGBA): number =>
    Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);

  const hueOf = (c: RGBA): number => {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.001) return 0;
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    return h < 0 ? h + 360 : h;
  };

  const hueDiff = (a: number, b: number): number => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };

  const toBox = (r: { left: number; top: number; right: number; bottom: number; width: number; height: number }): Box => ({
    left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height,
  });

  const intersect = (a: Box, b: Box): Box | null => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    if (right - left < 0.5 || bottom - top < 0.5) return null;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };

  const rootRect = toBox(root.getBoundingClientRect());
  const clipBounds: Box = clipToViewport
    ? intersect(rootRect, { left: 0, top: 0, right: vpW, bottom: vpH, width: vpW, height: vpH }) ?? rootRect
    : rootRect;

  const NON_VISUAL_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TITLE", "META", "LINK", "DEFS", "CLIPPATH", "MASK", "MARKER", "SYMBOL", "OPTION"]);

  const isClipPathHidden = (cp: string): boolean => {
    if (!cp || cp === "none") return false;
    if (/inset\(\s*50%\s*\)/.test(cp)) return true;
    const m = /inset\(([^)]+)\)/.exec(cp);
    if (!m) return false;
    const nums = m[1]!.trim().split(/\s+/);
    return nums.some(part => {
      const pct = /^([\d.]+)%$/.exec(part);
      return pct !== null && Number(pct[1]) >= 99;
    });
  };

  const visCache = new Map<Element, Box | null>();
  const visibleBox = (el: Element): Box | null => {
    if (visCache.has(el)) return visCache.get(el)!;
    if (NON_VISUAL_TAGS.has(el.tagName.toUpperCase())) {
      visCache.set(el, null);
      return null;
    }
    if ((el as HTMLElement).hidden || el.hasAttribute("hidden") || el.hasAttribute("inert")) {
      visCache.set(el, null);
      return null;
    }
    const cs = styleOf(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") {
      visCache.set(el, null);
      return null;
    }
    const op = parseFloat(cs.opacity);
    if (!Number.isNaN(op) && op < 0.05) {
      visCache.set(el, null);
      return null;
    }
    if (isClipPathHidden(cs.clipPath) || cs.clip === "rect(0px, 0px, 0px, 0px)") {
      visCache.set(el, null);
      return null;
    }
    let box: Box | null = toBox(el.getBoundingClientRect());
    if (box.width < 1 || box.height < 1) {
      if (cs.display === "contents") {
        box = clipBounds;
      } else {
        visCache.set(el, null);
        return null;
      }
    }
    if (box.width <= 1.5 && box.height <= 1.5 && (cs.overflow === "hidden" || cs.overflowX === "hidden")) {
      visCache.set(el, null);
      return null;
    }

    if (el !== root && el.parentElement && root.contains(el.parentElement)) {
      if (!visibleBox(el.parentElement)) {
        visCache.set(el, null);
        return null;
      }
      if (cs.position !== "fixed") {
        for (let around: HTMLElement | null = el.parentElement; around && root.contains(around); around = around.parentElement) {
          const acs = styleOf(around);
          if (
            acs.overflowX === "hidden" || acs.overflowX === "clip" || acs.overflowX === "auto" || acs.overflowX === "scroll"
            || acs.overflowY === "hidden" || acs.overflowY === "clip" || acs.overflowY === "auto" || acs.overflowY === "scroll"
          ) {
            const aBox = visibleBox(around);
            box = aBox ? intersect(box, aBox) : null;
            if (!box) {
              visCache.set(el, null);
              return null;
            }
          }
        }
      }
    }
    box = intersect(box, clipBounds);
    if (!box || box.width < 1 || box.height < 1) {
      visCache.set(el, null);
      return null;
    }
    visCache.set(el, box);
    return box;
  };

  const resolveVarColor = (varNames: readonly string[], el: Element): RGBA | null => {
    for (const name of varNames) {
      const raw = styleOf(el).getPropertyValue(name).trim()
        || (doc.body ? styleOf(doc.body).getPropertyValue(name).trim() : "")
        || styleOf(doc.documentElement).getPropertyValue(name).trim();
      if (!raw) continue;
      const probe = doc.createElement("span");
      probe.style.cssText = "position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;";
      probe.style.color = "var(" + name + ")";
      const host = root.isConnected ? root : doc.body ?? doc.documentElement;
      host.appendChild(probe);
      let resolved: RGBA | null = null;
      try {
        const c = parseRgba(win.getComputedStyle(probe).color);
        if (c[3] > 0.05) resolved = c;
      } finally {
        probe.remove();
      }
      if (resolved) return resolved;
    }
    return null;
  };

  const rootGround = (() => {
    const chain: Element[] = [];
    for (let cur: Element | null = root; cur; cur = cur.parentElement) chain.push(cur);
    chain.reverse();
    let ground: RGBA = [255, 255, 255, 1];
    for (const el of chain) {
      const bg = parseRgba(styleOf(el).backgroundColor);
      if (bg[3] > 0.01) ground = blend(bg, ground);
    }
    return ground;
  })();

  const baseFontPx = parseFloat(styleOf(root).fontSize) || parseFloat(styleOf(doc.body ?? doc.documentElement).fontSize) || 16;
  const inkColor = resolveVarColor(["--text-normal"], root) ?? parseRgba(styleOf(root).color);
  const mutedColor = resolveVarColor(["--text-muted"], root) ?? inkColor;
  const accentCandidates: RGBA[] = [];
  for (const name of ["--interactive-accent", "--text-accent", "--orbit-here"]) {
    const c = resolveVarColor([name], root);
    if (c) accentCandidates.push(c);
  }
  const chromaticAccents = accentCandidates.filter(c => chromaOf(c) >= 24 && rgbDist(c, inkColor) >= 35);
  const primaryAccent = chromaticAccents[0] ?? accentCandidates[0] ?? null;
  const accentIsChromatic = chromaticAccents.length > 0;

  const isAccentColor = (c: RGBA, isBg: boolean, parentGround: RGBA): boolean => {
    if (!primaryAccent || c[3] < 0.12) return false;
    const blended = isBg ? blend(c, parentGround) : c;
    if (accentIsChromatic) {
      if (chromaOf(blended) < 22) return false;
      if (rgbDist(blended, inkColor) < 30 || rgbDist(blended, mutedColor) < 24) return false;
      const h = hueOf(blended);
      return chromaticAccents.some(acc => rgbDist(blended, acc) <= 52 || hueDiff(h, hueOf(acc)) <= 26);
    }
    if (!isBg) return false;
    return rgbDist(blended, primaryAccent) <= 24 && rgbDist(blended, parentGround) >= 65;
  };

  const wordsOf = (el: Element): string => {
    const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
    const aria = clean(el.getAttribute("aria-label"));
    const labelledBy = el.getAttribute("aria-labelledby");
    let fromLabel = "";
    if (labelledBy) {
      fromLabel = clean(labelledBy.split(/\s+/).map(id => doc.getElementById(id)?.textContent ?? "").join(" "));
    }
    const text = clean((el as HTMLElement).innerText ?? el.textContent);
    const title = clean(el.getAttribute("title"));
    const placeholder = clean(el.getAttribute("placeholder"));
    const val = el instanceof win.HTMLInputElement || el instanceof win.HTMLTextAreaElement ? clean(el.value) : "";
    let labelText = "";
    if (el instanceof win.HTMLInputElement || el instanceof win.HTMLTextAreaElement || el instanceof win.HTMLSelectElement) {
      if (el.labels && el.labels.length > 0) {
        labelText = clean([...el.labels].map(l => l.textContent ?? "").join(" "));
      } else if (el.id) {
        const assoc = doc.querySelector("label[for=\"" + el.id.replace(/"/g, "\\\"") + "\"]");
        if (assoc) labelText = clean(assoc.textContent);
      }
    }
    const chosen = text || aria || fromLabel || val || labelText || placeholder || title || ("<" + el.tagName.toLowerCase() + ">");
    return chosen.length > 48 ? chosen.slice(0, 47) + "…" : chosen;
  };

  const isSvgOrDescendant = (el: Element): boolean =>
    el.namespaceURI === "http://www.w3.org/2000/svg";

  const hasDirectVisibleText = (el: Element): boolean => {
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && (node.textContent ?? "").trim().length > 0) return true;
    }
    return false;
  };

  const isChosen = (el: Element): boolean => {
    let cur: Element | null = el;
    while (cur && cur !== root) {
      if (cur.getAttribute("aria-selected") === "true") return true;
      if (cur.getAttribute("aria-checked") === "true") return true;
      if (cur.getAttribute("aria-pressed") === "true") return true;
      const ariaCur = cur.getAttribute("aria-current");
      if (ariaCur && ariaCur !== "false") return true;
      if (cur instanceof win.HTMLInputElement && cur.checked) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  const isCheckboxOrSwitch = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    if (role === "checkbox" || role === "radio" || role === "switch") return true;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      if (type === "checkbox" || type === "radio") return true;
    }
    return false;
  };

  const isCodeElement = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    return tag === "CODE" || tag === "PRE" || tag === "KBD" || tag === "SAMP";
  };

  const isNativeRowElement = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    return tag === "LI" || tag === "TR" || role === "row" || role === "listitem" || role === "treeitem" || role === "option";
  };

  const isEditableField = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      return !["button", "submit", "reset", "checkbox", "radio", "hidden"].includes(type);
    }
    if (el.getAttribute("contenteditable") === "true" || el.getAttribute("contenteditable") === "") return true;
    return role === "textbox" || role === "searchbox" || role === "combobox" || role === "spinbutton";
  };

  const isNativePressable = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    if (tag === "BUTTON" || tag === "SUMMARY" || tag === "SELECT") return true;
    if (tag === "A" && el.hasAttribute("href")) return true;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      return type === "button" || type === "submit" || type === "reset";
    }
    if (role === "button" || role === "link" || role === "tab" || role === "menuitem"
      || role === "menuitemcheckbox" || role === "menuitemradio" || role === "switch" || role === "radio") {
      return true;
    }
    if ((el as HTMLElement).tabIndex >= 0 && styleOf(el).cursor === "pointer" && !isEditableField(el) && !isNativeRowElement(el)) {
      return true;
    }
    return false;
  };

  const isBarRegion = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    return tag === "HEADER" || tag === "NAV" || role === "banner" || role === "navigation" || role === "toolbar" || role === "tablist";
  };

  const isHeadingEl = (el: Element): boolean => {
    const tag = el.tagName.toUpperCase();
    return /^H[1-6]$/.test(tag) || el.getAttribute("role") === "heading";
  };

  const rowControlKind = (el: Element): string | null => {
    const walker = doc.createTreeWalker(el, 1);
    let found: string | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const cur = node as Element;
      if (!visibleBox(cur) || isSvgOrDescendant(cur)) continue;
      if (isCheckboxOrSwitch(cur)) {
        const role = cur.getAttribute("role");
        found = role === "switch" ? "switch" : "check";
        break;
      }
      if (isNativePressable(cur)) {
        const cs = styleOf(cur);
        if (cs.display === "inline") continue;
        found = cur.tagName.toUpperCase() === "SELECT" ? "select" : "button";
        break;
      }
    }
    return found;
  };

  const hasRowTextOutsideControls = (el: Element): boolean => {
    const walker = doc.createTreeWalker(el, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const txt = (node.textContent ?? "").trim();
      if (!txt) continue;
      let insideControl = false;
      for (let cur: Element | null = node.parentElement; cur && cur !== el; cur = cur.parentElement) {
        if (isNativePressable(cur) || isEditableField(cur) || isCheckboxOrSwitch(cur)) {
          insideControl = true;
          break;
        }
      }
      if (!insideControl) return true;
    }
    return false;
  };

  const repeatingRows = new Set<Element>();
  const findRepeatingRows = (parent: Element) => {
    if (isBarRegion(parent) || isSvgOrDescendant(parent)) return;
    const pTag = parent.tagName.toUpperCase();
    if (pTag === "TABLE" || pTag === "THEAD" || pTag === "TBODY" || pTag === "TFOOT" || pTag === "TR" || pTag === "UL" || pTag === "OL") {
      return;
    }
    type RowCand = { el: Element; box: Box; tag: string; ctrl: string };
    const runs: RowCand[][] = [];
    let currentRun: RowCand[] = [];
    const flushRun = () => {
      if (currentRun.length >= 3) runs.push(currentRun);
      currentRun = [];
    };
    for (const child of parent.children) {
      const box = visibleBox(child);
      if (!box) continue;
      const tag = child.tagName.toUpperCase();
      const noNestedStruct = !child.querySelector("ul, ol, table, textarea, h1, h2, h3, h4, h5, h6, [role=list], [role=table], [role=grid], [role=tree], [role=heading], [role=radiogroup], [role=tablist], [role=toolbar], [contenteditable=\"true\"], [contenteditable=\"\"]");
      const baseEligible = !isSvgOrDescendant(child)
        && !isNativeRowElement(child)
        && !isBarRegion(child)
        && !isHeadingEl(child)
        && !isEditableField(child)
        && !isCheckboxOrSwitch(child)
        && box.height <= 260
        && noNestedStruct;
      const clickableRow = baseEligible
        && isNativePressable(child)
        && tag !== "BUTTON"
        && box.width >= 200
        && box.height >= 36
        && child.children.length >= 2
        && (child.textContent ?? "").trim().length >= 4;
      const childCtrlEligible = baseEligible
        && !isNativePressable(child)
        && box.width >= 120
        && box.height >= 20;
      const ctrl = clickableRow ? "row-press" : (childCtrlEligible ? rowControlKind(child) : null);
      const valid = ctrl !== null && (clickableRow || hasRowTextOutsideControls(child));
      if (!valid) {
        flushRun();
        continue;
      }
      const prev = currentRun.at(-1);
      if (
        prev
        && (prev.tag !== tag
          || prev.ctrl !== ctrl
          || Math.abs(prev.box.left - box.left) > 12
          || Math.abs(prev.box.width - box.width) > Math.max(8, Math.max(prev.box.width, box.width) * 0.05))
      ) {
        flushRun();
      }
      currentRun.push({ el: child, box, tag, ctrl: ctrl! });
    }
    flushRun();
    for (const run of runs) {
      const sorted = [...run].sort((a, b) => a.box.top - b.box.top);
      let stacked = 1;
      let prev = sorted[0]!;
      for (let i = 1; i < sorted.length; i += 1) {
        const cur = sorted[i]!;
        if (cur.box.top >= prev.box.bottom - 6 || cur.box.top >= prev.box.top + 14) {
          stacked += 1;
          prev = cur;
        }
      }
      if (stacked >= 3) {
        for (const item of run) repeatingRows.add(item.el);
      }
    }
    for (const child of parent.children) {
      if (!repeatingRows.has(child) && visibleBox(child)) findRepeatingRows(child);
    }
  };
  findRepeatingRows(root);

  const isRowElement = (el: Element): boolean => isNativeRowElement(el) || repeatingRows.has(el);

  const activeEl = doc.activeElement && root.contains(doc.activeElement) && isEditableField(doc.activeElement)
    ? doc.activeElement
    : null;
  const activeBox = activeEl ? visibleBox(activeEl) : null;

  const isFieldInUse = (el: Element, box: Box): boolean => {
    if (!activeEl) return false;
    if (el === activeEl) return true;
    if (!el.contains(activeEl)) return false;
    if (isEditableField(el)) return true;
    if (activeBox && box.height <= activeBox.height + 28 && box.width <= activeBox.width + 64) return true;
    return false;
  };

  const isChosenRow = (el: Element): boolean => {
    if (!isRowElement(el)) return false;
    if (el.getAttribute("aria-selected") === "true") return true;
    const ariaCur = el.getAttribute("aria-current");
    if (ariaCur && ariaCur !== "false") return true;
    return false;
  };

  const isEnclosingShadow = (shadow: string): boolean => {
    if (!shadow || shadow === "none") return false;
    const parts = shadow.split(/,(?![^(]*\))/);
    for (const part of parts) {
      const trimmed = part.trim();
      const inset = /\binset\b/i.test(trimmed);
      const lengths = trimmed.replace(/[a-z-]+\([^)]*\)/gi, "").match(/-?[\d.]+px/g) ?? [];
      const [ox = 0, oy = 0, blur = 0, spread = 0] = lengths.map(v => parseFloat(v));
      if (inset && blur < 0.5 && spread < 0.5 && (Math.abs(ox) < 0.5 || Math.abs(oy) < 0.5)) {
        continue;
      }
      if (blur >= 1 || Math.abs(spread) >= 0.5 || (Math.abs(ox) >= 1 && Math.abs(oy) >= 1)) {
        return true;
      }
    }
    return false;
  };

  const isEnclosingBorder = (cs: CSSStyleDeclaration, parentGround: RGBA): boolean => {
    const sides = [
      [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
      [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
      [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
      [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
    ] as const;
    let visibleSides = 0;
    for (const [wStr, st, colStr] of sides) {
      if (st === "none" || st === "hidden") continue;
      if (parseFloat(wStr) < 0.5) continue;
      const col = parseRgba(colStr);
      if (col[3] < 0.04) continue;
      if (rgbDist(blend(col, parentGround), parentGround) >= 7) visibleSides += 1;
    }
    return visibleSides >= 3;
  };

  const baseLevel = detectedKind === "dialog" ? 0 : 1;
  let maxLevel = baseLevel;
  const deepChains: { readonly depth: number; readonly chain: readonly string[] }[] = [];

  const walkLevels = (el: Element, depth: number, parentGround: RGBA, chain: readonly string[]) => {
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (isSvgOrDescendant(child) || isCheckboxOrSwitch(child) || isCodeElement(child)) continue;
      const tag = child.tagName.toUpperCase();
      if (tag === "HR" || tag === "BR" || tag === "IMG") continue;
      if (isFieldInUse(child, box) || isChosenRow(child)) {
        walkLevels(child, depth, parentGround, chain);
        continue;
      }
      const cs = styleOf(child);
      const tiny = box.width < 18 && box.height < 18;
      const bg = parseRgba(cs.backgroundColor);
      const blendedBg = bg[3] > 0.04 ? blend(bg, parentGround) : parentGround;
      const ownGround = !tiny && bg[3] > 0.04 && rgbDist(blendedBg, parentGround) >= 7;
      const ownBorder = !tiny && isEnclosingBorder(cs, parentGround);
      const ownShadow = !tiny && isEnclosingShadow(cs.boxShadow);
      /** A control and a mark that only stands for something carry no level: what is nested is a panel. */
      const isMark = child.getAttribute("aria-hidden") === "true" && !child.querySelector("a[href],button,input,select,textarea,[contenteditable],[tabindex]");
      const isSurface = (ownGround || ownBorder || ownShadow) && !isNativePressable(child) && !isMark;

      const nextDepth = isSurface ? depth + 1 : depth;
      const nextGround = ownGround ? blendedBg : parentGround;
      const nextChain = isSurface ? [...chain, wordsOf(child)] : chain;
      if (nextDepth > maxLevel) maxLevel = nextDepth;
      if (isSurface && nextDepth > limits.levels) {
        deepChains.push({ depth: nextDepth, chain: nextChain });
      }
      if (tag === "BUTTON" || (tag === "INPUT" && !isEditableField(child))) continue;
      walkLevels(child, nextDepth, nextGround, nextChain);
    }
  };
  walkLevels(root, baseLevel, rootGround, detectedKind === "dialog" ? [] : ["page"]);

  const seenChains = new Set<string>();
  const levelItems: CentreItem[] = [];
  for (const entry of deepChains.sort((a, b) => b.depth - a.depth)) {
    const label = entry.chain.join(" > ");
    if (seenChains.has(label)) continue;
    seenChains.add(label);
    levelItems.push({ words: label, detail: "level " + String(entry.depth) });
    if (levelItems.length >= 6) break;
  }

  const isInlineEditableWord = (el: Element): boolean => {
    const cs = styleOf(el);
    if (cs.display !== "inline" && cs.display !== "inline-flex" && cs.display !== "inline-block") return false;
    const isPureInline = cs.display === "inline";
    if (!isPureInline) {
      const bg = parseRgba(cs.backgroundColor);
      if (bg[3] > 0.08 || isEnclosingBorder(cs, rootGround)) return false;
    }
    let block: Element | null = el.parentElement;
    while (block && block !== root) {
      const bDisp = styleOf(block).display;
      if (bDisp === "block" || bDisp === "flow-root" || bDisp === "list-item" || bDisp === "grid" || bDisp === "flex") break;
      block = block.parentElement;
    }
    if (!block || block === root) return false;
    const walker = doc.createTreeWalker(block, 4);
    let proseChars = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent) continue;
      let insideInteractive = false;
      for (let cur: Element | null = parent; cur && cur !== block; cur = cur.parentElement) {
        if (isNativePressable(cur) || isEditableField(cur)) {
          insideInteractive = true;
          break;
        }
      }
      if (!insideInteractive) {
        const txt = (node.textContent ?? "").replace(/\s+/g, "").trim();
        proseChars += txt.length;
      }
    }
    return proseChars >= 1 && (isPureInline || proseChars >= 2);
  };

  const isDisclosureButton = (el: Element): boolean =>
    el.hasAttribute("aria-expanded") && !el.hasAttribute("aria-haspopup");

  const isInListRow = (el: Element): boolean => {
    let cur: Element | null = el.parentElement;
    while (cur && cur !== root) {
      if (isRowElement(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  const isDialogCloseButton = (el: Element, box: Box): boolean => {
    if (detectedKind !== "dialog") return false;
    const inTopRight = box.top - rootRect.top <= 56 && rootRect.right - box.right <= 120;
    if (!inTopRight) return false;
    const name = wordsOf(el).toLowerCase();
    return name === "close"
      || name === "关闭"
      || name === "×"
      || name === "✕"
      || name.startsWith("move:")
      || name.startsWith("移动：")
      || name.startsWith("移动:");
  };

  const findContentTop = (): number => {
    let firstContentTop = Number.POSITIVE_INFINITY;
    const consider = (top: number) => {
      if (top < firstContentTop) firstContentTop = top;
    };

    const visit = (el: Element, inBar: boolean) => {
      const box = visibleBox(el);
      if (!box) return;
      const barHere = inBar || isBarRegion(el);
      const tag = el.tagName.toUpperCase();
      const role = el.getAttribute("role");

      if (!barHere && el !== root) {
        if (role === "list" || role === "table" || role === "grid" || role === "tree" || role === "treegrid" || role === "feed" || tag === "TABLE") {
          if (box.height >= 28) {
            consider(box.top);
            return;
          }
        }
        if ((tag === "UL" || tag === "OL") && box.height >= 28) {
          const items = [...el.children].filter(c => visibleBox(c) !== null);
          if (items.length >= 1) {
            consider(box.top);
            return;
          }
        }
        if ((tag === "SVG" || tag === "CANVAS") && box.width >= 80 && box.height >= 80) {
          consider(box.top);
          return;
        }
        if (tag === "TEXTAREA" || el.getAttribute("contenteditable") === "true" || el.getAttribute("contenteditable") === "") {
          if (box.height >= 20 && !isHeadingEl(el) && !el.closest("header, [role=banner], h1, h2, h3, [role=heading]")) {
            consider(box.top);
            return;
          }
        }
        if (tag === "P" || tag === "BLOCKQUOTE" || role === "region" || role === "article" || tag === "ARTICLE") {
          const txt = (el.textContent ?? "").trim();
          const hasControlsOnly = [...el.children].length > 0 && !hasDirectVisibleText(el)
            && [...el.children].every(c => isNativePressable(c) && !isInlineEditableWord(c));
          if (!hasControlsOnly && txt.length >= 4 && box.height >= 16) {
            let startTop = box.top;
            if (tag === "P") {
              for (let cur = el.parentElement; cur && cur !== root; cur = cur.parentElement) {
                if (isBarRegion(cur)) break;
                const named = cur.getAttribute("role") === "group"
                  && Boolean((cur.getAttribute("aria-labelledby") ?? "").trim() || (cur.getAttribute("aria-label") ?? "").trim());
                if (named && !cur.querySelector("header, nav, [role=banner], [role=navigation], [role=toolbar], [role=tablist]")) {
                  const groupBox = visibleBox(cur);
                  if (groupBox) startTop = groupBox.top;
                  break;
                }
              }
            }
            consider(startTop);
            return;
          }
        }
        if ((tag === "DIV" || tag === "SECTION") && !isHeadingEl(el) && !isNativePressable(el) && box.height >= 24) {
          const hasChildHeadingOrBar = [...el.children].some(c => isHeadingEl(c) || isBarRegion(c));
          if (!hasChildHeadingOrBar && hasDirectVisibleText(el) && (el.textContent ?? "").trim().length >= 20) {
            consider(box.top);
            return;
          }
          if (!hasChildHeadingOrBar && box.width >= 200 && box.height >= 64 && (el.textContent ?? "").trim().length >= 4) {
            const cs = styleOf(el);
            const bg = parseRgba(cs.backgroundColor);
            const ownPanel = (bg[3] > 0.04 && rgbDist(blend(bg, rootGround), rootGround) >= 7) || isEnclosingBorder(cs, rootGround);
            const hasInteractive = Boolean(el.querySelector("input, select, [role=radiogroup], [role=tablist], [role=toolbar]"))
              || [...el.querySelectorAll("button, [role=button], a[href]")].some(b => visibleBox(b) !== null && !isInlineEditableWord(b));
            if (ownPanel && !hasInteractive) {
              consider(box.top);
              return;
            }
          }
        }
        if (isRowElement(el) && box.height >= 20) {
          consider(box.top);
          return;
        }
      }
      for (const child of el.children) visit(child, barHere);
    };
    visit(root, false);

    if (!Number.isFinite(firstContentTop)) {
      return rootRect.top;
    }
    return firstContentTop;
  };

  const contentTop = findContentTop();

  const barAtoms: { readonly box: Box; readonly words: string }[] = [];
  const collectBarAtoms = (el: Element) => {
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (box.top >= contentTop - 2) continue;
      if (box.bottom > contentTop + 8) {
        collectBarAtoms(child);
        continue;
      }
      if (isSvgOrDescendant(child)) continue;
      const isControl = isNativePressable(child) || isEditableField(child);
      const isHead = isHeadingEl(child);
      if (isControl || isHead) {
        if (!isDialogCloseButton(child, box)) {
          barAtoms.push({ box, words: wordsOf(child) });
        }
        continue;
      }
      const role = child.getAttribute("role");
      if (role === "alert" || role === "status") {
        if ((child.textContent ?? "").trim().length > 0) {
          barAtoms.push({ box, words: wordsOf(child) });
        }
        continue;
      }
      if (child.tagName.toUpperCase() === "LABEL") {
        const htmlFor = child.getAttribute("for");
        const target = (child as HTMLLabelElement).control ?? (htmlFor ? doc.getElementById(htmlFor) : null);
        if (target && root.contains(target)) {
          const tBox = visibleBox(target);
          if (tBox && tBox.top < contentTop + 8) {
            if (child.contains(target)) collectBarAtoms(child);
            continue;
          }
        }
      }
      if (child.tagName.toUpperCase() === "P") {
        if ((child.textContent ?? "").trim().length > 0) {
          const hasStandaloneBtn = [...child.querySelectorAll("button, [role=button]")]
            .some(b => visibleBox(b) !== null && !isInlineEditableWord(b));
          if (!hasStandaloneBtn) {
            barAtoms.push({ box, words: wordsOf(child) });
            continue;
          }
        } else {
          continue;
        }
      }

      if (child.children.length === 0 && hasDirectVisibleText(child)) {
        barAtoms.push({ box, words: wordsOf(child) });
        continue;
      }
      collectBarAtoms(child);
    }
  };
  collectBarAtoms(root);

  barAtoms.sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);
  const barBands: { top: number; bottom: number; words: string[] }[] = [];
  for (const atom of barAtoms) {
    const aMid = (atom.box.top + atom.box.bottom) / 2;
    let placed = false;
    for (const band of barBands) {
      const overlap = Math.min(band.bottom, atom.box.bottom) - Math.max(band.top, atom.box.top);
      const minH = Math.min(band.bottom - band.top, atom.box.height);
      const bMid = (band.top + band.bottom) / 2;
      if (overlap >= minH * 0.3 || Math.abs(aMid - bMid) <= 14) {
        band.top = Math.min(band.top, atom.box.top);
        band.bottom = Math.max(band.bottom, atom.box.bottom);
        if (atom.words && !band.words.includes(atom.words)) band.words.push(atom.words);
        placed = true;
        break;
      }
    }
    if (!placed) {
      barBands.push({ top: atom.box.top, bottom: atom.box.bottom, words: atom.words ? [atom.words] : [] });
    }
  }
  const barItems: CentreItem[] = barBands.map((band, i) => ({
    words: band.words.slice(0, 5).join(" · "),
    detail: "bar " + String(i + 1) + " (y=" + String(Math.round(band.top - rootRect.top)) + ".." + String(Math.round(band.bottom - rootRect.top)) + ")",
  }));

  const actionItems: CentreItem[] = [];
  /** The first switch of a page or dialog chooses its view; that is no tool, and neither is a toggle with a number, which filters by what it counts. */
  let views: Element | undefined;
  const filtersByCount = (el: Element): boolean => el.hasAttribute("aria-pressed") && /\d$/.test(wordsOf(el).trim());
  const collectActions = (el: Element) => {
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (isSvgOrDescendant(child) || isRowElement(child)) continue;

      const role = child.getAttribute("role");
      if (role === "radiogroup" || role === "tablist") {
        const labels = [...child.querySelectorAll("[role=radio], [role=tab], button")]
          .filter(opt => visibleBox(opt) !== null)
          .map(opt => wordsOf(opt));
        if (!views) views = child;
        else if (labels.length > 0) actionItems.push({ words: labels.join(" / "), detail: role });
        continue;
      }

      if (isNativePressable(child)) {
        if (isDialogCloseButton(child, box)) continue;
        if (isInListRow(child)) continue;
        if (isInlineEditableWord(child)) continue;
        if (isDisclosureButton(child)) continue;
        if (filtersByCount(child)) continue;
        actionItems.push({ words: wordsOf(child), detail: child.tagName.toLowerCase() });
        continue;
      }
      collectActions(child);
    }
  };
  collectActions(root);

  interface ColumnCluster {
    left: number;
    right: number;
    top: number;
    bottom: number;
    words: string;
  }

  let bestColumns: ColumnCluster[] = [];
  const isSingleControlOrLabel = (el: Element, box: Box): boolean => {
    if (isNativePressable(el) || isEditableField(el) || isCheckboxOrSwitch(el)) return true;
    if (box.height <= 48) {
      const kids = [...el.children].filter(c => visibleBox(c) !== null);
      if (kids.length <= 2 && kids.every(c => isNativePressable(c) || isEditableField(c) || isCheckboxOrSwitch(c) || isSvgOrDescendant(c))) {
        return true;
      }
    }
    return false;
  };

  const inspectColumns = (el: Element) => {
    const elBox = visibleBox(el);
    if (!elBox) return;
    if (isBarRegion(el) || isRowElement(el)) return;
    const tag = el.tagName.toUpperCase();
    const role = el.getAttribute("role");
    if (tag === "TABLE" || tag === "THEAD" || tag === "TBODY" || tag === "TR" || role === "table" || role === "grid" || role === "row") return;

    const kids: { el: Element; box: Box }[] = [];
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (box.bottom <= contentTop + 4) continue;
      const cs = styleOf(child);
      if (cs.position === "fixed" || cs.position === "absolute") continue;
      if (isBarRegion(child)) continue;
      if (box.width < 80 || box.height < 52) continue;
      if (isSingleControlOrLabel(child, box)) continue;
      const textLen = (child.textContent ?? "").trim().length;
      const hasMedia = child.querySelector("svg, canvas, img, input, textarea, [contenteditable]") !== null;
      if (textLen === 0 && !hasMedia) continue;
      kids.push({ el: child, box });
    }

    if (kids.length >= 2) {
      const clusters: ColumnCluster[] = [];
      for (const { el: kEl, box } of kids.sort((a, b) => a.box.left - b.box.left)) {
        const hit = clusters.find(c => {
          const xOverlap = Math.min(c.right, box.right) - Math.max(c.left, box.left);
          const minW = Math.min(c.right - c.left, box.width);
          return xOverlap >= minW * 0.25;
        });
        if (hit) {
          hit.left = Math.min(hit.left, box.left);
          hit.right = Math.max(hit.right, box.right);
          hit.top = Math.min(hit.top, box.top);
          hit.bottom = Math.max(hit.bottom, box.bottom);
        } else {
          clusters.push({ left: box.left, right: box.right, top: box.top, bottom: box.bottom, words: wordsOf(kEl) });
        }
      }
      if (clusters.length >= 2) {
        const active: ColumnCluster[] = [];
        for (const c of clusters) {
          const overlapsAnother = clusters.some(o => o !== c && (Math.min(c.bottom, o.bottom) - Math.max(c.top, o.top)) >= 40);
          if (overlapsAnother) active.push(c);
        }
        const looksLikeSettingRow = active.length === 2
          && Math.max(active[0]!.bottom - active[0]!.top, active[1]!.bottom - active[1]!.top) <= 72
          && kids.some(k => isSingleControlOrLabel(k.el, k.box));
        if (!looksLikeSettingRow && active.length > bestColumns.length) {
          bestColumns = active;
        }
      }
    }

    for (const child of el.children) {
      if (visibleBox(child)) inspectColumns(child);
    }
  };
  inspectColumns(root);

  const columnCount = Math.max(1, bestColumns.length);
  const columnItems: CentreItem[] = bestColumns.map((col, i) => ({
    words: col.words,
    detail: "col " + String(i + 1) + " (" + String(Math.round(col.right - col.left)) + "x" + String(Math.round(col.bottom - col.top)) + ")",
  }));

  type LineAtom = {
    readonly box: Box;
    readonly size: number;
    readonly weight: "bold" | "regular";
    readonly color: string;
    readonly kind: string;
    readonly filled: boolean;
    readonly words: string;
    readonly col: number;
  };

  const colorBucketOf = (c: RGBA): string => {
    if (rgbDist(c, inkColor) <= 28) return "ink";
    if (rgbDist(c, mutedColor) <= 28) return "muted";
    if (isAccentColor(c, false, rootGround)) return "accent";
    const q = (v: number) => Math.min(255, Math.round(v / 32) * 32);
    return "rgb(" + String(q(c[0])) + "," + String(q(c[1])) + "," + String(q(c[2])) + ")";
  };

  const colIndexOf = (box: Box): number => {
    if (bestColumns.length < 2) return 0;
    const mid = (box.left + box.right) / 2;
    for (let i = 0; i < bestColumns.length; i += 1) {
      if (mid >= bestColumns[i]!.left - 8 && mid <= bestColumns[i]!.right + 8) return i;
    }
    return 0;
  };

  const lineAtoms: LineAtom[] = [];
  const pushAtom = (el: Element, box: Box, kind: string) => {
    const cs = styleOf(el);
    const size = Math.round((parseFloat(cs.fontSize) || baseFontPx) / 2) * 2;
    const weight = (parseInt(cs.fontWeight, 10) || 400) >= 550 ? "bold" : "regular";
    const bg = parseRgba(cs.backgroundColor);
    const filled = bg[3] > 0.3 && rgbDist(blend(bg, rootGround), rootGround) >= 60;
    const bucket = colorBucketOf(parseRgba(cs.color)), color = kind === "controls" && (filled || bucket === "accent") ? "ink" : bucket;
    const effectiveWeight = kind === "controls" && (filled || isThingDialog) ? "regular" : weight;
    const words = wordsOf(el);
    if (!words || words.startsWith("<")) return;
    lineAtoms.push({ box, size, weight: effectiveWeight, color, kind, filled, words, col: colIndexOf(box) });
  };

  const isProseList = (el: Element): boolean => {
    if (el.tagName.toUpperCase() !== "LI") return false;
    if (el.querySelector("button, [role=button], input, select")) return false;
    const parent = el.parentElement;
    if (!parent) return false;
    const styleType = styleOf(parent).listStyleType;
    return styleType !== "none" || parent.closest("[contenteditable=true], article") !== null;
  };

  /** A name with its explanation and its control, whatever the control is, stands as one line of one kind. */
  const isNamedRow = (el: Element): boolean => {
    if (el.getAttribute("role") !== "group") return false;
    const inside = (attribute: string) => (el.getAttribute(attribute) ?? "").split(/\s+/).map(id => id ? doc.getElementById(id) : null).find(one => one && el.contains(one));
    const name = inside("aria-labelledby");
    return Boolean(name && !isHeadingEl(name) && inside("aria-describedby")) && !el.querySelector("h1, h2, h3, h4, h5, h6, [role=heading]");
  };

  const collectLines = (el: Element) => {
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (isSvgOrDescendant(child) || child.classList.contains("orbit-export-sheet")) continue;
      const tag = child.tagName.toUpperCase();
      const role = child.getAttribute("role");

      if (role === "alert" || role === "status") {
        pushAtom(child, box, "alert");
        continue;
      }
      if (isHeadingEl(child)) {
        pushAtom(child, box, "heading");
        continue;
      }
      if (isDisclosureButton(child)) {
        pushAtom(child, box, "controls");
        continue;
      }
      if (role === "radiogroup" || role === "tablist" || role === "toolbar") {
        pushAtom(child, box, "controls");
        continue;
      }
      if (isNamedRow(child)) {
        pushAtom(child, box, "row");
        continue;
      }
      if (isRowElement(child)) {
        if (isProseList(child)) {
          pushAtom(child, box, "prose");
        } else {
          pushAtom(child, box, "row");
        }
        continue;
      }
      if (isEditableField(child)) {
        const cs = styleOf(child);
        const fs = parseFloat(cs.fontSize) || baseFontPx;
        const wt = parseInt(cs.fontWeight, 10) || 400;
        if (fs >= baseFontPx * 1.25 && wt >= 550) {
          pushAtom(child, box, "heading");
        } else if (tag === "TEXTAREA" || child.getAttribute("contenteditable") === "true" || child.getAttribute("contenteditable") === "") {
          pushAtom(child, box, "prose");
        } else {
          pushAtom(child, box, "field");
        }
        continue;
      }
      if (isNativePressable(child)) {
        if (isDialogCloseButton(child, box)) continue;
        if (isInlineEditableWord(child)) continue;
        pushAtom(child, box, "controls");
        continue;
      }
      if (tag === "P" || tag === "BLOCKQUOTE") {
        pushAtom(child, box, "prose");
        continue;
      }
      if (child.children.length === 0 && hasDirectVisibleText(child)) {
        const cs = styleOf(child);
        const fs = parseFloat(cs.fontSize) || baseFontPx;
        const wt = parseInt(cs.fontWeight, 10) || 400;
        pushAtom(child, box, fs >= baseFontPx * 1.25 && wt >= 550 ? "heading" : "prose");
        continue;
      }
      collectLines(child);
    }
  };
  collectLines(root);

  lineAtoms.sort((a, b) => a.col - b.col || a.box.top - b.box.top || a.box.left - b.box.left);
  const visualLines: { col: number; top: number; bottom: number; atoms: LineAtom[] }[] = [];
  for (const atom of lineAtoms) {
    const mid = (atom.box.top + atom.box.bottom) / 2;
    let joined = false;
    for (let i = visualLines.length - 1; i >= 0; i -= 1) {
      const line = visualLines[i]!;
      if (line.col !== atom.col) break;
      const overlap = Math.min(line.bottom, atom.box.bottom) - Math.max(line.top, atom.box.top);
      const minH = Math.min(line.bottom - line.top, atom.box.height);
      const lMid = (line.top + line.bottom) / 2;
      if (overlap >= minH * 0.4 || Math.abs(mid - lMid) <= 10) {
        line.top = Math.min(line.top, atom.box.top);
        line.bottom = Math.max(line.bottom, atom.box.bottom);
        line.atoms.push(atom);
        joined = true;
        break;
      }
      if (atom.box.top - line.bottom > 20) break;
    }
    if (!joined) {
      visualLines.push({ col: atom.col, top: atom.box.top, bottom: atom.box.bottom, atoms: [atom] });
    }
  }

  const kindPriority = (k: string): number =>
    k === "heading" ? 6 : k === "alert" ? 5 : k === "row" ? 4 : k === "field" ? 3 : k === "prose" ? 2 : 1;

  const lineKindMap = new Map<string, { count: number; sample: string; sig: string }>();
  for (const line of visualLines) {
    const lead = [...line.atoms].sort((a, b) => kindPriority(b.kind) - kindPriority(a.kind) || Number(a.filled) - Number(b.filled) || b.size - a.size)[0]!;
    const sig = lead.kind + " " + String(lead.size) + "px " + lead.weight + " " + lead.color;
    const existing = lineKindMap.get(sig);
    if (existing) {
      existing.count += 1;
    } else {
      const words = line.atoms.map(a => a.words).slice(0, 3).join(" · ");
      lineKindMap.set(sig, { count: 1, sample: words, sig });
    }
  }
  const lineKindItems: CentreItem[] = [...lineKindMap.values()].map(entry => ({
    words: entry.sample,
    detail: entry.sig + " (x" + String(entry.count) + ")",
  }));

  const extractCssColors = (val: string): RGBA[] => {
    if (!val || val === "none") return [];
    const found: RGBA[] = [];
    const re = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]+\)|#[0-9a-f]{3,8}\b/gi;
    for (const match of val.matchAll(re)) {
      const c = parseRgba(match[0]);
      if (c[3] > 0.1) found.push(c);
    }
    return found;
  };

  /** A flat button wears the accent as its color. What draws the eye away from the centre is a second ground, a frame, or a word in the accent that is no button. */
  const isFlatButton = (el: Element, why: string) => (why === "color" || why === "svg") && isNativePressable(el) && el.tagName.toUpperCase() !== "A" && el.getAttribute("role") !== "link";
  const accentOwners = new Map<Element, { words: string; why: string }>();
  const ownerOfAccent = (el: Element): Element => {
    let cur: Element | null = el;
    while (cur && cur !== root) {
      if (isNativePressable(cur) || isEditableField(cur) || isHeadingEl(cur)) return cur;
      cur = cur.parentElement;
    }
    return el;
  };

  const walkAccent = (el: Element, parentGround: RGBA) => {
    for (const child of el.children) {
      const box = visibleBox(child);
      if (!box) continue;
      if (isChosen(child) || isCheckboxOrSwitch(child) || isFieldInUse(child, box)) continue;

      const cs = styleOf(child);
      const bg = parseRgba(cs.backgroundColor);
      const nextGround = bg[3] > 0.04 ? blend(bg, parentGround) : parentGround;
      let why = "";

      if (isAccentColor(bg, true, parentGround)) {
        why = "background";
      } else if (accentIsChromatic) {
        const fg = parseRgba(cs.color);
        const ownsInk = hasDirectVisibleText(child)
          || (child.tagName.toUpperCase() === "SVG")
          || (isNativePressable(child) && [...child.children].some(c => c.tagName.toUpperCase() === "SVG"));
        if (ownsInk && isAccentColor(fg, false, nextGround)) {
          why = "color";
        } else if (cs.backgroundImage !== "none" && extractCssColors(cs.backgroundImage).some(c => isAccentColor(c, false, nextGround))) {
          why = "gradient";
        } else if (cs.boxShadow !== "none" && extractCssColors(cs.boxShadow).some(c => isAccentColor(c, false, nextGround))) {
          why = "shadow";
        } else {
          const borders = [
            [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
            [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
            [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
            [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
          ] as const;
          for (const [w, st, col] of borders) {
            if (st !== "none" && st !== "hidden" && parseFloat(w) >= 0.8 && isAccentColor(parseRgba(col), false, nextGround)) {
              why = "border";
              break;
            }
          }
          if (!why && isSvgOrDescendant(child)) {
            const fill = parseRgba(cs.fill);
            const stroke = parseRgba(cs.stroke);
            if (isAccentColor(fill, false, nextGround) || isAccentColor(stroke, false, nextGround)) {
              why = "svg";
            }
          }
        }
      }

      if (why) {
        const owner = ownerOfAccent(child);
        if (!isFlatButton(owner, why) && !isChosen(owner) && !accentOwners.has(owner)) {
          accentOwners.set(owner, { words: wordsOf(owner), why });
        }
      }
      if (!isSvgOrDescendant(child)) walkAccent(child, nextGround);
    }
  };
  walkAccent(root, rootGround);

  const accentItems: CentreItem[] = [...accentOwners.values()].map(({ words, why }) => ({ words, detail: why }));

  const metrics: Record<CentreMetric, CentreMetricResult> = {
    levels: { count: maxLevel, limit: limits.levels, items: levelItems },
    bars: { count: barBands.length, limit: limits.bars, items: barItems },
    actions: { count: actionItems.length, limit: limits.actions, items: actionItems },
    lineKinds: { count: lineKindItems.length, limit: limits.lineKinds, items: lineKindItems },
    columns: { count: columnCount, limit: limits.columns, items: columnItems },
    accent: { count: accentItems.length, limit: limits.accent, items: accentItems },
  };

  const excesses: CentreExcess[] = (["levels", "bars", "actions", "lineKinds", "columns", "accent"] as const)
    .filter(m => metrics[m].count > metrics[m].limit)
    .map(m => ({ metric: m, count: metrics[m].count, limit: metrics[m].limit, items: metrics[m].items }));

  return {
    kind: detectedKind,
    viewport: { width: vpW, height: vpH },
    metrics,
    excesses,
  };
}

export function checkBaseline(
  measured: readonly MeasuredSurface[],
  baseline: readonly BaselineEntry[],
): BaselineCheckResult {
  const keyOf = (page: string, size: string, metric: CentreMetric) => page + "@@" + size + "@@" + metric;
  const baselineMap = new Map<string, BaselineEntry>();
  for (const entry of baseline) baselineMap.set(keyOf(entry.page, entry.size, entry.metric), entry);

  const regressions: BaselineCheckResult["regressions"][number][] = [];
  const improvements: BaselineCheckResult["improvements"][number][] = [];

  for (const surface of measured) {
    for (const metric of CENTRE_METRICS) {
      const res = surface.measure.metrics[metric];
      const key = keyOf(surface.page, surface.size, metric);
      const base = baselineMap.get(key);
      if (res.count > res.limit) {
        if (!base || res.count > base.count) {
          regressions.push({
            page: surface.page,
            size: surface.size,
            owner: surface.owner,
            metric,
            count: res.count,
            limit: res.limit,
            baseline: base ? base.count : null,
            items: res.items,
          });
        } else if (res.count < base.count) {
          improvements.push({
            page: surface.page,
            size: surface.size,
            owner: surface.owner,
            metric,
            count: res.count,
            limit: res.limit,
            baseline: base.count,
          });
        }
      } else if (base) {
        improvements.push({
          page: surface.page,
          size: surface.size,
          owner: surface.owner,
          metric,
          count: res.count,
          limit: res.limit,
          baseline: base.count,
        });
      }
    }
  }

  const measuredSurfaces = new Set(measured.map(s => s.page + "@@" + s.size));
  for (const entry of baseline) {
    if (!measuredSurfaces.has(entry.page + "@@" + entry.size)) {
      improvements.push({
        page: entry.page,
        size: entry.size,
        owner: entry.owner,
        metric: entry.metric,
        count: 0,
        limit: entry.limit,
        baseline: entry.count,
      });
    }
  }

  const unreasoned = baseline.filter(entry => !entry.page.startsWith("gallery/") && !(typeof entry.why === "string" && entry.why.trim().length > 0));
  return { regressions, improvements, unreasoned };
}

export function buildBaselineEntries(measured: readonly MeasuredSurface[]): BaselineEntry[] {
  const entries: BaselineEntry[] = [];
  for (const surface of measured) {
    for (const ex of surface.measure.excesses) {
      entries.push({
        page: surface.page,
        size: surface.size,
        owner: surface.owner,
        metric: ex.metric,
        count: ex.count,
        limit: ex.limit,
      });
    }
  }
  const metricOrder = (m: CentreMetric) => CENTRE_METRICS.indexOf(m);
  entries.sort((a, b) =>
    a.page.localeCompare(b.page)
    || a.size.localeCompare(b.size)
    || metricOrder(a.metric) - metricOrder(b.metric),
  );
  return entries;
}

export function formatExcesses(page: string, size: string, measure: CentreMeasure): string {
  if (!measure.excesses.length) return "";
  return measure.excesses.map(ex => {
    const words = ex.items.map(i => i.detail ? "\"" + i.words + "\" [" + i.detail + "]" : "\"" + i.words + "\"").join(", ");
    return page + " (" + size + "): " + ex.metric + " = " + String(ex.count) + " > limit " + String(ex.limit) + " — " + words;
  }).join("\n");
}

export function formatBaselineDiff(diff: BaselineCheckResult): string {
  const lines: string[] = [];
  for (const r of diff.regressions) {
    const words = r.items.map(i => i.detail ? "\"" + i.words + "\" [" + i.detail + "]" : "\"" + i.words + "\"").join(", ");
    const was = r.baseline === null ? "new excess" : "was " + String(r.baseline);
    lines.push("REGRESSION [" + r.owner + "] " + r.page + " (" + r.size + ") " + r.metric + ": " + String(r.count) + " > limit " + String(r.limit) + " (" + was + ") — " + words);
  }
  for (const imp of diff.improvements) {
    const note = imp.count <= imp.limit ? "now passes; remove from baseline" : "lower baseline from " + String(imp.baseline) + " to " + String(imp.count);
    lines.push("IMPROVED [" + imp.owner + "] " + imp.page + " (" + imp.size + ") " + imp.metric + ": " + String(imp.count) + " (limit " + String(imp.limit) + ", baseline " + String(imp.baseline) + ") — " + note);
  }
  for (const u of diff.unreasoned) {
    lines.push("UNREASONED [" + u.owner + "] " + u.page + " (" + u.size + ") " + u.metric + ": app baseline entry has no why (user's word, day and time)");
  }
  return lines.join("\n");
}
