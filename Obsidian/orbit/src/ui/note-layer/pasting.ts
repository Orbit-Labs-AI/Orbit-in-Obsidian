import { isolateHistory } from "@codemirror/commands";
import { Annotation, EditorSelection, Prec, type EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { LINE_PREFIX, protectedLines } from "../../shared/markdown/link-line.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Host, Pasted, PastedAt, PasteOffer, Pasting } from "../host.ts";
import type { End } from "../life.ts";

const USER_DISMISS_EVENTS = ["input", "delete", "undo", "redo", "move"];
const byPasteInstead = Annotation.define<boolean>();
const byPasteReplace = Annotation.define<boolean>();

const INLINE_BLOCKED = new Set(["code", "formula", "comment", "link", "wikilink", "reference", "footnote"]);
const UNCLOSED_LINK = /(?:^|[^\\])!?\[[^\]]*\]\([^)\s]*$/;
const UNCLOSED_WIKI = /(?:^|[^\\])\[\[[^\]]*$/;
const UNCLOSED_AUTO = /<https?:\/\/[^\s>]*$/i;
const CURRENCY_DOLLAR = /\$[0-9]+(?:[.,][0-9]+)?(?=[\s,.;:!?)]|$)/g;
const RICH_HTML_TAG = /<(?!\/?(?:html|head|body|meta|span|div|p|br|pre|code|a)\b)[a-z]/i;
const ANCHOR_TAG = /^<a\b[^>]*href=(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*)<\/a>$/i;

export interface PasteStripAnchor {
  readonly anchor: HTMLElement;
  readonly spot: { readonly x: number; readonly y: number };
}

export interface PasteStripSession {
  readonly offers: readonly PasteOffer[];
  readonly at: () => PastedAt;
  readonly dismiss: () => void;
}

export interface PastingEditorHost {
  readonly host: Host;
  readonly registry: PastingRegistry;
  pathOf(state: EditorState): string | null;
  openStrip(
    view: EditorView,
    place: PasteStripAnchor,
    session: PasteStripSession,
    onClosed: () => void,
  ): End;
}

interface ActiveStrip {
  readonly pasted: Pasted;
  readonly offers: readonly PasteOffer[];
  from: number;
  to: number;
  close: End;
  closed: boolean;
}

interface PendingPaste {
  readonly pasted: Pasted;
  readonly offers: readonly PasteOffer[];
  readonly pos: number;
  cancel: End | null;
}

export class PastingRegistry {
  readonly #providers: Pasting[] = [];
  readonly #report: (error: unknown) => void;

  constructor(report: (error: unknown) => void = () => {}) {
    this.#report = report;
  }

  get hasAny(): boolean {
    return this.#providers.length > 0;
  }

  register(given: Pasting): End {
    this.#providers.push(given);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const at = this.#providers.indexOf(given);
      if (at >= 0) this.#providers.splice(at, 1);
    };
  }

  resolveInstead(pasted: Pasted): string | null {
    for (const provider of [...this.#providers]) {
      if (!provider.instead) continue;
      try {
        const next = provider.instead(pasted);
        if (typeof next === "string") return next;
      } catch (error) {
        this.#report(error);
      }
    }
    return null;
  }

  collectOffers(pasted: Pasted): PasteOffer[] {
    const collected: { readonly offer: PasteOffer; readonly index: number }[] = [];
    let index = 0;
    for (const provider of [...this.#providers]) {
      try {
        for (const offer of provider.offers(pasted)) {
          collected.push({ offer, index: index++ });
        }
      } catch (error) {
        this.#report(error);
      }
    }
    collected.sort((a, b) => (a.offer.order ?? 0) - (b.offer.order ?? 0) || a.index - b.index);
    return collected.map(item => item.offer);
  }
}

export function isAloneOnLine(lineText: string, col: number): boolean {
  const before = lineText.slice(0, col);
  const after = lineText.slice(col);
  if (after.trim().length > 0) return false;
  const prefix = LINE_PREFIX.exec(before)?.[1] ?? "";
  return prefix.length === before.length;
}

function stripTags(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:html|head|body|span|div|p|pre|code)\b[^>]*>/gi, "")
    .trim();
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function isPlainClipboardHtml(html: string, plain: string): boolean {
  const trimmedHtml = html.trim();
  if (!trimmedHtml) return true;
  if (RICH_HTML_TAG.test(trimmedHtml)) return false;
  const inner = stripTags(trimmedHtml);
  const plainTrim = plain.trim();
  const anchor = ANCHOR_TAG.exec(inner);
  if (anchor) {
    const href = decodeBasicEntities((anchor[1] ?? anchor[2] ?? "").trim());
    const text = decodeBasicEntities(stripTags(anchor[3] ?? ""));
    return Boolean(plainTrim) && text === plainTrim && href === plainTrim;
  }
  if (/<[a-z]/i.test(inner)) return false;
  return decodeBasicEntities(inner) === plainTrim;
}

function hasUnclosedInline(before: string): boolean {
  if (UNCLOSED_LINK.test(before) || UNCLOSED_WIKI.test(before) || UNCLOSED_AUTO.test(before)) return true;
  if (before.includes("%%") || before.includes("<!--")) return true;
  if (/(?:^|[^\\])`/.test(before)) return true;
  if (before.includes("$$")) return true;
  const withoutCurrency = before.replace(CURRENCY_DOLLAR, "");
  if (/(?:^|[^\\])\$(?!\s)/.test(withoutCurrency) || /(?:^|[^\\])\$$/.test(withoutCurrency)) return true;
  return false;
}

export function isPasteBlocked(doc: string, pos: number): boolean {
  const clamped = Math.max(0, Math.min(pos, doc.length));
  const lineStart = doc.lastIndexOf("\n", clamped - 1) + 1;
  const nextNl = doc.indexOf("\n", clamped);
  const lineEnd = nextNl < 0 ? doc.length : nextNl;
  let lineIndex = 0;
  for (let i = 0; i < lineStart; i++) {
    if (doc.charCodeAt(i) === 10) lineIndex++;
  }

  const tree = parse(doc);
  if (tree.properties && clamped >= tree.properties.from && clamped <= tree.properties.to) return true;
  if (protectedLines(tree, lineIndex + 1)[lineIndex]) return true;

  const masked = doc.slice(lineStart, clamped).split("");
  for (const block of tree.blocks(lineStart, lineEnd)) {
    for (const part of tree.inline(block)) {
      if (part.kind === "address") {
        if (clamped >= part.from && clamped <= part.to) return true;
      } else if (INLINE_BLOCKED.has(part.kind)) {
        if (clamped > part.from && clamped < part.to) return true;
      }
      if (part.to <= clamped && part.from >= lineStart) {
        const s = Math.max(0, part.from - lineStart);
        const e = Math.min(masked.length, part.to - lineStart);
        for (let i = s; i < e; i++) masked[i] = " ";
      }
    }
  }
  return hasUnclosedInline(masked.join(""));
}

function bomOffset(state: EditorState): number {
  return state.doc.sliceString(0, 1) === "\uFEFF" ? 1 : 0;
}

export function runPasteIntoState(options: {
  readonly state: EditorState;
  readonly raw: string;
  readonly html: string;
  readonly path: string | null;
  readonly registry: PastingRegistry;
  readonly dispatch: (spec: TransactionSpec) => void;
  readonly openStrip: (session: PasteStripSession) => End;
  readonly getState?: () => EditorState;
}): "handled" | "observe" | "ignored" {
  const { state, raw, html, path, registry, dispatch, openStrip } = options;
  if (state.readOnly || !registry.hasAny || !raw) return "ignored";
  if (state.selection.ranges.length !== 1 || !state.selection.main.empty) return "ignored";
  if (!isPlainClipboardHtml(html, raw)) return "ignored";

  const pos = state.selection.main.head;
  const docText = state.doc.toString();
  if (isPasteBlocked(docText, pos)) return "ignored";

  const line = state.doc.lineAt(pos);
  const pasted: Pasted = {
    text: raw,
    path,
    isAlone: isAloneOnLine(line.text, pos - line.from),
  };

  const instead = registry.resolveInstead(pasted);
  const offers = registry.collectOffers(pasted);

  if (instead !== null) {
    let from = pos;
    let to = pos + instead.length;
    let currentState = state;
    const readState = () => options.getState?.() ?? currentState;
    const wrappedDispatch = (spec: TransactionSpec) => {
      dispatch(spec);
      if (!options.getState) currentState = currentState.update(spec).state;
    };
    wrappedDispatch({
      changes: { from: pos, to: pos, insert: instead },
      selection: EditorSelection.cursor(to),
      userEvent: "input.paste",
      scrollIntoView: true,
      annotations: [isolateHistory.of("full"), byPasteInstead.of(true)],
    });
    if (offers.length) {
      let closeFn: End = () => {};
      const session: PasteStripSession = {
        offers,
        at: () => {
          const st = readState();
          const bom = bomOffset(st);
          return {
            ...pasted,
            from: Math.max(0, from - bom),
            to: Math.max(0, to - bom),
            replace(nextText) {
              const cur = readState();
              if (cur.readOnly) return;
              const existing = cur.sliceDoc(from, to);
              if (existing === nextText) return;
              const nextTo = from + nextText.length;
              wrappedDispatch({
                changes: { from, to, insert: nextText },
                selection: EditorSelection.cursor(nextTo),
                userEvent: "input.paste",
                scrollIntoView: true,
                annotations: [isolateHistory.of("full"), byPasteReplace.of(true)],
              });
              to = nextTo;
            },
          };
        },
        dismiss: () => closeFn(),
      };
      closeFn = openStrip(session);
    }
    return "handled";
  }

  return offers.length ? "observe" : "ignored";
}

function measurePastePlace(view: EditorView, from: number, to: number): PasteStripAnchor {
  const startCoords = view.coordsAtPos(from);
  const endCoords = view.coordsAtPos(to);
  let left = startCoords?.left ?? endCoords?.left;
  let bottom = Math.max(startCoords?.bottom ?? -Infinity, endCoords?.bottom ?? -Infinity);
  if (!Number.isFinite(bottom) || left === undefined) {
    const rect = view.dom.getBoundingClientRect();
    left = rect.left;
    bottom = rect.bottom;
  } else {
    try {
      const domPos = view.domAtPos(from);
      const node = domPos.node as { closest?(sel: string): Element | null; parentElement?: Element | null };
      const lineEl = node.closest ? node.closest(".cm-line") : node.parentElement?.closest(".cm-line");
      const nextEl = lineEl?.nextElementSibling as { classList?: DOMTokenList; getBoundingClientRect?(): DOMRect } | null;
      if (nextEl?.classList?.contains("orbit-stand-in") && nextEl.getBoundingClientRect) {
        const cardRect = nextEl.getBoundingClientRect();
        if (cardRect.height > 0) bottom = Math.max(bottom, cardRect.bottom);
      }
    } catch {}
  }
  return { anchor: view.contentDOM, spot: { x: left, y: bottom } };
}

export function createPastingExtension(env: PastingEditorHost): Extension {
  const handledEvents = new WeakSet<Event>();
  const controllers = new WeakMap<EditorView, { handlePaste(event: ClipboardEvent): boolean }>();

  const plugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      #active: ActiveStrip | null = null;
      #pending: PendingPaste | null = null;
      #pendingOpen: { from: number; to: number } | null = null;
      #openingInstead = false;
      #destroyed = false;

      constructor(view: EditorView) {
        this.#view = view;
        controllers.set(view, { handlePaste: event => this.#onPaste(event) });
      }

      #clearPending() {
        if (!this.#pending) return;
        this.#pending.cancel?.();
        this.#pending = null;
      }

      #closeActive() {
        this.#pendingOpen = null;
        if (!this.#active) return;
        const cur = this.#active;
        this.#active = null;
        if (!cur.closed) {
          cur.closed = true;
          cur.close();
        }
      }

      #openWithPlace(
        pasted: Pasted,
        offers: readonly PasteOffer[],
        from: number,
        to: number,
        place: PasteStripAnchor,
      ) {
        this.#closeActive();
        if (this.#destroyed || !offers.length) return;
        const entry: ActiveStrip = {
          pasted,
          offers,
          from,
          to,
          close: () => {},
          closed: false,
        };
        this.#active = entry;
        const session: PasteStripSession = {
          offers,
          at: () => {
            const bom = bomOffset(this.#view.state);
            return {
              ...entry.pasted,
              from: Math.max(0, entry.from - bom),
              to: Math.max(0, entry.to - bom),
              replace: nextText => {
                if (this.#destroyed || this.#view.state.readOnly) return;
                const docLen = this.#view.state.doc.length;
                const safeFrom = Math.max(0, Math.min(entry.from, docLen));
                const safeTo = Math.max(safeFrom, Math.min(entry.to, docLen));
                if (this.#view.state.sliceDoc(safeFrom, safeTo) === nextText) return;
                const nextTo = safeFrom + nextText.length;
                this.#view.dispatch({
                  changes: { from: safeFrom, to: safeTo, insert: nextText },
                  selection: EditorSelection.cursor(nextTo),
                  userEvent: "input.paste",
                  scrollIntoView: true,
                  annotations: [isolateHistory.of("full"), byPasteReplace.of(true)],
                });
                entry.from = safeFrom;
                entry.to = nextTo;
              },
            };
          },
          dismiss: () => this.#closeActive(),
        };
        entry.close = env.openStrip(this.#view, place, session, () => {
          entry.closed = true;
          if (this.#active === entry) this.#active = null;
        });
      }

      #openFor(pasted: Pasted, offers: readonly PasteOffer[], from: number, to: number) {
        if (this.#destroyed || !offers.length) return;
        this.#openWithPlace(pasted, offers, from, to, measurePastePlace(this.#view, from, to));
      }

      #scheduleOpenFor(pasted: Pasted, offers: readonly PasteOffer[], from: number, to: number) {
        this.#closeActive();
        if (this.#destroyed || !offers.length) return;
        if (typeof this.#view.requestMeasure !== "function") {
          this.#openFor(pasted, offers, from, to);
          return;
        }
        const token = { from, to };
        this.#pendingOpen = token;
        this.#view.requestMeasure({
          read: () => (this.#destroyed || this.#pendingOpen !== token ? null : measurePastePlace(this.#view, token.from, token.to)),
          write: place => {
            if (!place || this.#destroyed || this.#pendingOpen !== token) return;
            this.#pendingOpen = null;
            this.#openWithPlace(pasted, offers, token.from, token.to, place);
          },
        });
      }

      #onPaste(event: ClipboardEvent): boolean {
        if (this.#destroyed || event.defaultPrevented || handledEvents.has(event)) return false;
        if (this.#view.state.readOnly || !env.registry.hasAny) return false;
        const data = event.clipboardData;
        if (!data || data.files?.length) return false;
        const raw = data.getData("text/plain");
        if (!raw) return false;
        const html = data.getData("text/html") ?? "";
        const { state } = this.#view;
        if (state.selection.ranges.length !== 1 || !state.selection.main.empty) return false;
        if (!isPlainClipboardHtml(html, raw)) return false;

        const pos = state.selection.main.head;
        if (isPasteBlocked(state.doc.toString(), pos)) return false;

        const line = state.doc.lineAt(pos);
        const pasted: Pasted = {
          text: raw,
          path: env.pathOf(state),
          isAlone: isAloneOnLine(line.text, pos - line.from),
        };
        const instead = env.registry.resolveInstead(pasted);
        const offers = env.registry.collectOffers(pasted);

        if (instead !== null) {
          handledEvents.add(event);
          event.preventDefault();
          this.#clearPending();
          this.#closeActive();
          this.#openingInstead = true;
          try {
            this.#view.dispatch({
              changes: { from: pos, to: pos, insert: instead },
              selection: EditorSelection.cursor(pos + instead.length),
              userEvent: "input.paste",
              scrollIntoView: true,
              annotations: [isolateHistory.of("full"), byPasteInstead.of(true)],
            });
          } finally {
            this.#openingInstead = false;
          }
          if (offers.length) {
            this.#openFor(pasted, offers, pos, pos + instead.length);
          }
          return true;
        }

        if (offers.length) {
          handledEvents.add(event);
          this.#clearPending();
          this.#closeActive();
          const pending: PendingPaste = {
            pasted,
            offers,
            pos,
            cancel: null,
          };
          pending.cancel = env.host.clock.after(50, () => {
            if (this.#pending === pending) this.#pending = null;
          });
          this.#pending = pending;
        }
        return false;
      }

      update(update: ViewUpdate) {
        if (this.#destroyed) return;

        if (this.#pending && update.docChanged) {
          const pending = this.#pending;
          this.#clearPending();
          let insFrom = -1;
          let insTo = -1;
          let count = 0;
          update.changes.iterChanges((fromA, toA, fromB, toB) => {
            count++;
            if (count === 1 && fromA === toA && toB > fromB) {
              insFrom = fromB;
              insTo = toB;
            }
          });
          if (count === 1 && insFrom >= 0 && insTo > insFrom) {
            this.#scheduleOpenFor(pending.pasted, pending.offers, insFrom, insTo);
          }
          return;
        }

        if (this.#pendingOpen && !this.#openingInstead) {
          const pendingOpen = this.#pendingOpen;
          if (update.docChanged) {
            const isInstead = update.transactions.every(tr => tr.annotation(byPasteInstead));
            if (!isInstead) {
              const isReplace = update.transactions.some(tr => tr.annotation(byPasteReplace));
              const isUser = update.transactions.some(tr => USER_DISMISS_EVENTS.some(ev => tr.isUserEvent(ev)));
              if (isReplace || isUser) {
                this.#pendingOpen = null;
                return;
              }
              const nextFrom = update.changes.mapPos(pendingOpen.from, 1);
              const nextTo = update.changes.mapPos(pendingOpen.to, -1);
              if (nextTo <= nextFrom) {
                this.#pendingOpen = null;
                return;
              }
              pendingOpen.from = nextFrom;
              pendingOpen.to = nextTo;
            }
          }
          if (update.selectionSet) {
            const { selection, doc } = update.state;
            if (selection.ranges.length !== 1 || !selection.main.empty) {
              this.#pendingOpen = null;
              return;
            }
            const pastedLine = doc.lineAt(Math.min(pendingOpen.from, doc.length)).number;
            const cursorLine = doc.lineAt(selection.main.head).number;
            if (cursorLine !== pastedLine) {
              this.#pendingOpen = null;
              return;
            }
          }
        }

        if (!this.#active || this.#openingInstead) return;
        const active = this.#active;

        if (update.docChanged) {
          const isInstead = update.transactions.every(tr => tr.annotation(byPasteInstead));
          if (isInstead) return;
          const isReplace = update.transactions.some(tr => tr.annotation(byPasteReplace));
          const isUser = update.transactions.some(tr => USER_DISMISS_EVENTS.some(ev => tr.isUserEvent(ev)));
          if (isReplace || isUser) {
            this.#closeActive();
            return;
          }
          const nextFrom = update.changes.mapPos(active.from, 1);
          const nextTo = update.changes.mapPos(active.to, -1);
          if (nextTo <= nextFrom) {
            this.#closeActive();
            return;
          }
          active.from = nextFrom;
          active.to = nextTo;
        }

        if (update.selectionSet) {
          const { selection, doc } = update.state;
          if (selection.ranges.length !== 1 || !selection.main.empty) {
            this.#closeActive();
            return;
          }
          const pastedLine = doc.lineAt(Math.min(active.from, doc.length)).number;
          const cursorLine = doc.lineAt(selection.main.head).number;
          if (cursorLine !== pastedLine) {
            this.#closeActive();
          }
        }
      }

      destroy() {
        this.#destroyed = true;
        this.#clearPending();
        this.#closeActive();
        controllers.delete(this.#view);
      }
    },
  );

  const handlers = Prec.high(
    EditorView.domEventHandlers({
      paste(event, view) {
        return controllers.get(view)?.handlePaste(event) ?? false;
      },
    }),
  );

  return [plugin, handlers];
}
