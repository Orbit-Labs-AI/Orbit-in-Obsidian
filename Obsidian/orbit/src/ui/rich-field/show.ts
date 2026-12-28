import type { App } from "obsidian";
import { parse } from "../../shared/markdown/parser.ts";
import { inDialog } from "./core.ts";
import { noteOf } from "./field.ts";
import { Component, Keymap, type InternalApp } from "./internals.ts";
import {
  flattenLineBlocks,
  joinBreaks,
  renderSafeMarkdown,
  SAFE_BREAK,
} from "./safe-markdown.ts";
import type { Base, FieldHost, Shape, ShownName, ShowOptions, Tick, Ticked } from "./types.ts";
import { detectLanguage, FIELD_WORDS, say } from "./words.ts";

const LINE_BLOCK_LEADER =
  /^(?:[ \t]*#{1,6}(?:[ \t]|$)|[ \t]*[-*+](?:[ \t]|$)|[ \t]*\d{1,9}[.)](?:[ \t]|$)|[ \t]*>|[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$|[ \t]*(?:`{3,}|~{3,})| {4,}|\t|[ \t]*\[[^\]\r\n]+\]:)/;
const ITEM_BOX_PREFIX = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[/;
const HTML_COMMENT_BLOCK = /^<!--/;

export interface ChecklistBox {
  readonly line: number;
  readonly from: number;
  readonly markAt: number;
  readonly mark: string;
  readonly checked: boolean;
  readonly words: string;
}

export interface DrawOptions {
  readonly interactiveCheckboxes?: boolean;
}

export interface TickTarget {
  readonly el: HTMLElement;
  readonly text: () => string;
  readonly onTick: (tick: Tick) => Promise<Ticked>;
  readonly onResult: (result: { readonly base?: Base; readonly text?: string }) => void;
  readonly onError: (reason: string) => void;
  readonly onClearError: () => void;
  readonly isBusy?: () => boolean;
}

export function needsLineLeader(line: string): boolean {
  return LINE_BLOCK_LEADER.test(line);
}

export function prepareLineSource(text: string): string {
  const flat = text.replace(/\r\n?|\n/g, " ").replace(/[ \t]+/g, " ");
  return needsLineLeader(flat) ? SAFE_BREAK + flat : flat;
}

function isHtmlCommentBlock(text: string, from: number, to: number): boolean {
  const trimmed = text.slice(from, to).trim();
  if (!HTML_COMMENT_BLOCK.test(trimmed)) return false;
  const close = trimmed.indexOf("-->", 4);
  return close < 0 || close + 3 === trimmed.length;
}

export function stripHtmlCommentBlocks(text: string): string {
  if (!text.includes("<!--")) return text;
  const tree = parse(text);
  const removals: Array<{ readonly from: number; readonly to: number }> = [];
  for (const block of tree.blocks()) {
    if (block.kind !== "html") continue;
    const loc = tree.locate(block);
    const slice = text.slice(loc.from, loc.to);
    const lead = /^[ \t]*/.exec(slice)?.[0].length ?? 0;
    if (!slice.startsWith("<!--", lead)) continue;
    const close = slice.indexOf("-->", lead + 4);
    const end = close < 0 ? loc.to : loc.from + close + 3;
    removals.push({ from: loc.from + lead, to: end });
  }
  if (!removals.length) return text;
  removals.sort((a, b) => b.from - a.from);
  let out = text;
  for (const { from, to } of removals) {
    const removed = out.slice(from, to);
    const lines = removed.split("\n").length - 1;
    out = out.slice(0, from) + "\n".repeat(lines) + out.slice(to);
  }
  return out;
}

export function gaps(text: string): number[] {
  const tree = parse(text);
  const visible = tree.roots.filter(block => {
    if (block.kind === "comment" || block.kind === "linkDefinition") return false;
    if (block.kind === "html") {
      const loc = tree.locate(block);
      if (isHtmlCommentBlock(text, loc.from, loc.to)) return false;
    }
    return true;
  });
  const found: number[] = [];
  let prevEnd = -1;
  let first = true;
  let sawFootnote = false;
  for (const block of visible) {
    if (block.kind === "footnote") {
      if (sawFootnote) continue;
      sawFootnote = true;
    }
    const loc = tree.locate(block);
    if (!first) {
      found.push(Math.max(0, loc.line - prevEnd - 1));
    }
    prevEnd = loc.endLine;
    first = false;
  }
  return found;
}

export function boxesIn(text: string): readonly ChecklistBox[] {
  const tree = parse(text);
  const found: ChecklistBox[] = [];
  for (const block of tree.blocks()) {
    if (block.kind !== "item" || block.checkbox === null) continue;
    const loc = tree.locate(block);
    const nl = text.indexOf("\n", loc.from);
    const lineEnd = nl < 0 ? text.length : nl;
    const rawLine = text.slice(loc.from, lineEnd).replace(/\r$/, "");
    const prefix = ITEM_BOX_PREFIX.exec(rawLine);
    if (!prefix) continue;
    const markAt = loc.from + prefix[0].length;
    const words = rawLine.slice(prefix[0].length + 2).replace(/^[ \t]+/, "");
    found.push({
      line: loc.line,
      from: loc.from,
      markAt,
      mark: block.checkbox,
      checked: block.checkbox !== " ",
      words,
    });
  }
  return found;
}

export function isInEmbeddedPreview(root: HTMLElement, target: Element): boolean {
  const embedded = target.closest(".markdown-preview-view");
  return Boolean(embedded && root.contains(embedded));
}

export function ownCheckboxes(el: HTMLElement): HTMLInputElement[] {
  return Array.from(el.querySelectorAll<HTMLInputElement>("input.task-list-item-checkbox")).filter(
    box => !isInEmbeddedPreview(el, box),
  );
}

export function configureCheckboxes(el: HTMLElement, interactive: boolean): void {
  for (const box of ownCheckboxes(el)) {
    if (interactive) {
      box.disabled = false;
      box.removeAttribute("aria-disabled");
      box.classList.remove("is-readonly");
    } else {
      box.disabled = true;
      box.tabIndex = -1;
      box.setAttribute("aria-disabled", "true");
      box.classList.add("is-readonly");
    }
  }
}

export async function draw(
  app: App,
  el: HTMLElement,
  text: string,
  shape: Shape,
  note: string,
  owner: Component,
  options: DrawOptions = {},
): Promise<void> {
  const doc = el.ownerDocument;
  const next = doc.createElement("div");
  const line = shape === "line";
  const source = line ? prepareLineSource(text) : stripHtmlCommentBlocks(text);
  await renderSafeMarkdown(app, source, next, note, owner, {
    vaultMedia: true,
    plainTextFastPath: !line,
  });
  if (line) {
    joinBreaks(next);
    flattenLineBlocks(next);
  } else {
    const before = gaps(text);
    const blocks = Array.from(next.children).slice(1) as HTMLElement[];
    if (before.length === blocks.length) {
      blocks.forEach((block, at) => {
        if (before[at] !== 1) block.style.setProperty("--orbit-field-gap", String(before[at]));
      });
    }
  }
  configureCheckboxes(next, Boolean(options.interactiveCheckboxes));
  el.replaceChildren(...next.childNodes);
}

export function markNames(el: HTMLElement, source: string, names: readonly ShownName[]): void {
  const doc = el.ownerDocument;
  const texts = (): Text[] => {
    const found: Text[] = [];
    const walker = doc.createTreeWalker(el, 4);
    while (walker.nextNode()) found.push(walker.currentNode as Text);
    return found;
  };
  for (const { from, to, title } of names) {
    const words = source.slice(from, to);
    if (!words) continue;
    let left = source.slice(0, from).split(words).length - 1;
    for (const node of texts()) {
      let at = node.data.indexOf(words);
      while (at >= 0 && left > 0) {
        left--;
        at = node.data.indexOf(words, at + words.length);
      }
      if (at < 0) continue;
      const name = node.splitText(at);
      name.splitText(words.length);
      const chip = doc.createElement("span");
      chip.className = "orbit-pick-chip";
      chip.title = title;
      name.replaceWith(chip);
      chip.append(name);
      break;
    }
  }
}

export function sourceAt(
  el: HTMLElement,
  source: string,
  point: { readonly x: number; readonly y: number },
): number | null {
  const doc = el.ownerDocument as Document & {
    caretPositionFromPoint?(
      x: number,
      y: number,
    ): { readonly offsetNode: Node | null; readonly offset: number } | null;
    caretRangeFromPoint?(x: number, y: number): Range | null;
  };
  let node: Node | null = null;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(point.x, point.y);
  if (pos) {
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    const range = doc.caretRangeFromPoint?.(point.x, point.y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  if (!node || node.nodeType !== 3 || !el.contains(node)) return null;
  const text = node.nodeValue ?? "";
  const from = Math.max(0, offset - 24);
  const piece = text.slice(from, offset + 24);
  if (!piece.trim()) return null;
  const before = doc.createRange();
  before.setStart(el, 0);
  before.setEnd(node, from);
  let at = -1;
  for (let left = before.toString().split(piece).length; left > 0; left--) {
    at = source.indexOf(piece, at + 1);
    if (at < 0) return null;
  }
  return at + offset - from;
}

export function handleCheckboxTick(
  box: HTMLInputElement,
  event: Event,
  target: TickTarget,
): boolean {
  if (target.isBusy?.() || box.disabled) return false;
  const drawn = ownCheckboxes(target.el);
  const index = drawn.indexOf(box);
  const boxes = boxesIn(target.text());
  if (index < 0 || drawn.length !== boxes.length) return false;
  const entry = boxes[index]!;
  const checked = box.checked;
  box.disabled = true;
  box.setAttribute("aria-busy", "true");
  const li = box.closest<HTMLElement>("li");
  if (li) {
    li.classList.toggle("is-checked", checked);
    li.dataset.task = checked ? "x" : " ";
  }
  target.onClearError();
  void (async () => {
    let outcome: Ticked;
    try {
      const raw = await target.onTick({
        line: entry.line,
        words: entry.words,
        checked,
        event,
      });
      outcome =
        raw && typeof raw === "object" && ("done" in raw || "failed" in raw)
          ? raw
          : { failed: say(FIELD_WORDS.noAnswer, detectLanguage(target.el.ownerDocument.defaultView)) };
    } catch (error) {
      outcome = { failed: error instanceof Error ? error.message : String(error) };
    }
    if ("failed" in outcome) {
      if (box.isConnected) {
        box.checked = !checked;
        box.disabled = false;
        box.removeAttribute("aria-busy");
        if (li) {
          li.classList.toggle("is-checked", entry.checked);
          li.dataset.task = entry.mark;
        }
      }
      target.onError(outcome.failed);
      return;
    }
    if (outcome && "done" in outcome && (outcome.base || outcome.text !== undefined)) {
      target.onResult({
        ...(outcome.base ? { base: outcome.base } : {}),
        ...(outcome.text !== undefined ? { text: outcome.text } : {}),
      });
      return;
    }
    if (box.isConnected) {
      box.disabled = false;
      box.removeAttribute("aria-busy");
    }
  })();
  return true;
}

export function lively(
  app: App,
  owner: Component,
  el: HTMLElement,
  note: () => string,
  tick?: (box: HTMLInputElement, event: Event) => boolean,
): void {
  const parent = { hoverPopover: null };
  const over = (event: Event, selector: string): HTMLElement | null => {
    const target = event.target as Element | null;
    const found = target?.closest<HTMLElement>(selector) ?? null;
    return found && !isInEmbeddedPreview(el, found) ? found : null;
  };
  const goal = (link: HTMLElement): string => link.dataset.href ?? link.textContent ?? "";
  owner.registerDomEvent(el, "click", event => {
    const link = over(event, "a.internal-link");
    const tag = over(event, "a.tag");
    const box = over(event, "input.task-list-item-checkbox") as HTMLInputElement | null;
    if (link || tag || (box && !tick?.(box, event))) event.preventDefault();
    if (link) {
      void app.workspace.openLinkText(
        goal(link),
        note(),
        Keymap.isModEvent(event) || (inDialog(el) && "tab"),
      );
    }
    if (tag) {
      (app as InternalApp).internalPlugins
        ?.getEnabledPluginById?.("global-search")
        ?.openGlobalSearch?.(`tag:${tag.textContent}`);
    }
  });
  owner.registerDomEvent(el, "mouseover", event => {
    const link = over(event, "a.internal-link");
    if (link && !link.contains(event.relatedTarget as Node | null)) {
      app.workspace.trigger("hover-link", {
        event,
        source: "preview",
        hoverParent: parent,
        targetEl: link,
        linktext: goal(link),
        sourcePath: note(),
      });
    }
  });
}

export class Shown extends Component {
  readonly el: HTMLElement;
  readonly #app: App;
  readonly #shape: Shape;
  readonly #note: () => string;
  readonly #onTick: ((tick: Tick) => Promise<Ticked>) | undefined;
  #names: readonly ShownName[];
  #text: string;
  #drawn: Component | undefined;
  #errorBar: HTMLElement | undefined;
  #gone = false;
  readonly ready: Promise<void>;

  constructor(
    app: App,
    parent: HTMLElement,
    options: {
      readonly text: string;
      readonly shape?: Shape;
      readonly note: () => string;
      readonly names?: readonly ShownName[];
      readonly onTick?: (tick: Tick) => Promise<Ticked>;
    },
  ) {
    super();
    this.#app = app;
    this.#shape = options.shape ?? "short";
    this.#note = options.note;
    this.#onTick = options.onTick;
    this.#text = options.text;
    this.#names = options.names ?? [];
    const doc = parent.ownerDocument;
    this.el = doc.createElement("div");
    this.el.className = "orbit-shown markdown-rendered";
    this.el.setAttribute("data-shape", this.#shape);
    parent.appendChild(this.el);
    lively(
      app,
      this,
      this.el,
      this.#note,
      this.#onTick
        ? (box, event) =>
            handleCheckboxTick(box, event, {
              el: this.el,
              text: () => this.#text,
              onTick: this.#onTick!,
              onResult: ({ base, text }) => {
                const next = base?.text ?? text;
                if (next !== undefined && !this.#gone) void this.update(next);
              },
              onError: reason => this.#showError(reason),
              onClearError: () => this.#showError(""),
            })
        : undefined,
    );
    this.ready = this.#render();
  }

  async update(text: string): Promise<void> {
    if (text !== this.#text) this.#names = [];
    this.#text = text;
    this.#showError("");
    await this.#render();
  }

  async #render(): Promise<void> {
    const doc = this.el.ownerDocument;
    const next = doc.createElement("div");
    const old = this.#drawn;
    const owner = (this.#drawn = this.addChild(new Component()));
    await draw(this.#app, next, this.#text, this.#shape, this.#note(), owner, {
      interactiveCheckboxes: Boolean(this.#onTick),
    });
    markNames(next, this.#text, this.#names);
    if (old) this.removeChild(old);
    if (this.#drawn === owner && !this.#gone) {
      this.el.replaceChildren(...next.childNodes);
    } else {
      this.removeChild(owner);
    }
  }

  #showError(reason: string): void {
    if (this.#gone) return;
    if (!reason) {
      this.#errorBar?.remove();
      this.#errorBar = undefined;
      return;
    }
    const doc = this.el.ownerDocument;
    if (!this.#errorBar) {
      this.#errorBar = doc.createElement("div");
      this.#errorBar.className = "orbit-writing-bar";
      this.#errorBar.setAttribute("role", "status");
      this.el.after(this.#errorBar);
    }
    const lang = detectLanguage(doc.defaultView);
    const prefix = say(FIELD_WORDS.notSaved, lang);
    const spacer = lang === "zh" ? "" : " ";
    this.#errorBar.textContent = `${prefix}${spacer}${reason}`;
  }

  override onunload(): void {
    this.#gone = true;
    this.#errorBar?.remove();
    this.#errorBar = undefined;
    this.el.remove();
  }
}

export function createShow(host: FieldHost, parent: HTMLElement, options: ShowOptions): Component {
  const shown = new Shown(host.app, parent, {
    text: options.text,
    ...(options.shape ? { shape: options.shape } : {}),
    note: noteOf(host.app, options.note),
    ...(options.names ? { names: options.names } : {}),
    ...(options.onTick ? { onTick: options.onTick } : {}),
  });
  return host.owner.addChild(shown);
}
