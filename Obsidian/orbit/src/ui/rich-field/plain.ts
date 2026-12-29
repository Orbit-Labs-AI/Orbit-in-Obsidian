import type { App, EventRef, TAbstractFile, TFile } from "obsidian";
import { Component, htmlToMarkdown, MarkdownRenderer } from "./internals.ts";
import { fieldLife } from "./ports.ts";
import {
  autocompletion,
  completionKeymap,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { Compartment, EditorSelection, EditorState, Prec, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { attachFieldScope } from "./commands.ts";
import {
  byOrbit,
  flattenOneLine,
  isComposingKey,
  isInsideCodeFence,
  oneLine,
  unlocked,
  type Core,
  type CoreOptions,
} from "./core.ts";
import { picked, picksOf, repicked } from "./picks.ts";
import { choose, collectTriggerFound, openedAll, readTriggerPrefix } from "./triggers.ts";
import type { Asking, Trigger } from "./types.ts";

const INLINE: readonly [RegExp, string][] = [
  [/^\\./, "escape"],
  [/^`+[^`]*`+/, "monospace"],
  [/^\$\$?[^$]+\$\$?/, "number"],
  [/^!?\[\[[^\]]*\]\]/, "link"],
  [/^!?\[[^\]]*\]\([^)]*\)/, "link"],
  [/^https?:\/\/\S+/, "link"],
  [/^\*\*(?=\S)[^*]+\*\*/, "strong"],
  [/^(\*(?=\S)[^*]+\*|_(?=\S)[^_]+_)/, "emphasis"],
  [/^~~[^~]+~~/, "strikethrough"],
  [/^==[^=]+==/, "inserted"],
  [/^[#@][\p{L}\p{N}_/-]+/u, "labelName"],
];

export function markdownParser(inlineOnly: boolean): StreamParser<{ fence: string }> {
  return {
    startState: () => ({ fence: "" }),
    token(stream, state) {
      if (!inlineOnly && stream.sol()) {
        const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(stream.string)?.[1];
        if (fence && (!state.fence || fence.startsWith(state.fence))) {
          state.fence = state.fence ? "" : fence;
          stream.skipToEnd();
          return "monospace";
        }
        if (state.fence) {
          stream.skipToEnd();
          return "monospace";
        }
        const heading = /^#{1,6}(?=\s)/.exec(stream.string)?.[0].length;
        if (heading) {
          stream.skipToEnd();
          return heading < 3 ? `heading${heading}` : "heading3";
        }
        if (stream.match(/^\s*(>\s?)+/)) return "quote";
        if (stream.match(/^\s*([-*+]|\d+[.)])\s(\[.\]\s)?/)) return "list";
      }
      for (const [pattern, style] of INLINE) {
        if (stream.match(pattern)) return style;
      }
      stream.next();
      stream.eatWhile(/[^\\`$![*_~=#@h]/);
      return null;
    },
  };
}

const look = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.heading1, fontSize: "var(--h1-size)", fontWeight: "700" },
    { tag: tags.heading2, fontSize: "var(--h2-size)", fontWeight: "680" },
    { tag: tags.heading3, fontSize: "var(--h3-size)", fontWeight: "660" },
    { tag: tags.strong, fontWeight: "600" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    { tag: tags.inserted, backgroundColor: "var(--text-highlight-bg)" },
    { tag: tags.monospace, fontFamily: "var(--font-monospace)", color: "var(--code-normal)" },
    { tag: tags.number, fontFamily: "var(--font-monospace)" },
    { tag: tags.link, color: "var(--link-color)" },
    { tag: tags.labelName, color: "var(--tag-color)" },
    { tag: [tags.quote, tags.list, tags.escape], color: "var(--text-faint)" },
  ]),
);

export { isInsideCodeFence };

const LIST = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[.\]\s+)?/;
const TABLE_ROW = /^\s*\|/;

export function plainContinuesEnter(state: EditorState): boolean {
  const { main } = state.selection;
  const line = state.doc.lineAt(main.from);
  if (line.number !== state.doc.lineAt(main.to).number) return true;
  if (LIST.test(line.text) || TABLE_ROW.test(line.text)) return true;
  return isInsideCodeFence(state.doc, line.number);
}

const nextItem = (view: EditorView): boolean => {
  const { state } = view;
  const { head, empty } = state.selection.main;
  const line = state.doc.lineAt(head);
  const list = LIST.exec(line.text);
  if (!list || !empty || head - line.from < list[0].length) return false;
  if (line.text.trim() === list[0].trim()) {
    view.dispatch({ changes: { from: line.from, to: line.to }, userEvent: "delete" });
  } else {
    const marker = list[3] ? `${Number(list[3]) + 1}${list[4] ?? "."}` : (list[2] ?? "-");
    view.dispatch({
      ...state.replaceSelection(`\n${list[1] ?? ""}${marker}${list[5] ?? " "}${list[6] ? "[ ] " : ""}`),
      userEvent: "input",
      scrollIntoView: true,
    });
  }
  return true;
};

const around =
  (mark: string, end = mark) =>
  (view: EditorView): boolean => {
    view.dispatch(
      view.state.changeByRange(range => ({
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: end },
        ],
        range: EditorSelection.range(range.from + mark.length, range.to + mark.length),
      })),
      { userEvent: "input" },
    );
    return true;
  };

const inList =
  (run: typeof indentMore) =>
  (view: EditorView): boolean => {
    const { state } = view;
    const { main } = state.selection;
    const first = state.doc.lineAt(main.from);
    if (first.number !== state.doc.lineAt(main.to).number) return run(view);
    return LIST.test(first.text) || isInsideCodeFence(state.doc, first.number) ? run(view) : false;
  };

const NEEDS_DRAWING = /!\[|\$|^\s*\||^> ?\[!|^\s*```/m;
const MAX_LINK_CANDIDATES = 50;

interface IndexedNote {
  readonly file: TFile;
  readonly label: string;
  readonly detail: string;
  lower?: string;
  lowerPath?: string;
}

function isMarkdownFile(file: TAbstractFile): file is TFile {
  return "extension" in file && (file as TFile).extension === "md";
}

function toIndexedNote(file: TFile): IndexedNote {
  return {
    file,
    label: file.basename,
    detail: file.parent?.path ?? "",
  };
}

export function plainCore(
  app: App,
  parent: HTMLElement,
  options: CoreOptions,
  triggers: Iterable<Trigger>,
): Core {
  const line = options.shape === "line";
  const drawn = new Component();
  const doc = parent.ownerDocument;
  const life = fieldLife(parent, options.clock);
  const stop = new AbortController();
  const { signal } = stop;

  let noteIndex: IndexedNote[] | null = null;
  let noteSource: readonly TFile[] | null = null;
  let watchingVault = false;

  const ensureNoteIndex = (): readonly IndexedNote[] => {
    if (watchingVault && noteIndex) return noteIndex;
    const files = app.vault.getMarkdownFiles();
    if (noteIndex && noteSource === files) return noteIndex;
    noteSource = files;
    noteIndex = new Array<IndexedNote>(files.length);
    for (let i = 0; i < files.length; i++) noteIndex[i] = toIndexedNote(files[i]!);
    if (!watchingVault && typeof app.vault.on === "function" && typeof app.vault.offref === "function") {
      watchingVault = true;
      const refs: EventRef[] = [
        app.vault.on("create", file => {
          if (noteIndex && isMarkdownFile(file)) noteIndex.push(toIndexedNote(file));
        }),
        app.vault.on("delete", file => {
          if (!noteIndex) return;
          const idx = noteIndex.findIndex(entry => entry.file === file || entry.file.path === file.path);
          if (idx >= 0) noteIndex.splice(idx, 1);
        }),
        app.vault.on("rename", (file, oldPath) => {
          if (!noteIndex) return;
          const idx = noteIndex.findIndex(entry => entry.file === file || entry.file.path === oldPath);
          if (idx >= 0) {
            if (isMarkdownFile(file)) noteIndex[idx] = toIndexedNote(file);
            else noteIndex.splice(idx, 1);
          } else if (isMarkdownFile(file)) {
            noteIndex.push(toIndexedNote(file));
          }
        }),
      ];
      life.own(() => {
        for (const ref of refs) app.vault.offref(ref);
      });
    }
    return noteIndex;
  };

  const links = (context: CompletionContext): CompletionResult | null => {
    const link = context.matchBefore(/\[\[[^\]#|]*$/);
    if (!link) return null;
    const list = ensureNoteIndex();
    const query = link.text.slice(2).toLowerCase();
    const picked: IndexedNote[] = [];
    if (!query) {
      const limit = Math.min(list.length, MAX_LINK_CANDIDATES);
      for (let i = 0; i < limit; i++) picked.push(list[i]!);
    } else {
      const contains: IndexedNote[] = [];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i]!;
        const lower = (entry.lower ??= entry.label.toLowerCase());
        if (lower.startsWith(query)) {
          picked.push(entry);
          if (picked.length >= MAX_LINK_CANDIDATES) break;
        } else if (picked.length + contains.length < MAX_LINK_CANDIDATES) {
          if (lower.includes(query)) {
            contains.push(entry);
          } else {
            const lowerPath = (entry.lowerPath ??= entry.file.path.toLowerCase());
            if (lowerPath.includes(query)) contains.push(entry);
          }
        }
      }
      for (let i = 0; i < contains.length && picked.length < MAX_LINK_CANDIDATES; i++) {
        picked.push(contains[i]!);
      }
    }
    return {
      from: link.from + 2,
      filter: false,
      options: picked.map(entry => ({
        label: entry.label,
        detail: entry.detail,
        apply(targetView, _completion, from, to) {
          const linkText = app.metadataCache.fileToLinktext(entry.file, options.note());
          const after = targetView.state.doc.sliceString(to, to + 2);
          const insert = after === "]]" ? linkText : `${linkText}]]`;
          targetView.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + linkText.length + 2 },
            userEvent: "input.complete",
          });
        },
      })),
    };
  };

  const contributed = async (context: CompletionContext): Promise<CompletionResult | null> => {
    if (signal.aborted) return null;
    const before = readTriggerPrefix(context.state.doc, context.pos);
    const candidates = openedAll(
      [...triggers].filter(({ id }) => id !== "editor.text"),
      before,
      options.shape,
    );
    const activePicks = picksOf(context.state);
    for (const found of candidates) {
      if (signal.aborted) return null;
      const start = context.pos - (found.query.length + found.trigger.opens.length);
      if (activePicks.some(pick => pick.from === start)) continue;
      const abort = new AbortController();
      const cancel = (): void => abort.abort();
      const stopAbort = life.on(signal, "abort", cancel, { once: true });
      context.addEventListener("abort", cancel);
      const asking: Asking = {
        query: found.query,
        note: options.note(),
        where: options.shape,
        sends: options.sends,
        inside: [],
        signal: abort.signal,
      };
      let items: readonly unknown[];
      try {
        items = await collectTriggerFound(found.trigger.find(asking), abort.signal);
      } finally {
        stopAbort();
      }
      if (abort.signal.aborted || signal.aborted) return null;
      if (!items.length) continue;
      return {
        from: start,
        filter: false,
        options: items.map(item => {
          const row = doc.createElement("div");
          found.trigger.show(item, row);
          return {
            label: row.textContent ?? "",
            apply: (targetView, _completion, from, to) =>
              choose(targetView, { trigger: found.trigger, item }, asking, from, to),
          };
        }),
      };
    }
    return null;
  };

  const keep = async (files: File[]): Promise<void> => {
    for (const file of files) {
      const path = await app.fileManager.getAvailablePathForAttachment(file.name, options.note());
      const made = await app.vault.createBinary(path, await file.arrayBuffer());
      view.dispatch(view.state.replaceSelection(`!${app.fileManager.generateMarkdownLink(made, options.note())}`), {
        userEvent: "input.paste",
      });
    }
  };

  const take = (data: DataTransfer | null): boolean => {
    if (data?.files.length) {
      void keep([...data.files]);
      return true;
    }
    const html = data?.getData("text/html");
    if (!html) return false;
    view.dispatch(view.state.replaceSelection(htmlToMarkdown(html)), { userEvent: "input.paste" });
    return true;
  };

  let cancelDraw: (() => void) | undefined;
  const draw = (): void => {
    cancelDraw?.();
    cancelDraw = life.after(300, () => {
      cancelDraw = undefined;
      void (async () => {
        const text = view.state.doc.toString();
        const next = doc.createElement("div");
        if (!line && NEEDS_DRAWING.test(text)) {
          await MarkdownRenderer.render(app, text, next, options.note(), drawn);
        }
        if (!life.ended) preview.replaceChildren(...next.childNodes);
      })();
    });
  };

  const initialDoc = line ? flattenOneLine(options.text) : options.text;
  const undoHistory = new Compartment();

  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: initialDoc,
      extensions: [
        undoHistory.of(history()),
        picked,
        unlocked,
        EditorView.lineWrapping,
        StreamLanguage.define(markdownParser(line)),
        look,
        placeholder(options.hint),
        EditorView.contentAttributes.of({
          spellcheck: "true",
          autocorrect: "on",
          autocapitalize: "on",
        }),
        autocompletion({ override: [links, contributed], icons: false }),
        line ? oneLine : [],
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (event, activeView) =>
              isComposingKey(event, activeView)
              && (event.key === "Escape" || event.key === "Enter" || event.key === "Tab"),
          }),
        ),
        Prec.highest(
          keymap.of([
            ...completionKeymap,
            { key: "Mod-Enter", run: activeView => !activeView.composing && options.onSubmit() },
            {
              key: "Enter",
              run: activeView => {
                if (activeView.composing) return false;
                if (line) {
                  options.onSubmit();
                  return true;
                }
                if (nextItem(activeView)) return true;
                if (options.enterSends && !plainContinuesEnter(activeView.state)) {
                  options.onSubmit();
                  return true;
                }
                return false;
              },
            },
            ...(line
              ? []
              : [
                  { key: "Tab", run: inList(indentMore), shift: inList(indentLess) },
                  {
                    key: "Ctrl-m",
                    mac: "Ctrl-Shift-m",
                    run: (activeView: EditorView) => {
                      activeView.setTabFocusMode();
                      return true;
                    },
                  },
                ]),
            { key: "Mod-b", run: around("**") },
            { key: "Mod-i", run: around("*") },
            { key: "Mod-k", run: around("[", "]()") },
          ]),
        ),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        Prec.lowest(keymap.of([{ key: "Escape", run: activeView => !activeView.composing && options.onEscape() }])),
        ...(options.pasting ? [options.pasting] : []),
        EditorView.domEventHandlers({
          paste: event => take(event.clipboardData),
          drop: event => take(event.dataTransfer),
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged || repicked(update.transactions)) {
            options.onChange(!update.transactions.some(tr => tr.isUserEvent("set")), update);
          }
          if (update.docChanged) draw();
        }),
      ],
    }),
  });

  const scope = attachFieldScope(app, parent, view, {
    shape: options.shape,
    allowCommands: false,
    restoreFocus: () => {
      if (signal.aborted || !parent.isConnected) return false;
      view.focus();
      return parent.isConnected && parent.contains(doc.activeElement);
    },
    signal,
  });

  const preview = parent.createDiv({ cls: "orbit-field-drawn markdown-rendered" });
  drawn.load();
  draw();

  return {
    kind: "plain",
    view,
    get text() {
      return view.state.doc.toString();
    },
    set text(value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: line ? flattenOneLine(value) : value },
        annotations: [Transaction.addToHistory.of(false), byOrbit.of("box")],
        effects: undoHistory.reconfigure([]),
        userEvent: "set",
      });
      view.dispatch({
        annotations: [Transaction.addToHistory.of(false), byOrbit.of("box")],
        effects: undoHistory.reconfigure(history()),
      });
    },
    focus: () => view.focus(),
    search: () => {},
    replay: event => scope.replay(event),
    close: () => {
      cancelDraw?.();
      stop.abort();
      life.end();
      scope.leave();
      drawn.unload();
      view.destroy();
    },
  };
}
