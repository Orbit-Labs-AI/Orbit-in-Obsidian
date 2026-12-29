import type { App, Component } from "obsidian";
import { scan } from "../../shared/markdown/blocks.ts";
import { destination, spansIn } from "../../shared/markdown/inline.ts";
import type { Entry } from "../../shared/markdown/source.ts";
import { beforeCleaning } from "../stand-ins.ts";
import { MarkdownPreviewRenderer, MarkdownRenderer } from "./internals.ts";

export const BLOCKED_TAGS = new Set([
  "SCRIPT",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "APPLET",
  "FRAME",
  "FRAMESET",
  "FORM",
  "STYLE",
  "LINK",
  "META",
  "BASE",
  "NOSCRIPT",
  "TEMPLATE",
  "ANIMATE",
  "SET",
  "FOREIGNOBJECT",
]);

const STRICT_BLOCKED_TAGS = new Set([
  ...BLOCKED_TAGS,
  "SVG",
  "MATH",
  "AUDIO",
  "VIDEO",
  "SOURCE",
  "TRACK",
  "PICTURE",
  "CANVAS",
  "INPUT",
  "BUTTON",
  "TEXTAREA",
  "SELECT",
  "OPTION",
]);

const LINE_BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DD",
  "DETAILS",
  "DIALOG",
  "DIV",
  "DL",
  "DT",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HGROUP",
  "HR",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "PRE",
  "SECTION",
  "SUMMARY",
  "TABLE",
  "TBODY",
  "TD",
  "TFOOT",
  "TH",
  "THEAD",
  "TR",
  "UL",
]);

const URL_ATTRS = new Set([
  "href",
  "data-href",
  "src",
  "xlink:href",
  "action",
  "formaction",
  "poster",
  "data",
  "background",
]);

const ALLOWED_PROTOCOLS = new Set(["https", "http", "mailto"]);
const SAFE_DATA_IMAGE = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[a-z0-9+/=]+$/i;
const VAULT_MEDIA_SCHEME = /^(?:app|capacitor):/i;
const UNSAFE_CSS =
  /expression\s*\(|javascript:|vbscript:|data:|@import|behavior\s*:|-moz-binding\s*:|url\s*\(|image-set\s*\(|position\s*:\s*fixed/i;
const PLAIN_TEXT_DISALLOWED = /[*_~`[\]!<>#|\\$&^=%]|https?:|mailto:|obsidian:|www\./i;
const PLAIN_LINE_BLOCK_TRIGGER =
  /^ {4,}|\t|^ {0,3}(?:[-+](?:[ \t]|$)|-(?:[ \t]*-){2,}[ \t]*$|\d+[.)](?:[ \t]|$))/m;
const STRICT_REMOVED_ATTRS = new Set([
  "srcdoc",
  "formaction",
  "xlink:href",
  "action",
  "ping",
  "background",
  "poster",
  "srcset",
  "style",
]);
const STRICT_LINK_ATTRS = new Set(["href", "data-href"]);
const TAG_START = /[A-Za-z/!?]/;
const MATH_LT = "\\lt ";
export const SAFE_BREAK = "\u2060";
const TAG_OR_IMAGE = /<(?=[a-z/!?])|!(?=\[)/gi;
const BREAK_IN_LINK = /(?<=!)(?:\u2060|%E2%81%A0)(?=\[|%5B)/gi;
const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  colon: ":",
  sol: "/",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  tab: "\t",
  newline: "\n",
});

export interface EscapePolicy {
  readonly math: (text: string) => string;
  readonly tag?: (tag: string) => string;
  readonly blockImage?: (address: string) => boolean;
}

export interface SanitizeOptions {
  readonly extraBlockedTags?: readonly string[];
  readonly policy?: "default" | "strict";
  readonly vaultMedia?: boolean;
}

export interface SafeRenderOptions extends SanitizeOptions {
  readonly plainTextFastPath?: boolean;
}

const DEFAULT_ESCAPE_POLICY: EscapePolicy = {
  math: text => text.replaceAll("<", MATH_LT),
};

const referenceKey = (label: string): string =>
  label.replace(/\s+/g, " ").trim().toLowerCase().toUpperCase();
const keptApart = (text: string): string => text.replace(TAG_OR_IMAGE, "$&" + SAFE_BREAK);
const codePoint = (n: number): string =>
  n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec?: string, hex?: string, name?: string) =>
    dec
      ? codePoint(Number(dec))
      : hex
        ? codePoint(Number.parseInt(hex, 16))
        : (NAMED_ENTITIES[name?.toLowerCase() ?? ""] ?? m),
  );
}

const normalizeCss = (raw: string): string =>
  raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/\\([^\r\n\f0-9a-f])/gi, "$1");

export function splitPlainTextParagraphs(source: string): string[] | null {
  if (!source || PLAIN_TEXT_DISALLOWED.test(source)) return null;
  const normalized = source.includes("\r") ? source.replace(/\r\n/g, "\n") : source;
  const trimmed = normalized.trim();
  if (!trimmed || PLAIN_LINE_BLOCK_TRIGGER.test(normalized)) return null;
  if (!normalized.includes("\n")) return [normalized];
  const paragraphs = trimmed.split(/\n{2,}/);
  return paragraphs.some(p => !p || p.includes("\n")) ? null : paragraphs;
}

export function safeUrl(
  value: string,
  attrName = "",
  tagName = "",
  options: { readonly vaultMedia?: boolean } = {},
): boolean {
  const decoded = decodeEntities(value.trim()).replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!decoded) return true;
  const upperTag = tagName.toUpperCase();
  const lowerAttr = attrName.toLowerCase();
  if ((upperTag === "IMG" || upperTag === "IMAGE") && lowerAttr === "src" && SAFE_DATA_IMAGE.test(decoded)) {
    return true;
  }
  if (options.vaultMedia && upperTag === "IMG" && lowerAttr === "src" && VAULT_MEDIA_SCHEME.test(decoded)) {
    return true;
  }
  if (upperTag === "A" && STRICT_LINK_ATTRS.has(lowerAttr) && decoded === value && /^obsidian:\/\/orbit\?/.test(value)) return true;
  if (decoded.startsWith("//") || decoded.startsWith("\\\\")) return false;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(decoded);
  if (!m) return true;
  return (
    ALLOWED_PROTOCOLS.has(m[1]!.toLowerCase())
    && (!lowerAttr || lowerAttr === "href" || lowerAttr === "data-href")
    && (!upperTag || upperTag === "A" || upperTag === "AREA")
  );
}

function leavesVault(url: string, policy: EscapePolicy): boolean {
  const address = decodeEntities(url)
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/[\u0000- ]+/g, "");
  return Boolean((/:|^[\\/]{2}/.test(address) && !SAFE_DATA_IMAGE.test(address)) || policy.blockImage?.(address));
}

const escapeTags = (text: string): string => text.replace(TAG_OR_IMAGE, "&lt;");
type References = ReadonlyMap<string, boolean>;

function cleanInline(text: string, references: References, policy: EscapePolicy): string {
  if (!text.includes("<") && !text.includes("![")) return text;
  if (!policy.tag && !/[\\$`]|!\[/.test(text)) return escapeTags(text);
  const spans = spansIn(text);
  let omit: Map<number, number> | undefined;
  let output = "", start = 0;
  const put = (from: number, to: number, insert: string) => {
    output += text.slice(start, from) + insert;
    start = to;
  };
  for (let at = 0; at < text.length; at = Math.max(at + 1, start)) {
    const c = text[at]!;
    if (c === "]") {
      const end = omit?.get(at);
      if (end) put(at, end, SAFE_BREAK);
    } else if (c === "\\") {
      const escaped = text[++at];
      if (escaped === "!" && text[at + 1] === "[" || escaped === "<" && TAG_START.test(text[at + 1] ?? "")) {
        put(at + 1, at + 1, SAFE_BREAK);
      }
    } else if (c === "`" || c === "$") {
      const end = (c === "$" ? spans.formulas : spans.code).get(at);
      if (!end) continue;
      const literal = text.slice(at, end);
      put(at, end, keptApart(c === "$" ? policy.math(literal) : literal));
    } else if (c === "<" && TAG_START.test(text[at + 1] ?? "")) {
      const end = spans.htmlTags.get(at);
      if (policy.tag && end && !text.slice(at, end).includes("![")) put(at, end, policy.tag(text.slice(at, end)));
      else put(at, at + 1, "&lt;");
    } else if (c === "!" && text[at + 1] === "[") {
      const open = at + 1;
      const after = spans.brackets.get(open);
      if (after) {
        const tail = spans.linkAfter(after);
        const alt = references.size && after - open <= 1001 ? referenceKey(text.slice(open + 1, after - 1)) : "";
        let remote: boolean | undefined;
        if (tail.kind === "link") {
          const link = tail.value ?? destination(text.slice(after + 1, tail.end - 1).replace(/\r\n?|\n/g, " "));
          if (link) remote = leavesVault(link.address, policy);
        } else {
          remote = references.get(tail.reference === null ? alt : referenceKey(tail.reference));
        }
        if (remote) {
          put(at, open + 1, SAFE_BREAK);
          (omit ??= new Map()).set(after - 1, tail.end);
          continue;
        }
        if (remote === false && !references.get(alt)) continue;
        if (tail.end === after && text[open + 1] === "[" && spans.wikiEnd(open) === after && !/[<\u2028\u2029]|!\[/.test(text.slice(open + 2, after - 2))) {
          at = after - 1;
          continue;
        }
      }
      put(at, open, "!" + SAFE_BREAK);
    }
  }
  return output + text.slice(start);
}

export function escapeHtmlOutsideCode(
  markdown: string,
  policy: EscapePolicy = DEFAULT_ESCAPE_POLICY,
): string {
  if (!markdown.includes("<") && !markdown.includes("![")) return markdown;
  if (!policy.tag && !/[\\$`\t]|!\[|~~~| {4}/.test(markdown)) return escapeTags(markdown);
  const blocks = scan(markdown, 0, 0, { characters: 0, blocks: 0, steps: 0 }).reverse();
  const parts: Entry[] = [], references = new Map<string, boolean>();
  while (blocks.length) {
    const entry = blocks.pop()!;
    const { block, children } = entry;
    if (children.length && block.kind !== "row") {
      for (let i = children.length - 1; i >= 0; i--) blocks.push(children[i]!);
      continue;
    }
    if (block.kind === "linkDefinition") {
      const key = referenceKey(block.label);
      references.set(key, !!references.get(key) || leavesVault(block.address, policy));
    }
    parts.push(entry);
  }
  let at = 0, output = "";
  for (const { block, from, to } of parts) {
    if (from > at) {
      const before = markdown.slice(at, from);
      output += before.length < 2 ? before : cleanInline(before, references, policy);
    }
    const text = markdown.slice(from, to);
    if (block.kind === "code") output += keptApart(text);
    else if (block.kind === "formula") output += keptApart(policy.math(text));
    else output += cleanInline(text, references, policy);
    at = to;
  }
  return output + cleanInline(markdown.slice(at), references, policy);
}

function urlScheme(value: string | null): string {
  const cleaned = decodeEntities(value ?? "").replace(/[\u0000- \u007f]+/g, "");
  if (cleaned.startsWith("//") || cleaned.startsWith("\\\\")) return "network";
  return /^([a-z][a-z0-9+.-]*):/i.exec(cleaned)?.[1]?.toLowerCase() ?? "";
}

function sanitizeStrictNode(node: Element, tag: string, vaultMedia: boolean): boolean {
  if (tag === "IMG") {
    const scheme = urlScheme(node.getAttribute("src"));
    if (scheme && !(vaultMedia && (scheme === "app" || scheme === "capacitor"))) {
      const alt = node.getAttribute("alt") ?? "";
      if (alt && node.ownerDocument && node.parentNode) {
        node.parentNode.insertBefore(node.ownerDocument.createTextNode(alt), node);
      }
      node.remove();
      return false;
    }
  }
  for (const attr of Array.from(node.attributes)) {
    const name = attr.name.toLowerCase();
    if (STRICT_REMOVED_ATTRS.has(name)) {
      node.removeAttribute(attr.name);
    } else if (STRICT_LINK_ATTRS.has(name)) {
      const scheme = urlScheme(attr.value);
      if (scheme && !safeUrl(attr.value, name, tag)) {
        node.removeAttribute(attr.name);
        if (tag === "A") {
          for (const k of ["href", "data-href", "target"]) node.removeAttribute(k);
          node.classList.remove("external-link", "internal-link");
        }
      }
    } else if (
      (name === "src" || name === "data")
      && urlScheme(attr.value)
      && !(
        vaultMedia
        && tag === "IMG"
        && name === "src"
        && (urlScheme(attr.value) === "app" || urlScheme(attr.value) === "capacitor")
      )
    ) {
      node.removeAttribute(attr.name);
    }
  }
  return true;
}

export function joinBreaks(root: Element): void {
  for (const link of root.querySelectorAll("a")) {
    for (const { name, value } of Array.from(link.attributes)) {
      const written = value.replace(BREAK_IN_LINK, "");
      if (written !== value) link.setAttribute(name, written);
    }
  }
  if (!root.textContent?.includes(SAFE_BREAK)) return;
  const nodes: Node[] = Array.from(root.childNodes);
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.nodeType !== 3) {
      for (const child of Array.from(node.childNodes)) nodes.push(child);
    } else if (node.textContent?.includes(SAFE_BREAK)) {
      node.textContent = node.textContent.replaceAll(SAFE_BREAK, "");
    }
  }
}

export function sanitizeRenderedDom(root: Element, options: SanitizeOptions = {}): Element {
  const { extraBlockedTags = [], policy = "default", vaultMedia = false } = options;
  joinBreaks(root);
  const strict = policy === "strict";
  const baseBlocked = strict ? STRICT_BLOCKED_TAGS : BLOCKED_TAGS;
  const blocked = extraBlockedTags.length
    ? new Set([...baseBlocked, ...extraBlockedTags.map(tag => tag.toUpperCase())])
    : baseBlocked;
  for (const node of Array.from(root.querySelectorAll("*"))) {
    if (!node.parentNode) continue;
    const tag = node.tagName.toUpperCase();
    if (blocked.has(tag)) {
      node.remove();
      continue;
    }
    if (strict && !sanitizeStrictNode(node, tag, vaultMedia)) continue;
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value;
      if (
        name.startsWith("on")
        || name === "srcdoc"
        || name === "ping"
        || (name === "style" && UNSAFE_CSS.test(normalizeCss(val)))
        || (URL_ATTRS.has(name) && !safeUrl(val, name, tag, { vaultMedia }))
        || (name === "srcset"
          && val
            .split(",")
            .map(part => part.trim().split(/\s+/)[0] ?? "")
            .filter(Boolean)
            .some(u => !safeUrl(u, "src", tag, { vaultMedia })))
      ) {
        node.removeAttribute(attr.name);
      }
    }
  }
  return root;
}

export function flattenLineBlocks(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const hasBlock = Array.from(root.querySelectorAll("*")).some(el => {
    const tag = el.tagName.toUpperCase();
    return LINE_BLOCK_TAGS.has(tag) || (tag === "P" && el.parentElement !== root);
  });
  if (!hasBlock && root.children.length <= 1) return;
  const p = doc.createElement("p");
  const appendInline = (node: Node, needSpace: { value: boolean }): void => {
    if (node.nodeType === 3) {
      const val = node.nodeValue ?? "";
      if (!val) return;
      if (needSpace.value && !/^\s/.test(val) && p.childNodes.length) {
        p.appendChild(doc.createTextNode(" "));
      }
      needSpace.value = false;
      p.appendChild(node);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === "HR" || tag === "BR") {
      needSpace.value = true;
      return;
    }
    if (tag === "P" || LINE_BLOCK_TAGS.has(tag)) {
      if (p.childNodes.length) needSpace.value = true;
      for (const child of Array.from(el.childNodes)) appendInline(child, needSpace);
      if (p.childNodes.length) needSpace.value = true;
      return;
    }
    if (needSpace.value && p.childNodes.length) {
      p.appendChild(doc.createTextNode(" "));
      needSpace.value = false;
    }
    p.appendChild(el);
  };
  const state = { value: false };
  for (const child of Array.from(root.childNodes)) appendInline(child, state);
  root.replaceChildren(p);
}

export async function renderSafeMarkdown(
  app: App,
  markdown: string,
  container: HTMLElement,
  sourcePath: string,
  component: Component,
  options: SafeRenderOptions = {},
): Promise<void> {
  const doc = container.ownerDocument;
  if (options.plainTextFastPath !== false && !options.extraBlockedTags?.length) {
    const plain = splitPlainTextParagraphs(markdown);
    if (plain) {
      container.replaceChildren(
        ...plain.map(text => {
          const p = doc.createElement("p");
          p.textContent = text;
          return p;
        }),
      );
      return;
    }
  }
  const escaped = escapeHtmlOutsideCode(markdown);
  const stripBreaks = (root: HTMLElement): void => {
    joinBreaks(root);
  };
  const preview = MarkdownPreviewRenderer as
    | {
        registerPostProcessor?(fn: (root: HTMLElement) => void, sortOrder?: number): void;
        unregisterPostProcessor?(fn: (root: HTMLElement) => void): void;
      }
    | undefined;
  const cleaned = beforeCleaning(container, options.policy === "strict");
  preview?.registerPostProcessor?.(stripBreaks, -Infinity);
  try {
    container.replaceChildren();
    await MarkdownRenderer.render(app, escaped, container, sourcePath, component);
  } finally {
    preview?.unregisterPostProcessor?.(stripBreaks);
  }
  sanitizeRenderedDom(container, options);
  cleaned();
}
