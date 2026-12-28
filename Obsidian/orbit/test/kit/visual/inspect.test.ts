import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { inspect, type Finding, type InspectOptions } from "./inspect.ts";

interface FakeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface FakeStyleInit {
  display?: string;
  visibility?: string;
  opacity?: string;
  overflowX?: string;
  overflowY?: string;
  textOverflow?: string;
  webkitLineClamp?: string;
  position?: string;
  float?: string;
  transform?: string;
  pointerEvents?: string;
  clip?: string;
  clipPath?: string;
  fontSize?: string;
  backgroundColor?: string;
  boxShadow?: string;
  borderTopWidth?: string;
  borderRightWidth?: string;
  borderBottomWidth?: string;
  borderLeftWidth?: string;
  borderTopStyle?: string;
  borderRightStyle?: string;
  borderBottomStyle?: string;
  borderLeftStyle?: string;
}

interface FakeElementInit {
  tag?: string;
  id?: string;
  classes?: readonly string[];
  attrs?: Readonly<Record<string, string>>;
  text?: string;
  rect?: FakeRect;
  clientWidth?: number;
  clientHeight?: number;
  clientLeft?: number;
  clientTop?: number;
  scrollWidth?: number;
  scrollHeight?: number;
  style?: FakeStyleInit;
  textRects?: readonly FakeRect[];
  value?: string;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  namespaceURI?: string;
}

function toDomRect(r: FakeRect): DOMRect {
  return {
    x: r.left,
    y: r.top,
    left: r.left,
    top: r.top,
    right: r.left + r.width,
    bottom: r.top + r.height,
    width: r.width,
    height: r.height,
    toJSON() {
      return this;
    },
  };
}

class FakeTextNode {
  readonly nodeType = 3;
  nodeValue: string;
  parentElement: FakeElement | null = null;
  readonly ownerDocument: FakeDocument;
  readonly rects: readonly FakeRect[] | undefined;

  constructor(doc: FakeDocument, text: string, rects?: readonly FakeRect[]) {
    this.ownerDocument = doc;
    this.nodeValue = text;
    this.rects = rects;
  }
}

class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly localName: string;
  readonly namespaceURI: string;
  readonly ownerDocument: FakeDocument;
  readonly children: FakeElement[] = [];
  readonly childNodes: (FakeElement | FakeTextNode)[] = [];
  readonly attrs = new Map<string, string>();
  readonly classListSet = new Set<string>();
  parentElement: FakeElement | null = null;
  rect: FakeRect;
  clientWidth: number;
  clientHeight: number;
  clientLeft: number;
  clientTop: number;
  scrollWidth: number;
  scrollHeight: number;
  styleData: Required<FakeStyleInit>;
  value: string;
  placeholder: string;
  type: string;
  disabled: boolean;

  constructor(doc: FakeDocument, init: FakeElementInit = {}) {
    this.ownerDocument = doc;
    const tag = (init.tag ?? "div").toLowerCase();
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.namespaceURI = init.namespaceURI ?? "http://www.w3.org/1999/xhtml";
    this.rect = init.rect ?? { left: 0, top: 0, width: 100, height: 32 };
    this.clientLeft = init.clientLeft ?? 0;
    this.clientTop = init.clientTop ?? 0;
    this.clientWidth = init.clientWidth ?? this.rect.width;
    this.clientHeight = init.clientHeight ?? this.rect.height;
    this.scrollWidth = init.scrollWidth ?? this.clientWidth;
    this.scrollHeight = init.scrollHeight ?? this.clientHeight;
    this.value = init.value ?? "";
    this.placeholder = init.placeholder ?? "";
    this.type = init.type ?? "";
    this.disabled = init.disabled ?? false;
    if (init.id !== undefined) this.attrs.set("id", init.id);
    if (init.classes) {
      for (const c of init.classes) this.classListSet.add(c);
    }
    if (init.attrs) {
      for (const [k, v] of Object.entries(init.attrs)) this.attrs.set(k, v);
    }
    if (init.type) this.attrs.set("type", init.type);
    if (init.disabled) this.attrs.set("disabled", "");
    this.styleData = {
      display: init.style?.display ?? (tag === "span" || tag === "a" || tag === "b" ? "inline" : "block"),
      visibility: init.style?.visibility ?? "visible",
      opacity: init.style?.opacity ?? "1",
      overflowX: init.style?.overflowX ?? "visible",
      overflowY: init.style?.overflowY ?? "visible",
      textOverflow: init.style?.textOverflow ?? "clip",
      webkitLineClamp: init.style?.webkitLineClamp ?? "none",
      position: init.style?.position ?? "static",
      float: init.style?.float ?? "none",
      transform: init.style?.transform ?? "none",
      pointerEvents: init.style?.pointerEvents ?? "auto",
      clip: init.style?.clip ?? "auto",
      clipPath: init.style?.clipPath ?? "none",
      fontSize: init.style?.fontSize ?? "14px",
      backgroundColor: init.style?.backgroundColor ?? "rgba(0, 0, 0, 0)",
      boxShadow: init.style?.boxShadow ?? "none",
      borderTopWidth: init.style?.borderTopWidth ?? "0px",
      borderRightWidth: init.style?.borderRightWidth ?? "0px",
      borderBottomWidth: init.style?.borderBottomWidth ?? "0px",
      borderLeftWidth: init.style?.borderLeftWidth ?? "0px",
      borderTopStyle: init.style?.borderTopStyle ?? "none",
      borderRightStyle: init.style?.borderRightStyle ?? "none",
      borderBottomStyle: init.style?.borderBottomStyle ?? "none",
      borderLeftStyle: init.style?.borderLeftStyle ?? "none",
    };
    if (init.text !== undefined) {
      this.appendText(init.text, init.textRects);
    }
  }

  get id(): string {
    return this.attrs.get("id") ?? "";
  }

  get title(): string {
    return this.attrs.get("title") ?? "";
  }

  get htmlFor(): string {
    return this.attrs.get("for") ?? "";
  }

  get hidden(): boolean {
    return this.attrs.has("hidden");
  }

  get isConnected(): boolean {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get classList(): readonly string[] {
    return [...this.classListSet];
  }

  get textContent(): string {
    let out = "";
    for (const child of this.childNodes) {
      out += child instanceof FakeTextNode ? child.nodeValue : child.textContent;
    }
    return out;
  }

  append(...nodes: FakeElement[]): this {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
      this.childNodes.push(node);
    }
    return this;
  }

  appendText(text: string, rects?: readonly FakeRect[]): FakeTextNode {
    const node = new FakeTextNode(this.ownerDocument, text, rects);
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    let cur = (other as { parentElement?: FakeElement | null } | null)?.parentElement ?? null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  getBoundingClientRect(): DOMRect {
    return toDomRect(this.rect);
  }

  matches(selector: string): boolean {
    return selector.split(",").some(part => matchSimple(this, part.trim()));
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (el: FakeElement) => {
      for (const child of el.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matchAtom(el: FakeElement, atom: string): boolean {
  if (!atom || atom === "*") return true;
  if (atom.includes(":not(")) {
    const idx = atom.indexOf(":not(");
    const base = atom.slice(0, idx);
    const inner = atom.slice(idx + 5, -1);
    return matchAtom(el, base) && !matchAtom(el, inner);
  }
  const tokens = atom.match(/(?:^[a-z0-9-]+|#[a-z0-9_-]+|\.[a-z0-9_-]+|\[[^\]]+\])/gi);
  if (!tokens) return false;
  for (const token of tokens) {
    if (token.startsWith("#")) {
      if (el.id !== token.slice(1)) return false;
    } else if (token.startsWith(".")) {
      if (!el.classListSet.has(token.slice(1))) return false;
    } else if (token.startsWith("[")) {
      const inner = token.slice(1, -1);
      const eq = inner.indexOf("=");
      if (eq === -1) {
        if (!el.hasAttribute(inner)) return false;
      } else {
        const key = inner.slice(0, eq);
        const val = inner.slice(eq + 1).replace(/^["']|["']$/g, "");
        if (el.getAttribute(key) !== val) return false;
      }
    } else if (el.localName !== token.toLowerCase()) {
      return false;
    }
  }
  return true;
}

function matchSimple(el: FakeElement, selector: string): boolean {
  const parts = selector.split(/\s+/).filter(Boolean);
  if (!parts.length) return false;
  const last = parts[parts.length - 1]!;
  if (!matchAtom(el, last)) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const need = parts[i]!;
    while (cur && !matchAtom(cur, need)) cur = cur.parentElement;
    if (!cur) return false;
    cur = cur.parentElement;
  }
  return true;
}

class FakeWindow {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly coarse: boolean;
  styleCalls = 0;

  constructor(width = 1100, height = 800, coarse = false) {
    this.innerWidth = width;
    this.innerHeight = height;
    this.coarse = coarse;
  }

  getComputedStyle(el: FakeElement): CSSStyleDeclaration {
    this.styleCalls += 1;
    return el.styleData as unknown as CSSStyleDeclaration;
  }

  matchMedia(query: string): { matches: boolean } {
    const asksTouch = /hover:\s*none|pointer:\s*coarse/i.test(query);
    return { matches: asksTouch ? this.coarse : false };
  }
}

class FakeDocument {
  readonly nodeType = 9;
  readonly defaultView: FakeWindow;
  readonly documentElement: FakeElement;
  readonly body: FakeElement;
  hitTest: ((x: number, y: number) => FakeElement | null) | undefined;

  constructor(width = 1100, height = 800, coarse = false) {
    this.defaultView = new FakeWindow(width, height, coarse);
    this.documentElement = new FakeElement(this, {
      tag: "html",
      rect: { left: 0, top: 0, width, height },
      clientWidth: width,
      clientHeight: height,
    });
    this.body = new FakeElement(this, {
      tag: "body",
      rect: { left: 0, top: 0, width, height },
      clientWidth: width,
      clientHeight: height,
    });
    this.documentElement.append(this.body);
  }

  el(init: FakeElementInit = {}): FakeElement {
    return new FakeElement(this, init);
  }

  getElementById(id: string): FakeElement | null {
    const walk = (el: FakeElement): FakeElement | null => {
      if (el.id === id) return el;
      for (const child of el.children) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this.documentElement);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector: string): FakeElement | null {
    return this.documentElement.querySelector(selector);
  }

  createTreeWalker(root: FakeElement, whatToShow: number): { nextNode(): FakeTextNode | null } {
    const list: FakeTextNode[] = [];
    if (whatToShow === 4) {
      const walk = (el: FakeElement) => {
        for (const child of el.childNodes) {
          if (child instanceof FakeTextNode) list.push(child);
          else walk(child);
        }
      };
      walk(root);
    }
    let idx = 0;
    return {
      nextNode() {
        const item = list[idx];
        idx += 1;
        return item ?? null;
      },
    };
  }

  createRange(): { selectNodeContents(node: FakeTextNode): void; getClientRects(): DOMRect[] } {
    let current: FakeTextNode | null = null;
    return {
      selectNodeContents(node: FakeTextNode) {
        current = node;
      },
      getClientRects() {
        if (!current) return [];
        const rects = current.rects ?? (current.parentElement ? [current.parentElement.rect] : []);
        return rects.map(toDomRect);
      },
    };
  }

  elementFromPoint(x: number, y: number): FakeElement | null {
    if (this.hitTest) return this.hitTest(x, y);
    return null;
  }
}

function runInspect(root: FakeElement | FakeDocument, options?: InspectOptions): Finding[] {
  return inspect(root as unknown as Element | Document, options);
}

test("pure DOM visual probe files have no Node, Obsidian or bare global dependencies", () => {
  const dir = import.meta.dirname;
  for (const file of ["inspect.ts", "dom.ts"]) {
    const src = readFileSync(resolve(dir, file), "utf8");
    assert.doesNotMatch(src, /from\s+["'](?:node:|obsidian\b)/);
    assert.doesNotMatch(src, /(?<!\.)\b(?:window|document|getComputedStyle|matchMedia|NodeFilter|HTMLElement|SVGElement)\b(?!\s*:)/);
    assert.doesNotMatch(src, new RegExp("(^|[^:])" + "/" + "/|" + "/" + "\\*", "m"));
  }
});

test("healthy controls on desktop, narrow wrapping surface, inline link and labeled checkbox pass", () => {
  const doc = new FakeDocument(360, 640, false);
  const root = doc.el({
    classes: ["panel"],
    rect: { left: 0, top: 0, width: 360, height: 320 },
    clientWidth: 360,
    clientHeight: 320,
    scrollWidth: 360,
    scrollHeight: 320,
  });
  const btn1 = doc.el({
    tag: "button",
    classes: ["action"],
    text: "Save",
    rect: { left: 16, top: 16, width: 72, height: 28 },
    textRects: [{ left: 24, top: 22, width: 48, height: 16 }],
  });
  const btn2 = doc.el({
    tag: "button",
    classes: ["action"],
    text: "Cancel",
    rect: { left: 96, top: 16, width: 80, height: 28 },
    textRects: [{ left: 104, top: 22, width: 56, height: 16 }],
  });
  const inlineLink = doc.el({
    tag: "a",
    attrs: { href: "#doc" },
    text: "Details",
    rect: { left: 16, top: 64, width: 52, height: 18 },
    style: { display: "inline" },
    textRects: [{ left: 16, top: 65, width: 50, height: 16 }],
  });
  const label = doc.el({
    tag: "label",
    rect: { left: 16, top: 96, width: 120, height: 28 },
  });
  const check = doc.el({
    tag: "input",
    type: "checkbox",
    rect: { left: 16, top: 102, width: 16, height: 16 },
  });
  label.append(check);
  root.append(btn1, btn2, inlineLink, label);
  doc.body.append(root);

  assert.deepEqual(runInspect(root), []);
});

test("hidden elements (display:none, hidden attr, visibility:hidden, opacity:0, sr-only) are ignored", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({
    rect: { left: 0, top: 0, width: 420, height: 200 },
    clientWidth: 420,
    clientHeight: 200,
    scrollWidth: 420,
    scrollHeight: 200,
  });
  const visibleBtn = doc.el({
    tag: "button",
    classes: ["orbit-icon-button"],
    rect: { left: 16, top: 16, width: 28, height: 28 },
  });
  const unfoldingLabel = doc.el({
    tag: "span",
    classes: ["orbit-icon-button-words"],
    text: "Unfolding label",
    rect: { left: 44, top: 16, width: 140, height: 28 },
    style: { position: "absolute", opacity: "0", pointerEvents: "none" },
  });
  visibleBtn.append(unfoldingLabel);
  const siblingBtn = doc.el({
    tag: "button",
    classes: ["orbit-icon-button"],
    rect: { left: 52, top: 16, width: 28, height: 28 },
  });
  const hiddenSmall = doc.el({
    tag: "button",
    attrs: { hidden: "" },
    rect: { left: 52, top: 16, width: 8, height: 8 },
  });
  const displayNone = doc.el({
    tag: "button",
    rect: { left: 500, top: 16, width: 10, height: 10 },
    style: { display: "none" },
  });
  const visHidden = doc.el({
    tag: "button",
    rect: { left: 52, top: 16, width: 10, height: 10 },
    style: { visibility: "hidden" },
  });
  const srOnly = doc.el({
    tag: "span",
    text: "Accessible name",
    rect: { left: 52, top: 16, width: 1, height: 1 },
    style: { position: "absolute", clipPath: "inset(50%)", overflowX: "hidden", overflowY: "hidden" },
  });
  root.append(visibleBtn, siblingBtn, hiddenSmall, displayNone, visHidden, srOnly);
  doc.body.append(root);

  assert.deepEqual(runInspect(root), []);
});

test("detects overlapping controls, overlapping text, and occluded controls while exempting modal backdrop layer", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({
    rect: { left: 0, top: 0, width: 420, height: 400 },
  });
  const a = doc.el({
    tag: "button",
    classes: ["btn-a"],
    text: "Due date",
    rect: { left: 16, top: 20, width: 80, height: 28 },
    textRects: [{ left: 20, top: 26, width: 70, height: 16 }],
  });
  const b = doc.el({
    tag: "button",
    classes: ["btn-b"],
    text: "Assigned",
    rect: { left: 76, top: 20, width: 80, height: 28 },
    textRects: [{ left: 80, top: 26, width: 70, height: 16 }],
  });
  const t1 = doc.el({
    tag: "span",
    classes: ["chip"],
    text: "architecture",
    rect: { left: 16, top: 80, width: 90, height: 20 },
    textRects: [{ left: 16, top: 80, width: 90, height: 20 }],
  });
  const t2 = doc.el({
    tag: "span",
    classes: ["project"],
    text: "Orbit Kernel",
    rect: { left: 88, top: 80, width: 90, height: 20 },
    textRects: [{ left: 88, top: 80, width: 90, height: 20 }],
  });
  const coveredBtn = doc.el({
    tag: "button",
    classes: ["row-action"],
    rect: { left: 16, top: 140, width: 80, height: 28 },
  });
  const stuckPanel = doc.el({
    tag: "div",
    classes: ["side-detail"],
    rect: { left: 0, top: 120, width: 420, height: 200 },
  });
  const bgBtn = doc.el({
    tag: "button",
    classes: ["bg-btn"],
    rect: { left: 200, top: 20, width: 80, height: 28 },
  });
  const modal = doc.el({
    tag: "div",
    attrs: { role: "dialog", "aria-modal": "true" },
    rect: { left: 180, top: 10, width: 220, height: 120 },
  });
  const modalBtn = doc.el({
    tag: "button",
    classes: ["modal-ok"],
    rect: { left: 200, top: 20, width: 80, height: 28 },
  });
  modal.append(modalBtn);
  root.append(a, b, t1, t2, coveredBtn, stuckPanel, bgBtn, modal);
  doc.body.append(root);
  doc.hitTest = (x, y) => {
    if (x >= 16 && x <= 96 && y >= 140 && y <= 168) return stuckPanel;
    if (x >= 200 && x <= 280 && y >= 20 && y <= 48) return modalBtn;
    return null;
  };

  const findings = runInspect(root, { checks: ["overlap"] });
  const codes = findings.map(f => f.code);
  assert.ok(codes.includes("control-overlap"));
  assert.ok(codes.includes("text-overlap"));
  assert.ok(codes.includes("control-occluded"));
  assert.equal(findings.some(f => f.target.selector.includes("bg-btn") || f.target.selector.includes("modal-ok")), false);
});

test("detects horizontal spill and honors explicit expected overflow only when scroll is actually reachable", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({
    classes: ["settings-pane"],
    rect: { left: 0, top: 0, width: 228, height: 400 },
    clientWidth: 228,
    clientHeight: 400,
    scrollWidth: 332,
    scrollHeight: 400,
  });
  const card = doc.el({
    classes: ["setting-card"],
    rect: { left: 8, top: 8, width: 212, height: 60 },
    clientWidth: 212,
    clientHeight: 60,
    style: { borderTopWidth: "1px", borderTopStyle: "solid", borderRightWidth: "1px", borderRightStyle: "solid", borderBottomWidth: "1px", borderBottomStyle: "solid", borderLeftWidth: "1px", borderLeftStyle: "solid" },
  });
  const spillBtn = doc.el({
    tag: "button",
    classes: ["open-settings"],
    text: "Open system",
    rect: { left: 160, top: 16, width: 160, height: 28 },
  });
  card.append(spillBtn);
  const unexpectedScroller = doc.el({
    classes: ["dialog-body"],
    rect: { left: 8, top: 80, width: 212, height: 80 },
    clientWidth: 212,
    clientHeight: 80,
    scrollWidth: 360,
    scrollHeight: 80,
    style: { overflowX: "auto", overflowY: "auto" },
  });
  const allowedScroller = doc.el({
    classes: ["wide-table"],
    attrs: { "data-orbit-expected-overflow": "x" },
    rect: { left: 8, top: 170, width: 212, height: 80 },
    clientWidth: 212,
    clientHeight: 80,
    scrollWidth: 500,
    scrollHeight: 80,
    style: { overflowX: "auto", overflowY: "auto" },
  });
  const fakeAllowed = doc.el({
    classes: ["blocked-scroller"],
    attrs: { "data-orbit-expected-overflow": "x" },
    rect: { left: 8, top: 260, width: 212, height: 60 },
    clientWidth: 212,
    clientHeight: 60,
    scrollWidth: 400,
    scrollHeight: 60,
    style: { overflowX: "auto", pointerEvents: "none" },
  });
  const hiddenAllowed = doc.el({
    classes: ["hidden-claimed-scroll"],
    attrs: { "data-orbit-expected-overflow": "x" },
    text: "Clipped despite attribute",
    rect: { left: 8, top: 330, width: 212, height: 40 },
    clientWidth: 212,
    clientHeight: 40,
    scrollWidth: 400,
    scrollHeight: 40,
    style: { overflowX: "hidden" },
  });
  root.append(card, unexpectedScroller, allowedScroller, fakeAllowed, hiddenAllowed);
  doc.body.append(root);

  const findings = runInspect(root);
  assert.ok(findings.some(f => f.code === "root-horizontal-spill"));
  assert.ok(findings.some(f => f.code === "element-horizontal-spill" && f.target.selector.includes("open-settings")));
  assert.ok(findings.some(f => f.code === "container-horizontal-spill" && f.target.selector.includes("dialog-body")));
  assert.equal(findings.some(f => f.target.selector.includes("wide-table")), false);
  assert.ok(findings.some(f => f.code === "container-horizontal-spill" && f.target.selector.includes("blocked-scroller")));
  assert.ok(findings.some(f => f.kind === "unreachable-clipping" && f.target.selector.includes("hidden-claimed-scroll")));
});

test("distinguishes unreachable clipping from ellipsis with available full-text reveal", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({
    rect: { left: 0, top: 0, width: 420, height: 420 },
  });
  const hardClip = doc.el({
    classes: ["hard-clip"],
    text: "Chopped text",
    rect: { left: 16, top: 16, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 160,
    scrollHeight: 24,
    style: { overflowX: "hidden" },
  });
  const badEllipsis = doc.el({
    classes: ["no-reveal"],
    text: "Truncated without reveal",
    rect: { left: 16, top: 52, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const emptyTitleEllipsis = doc.el({
    classes: ["empty-title"],
    attrs: { title: "   " },
    text: "Whitespace title fails",
    rect: { left: 16, top: 88, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const goodTitle = doc.el({
    classes: ["with-title"],
    attrs: { title: "Complete accessible title" },
    text: "Complete accessible title",
    rect: { left: 16, top: 124, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const tip = doc.el({
    id: "full-tip",
    attrs: { hidden: "" },
    text: "Complete described text",
    rect: { left: 0, top: 0, width: 0, height: 0 },
  });
  const goodDescribed = doc.el({
    classes: ["with-described"],
    attrs: { "aria-describedby": "full-tip" },
    text: "Complete described text",
    rect: { left: 16, top: 160, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const brokenDescribed = doc.el({
    classes: ["dangling-described"],
    attrs: { "aria-describedby": "does-not-exist" },
    text: "Broken reference",
    rect: { left: 16, top: 196, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const goodOptionReveal = doc.el({
    classes: ["tree-cell"],
    text: "Hinted by option",
    rect: { left: 16, top: 232, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const vScroll = doc.el({
    classes: ["v-scroll"],
    text: "Tall vertical content",
    rect: { left: 16, top: 268, width: 200, height: 60 },
    clientWidth: 200,
    clientHeight: 60,
    scrollWidth: 200,
    scrollHeight: 240,
    style: { overflowY: "auto" },
  });
  const clipParent = doc.el({
    classes: ["clip-bar"],
    rect: { left: 16, top: 340, width: 100, height: 32 },
    clientWidth: 100,
    clientHeight: 32,
    scrollWidth: 160,
    scrollHeight: 32,
    style: { overflowX: "hidden" },
  });
  const cutButton = doc.el({
    tag: "button",
    classes: ["cut-action"],
    text: "Actions",
    rect: { left: 96, top: 342, width: 64, height: 28 },
  });
  clipParent.append(cutButton);
  root.append(hardClip, badEllipsis, emptyTitleEllipsis, goodTitle, tip, goodDescribed, brokenDescribed, goodOptionReveal, vScroll, clipParent);
  doc.body.append(root);

  const findings = runInspect(root, {
    checks: ["unreachable-clipping"],
    canRevealText: ".tree-cell",
  });

  assert.ok(findings.some(f => f.code === "text-clipped" && f.target.selector.includes("hard-clip")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("no-reveal")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("empty-title")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("dangling-described")));
  assert.ok(findings.some(f => f.code === "element-clipped" && f.target.selector.includes("cut-action")));
  assert.equal(findings.some(f => f.target.selector.includes("with-title")), false);
  assert.equal(findings.some(f => f.target.selector.includes("with-described")), false);
  assert.equal(findings.some(f => f.target.selector.includes("tree-cell")), false);
  assert.equal(findings.some(f => f.target.selector.includes("v-scroll")), false);
});

test("detects undersized targets for desktop, touch auto-detection, and detached popout documents", () => {
  const mainDoc = new FakeDocument(1100, 800, false);
  const popoutDoc = new FakeDocument(390, 720, true);
  const btn = popoutDoc.el({
    tag: "button",
    classes: ["popout-btn"],
    rect: { left: 16, top: 16, width: 28, height: 28 },
  });
  const tiny = popoutDoc.el({
    tag: "button",
    classes: ["tiny-btn"],
    rect: { left: 60, top: 16, width: 18, height: 18 },
  });
  popoutDoc.body.append(btn, tiny);

  const desktopOnPopout = runInspect(popoutDoc, { mode: "desktop", checks: ["small-target"] });
  assert.equal(desktopOnPopout.length, 1);
  assert.equal(desktopOnPopout[0]?.code, "target-too-small");
  assert.ok(desktopOnPopout[0]?.target.selector.includes("tiny-btn"));

  const autoTouchOnPopout = runInspect(popoutDoc, { mode: "auto", checks: ["small-target"] });
  assert.equal(autoTouchOnPopout.length, 2);
  assert.equal(mainDoc.defaultView.styleCalls, 0);
  assert.ok(popoutDoc.defaultView.styleCalls > 0);
});

test("never leaks user text or private paths and bounds output size", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({
    rect: { left: 0, top: 0, width: 420, height: 600 },
  });
  const secretText = "Confidential roadmap salary 2027";
  const secretPath = "/Users/alice/Vault/Private/Secret.md";
  for (let i = 0; i < 15; i += 1) {
    root.append(doc.el({
      tag: "button",
      id: secretPath,
      classes: ["btn", "path/leak"],
      attrs: { title: secretText, "data-path": secretPath },
      text: secretText,
      rect: { left: 8, top: 8 + i * 20, width: 16, height: 16 },
    }));
  }
  doc.body.append(root);

  const findings = runInspect(root, { maxFindings: 6, maxPerCode: 4 });
  assert.equal(findings.length, 4);
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes("Confidential"), false);
  assert.equal(serialized.includes("alice"), false);
  assert.equal(serialized.includes("Secret.md"), false);
  assert.equal(serialized.includes("/Users/"), false);
});
test("expected overflow never grants a blanket exemption to overlap or small targets inside it", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 240 } });
  const scroller = doc.el({
    classes: ["wide-table"],
    attrs: { "data-orbit-expected-overflow": "x" },
    rect: { left: 8, top: 8, width: 200, height: 120 },
    clientWidth: 200,
    clientHeight: 120,
    scrollWidth: 500,
    scrollHeight: 120,
    style: { overflowX: "auto", overflowY: "auto" },
  });
  const b1 = doc.el({
    tag: "button",
    classes: ["cell-a"],
    rect: { left: 16, top: 20, width: 60, height: 28 },
  });
  const b2 = doc.el({
    tag: "button",
    classes: ["cell-b"],
    rect: { left: 40, top: 20, width: 60, height: 28 },
  });
  const tiny = doc.el({
    tag: "button",
    classes: ["cell-tiny"],
    rect: { left: 120, top: 20, width: 14, height: 14 },
  });
  scroller.append(b1, b2, tiny);
  root.append(scroller);
  doc.body.append(root);

  const findings = runInspect(root);
  assert.equal(findings.some(f => f.kind === "horizontal-spill"), false);
  assert.ok(findings.some(f => f.code === "control-overlap"));
  assert.ok(findings.some(f => f.code === "target-too-small"));
});

test("boundary tolerances, line-clamp reveal, editable input value vs crushed height, and disconnected root", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 320 } });
  const touchA = doc.el({
    tag: "button",
    classes: ["adj-a"],
    rect: { left: 16, top: 16, width: 60, height: 28 },
  });
  const touchB = doc.el({
    tag: "button",
    classes: ["adj-b"],
    rect: { left: 75, top: 16, width: 60, height: 28 },
  });
  const clampedNoReveal = doc.el({
    classes: ["clamp-bad"],
    text: "Multi-line clamped text",
    rect: { left: 16, top: 60, width: 120, height: 36 },
    clientWidth: 120,
    clientHeight: 36,
    scrollWidth: 120,
    scrollHeight: 96,
    style: { overflowY: "hidden", webkitLineClamp: "2" },
  });
  const clampedWithReveal = doc.el({
    classes: ["clamp-good"],
    attrs: { "data-orbit-reveal": "dialog" },
    text: "Multi-line clamped text",
    rect: { left: 16, top: 110, width: 120, height: 36 },
    clientWidth: 120,
    clientHeight: 36,
    scrollWidth: 120,
    scrollHeight: 96,
    style: { overflowY: "hidden", webkitLineClamp: "2" },
  });
  const healthyInput = doc.el({
    tag: "input",
    type: "text",
    value: "Very long editable input value that scrolls naturally",
    rect: { left: 16, top: 160, width: 120, height: 28 },
    clientWidth: 120,
    clientHeight: 28,
    scrollWidth: 320,
    scrollHeight: 28,
    style: { fontSize: "14px", overflowX: "hidden" },
  });
  const crushedInput = doc.el({
    tag: "input",
    type: "text",
    classes: ["crushed-input"],
    value: "Cut",
    rect: { left: 16, top: 200, width: 120, height: 24 },
    clientWidth: 120,
    clientHeight: 10,
    style: { fontSize: "14px" },
  });
  const ignoredTiny = doc.el({
    tag: "button",
    classes: ["ignored-btn"],
    rect: { left: 200, top: 16, width: 10, height: 10 },
  });
  root.append(touchA, touchB, clampedNoReveal, clampedWithReveal, healthyInput, crushedInput, ignoredTiny);
  doc.body.append(root);

  const findings = runInspect(root, { ignore: ".ignored-btn" });
  assert.equal(findings.some(f => f.code === "control-overlap"), false);
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("clamp-bad")));
  assert.equal(findings.some(f => f.target.selector.includes("clamp-good")), false);
  assert.ok(findings.some(f => f.code === "element-clipped" && f.target.selector.includes("crushed-input")));
  assert.equal(findings.some(f => f.target.selector.includes("ignored-btn")), false);

  const detached = doc.el({ rect: { left: 0, top: 0, width: 100, height: 100 } });
  assert.deepEqual(runInspect(detached), []);
});

test("a truncated text passes only when its reveal holds the full text, also from the control around it", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const fullText = "Quarterly planning notes";
  const line = (name: string, top: number, attrs: Readonly<Record<string, string>>) => doc.el({
    classes: [name],
    attrs,
    text: fullText,
    textRects: [{ left: 16, top: top + 3, width: 180, height: 18 }],
    rect: { left: 16, top, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const button = doc.el({
    tag: "button",
    attrs: { title: fullText },
    rect: { left: 16, top: 88, width: 100, height: 28 },
  });
  button.append(line("inside-titled-button", 90, {}));
  root.append(
    line("full-title", 16, { title: fullText }),
    line("unrelated-title", 52, { title: "Open" }),
    button,
  );
  doc.body.append(root);

  const selectors = runInspect(root, { checks: ["unreachable-clipping"] }).map(f => f.target.selector);
  assert.equal(selectors.some(s => s.includes("full-title")), false);
  assert.equal(selectors.some(s => s.includes("unrelated-title")), true, "title=Open does not show the cut text");
  assert.equal(selectors.some(s => s.includes("inside-titled-button")), false, "the button shows the full text");
});

test("a box that clips only decoration is not reported as clipping its text", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const card = (name: string, top: number, textWidth: number) => {
    const box = doc.el({
      classes: [name],
      text: "Fits well",
      textRects: [{ left: 16, top: top + 8, width: textWidth, height: 18 }],
      rect: { left: 16, top, width: 200, height: 60 },
      clientWidth: 200,
      clientHeight: 60,
      scrollWidth: 240,
      scrollHeight: 60,
      style: { overflowX: "hidden", overflowY: "hidden" },
    });
    box.append(doc.el({
      tag: "i",
      attrs: { "aria-hidden": "true" },
      rect: { left: 166, top: top + 10, width: 90, height: 40 },
      style: { position: "absolute" },
    }));
    return box;
  };
  root.append(card("glow", 16, 60), card("cut", 96, 230));
  doc.body.append(root);

  const selectors = runInspect(root, { checks: ["unreachable-clipping"] }).map(f => f.target.selector);
  assert.equal(selectors.some(s => s.includes("cut")), true);
  assert.equal(selectors.some(s => s.includes("glow")), false, "every word is inside the box");
});

test("a control that bursts out of its painted card is reported although the surface has room for it", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const card = doc.el({
    classes: ["card"],
    rect: { left: 16, top: 16, width: 200, height: 60 },
    style: { backgroundColor: "rgb(240, 240, 240)" },
  });
  card.append(
    doc.el({ tag: "button", classes: ["inside"], rect: { left: 24, top: 24, width: 80, height: 28 } }),
    doc.el({ tag: "button", classes: ["burst"], rect: { left: 120, top: 24, width: 140, height: 28 } }),
  );
  root.append(card);
  doc.body.append(root);

  const spills = runInspect(root, { checks: ["horizontal-spill"] });
  assert.deepEqual(spills.map(f => f.code), ["element-horizontal-spill"]);
  assert.equal(spills[0]?.target.selector.includes("burst"), true);
  assert.equal(spills[0]?.metrics.overflowPx, 44);
});
