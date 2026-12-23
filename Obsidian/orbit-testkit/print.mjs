import util from "node:util";

import "./comparisons.mjs";

export const PRINTED_LENGTH_LIMIT = 120;
const TEXT_LENGTH = 24;
const TEXT_SEARCH_LIMIT = 40;
const ELEMENT = 1;
const TEXT = 3;

const oneLine = text => {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > PRINTED_LENGTH_LIMIT ? `${flat.slice(0, PRINTED_LENGTH_LIMIT - 3)}...` : flat;
};
const attributeOf = (element, name) => {
  const value = typeof element.getAttribute === "function" ? element.getAttribute(name) : element[name];
  return typeof value === "string" ? value : "";
};

function firstText(element) {
  const queue = [element];
  for (let step = 0; queue.length && step < TEXT_SEARCH_LIMIT; step += 1) {
    const node = queue.shift();
    const own = node.nodeType === TEXT ? node.data ?? node.text ?? node.nodeValue ?? node.textContent : node._text;
    if (typeof own === "string" && own.trim()) return own.trim();
    if (Array.isArray(node.childNodes)) queue.unshift(...node.childNodes.slice(0, TEXT_SEARCH_LIMIT));
    else if (Array.isArray(node.children)) queue.unshift(...node.children.slice(0, TEXT_SEARCH_LIMIT));
  }
  return "";
}

export function describeElement(element) {
  if (element.nodeType === TEXT) return `text ${JSON.stringify(firstText(element).slice(0, TEXT_LENGTH))}`;
  if (element.nodeType !== undefined && element.nodeType !== ELEMENT) return { 8: "comment", 9: "document", 11: "fragment" }[element.nodeType] ?? `node of type ${element.nodeType}`;
  const tag = String(element.localName || element.tagName || "element").toLowerCase();
  const id = attributeOf(element, "id");
  const classes = String(element.className || attributeOf(element, "class") || "").split(/\s+/).filter(Boolean).slice(0, 3);
  const text = ["html", "body", "head"].includes(tag) ? "" : firstText(element);
  return `<${tag}${id ? `#${id}` : ""}${classes.map(name => `.${name}`).join("")}${text ? ` ${JSON.stringify(text.length > TEXT_LENGTH ? `${text.slice(0, TEXT_LENGTH)}...` : text)}` : ""}>`;
}

export const describeDocument = () => "document";
export const describeWindow = () => "window";

export function describeApp(app) {
  const names = Object.keys(app?.plugins?.plugins ?? {});
  return `app${names.length ? ` with ${names.join(", ")}` : ""}`;
}

export function describeView(view) {
  const type = (() => { try { return view.getViewType?.() || view.constructor?.name; } catch { return view.constructor?.name; } })();
  return `view ${type || "without a type"}`;
}

export function describeHost(host) {
  const plugin = host?.plugin?.manifest?.id ?? host?.manifest?.id;
  return `test host${plugin ? ` of ${plugin}` : ""}`;
}

export function printsAs(target, describe) {
  const print = typeof describe === "function" ? describe : () => describe;
  const holder = typeof target === "function" && target.prototype ? target.prototype : target;
  Object.defineProperty(holder, util.inspect.custom, {
    configurable: true,
    enumerable: false,
    writable: true,
    value() {
      try {
        return oneLine(print(this));
      } catch (error) {
        return oneLine(`stand-in that cannot describe itself: ${error?.message ?? error}`);
      }
    },
  });
  return target;
}
