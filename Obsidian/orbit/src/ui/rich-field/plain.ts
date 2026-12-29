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
import { EditorView, keymap } from "@codemirror/view";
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
const MAX_PREFIX_SCAN = 200;
const MAX_CONTAINS_SCAN = 100;

interface IndexedNote {
  readonly file: TFile;
  readonly label: string;
  readonly detail: string;
  mtime: number;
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
    mtime: file.stat?.mtime ?? 0,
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
  let noteByPath = new Map<string, IndexedNote>();
  let noteSource: readonly TFile[] | null = null;
  let watchingVault = false;

  const ensureNoteIndex = (): readonly IndexedNote[] => {
    if (watchingVault && noteIndex) return noteIndex;
    const files = app.vault.getMarkdownFiles();
    if (noteIndex && noteSource === files) return noteIndex;
    noteSource = files;
    noteIndex = new Array<IndexedNote>(files.length);
    noteByPath = new Map<string, IndexedNote>();
    for (let i = 0; i < files.length; i++) {
      const entry = toIndexedNote(files[i]!);
      noteIndex[i] = entry;
      noteByPath.set(entry.file.path, entry);
    }
    if (!watchingVault && typeof app.vault.on === "function" && typeof app.vault.offref === "function") {
      watchingVault = true;
      const refs: EventRef[] = [
        app.vault.on("create", file => {
          if (noteIndex && isMarkdownFile(file)) {
            const entry = toIndexedNote(file);
            noteIndex.push(entry);
            noteByPath.set(entry.file.path, entry);
          }
        }),
        app.vault.on("delete", file => {
          if (!noteIndex) return;
          noteByPath.delete(file.path);
          const idx = noteIndex.findIndex(entry => entry.file === file || entry.file.path === file.path);
          if (idx >= 0) noteIndex.splice(idx, 1);
        }),
        app.vault.on("rename", (file, oldPath) => {
          if (!noteIndex) return;
          noteByPath.delete(oldPath);
          const idx = noteIndex.findIndex(entry => entry.file === file || entry.file.path === oldPath);
          if (idx >= 0) {
            if (isMarkdownFile(file)) {
              const entry = toIndexedNote(file);
              noteIndex[idx] = entry;
              noteByPath.set(entry.file.path, entry);
            } else {
              noteIndex.splice(idx, 1);
            }
          } else if (isMarkdownFile(file)) {
            const entry = toIndexedNote(file);
            noteIndex.push(entry);
            noteByPath.set(entry.file.path, entry);
          }
        }),
        app.vault.on("modify", file => {
          if (!isMarkdownFile(file)) return;
          const entry = noteByPath.get(file.path);
          if (entry) entry.mtime = file.stat?.mtime ?? entry.mtime;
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
    const currentNote = options.note();
    const lastOpen =
      typeof (app.workspace as unknown as { getLastOpenFiles?: () => readonly string[] }).getLastOpenFiles === "function"
        ? (app.workspace as unknown as { getLastOpenFiles: () => readonly string[] }).getLastOpenFiles()
        : [];
    const recentRank = new Map<string, number>();
    for (let i = 0; i < lastOpen.length; i++) {
      const path = lastOpen[i]!;
      if (!recentRank.has(path) && noteByPath.has(path)) recentRank.set(path, recentRank.size);
    }
    const compareNotes = (a: IndexedNote, b: IndexedNote): number => {
      const ra = recentRank.get(a.file.path) ?? Number.MAX_SAFE_INTEGER;
      const rb = recentRank.get(b.file.path) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      if (a.mtime !== b.mtime) return b.mtime - a.mtime;
      const ca = a.file.path === currentNote ? 1 : 0;
      const cb = b.file.path === currentNote ? 1 : 0;
      if (ca !== cb) return ca - cb;
      return a.label.length - b.label.length;
    };

    const picked: IndexedNote[] = [];
    if (!query) {
      const chosen = new Set<string>();
      for (const path of recentRank.keys()) {
        if (path === currentNote) continue;
        const entry = noteByPath.get(path);
        if (entry) {
          picked.push(entry);
          chosen.add(path);
          if (picked.length >= MAX_LINK_CANDIDATES) break;
        }
      }
      const need = MAX_LINK_CANDIDATES - picked.length;
      if (need > 0) {
        const top: IndexedNote[] = [];
        let tailMtime = -1;
        for (let i = 0; i < list.length; i++) {
          const entry = list[i]!;
          if (entry.file.path === currentNote || chosen.has(entry.file.path)) continue;
          if (top.length < need) {
            top.push(entry);
            if (top.length === need) {
              top.sort((a, b) => b.mtime - a.mtime);
              tailMtime = top[need - 1]!.mtime;
            }
          } else if (entry.mtime > tailMtime) {
            let at = need - 1;
            while (at > 0 && entry.mtime > top[at - 1]!.mtime) {
              top[at] = top[at - 1]!;
              at--;
            }
            top[at] = entry;
            tailMtime = top[need - 1]!.mtime;
          }
        }
        if (top.length < need) top.sort((a, b) => b.mtime - a.mtime);
        for (let i = 0; i < top.length; i++) picked.push(top[i]!);
      }
      if (picked.length < MAX_LINK_CANDIDATES && currentNote) {
        const selfEntry = noteByPath.get(currentNote);
        if (selfEntry && !chosen.has(currentNote)) picked.push(selfEntry);
      }
    } else {
      const exact: IndexedNote[] = [];
      const prefix: IndexedNote[] = [];
      const contains: IndexedNote[] = [];
      const pathContains: IndexedNote[] = [];
      for (let i = 0; i < list.length; i++) {
        const entry = list[i]!;
        const lower = (entry.lower ??= entry.label.toLowerCase());
        const isRecent = recentRank.has(entry.file.path);
        if (lower.length === query.length && lower === query) {
          exact.push(entry);
        } else if (lower.startsWith(query)) {
          if (prefix.length < MAX_PREFIX_SCAN || isRecent) prefix.push(entry);
        } else if (exact.length + prefix.length < MAX_LINK_CANDIDATES || isRecent) {
          if (lower.includes(query)) {
            if (contains.length < MAX_CONTAINS_SCAN || isRecent) contains.push(entry);
          } else if (contains.length < MAX_CONTAINS_SCAN || isRecent) {
            const lowerPath = (entry.lowerPath ??= entry.file.path.toLowerCase());
            if (lowerPath.includes(query) && (pathContains.length < MAX_CONTAINS_SCAN || isRecent)) {
              pathContains.push(entry);
            }
          }
        }
      }
      exact.sort(compareNotes);
      prefix.sort(compareNotes);
      contains.sort(compareNotes);
      pathContains.sort(compareNotes);
      for (const bucket of [exact, prefix, contains, pathContains]) {
        for (let i = 0; i < bucket.length && picked.length < MAX_LINK_CANDIDATES; i++) {
          picked.push(bucket[i]!);
        }
        if (picked.length >= MAX_LINK_CANDIDATES) break;
      }
    }
    return {
      from: link.from + 2,
      filter: false,
      options: picked.map(entry => ({
        label: entry.label,
        ...(entry.detail ? { detail: entry.detail } : {}),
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
        sends: options.sends, ...options.asksAgents && { asksAgents: true },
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
        options.hint,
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
    language: options.language,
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
