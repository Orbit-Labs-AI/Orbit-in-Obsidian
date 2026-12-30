import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

import { inspect, type Finding, type InspectOptions } from "./inspect.ts";
import { orbitFailureIssues, orbitFullTextOf } from "./orbit.ts";
import { reach, type Box, type Clip } from "./reach.ts";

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
  marginLeft?: string;
  marginRight?: string;
  cursor?: string;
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
  offsetWidth?: number;
  offsetHeight?: number;
  scrollWidth?: number;
  scrollHeight?: number;
  scrollTop?: number;
  scrollLeft?: number;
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
  rectCalls = 0;
  clientWidth: number;
  clientHeight: number;
  clientLeft: number;
  clientTop: number;
  offsetWidth: number;
  offsetHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollTop: number;
  scrollLeft: number;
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
    this.offsetWidth = init.offsetWidth ?? this.rect.width;
    this.offsetHeight = init.offsetHeight ?? this.rect.height;
    this.scrollWidth = init.scrollWidth ?? this.clientWidth;
    this.scrollHeight = init.scrollHeight ?? this.clientHeight;
    this.scrollTop = init.scrollTop ?? 0;
    this.scrollLeft = init.scrollLeft ?? 0;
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
      marginLeft: init.style?.marginLeft ?? "0px",
      marginRight: init.style?.marginRight ?? "0px",
      cursor: init.style?.cursor ?? "auto",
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

  get offsetParent(): FakeElement | null {
    if (this === this.ownerDocument.body || this === this.ownerDocument.documentElement || this.styleData.position === "fixed") return null;
    for (let cur = this.parentElement; cur && cur !== this.ownerDocument.documentElement; cur = cur.parentElement) {
      if (cur.styleData.position !== "static") return cur;
    }
    return this.ownerDocument.body;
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
    this.rectCalls += 1;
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
  scrollingElement: FakeElement;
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
    this.scrollingElement = this.documentElement;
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
  for (const file of ["inspect.ts", "dom.ts", "reach.ts", "clips.ts", "cases.ts", "orbit.ts"]) {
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

test("only visible failures inside the measured surface are red, independent of geometry", () => {
  const doc = new FakeDocument(390, 844, true);
  const rect = { left: 0, top: 0, width: 390, height: 100 };
  const page = doc.el({ rect });
  const failure = () => doc.el({ rect, classes: ["orbit-failed-state"] }).append(
    doc.el({ rect: { ...rect, height: 32 }, classes: ["orbit-failed-state-cause"], text: "Could not move the note." }),
    doc.el({ rect: { ...rect, top: 48, height: 32 }, text: "Retry" }),
  );
  doc.body.append(page, failure());
  const issues = () => orbitFailureIssues(page as unknown as Element, "dialog/compose");
  assert.deepEqual(issues(), []);
  const panel = doc.el({ rect }).append(failure());
  page.append(panel);
  assert.deepEqual(runInspect(page), []);
  assert.deepEqual(issues(), ["dialog/compose 390x844: Could not move the note."]);
  panel.attrs.set("hidden", "");
  assert.deepEqual(issues(), []);
  page.append(doc.el({ style: { overflowY: "hidden" }, clientHeight: 0, rect: { left: 0, top: 0, width: 80, height: 0 } }).append(failure()));
  assert.deepEqual(issues(), []);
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
    classes: ["orbit-bg-btn"],
    rect: { left: 200, top: 20, width: 80, height: 28 },
  });
  const modal = doc.el({
    tag: "div",
    attrs: { role: "dialog", "aria-modal": "true" },
    rect: { left: 180, top: 10, width: 220, height: 120 },
  });
  const modalBtn = doc.el({
    tag: "button",
    classes: ["orbit-modal-ok"],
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
    classes: ["orbit-open-settings"],
    text: "Open system",
    rect: { left: 160, top: 16, width: 160, height: 28 },
  });
  card.append(spillBtn);
  const unexpectedScroller = doc.el({
    classes: ["orbit-dialog-body"],
    rect: { left: 8, top: 80, width: 212, height: 80 },
    clientWidth: 212,
    clientHeight: 80,
    scrollWidth: 360,
    scrollHeight: 80,
    style: { overflowX: "auto", overflowY: "auto" },
  });
  const allowedScroller = doc.el({
    classes: ["orbit-wide-table"],
    attrs: { "data-orbit-expected-overflow": "x" },
    rect: { left: 8, top: 170, width: 212, height: 80 },
    clientWidth: 212,
    clientHeight: 80,
    scrollWidth: 500,
    scrollHeight: 80,
    style: { overflowX: "auto", overflowY: "auto" },
  });
  const fakeAllowed = doc.el({
    classes: ["orbit-blocked-scroller"],
    attrs: { "data-orbit-expected-overflow": "x" },
    rect: { left: 8, top: 260, width: 212, height: 60 },
    clientWidth: 212,
    clientHeight: 60,
    scrollWidth: 400,
    scrollHeight: 60,
    style: { overflowX: "auto", pointerEvents: "none" },
  });
  const hiddenAllowed = doc.el({
    classes: ["orbit-hidden-claimed-scroll"],
    attrs: { "data-orbit-expected-overflow": "x" },
    text: "Clipped despite attribute",
    textRects: [{ left: 8, top: 340, width: 390, height: 18 }],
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
    classes: ["orbit-hard-clip"],
    text: "Chopped text",
    textRects: [{ left: 16, top: 19, width: 160, height: 18 }],
    rect: { left: 16, top: 16, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 160,
    scrollHeight: 24,
    style: { overflowX: "hidden" },
  });
  const badEllipsis = doc.el({
    classes: ["orbit-no-reveal"],
    text: "Truncated without reveal",
    textRects: [{ left: 16, top: 55, width: 180, height: 18 }],
    rect: { left: 16, top: 52, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const emptyTitleEllipsis = doc.el({
    classes: ["orbit-empty-title"],
    attrs: { title: "   " },
    text: "Whitespace title fails",
    textRects: [{ left: 16, top: 91, width: 180, height: 18 }],
    rect: { left: 16, top: 88, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const goodTitle = doc.el({
    classes: ["orbit-with-title"],
    attrs: { title: "Complete accessible title" },
    text: "Complete accessible title",
    textRects: [{ left: 16, top: 127, width: 180, height: 18 }],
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
    classes: ["orbit-with-described"],
    attrs: { "aria-describedby": "full-tip" },
    text: "Complete described text",
    textRects: [{ left: 16, top: 163, width: 180, height: 18 }],
    rect: { left: 16, top: 160, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const brokenDescribed = doc.el({
    classes: ["orbit-dangling-described"],
    attrs: { "aria-describedby": "does-not-exist" },
    text: "Broken reference",
    textRects: [{ left: 16, top: 199, width: 180, height: 18 }],
    rect: { left: 16, top: 196, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const goodOptionReveal = doc.el({
    classes: ["orbit-tree-cell", "tree-cell"],
    text: "Hinted by option",
    textRects: [{ left: 16, top: 235, width: 180, height: 18 }],
    rect: { left: 16, top: 232, width: 80, height: 24 },
    clientWidth: 80,
    clientHeight: 24,
    scrollWidth: 180,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const vScroll = doc.el({
    classes: ["orbit-v-scroll"],
    text: "Tall vertical content",
    textRects: [{ left: 16, top: 270, width: 180, height: 220 }],
    rect: { left: 16, top: 268, width: 200, height: 60 },
    clientWidth: 200,
    clientHeight: 60,
    scrollWidth: 200,
    scrollHeight: 240,
    style: { overflowY: "auto" },
  });
  const clipParent = doc.el({
    classes: ["orbit-clip-bar"],
    rect: { left: 16, top: 340, width: 100, height: 32 },
    clientWidth: 100,
    clientHeight: 32,
    scrollWidth: 160,
    scrollHeight: 32,
    style: { overflowX: "hidden" },
  });
  const cutButton = doc.el({
    tag: "button",
    classes: ["orbit-cut-action"],
    text: "Actions",
    rect: { left: 96, top: 342, width: 64, height: 28 },
  });
  clipParent.append(cutButton);
  root.append(hardClip, badEllipsis, emptyTitleEllipsis, goodTitle, tip, goodDescribed, brokenDescribed, goodOptionReveal, vScroll, clipParent);
  doc.body.append(root);

  const findings = runInspect(root, {
    checks: ["unreachable-clipping"],
    fullTextOf: el => el.matches(".tree-cell") ? el.textContent : null,
  });

  assert.ok(findings.some(f => f.code === "text-clipped" && f.target.selector.includes("hard-clip")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("no-reveal")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("empty-title")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("with-described")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("dangling-described")));
  assert.ok(findings.some(f => f.code === "element-clipped" && f.target.selector.includes("cut-action")));
  assert.equal(findings.some(f => f.target.selector.includes("with-title")), false);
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
    classes: ["orbit-tiny-btn"],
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

test("boundary tolerances, line-clamp reveal, editable input value vs crushed height, and a root that is not attached is refused", () => {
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
    classes: ["orbit-clamp-bad"],
    text: "Multi-line clamped text",
    textRects: [
      { left: 16, top: 60, width: 116, height: 18 },
      { left: 16, top: 78, width: 116, height: 18 },
      { left: 16, top: 96, width: 116, height: 18 },
    ],
    rect: { left: 16, top: 60, width: 120, height: 36 },
    clientWidth: 120,
    clientHeight: 36,
    scrollWidth: 120,
    scrollHeight: 96,
    style: { overflowY: "hidden", webkitLineClamp: "2" },
  });
  const clampedWithReveal = doc.el({
    classes: ["orbit-clamp-good"],
    text: "Multi-line clamped text",
    textRects: [
      { left: 16, top: 110, width: 116, height: 18 },
      { left: 16, top: 128, width: 116, height: 18 },
      { left: 16, top: 146, width: 116, height: 18 },
    ],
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
    classes: ["orbit-crushed-input"],
    value: "Cut",
    rect: { left: 16, top: 200, width: 120, height: 24 },
    clientWidth: 120,
    clientHeight: 10,
    style: { fontSize: "14px" },
  });
  const ignoredTiny = doc.el({
    tag: "button",
    classes: ["orbit-ignored-btn", "ignored-btn"],
    rect: { left: 200, top: 16, width: 10, height: 10 },
  });
  root.append(touchA, touchB, clampedNoReveal, clampedWithReveal, healthyInput, crushedInput, ignoredTiny);
  doc.body.append(root);

  const findings = runInspect(root, {
    ignore: ".ignored-btn",
    fullTextOf: el => el.matches(".orbit-clamp-good") ? el.textContent : null,
  });
  assert.equal(findings.some(f => f.code === "control-overlap"), false);
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("clamp-bad")));
  assert.equal(findings.some(f => f.target.selector.includes("clamp-good")), false);
  assert.ok(findings.some(f => f.code === "element-clipped" && f.target.selector.includes("crushed-input")));
  assert.equal(findings.some(f => f.target.selector.includes("ignored-btn")), false);

  const detached = doc.el({ rect: { left: 0, top: 0, width: 100, height: 100 } });
  assert.throws(() => runInspect(detached), /not attached/);
});

test("a scan that stops at its budget says so, whatever else it found", () => {
  const doc = new FakeDocument(300, 400, false);
  const root = doc.el({ classes: ["orbit-root"], rect: { left: 0, top: 0, width: 300, height: 400 } });
  const first = doc.el({ tag: "button", classes: ["orbit-first"], rect: { left: 0, top: 0, width: 200, height: 40 } });
  const second = doc.el({ tag: "button", classes: ["orbit-second"], rect: { left: 100, top: 0, width: 200, height: 40 } });
  const far = doc.el({ tag: "button", classes: ["orbit-far"], rect: { left: 0, top: 200, width: 200, height: 40 } });
  root.append(first, second, far);
  doc.body.append(root);

  const whole = runInspect(root, { checks: ["overlap"] });
  assert.deepEqual(whole.map(f => f.code), ["control-overlap"]);
  assert.deepEqual(runInspect(root, { checks: ["overlap"], maxElements: 2 }).map(f => f.code), ["scan-truncated"]);
  const cut = runInspect(root, { checks: ["overlap"], maxElements: 3 });
  assert.deepEqual(cut.map(f => f.code), ["scan-truncated", "control-overlap"]);
  const mark = cut[0]!;
  assert.equal(mark.kind, "scan");
  assert.equal(mark.target.selector, "div.orbit-root");
  assert.deepEqual(mark.metrics, { maxElements: 3 });
  assert.deepEqual(runInspect(root, { maxElements: 2, maxFindings: 0 }).map(f => f.code), ["scan-truncated"]);

  const lines = doc.el({ classes: ["orbit-lines"], rect: { left: 0, top: 0, width: 300, height: 300 } });
  for (const n of [1, 2, 3]) {
    const line = doc.el({ classes: ["orbit-line"], rect: { left: 0, top: n * 40, width: 300, height: 30 } });
    line.appendText(`First words of line ${n}`, [{ left: 0, top: n * 40, width: 100, height: 20 }]);
    line.appendText(`Second words of line ${n}`, [{ left: 140, top: n * 40, width: 100, height: 20 }]);
    lines.append(line);
  }
  doc.body.append(lines);
  assert.deepEqual(runInspect(lines, { checks: ["overlap"], maxElements: 6 }).map(f => f.code), []);
  assert.deepEqual(runInspect(lines, { checks: ["overlap"], maxElements: 5 }).map(f => f.code), ["scan-truncated"]);
});

test("a truncated text passes only when its reveal holds the full text, also from the control around it", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const fullText = "Quarterly planning notes";
  const line = (name: string, top: number, attrs: Readonly<Record<string, string>>) => doc.el({
    classes: [`orbit-${name}`],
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
      classes: [`orbit-${name}`],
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
    doc.el({ tag: "button", classes: ["orbit-inside"], rect: { left: 24, top: 24, width: 80, height: 28 } }),
    doc.el({ tag: "button", classes: ["orbit-burst"], rect: { left: 120, top: 24, width: 140, height: 28 } }),
  );
  root.append(card);
  doc.body.append(root);

  const spills = runInspect(root, { checks: ["horizontal-spill"] });
  assert.deepEqual(spills.map(f => f.code), ["element-horizontal-spill"]);
  assert.equal(spills[0]?.target.selector.includes("burst"), true);
  assert.equal(spills[0]?.metrics.overflowPx, 44);
});

test("rejects incidental description, tooltip or aria-expanded while honoring ancestor full-text reveals", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 300 } });
  const fullText = "Quarterly architecture review notes";
  const makeCut = (name: string, top: number, attrs: Readonly<Record<string, string>>) => doc.el({
    classes: [`orbit-${name}`],
    attrs,
    text: fullText,
    textRects: [{ left: 16, top: top + 3, width: 220, height: 18 }],
    rect: { left: 16, top, width: 90, height: 24 },
    clientWidth: 90,
    clientHeight: 24,
    scrollWidth: 220,
    scrollHeight: 24,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const shortHint = doc.el({ id: "hint-short", attrs: { hidden: "" }, text: "Press Enter", rect: { left: 0, top: 0, width: 0, height: 0 } });
  const fullHint = doc.el({ id: "hint-full", attrs: { hidden: "" }, text: `Full title: ${fullText}`, rect: { left: 0, top: 0, width: 0, height: 0 } });
  const ancestorDiv = doc.el({ attrs: { title: fullText }, rect: { left: 16, top: 132, width: 100, height: 26 } });
  ancestorDiv.append(makeCut("ancestor-div-title", 132, {}));
  const ancestorBtn = doc.el({ tag: "button", attrs: { "aria-describedby": "hint-full" }, rect: { left: 16, top: 168, width: 100, height: 28 } });
  ancestorBtn.append(makeCut("ancestor-btn-desc", 170, {}));
  const withSr = makeCut("sr-child-title", 206, { title: fullText });
  withSr.append(doc.el({
    tag: "span",
    text: "Hidden helper",
    rect: { left: 16, top: 206, width: 1, height: 1 },
    style: { position: "absolute", clipPath: "inset(50%)", overflowX: "hidden", overflowY: "hidden" },
  }));
  root.append(
    shortHint,
    fullHint,
    makeCut("bad-desc", 16, { "aria-describedby": "hint-short" }),
    makeCut("bad-tooltip", 52, { "data-tooltip": "Open" }),
    makeCut("bad-expanded", 88, { "aria-expanded": "false" }),
    ancestorDiv,
    ancestorBtn,
    withSr,
  );
  doc.body.append(root);

  const selectors = runInspect(root, { checks: ["unreachable-clipping"] }).map(f => f.target.selector);
  assert.equal(selectors.some(s => s.includes("bad-desc")), true);
  assert.equal(selectors.some(s => s.includes("bad-tooltip")), true);
  assert.equal(selectors.some(s => s.includes("bad-expanded")), true);
  assert.equal(selectors.some(s => s.includes("ancestor-div-title")), false);
  assert.equal(selectors.some(s => s.includes("ancestor-btn-desc")), true);
  assert.equal(selectors.some(s => s.includes("sr-child-title")), false);
});

test("strips name-like ids, non-orbit classes and unknown roles while preserving orbit tokens and ARIA roles", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ classes: ["diary-of-alice-smith"], rect: { left: 0, top: 0, width: 420, height: 200 } });
  const leaky = doc.el({
    tag: "button",
    id: "Salary-Alice-Smith-2027",
    classes: ["alice-personal-note"],
    attrs: { role: "AliceSecret" },
    rect: { left: 12, top: 12, width: 10, height: 10 },
  });
  const safe = doc.el({
    tag: "div",
    id: "orbit-action-save",
    classes: ["orbit-compact-btn"],
    attrs: { role: "button", tabindex: "0" },
    rect: { left: 40, top: 12, width: 10, height: 10 },
  });
  root.append(leaky, safe);
  doc.body.append(root);

  const findings = runInspect(root, { checks: ["small-target"] });
  assert.equal(findings.length, 2);
  const serialized = JSON.stringify(findings);
  assert.equal(serialized.includes("Alice"), false);
  assert.equal(serialized.includes("alice"), false);
  assert.equal(serialized.includes("Salary"), false);
  assert.equal(serialized.includes("Smith"), false);
  assert.equal(serialized.includes("diary"), false);
  assert.equal(serialized.includes("Secret"), false);
  assert.equal(findings[0]?.target.selector, "div>button");
  assert.equal(findings[0]?.target.role, undefined);
  assert.equal(findings[1]?.target.selector, "div#orbit-action-save");
  assert.equal(findings[1]?.target.role, "button");
});

test("handles scaled containers, document scrollingElement absolute spill, opaque overlays and scrolled sticky headers", () => {
  const doc = new FakeDocument(300, 400, false);
  doc.body.rect = { left: 0, top: 0, width: 300, height: 0 };
  doc.body.clientWidth = 300;
  doc.body.clientHeight = 0;
  doc.body.scrollWidth = 300;
  doc.body.scrollHeight = 0;
  doc.documentElement.scrollWidth = 600;
  const wideAbs = doc.el({
    classes: ["orbit-abs-wide"],
    rect: { left: 0, top: 0, width: 600, height: 24 },
    style: { position: "absolute" },
  });
  doc.body.append(wideAbs);
  const docSpills = runInspect(doc, { checks: ["horizontal-spill"] });
  assert.ok(docSpills.some(f => f.code === "root-horizontal-spill"));
  assert.ok(docSpills.some(f => f.code === "element-horizontal-spill" && f.target.selector.includes("abs-wide")));

  const doc2 = new FakeDocument(500, 500, false);
  const surface = doc2.el({ rect: { left: 0, top: 0, width: 500, height: 500 } });
  const scaledOk = doc2.el({
    classes: ["orbit-scaled-ok"],
    rect: { left: 10, top: 10, width: 303, height: 93 },
    offsetWidth: 202,
    offsetHeight: 62,
    clientLeft: 1,
    clientTop: 1,
    clientWidth: 200,
    clientHeight: 60,
    style: { overflowX: "hidden", overflowY: "hidden", transform: "scale(1.5)" },
  });
  scaledOk.append(doc2.el({
    tag: "button",
    classes: ["orbit-scaled-fit"],
    rect: { left: 11.5, top: 11.5, width: 270, height: 42 },
  }));
  const scaledBad = doc2.el({
    classes: ["orbit-scaled-bad"],
    rect: { left: 10, top: 120, width: 100, height: 30 },
    offsetWidth: 200,
    offsetHeight: 60,
    clientWidth: 200,
    clientHeight: 60,
    style: { overflowX: "hidden", overflowY: "hidden", transform: "scale(0.5)" },
  });
  scaledBad.append(doc2.el({
    tag: "button",
    classes: ["orbit-scaled-cut"],
    rect: { left: 10, top: 120, width: 150, height: 28 },
  }));

  const underBtn = doc2.el({ tag: "button", classes: ["orbit-under"], text: "Under", rect: { left: 10, top: 180, width: 80, height: 28 } });
  const menu = doc2.el({
    attrs: { role: "menu" },
    rect: { left: 10, top: 180, width: 160, height: 80 },
    style: { position: "absolute", backgroundColor: "rgb(255, 255, 255)" },
  });
  const menuItem = doc2.el({ attrs: { role: "menuitem", tabindex: "0" }, text: "Rename", rect: { left: 14, top: 184, width: 140, height: 28 } });
  menu.append(menuItem);

  const scroller = doc2.el({
    rect: { left: 10, top: 280, width: 200, height: 80 },
    scrollTop: 40,
    style: { overflowY: "auto" },
  });
  const stickyOk = doc2.el({
    text: "Sticky heading",
    rect: { left: 10, top: 280, width: 200, height: 28 },
    textRects: [{ left: 12, top: 284, width: 100, height: 18 }],
    style: { position: "sticky", backgroundColor: "rgb(238, 238, 238)" },
  });
  const scrolledRow = doc2.el({
    text: "Row 1",
    rect: { left: 10, top: 284, width: 200, height: 24 },
    textRects: [{ left: 12, top: 286, width: 80, height: 18 }],
  });
  scroller.append(stickyOk, scrolledRow);

  const unscrolled = doc2.el({
    rect: { left: 240, top: 280, width: 200, height: 80 },
    scrollTop: 0,
    style: { overflowY: "auto" },
  });
  const stickyBad = doc2.el({
    classes: ["orbit-sticky-bad"],
    text: "Unscrolled sticky",
    rect: { left: 240, top: 280, width: 200, height: 28 },
    textRects: [{ left: 242, top: 284, width: 120, height: 18 }],
    style: { position: "sticky", backgroundColor: "rgb(238, 238, 238)" },
  });
  const badRow = doc2.el({
    classes: ["orbit-row-bad"],
    text: "Colliding row",
    rect: { left: 240, top: 284, width: 200, height: 24 },
    textRects: [{ left: 242, top: 286, width: 100, height: 18 }],
  });
  unscrolled.append(stickyBad, badRow);

  surface.append(scaledOk, scaledBad, underBtn, menu, scroller, unscrolled);
  doc2.body.append(surface);

  const clipFindings = runInspect(surface, { checks: ["unreachable-clipping"] });
  assert.equal(clipFindings.some(f => f.target.selector.includes("scaled-fit")), false);
  assert.equal(clipFindings.some(f => f.code === "element-clipped" && f.target.selector.includes("scaled-cut")), true);

  const ovFindings = runInspect(surface, { checks: ["overlap"] });
  assert.equal(ovFindings.some(f => f.target.selector.includes("under")), false);
  assert.equal(ovFindings.some(f => f.code === "text-overlap" && f.target.selector.includes("sticky-bad")), true);
  assert.equal(ovFindings.length, 1);
});

test("text cut by an outer box is reported although its nearest clipping box holds it", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const pane = doc.el({
    rect: { left: 16, top: 16, width: 100, height: 40 },
    style: { overflowX: "hidden", overflowY: "hidden" },
  });
  pane.append(doc.el({
    classes: ["orbit-card"],
    text: "Quarterly planning notes",
    textRects: [{ left: 16, top: 20, width: 240, height: 18 }],
    rect: { left: 16, top: 16, width: 300, height: 40 },
    style: { overflowX: "hidden", overflowY: "hidden" },
  }));
  root.append(pane);
  doc.body.append(root);

  const findings = runInspect(root, { checks: ["unreachable-clipping"] });
  assert.deepEqual(findings.map(f => f.code), ["text-clipped"]);
});

test("a positioned text outside the box that holds it in the tree is not clipped by that box", () => {
  const doc = new FakeDocument(420, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 }, style: { position: "relative" } });
  const row = doc.el({
    rect: { left: 16, top: 16, width: 60, height: 20 },
    style: { overflowX: "hidden", overflowY: "hidden" },
  });
  row.append(doc.el({
    text: "Quarterly planning notes",
    textRects: [{ left: 16, top: 43, width: 240, height: 18 }],
    rect: { left: 16, top: 40, width: 240, height: 24 },
    style: { position: "absolute" },
  }));
  root.append(row);
  doc.body.append(root);

  assert.deepEqual(runInspect(root, { checks: ["unreachable-clipping"] }).map(f => f.code), []);
});

test("a full title further out does not count when a nearer title replaces it", () => {
  const doc = new FakeDocument(420, 640, false);
  const fullText = "Quarterly planning notes";
  const root = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  const row = doc.el({ attrs: { title: fullText }, rect: { left: 16, top: 16, width: 200, height: 24 } });
  row.append(doc.el({
    attrs: { title: "Open" },
    text: fullText,
    textRects: [{ left: 16, top: 19, width: 180, height: 18 }],
    rect: { left: 16, top: 16, width: 80, height: 24 },
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  }));
  root.append(row);
  doc.body.append(root);

  assert.deepEqual(runInspect(root, { checks: ["unreachable-clipping"] }).map(f => f.code), ["truncated-without-reveal"]);
});

test("reach arithmetic matches brute-force scroll search across 3000 seeded random clip chains", () => {
  let seed = 0x51a7c0de;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

  for (let trial = 0; trial < 3000; trial += 1) {
    const depth = int(1, 3);
    const clips: { from: number; to: number; neg: number; pos: number }[] = [];
    for (let d = 0; d < depth; d += 1) {
      const from = int(-40, 40);
      const to = from + int(10, 80);
      const neg = rand() < 0.5 ? 0 : -int(1, 60);
      const pos = rand() < 0.5 ? 0 : int(1, 60);
      clips.push({ from, to, neg, pos });
    }
    let chain: Clip | null = null;
    for (let d = depth - 1; d >= 0; d -= 1) {
      const c = clips[d]!;
      chain = { by: null, x: { from: c.from, to: c.to, play: [c.neg, c.pos] }, y: null, outer: chain, closed: false };
    }
    const left = int(-60, 120);
    const right = left + int(1, 90);
    const box: Box = { left, top: 0, right, bottom: 20 };

    const canBringPoint = (p: number): boolean => {
      const step = (idx: number, pos: number): boolean => {
        if (idx === clips.length) return true;
        const c = clips[idx]!;
        const lo = Math.max(pos + c.neg, c.from);
        const hi = Math.min(pos + c.pos, c.to);
        if (lo > hi) return false;
        if (idx === clips.length - 1) return true;
        for (let v = lo; v <= hi; v += 1) {
          if (step(idx + 1, v)) return true;
        }
        return false;
      };
      return step(0, p);
    };

    const inViewNow = (p: number) => clips.every(c => p >= c.from && p <= c.to);
    const res = reach(box, chain, () => false, 0);

    if (inViewNow(left) && inViewNow(right)) {
      assert.equal(res.cut, null, `trial ${trial}: fully visible box was reported`);
    }
    const bruteReachable = canBringPoint(left) && canBringPoint(right);
    assert.equal(res.cut === null, bruteReachable, `trial ${trial}: reach disagreed with exhaustive search`);
  }
});

test("inspect honors Section 5 call budgets and propagates callback errors", () => {
  const doc = new FakeDocument(480, 640, false);
  const root = doc.el({ rect: { left: 0, top: 0, width: 480, height: 320 } });
  const allEls: FakeElement[] = [doc.documentElement, doc.body, root];
  for (let i = 0; i < 6; i += 1) {
    const row = doc.el({
      classes: [`orbit-row-${i}`],
      rect: { left: 16, top: 16 + i * 44, width: 120, height: 28 },
      clientWidth: 120,
      clientHeight: 28,
      scrollWidth: 240,
      scrollHeight: 28,
      style: { overflowX: "hidden", textOverflow: "ellipsis" },
      text: `Long row title ${i}`,
      textRects: [{ left: 16, top: 20 + i * 44, width: 220, height: 18 }],
    });
    const btn = doc.el({
      tag: "button",
      classes: [`orbit-btn-${i}`],
      rect: { left: 160, top: 16 + i * 44, width: 70, height: 28 },
      text: "Open",
      textRects: [{ left: 170, top: 20 + i * 44, width: 40, height: 18 }],
    });
    root.append(row, btn);
    allEls.push(row, btn);
  }
  doc.body.append(root);

  let fullTextCalls = 0;
  const findings = runInspect(root, {
    fullTextOf: el => {
      fullTextCalls += 1;
      return el.textContent;
    },
  });
  assert.deepEqual(findings, []);
  assert.equal(doc.defaultView.styleCalls <= allEls.length, true, `expected <= ${allEls.length} getComputedStyle calls, got ${doc.defaultView.styleCalls}`);
  for (const el of allEls) {
    assert.equal(el.rectCalls <= 3, true, `expected <= 3 getBoundingClientRect calls per element, got ${el.rectCalls}`);
  }
  assert.equal(fullTextCalls, 6, "at most one fullTextOf call per cut text node with a sign");

  assert.throws(
    () => runInspect(root, { fullTextOf: () => { throw new Error("callback boom"); } }),
    /callback boom/,
  );
});

test("three planted faults turn red at the right elements while a healthy page stays silent", () => {
  const doc = new FakeDocument(420, 640, false);
  const healthy = doc.el({ rect: { left: 0, top: 0, width: 420, height: 200 } });
  healthy.append(doc.el({
    tag: "button",
    classes: ["orbit-save"],
    text: "Save",
    textRects: [{ left: 24, top: 20, width: 40, height: 18 }],
    rect: { left: 16, top: 16, width: 72, height: 28 },
  }));
  doc.body.append(healthy);
  assert.deepEqual(runInspect(healthy), []);

  const faulty = doc.el({ rect: { left: 0, top: 220, width: 420, height: 300 } });
  const coveredBtn = doc.el({
    tag: "button",
    classes: ["orbit-covered-btn"],
    text: "Submit",
    textRects: [{ left: 24, top: 236, width: 48, height: 18 }],
    rect: { left: 16, top: 232, width: 84, height: 28 },
  });
  const blocker = doc.el({
    classes: ["orbit-blocker"],
    rect: { left: 12, top: 228, width: 100, height: 36 },
    style: { position: "absolute", backgroundColor: "rgb(200, 200, 200)" },
  });
  const cutText = doc.el({
    classes: ["orbit-cut-label"],
    text: "Unreadable shortened heading",
    textRects: [{ left: 16, top: 280, width: 220, height: 18 }],
    rect: { left: 16, top: 276, width: 90, height: 24 },
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const outerPane = doc.el({
    classes: ["orbit-outer-pane"],
    rect: { left: 16, top: 320, width: 140, height: 60 },
    clientWidth: 140,
    clientHeight: 60,
    style: { overflowY: "hidden" },
  });
  const trappedList = doc.el({
    classes: ["orbit-list-scroller"],
    rect: { left: 16, top: 320, width: 140, height: 140 },
    clientWidth: 140,
    clientHeight: 140,
    scrollWidth: 140,
    scrollHeight: 160,
    style: { overflowY: "auto" },
  });
  const lastRow = doc.el({
    classes: ["orbit-last-row"],
    text: "Last item in list",
    textRects: [{ left: 20, top: 440, width: 110, height: 18 }],
    rect: { left: 16, top: 436, width: 132, height: 24 },
  });
  trappedList.append(lastRow);
  outerPane.append(trappedList);
  faulty.append(coveredBtn, blocker, cutText, outerPane);
  doc.body.append(faulty);
  doc.hitTest = (x, y) => (x >= 12 && x <= 112 && y >= 228 && y <= 264 ? blocker : null);

  const findings = runInspect(faulty);
  assert.ok(findings.some(f => f.code === "control-occluded" && f.target.selector.includes("orbit-covered-btn")));
  assert.ok(findings.some(f => f.code === "truncated-without-reveal" && f.target.selector.includes("orbit-cut-label")));
  assert.ok(findings.some(f => f.code === "text-clipped" && f.target.selector.includes("orbit-last-row")));
});

test("zero-height section root holding a fixed dialog taller than the viewport still reports clipped controls", () => {
  const doc = new FakeDocument(800, 600, false);
  const section = doc.el({
    tag: "section",
    rect: { left: 8, top: 8, width: 400, height: 0 },
    clientWidth: 400,
    clientHeight: 0,
  });
  const dialog = doc.el({
    classes: ["orbit-tall-dialog"],
    rect: { left: 0, top: 0, width: 300, height: 1800 },
    style: { position: "fixed" },
  });
  const save = doc.el({
    tag: "button",
    classes: ["orbit-bottom-save"],
    text: "Save",
    rect: { left: 16, top: 1760, width: 80, height: 28 },
    style: { position: "absolute" },
  });
  dialog.append(save);
  section.append(dialog);
  doc.body.append(section);

  const findings = runInspect(section, { checks: ["unreachable-clipping"] });
  assert.deepEqual(findings.map(f => f.code), ["element-clipped"]);
  assert.ok(findings[0]!.target.selector.includes("orbit-bottom-save"));
  assert.equal(findings[0]!.related, undefined);
});

test("sweep false-alarm refinements: clip-path inset, negative optical margin, resize handles, wrapped inputs, and inline links", () => {
  const doc = new FakeDocument(420, 640, true);
  const root = doc.el({ rect: { left: 20, top: 0, width: 380, height: 400 }, clientWidth: 380, clientHeight: 400, scrollWidth: 384, scrollHeight: 400 });

  const hiddenLabel = doc.el({
    tag: "span",
    classes: ["orbit-unfolding-action-words"],
    text: "Archive",
    textRects: [{ left: 30, top: 10, width: 60, height: 18 }],
    rect: { left: 30, top: 10, width: 60, height: 28 },
    style: { clipPath: "inset(0px 100% 0px 0px)" },
  });
  const neighbourText = doc.el({
    tag: "span",
    text: "Next label",
    textRects: [{ left: 30, top: 10, width: 70, height: 18 }],
    rect: { left: 30, top: 10, width: 70, height: 28 },
  });

  const toolbarGroup = doc.el({
    classes: ["orbit-toolbar-group"],
    rect: { left: 20, top: 50, width: 120, height: 44 },
    style: { clipPath: "inset(0px calc(100% - 28px) 0px 0px)" },
  });
  const foldedBtn = doc.el({
    tag: "button",
    classes: ["orbit-unfolding-action"],
    rect: { left: 20, top: 50, width: 120, height: 44 },
  });
  toolbarGroup.append(foldedBtn);
  const besideBtn = doc.el({
    tag: "button",
    classes: ["orbit-beside-btn"],
    rect: { left: 60, top: 50, width: 60, height: 44 },
  });

  const hangingBtn = doc.el({
    tag: "button",
    classes: ["orbit-button"],
    rect: { left: 10, top: 110, width: 80, height: 44 },
    style: { marginLeft: "-10px" },
  });

  const resizeEdge = doc.el({
    tag: "i",
    classes: ["orbit-dialog-edge"],
    rect: { left: 396, top: 8, width: 8, height: 300 },
    style: { position: "absolute", cursor: "ew-resize" },
  });

  const searchLabel = doc.el({
    tag: "label",
    classes: ["orbit-setting-find-field"],
    rect: { left: 24, top: 170, width: 260, height: 44 },
  });
  const searchInput = doc.el({
    tag: "input",
    classes: ["orbit-setting-find-input"],
    attrs: { type: "search" },
    rect: { left: 48, top: 180, width: 220, height: 24 },
  });
  searchLabel.append(searchInput);

  const cell = doc.el({
    classes: ["orbit-table-cell"],
    rect: { left: 24, top: 230, width: 100, height: 44 },
    clientWidth: 100,
    clientHeight: 44,
    style: { overflowX: "hidden", textOverflow: "ellipsis" },
  });
  const itemLink = doc.el({
    tag: "span",
    classes: ["orbit-item-link"],
    attrs: { role: "link", tabindex: "0" },
    text: "Long task link title inside table cell",
    textRects: [{ left: 24, top: 240, width: 220, height: 18 }],
    rect: { left: 24, top: 230, width: 220, height: 44 },
    style: { display: "inline-flex" },
  });
  cell.append(itemLink);

  root.append(hiddenLabel, neighbourText, toolbarGroup, besideBtn, hangingBtn, resizeEdge, searchLabel, cell);
  doc.body.append(root);

  const withReveal = runInspect(root, {
    mode: "touch",
    fullTextOf: el => el.closest(".orbit-table-cell")?.textContent ?? null,
  });
  assert.deepEqual(withReveal, []);

  const withoutReveal = runInspect(root, { mode: "touch", checks: ["unreachable-clipping"] });
  assert.deepEqual(withoutReveal.map(f => f.code), ["truncated-without-reveal"]);
});

test("same-background borderless boxes and optical negative right margins inside non-scrolling wrappers stay silent", () => {
  const doc = new FakeDocument(420, 640, true);
  const dialog = doc.el({
    classes: ["orbit-dialog"],
    rect: { left: 20, top: 20, width: 360, height: 400 },
    clientWidth: 360,
    clientHeight: 400,
    scrollWidth: 370,
    scrollHeight: 400,
    style: { backgroundColor: "rgb(255, 255, 255)" },
  });
  const sameBgRow = doc.el({
    classes: ["orbit-list-line"],
    rect: { left: 40, top: 60, width: 320, height: 44 },
    style: { backgroundColor: "rgb(255, 255, 255)" },
  });
  const stemBtn = doc.el({
    tag: "button",
    classes: ["orbit-stem-btn"],
    rect: { left: 32, top: 60, width: 32, height: 32 },
  });
  sameBgRow.append(stemBtn);

  const rightHang = doc.el({
    classes: ["orbit-toolbar"],
    rect: { left: 290, top: 120, width: 100, height: 32 },
    style: { marginRight: "-10px" },
  });
  dialog.append(sameBgRow, rightHang);
  doc.body.append(dialog);

  assert.deepEqual(runInspect(dialog, { checks: ["horizontal-spill"] }), []);

  const borderedCard = doc.el({
    classes: ["orbit-card"],
    rect: { left: 40, top: 180, width: 320, height: 44 },
    style: { backgroundColor: "rgb(255, 255, 255)", borderLeftWidth: "1px", borderLeftStyle: "solid" },
  });
  const realSpill = doc.el({
    tag: "button",
    classes: ["orbit-spill-btn"],
    rect: { left: 26, top: 184, width: 40, height: 32 },
  });
  borderedCard.append(realSpill);
  dialog.append(borderedCard);

  const spillFindings = runInspect(dialog, { checks: ["horizontal-spill"] });
  assert.deepEqual(spillFindings.map(f => f.code), ["element-horizontal-spill"]);
  assert.ok(spillFindings[0]!.target.selector.includes("orbit-spill-btn"));
});

test("read-only keyboard-focusable non-pointer rows and rotated decorative swatches stay silent", () => {
  const doc = new FakeDocument(390, 640, true);
  const root = doc.el({
    rect: { left: 20, top: 0, width: 350, height: 400 },
    clientWidth: 350,
    clientHeight: 400,
    scrollWidth: 350,
    scrollHeight: 400,
  });
  const readOnlyRow = doc.el({
    classes: ["orbit-bar-chart-row"],
    attrs: { tabindex: "0" },
    rect: { left: 20, top: 10, width: 350, height: 40 },
    style: { cursor: "auto" },
  });
  const sparkImg = doc.el({
    tag: "span",
    classes: ["orbit-trend-chart-spark-plot"],
    attrs: { role: "img", tabindex: "0" },
    rect: { left: 20, top: 60, width: 96, height: 26 },
    style: { cursor: "auto" },
  });
  const clickableWord = doc.el({
    tag: "span",
    classes: ["orbit-columns-full-word"],
    attrs: { tabindex: "0" },
    rect: { left: 20, top: 100, width: 28, height: 44 },
    style: { cursor: "pointer" },
  });
  const diamond = doc.el({
    tag: "i",
    classes: ["orbit-trend-chart-swatch"],
    rect: { left: 18.3, top: 160, width: 11.4, height: 11.4 },
    style: { transform: "matrix(0.707, 0.707, -0.707, 0.707, 0, 0)" },
  });
  Object.defineProperty(diamond, "offsetWidth", { value: 8 });
  root.append(readOnlyRow, sparkImg, clickableWord, diamond);
  doc.body.append(root);

  const findings = runInspect(root, { mode: "touch", checks: ["horizontal-spill", "small-target"] });
  assert.deepEqual(findings.map(f => [f.code, f.target.selector]), [
    ["target-too-small", "div>span.orbit-columns-full-word"],
  ]);
});

test("inline role=link follows text line-height on desktop while inline-block role=link stays enforced, and dependency-graph whole reveals clamped card names", () => {
  const doc = new FakeDocument(1100, 800, false);
  const root = doc.el({
    rect: { left: 0, top: 0, width: 1000, height: 600 },
    clientWidth: 1000,
    clientHeight: 600,
    scrollWidth: 1000,
    scrollHeight: 600,
  });
  const inlineLink = doc.el({
    tag: "span",
    classes: ["orbit-step-rows-open"],
    attrs: { role: "link", tabindex: "0" },
    rect: { left: 20, top: 20, width: 320, height: 18 },
    style: { display: "inline", cursor: "pointer" },
  });
  const blockLink = doc.el({
    tag: "span",
    classes: ["orbit-step-rows-open"],
    attrs: { role: "link", tabindex: "0" },
    rect: { left: 20, top: 60, width: 320, height: 18 },
    style: { display: "inline-block", cursor: "pointer" },
  });
  const cellWithWhole = doc.el({
    classes: ["orbit-dependency-graph-cell"],
    rect: { left: 20, top: 100, width: 200, height: 120 },
  });
  const nameWithWhole = doc.el({
    tag: "span",
    classes: ["orbit-dependency-graph-name"],
    text: "Full task name revealed via whole toggle",
    rect: { left: 20, top: 100, width: 180, height: 80 },
    textRects: [{ left: 20, top: 100, width: 180, height: 120 }],
    style: { display: "-webkit-box", overflowX: "hidden", overflowY: "hidden", webkitLineClamp: "5" },
  });
  const wholeToggle = doc.el({
    tag: "span",
    classes: ["orbit-dependency-graph-whole"],
    attrs: { role: "button", tabindex: "0" },
    rect: { left: 20, top: 190, width: 48, height: 24 },
  });
  cellWithWhole.append(nameWithWhole, wholeToggle);

  const cellWithoutWhole = doc.el({
    classes: ["orbit-dependency-graph-cell"],
    rect: { left: 260, top: 100, width: 200, height: 120 },
  });
  const nameWithoutWhole = doc.el({
    tag: "span",
    classes: ["orbit-dependency-graph-name"],
    text: "Clamped card name without any reveal control",
    rect: { left: 260, top: 100, width: 180, height: 80 },
    textRects: [{ left: 260, top: 100, width: 180, height: 120 }],
    style: { display: "-webkit-box", overflowX: "hidden", overflowY: "hidden", webkitLineClamp: "5" },
  });
  cellWithoutWhole.append(nameWithoutWhole);

  root.append(inlineLink, blockLink, cellWithWhole, cellWithoutWhole);
  doc.body.append(root);

  const targetFindings = runInspect(root, { mode: "desktop", checks: ["small-target"] });
  assert.deepEqual(targetFindings.map(f => [f.code, f.target.selector]), [
    ["target-too-small", "div>span.orbit-step-rows-open"],
  ]);
  assert.equal(orbitFullTextOf(nameWithWhole as unknown as Element), "Full task name revealed via whole toggle");
  assert.equal(orbitFullTextOf(nameWithoutWhole as unknown as Element), null);

  const clipFindings = runInspect(root, {
    mode: "desktop",
    checks: ["unreachable-clipping"],
    fullTextOf: orbitFullTextOf,
  });
  assert.deepEqual(clipFindings.map(f => [f.code, f.target.selector]), [
    ["truncated-without-reveal", "div>div.orbit-dependency-graph-cell>span.orbit-dependency-graph-name"],
  ]);
});

test("control partially scrolled below a scrollport edge does not report occlusion from its peeking top padding", () => {
  const doc = new FakeDocument(390, 844, true);
  const scroller = doc.el({
    classes: ["orbit-page-body"],
    rect: { left: 0, top: 0, width: 390, height: 724 },
    clientWidth: 390,
    clientHeight: 724,
    scrollWidth: 390,
    scrollHeight: 1400,
    style: { overflowY: "auto" },
  });
  const titleWords = doc.el({
    tag: "span",
    classes: ["orbit-list-words"],
    text: "Check route 10",
    rect: { left: 20, top: 700, width: 120, height: 22 },
    style: { position: "relative" },
  });
  const peekingWord = doc.el({
    tag: "span",
    classes: ["orbit-editable-word"],
    attrs: { role: "button", tabindex: "0" },
    text: "Todo",
    rect: { left: 20, top: 709, width: 48, height: 45 },
    style: { display: "inline", cursor: "pointer" },
  });
  scroller.append(titleWords, peekingWord);
  doc.body.append(scroller);

  doc.hitTest = (_x, y) => (y <= 722 ? titleWords : peekingWord);

  const findings = runInspect(scroller, { mode: "touch", checks: ["overlap"] });
  assert.equal(findings.some(f => f.code === "control-occluded"), false);
});
