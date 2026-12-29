import { parse } from "../../shared/markdown/parser.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { undress } from "../../shared/markdown/units.ts";

function webLink(address: string) {
  if (!/^https:\/\//i.test(address) || /[\s\\]/.test(address) || !URL.canParse(address)) return null;
  const url = new URL(address);
  return url.protocol === "https:" && !url.username && !url.password ? url : null;
}

function child<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K) {
  const el = parent.ownerDocument.createElement(tag);
  parent.appendChild(el);
  return el;
}

function inline(parent: HTMLElement, tree: MarkdownTree, block: Block) {
  const span = tree.locate(block), prefix = tree.prefix(block);
  const title = block.kind === "heading" || block.kind === "callout" ? block.title : null;
  const start = title === null ? span.from : tree.text.indexOf(title, span.from);
  if (start < 0 || start > span.to) { parent.append(title ?? tree.source(block)); return; }
  const end = title === null ? span.to : start + title.length;
  const parts = [...tree.inline(block)].sort((a, b) => a.from - b.from || b.to - a.to);
  const literal = (from: number, to: number) => undress(tree.text.slice(from, to), prefix);
  if (parts.length > 1_000) { parent.append(literal(start, end)); return; }
  let index = 0;
  function run(el: HTMLElement, from: number, to: number, depth: number) {
    while (index < parts.length) {
      const part = parts[index]!;
      if (part.from >= to) break;
      index++;
      if (part.from < from || part.to > to) continue;
      if (part.from > from) el.append(literal(from, part.from));
      const raw = literal(part.from, part.to);
      if (part.kind === "link" || part.kind === "address") {
        const url = webLink(part.address);
        if (url) {
          const a = child(el, "a");
          a.setAttribute("href", url.href);
          a.setAttribute("rel", "noopener noreferrer nofollow");
          a.setAttribute("target", "_blank");
          a.textContent = part.kind === "link" ? part.label || url.hostname : part.address;
        } else el.append(raw);
      } else if (part.kind === "code") {
        const n = /^`+/.exec(raw)?.[0].length ?? 0;
        child(el, "code").textContent = raw.slice(n, raw.length - n);
      } else if (depth < 12 && (part.kind === "emphasis" || part.kind === "highlight")) {
        const tag = part.kind === "highlight" ? "mark" : part.style === "bold" ? "strong" : part.style === "strike" ? "del" : "em";
        const trim = tag === "em" ? 1 : 2;
        run(child(el, tag), part.from + trim, part.to - trim, depth + 1);
      } else el.append(raw);
      from = part.to;
    }
    if (from < to) el.append(literal(from, to));
  }
  run(parent, start, end, 0);
}

const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function draw(parent: HTMLElement, tree: MarkdownTree, block: Block, depth: number) {
  if (depth > 32) { parent.append(tree.source(block)); return; }
  let el: HTMLElement;
  switch (block.kind) {
    case "paragraph": inline(child(parent, "p"), tree, block); return;
    case "heading": inline(child(parent, headings[block.level - 1]!), tree, block); return;
    case "rule": child(parent, "hr"); return;
    case "code": {
      let text = tree.source(block);
      if (block.fence) {
        const lines = text.split("\n");
        text = lines.slice(1, block.closed ? -1 : undefined).join("\n");
      }
      child(child(parent, "pre"), "code").textContent = text;
      return;
    }
    case "table": {
      const table = child(parent, "table");
      const head = child(table, "thead"), body = child(table, "tbody");
      for (const row of block.children) {
        if (row.kind !== "row") continue;
        const tr = child(row.header ? head : body, "tr");
        for (const cell of row.children) inline(child(tr, row.header ? "th" : "td"), tree, cell);
      }
      return;
    }
    case "quote": el = child(parent, "blockquote"); break;
    case "callout":
      el = child(parent, "blockquote");
      if (block.title) inline(child(el, "strong"), tree, block);
      else child(el, "strong").textContent = block.type;
      break;
    case "list": {
      el = child(parent, block.ordered ? "ol" : "ul");
      const first = block.children[0];
      if (first?.kind === "item" && first.number !== null) el.setAttribute("start", String(first.number));
      break;
    }
    case "item": {
      el = child(parent, "li");
      if (block.checkbox !== null) {
        const box = child(el, "input");
        box.type = "checkbox";
        box.disabled = true;
        box.checked = block.checkbox.toLowerCase() === "x";
        box.indeterminate = block.checkbox !== " " && !box.checked;
        el.append(" ");
      }
      break;
    }
    default: child(parent, "p").textContent = tree.source(block); return;
  }
  for (const item of block.children) {
    if (block.kind === "item" && item === block.children[0] && item.kind === "paragraph") inline(el, tree, item);
    else draw(el, tree, item, depth + 1);
  }
}

export function renderStrangerMarkdown(el: HTMLElement, text: string) {
  el.replaceChildren();
  if (text.length > 256_000) { el.textContent = text; return; }
  const tree = parse(text.replace(/\r\n?/g, "\n"));
  let count = 0;
  for (const _block of tree.blocks()) if (++count > 4_000) { el.textContent = text; return; }
  for (const block of tree.roots) draw(el, tree, block, 0);
}
