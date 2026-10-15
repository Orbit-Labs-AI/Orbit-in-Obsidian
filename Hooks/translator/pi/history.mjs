import { CONTRACT, createHistory, historyPath, optionalHistory, readRecords } from "../shared/history.mjs";
import { createRecall } from "../shared/recall.mjs";

// Stored in Pi session files since the first release: keep it, so earlier
// records still render, import and serve as cache entries.
export const ENTRY_TYPE = "prompt-translation";

// Only reuse entries on the active branch, not abandoned session state. The
// shared cache is optional: `warn` hears a failure once, and the prompt goes on.
export function sessionHistory(ctx, stores, warn) {
  const path = ctx.sessionManager.getSessionFile() ? historyPath() : undefined;
  const id = path || ctx.sessionManager.getSessionId();
  let store = stores.get(id);
  if (!store) stores.set(id, store = optionalHistory(createHistory(path), warn));
  return {
    get(text) {
      const branch = ctx.sessionManager.getBranch?.() || [];
      const entry = branch.findLast((e) => e.type === "custom" && e.customType === ENTRY_TYPE &&
        e.data?.status === "translated" && e.data.original === text && e.data.translated &&
        (!e.data.contract || e.data.contract === CONTRACT));
      return entry ? entry.data : store.get(text);
    },
    put: store.put,
  };
}

// Pi's editor history keeps what the person typed, but Pi refills it from the
// stored user rows, which hold the English: at startup and resume, after /tree
// and on a session switch (renderSessionEntries with populateHistory). During a
// refill only, an exact, unambiguous translation is mapped back to the original;
// text the person submits, English included, stays as typed. Patched once per
// process on the classes Pi shares with extensions; another editor or module
// instance keeps Pi's behaviour.
const ORIGINALS = Symbol.for("orbit-labs.translator.originals");
export function originalsInHistory(Editor, InteractiveMode) {
  const state = globalThis[ORIGINALS] ??= { recall: createRecall(), refilling: 0 };
  const mode = InteractiveMode?.prototype, editor = Editor?.prototype;
  if (typeof mode?.renderSessionEntries === "function" && !Object.hasOwn(mode, ORIGINALS)) {
    const render = mode.renderSessionEntries;
    Object.defineProperty(mode, ORIGINALS, { value: true });
    mode.renderSessionEntries = function (entries, options) {
      const refill = options?.populateHistory === true;
      if (refill) globalThis[ORIGINALS].refilling++;
      try { return render.call(this, entries, options); } finally { if (refill) globalThis[ORIGINALS].refilling--; }
    };
  }
  if (typeof editor?.addToHistory === "function" && !Object.hasOwn(editor, ORIGINALS)) {
    const add = editor.addToHistory;
    Object.defineProperty(editor, ORIGINALS, { value: true });
    editor.addToHistory = function (text) {
      const { recall, refilling } = globalThis[ORIGINALS];
      return add.call(this, (refilling > 0 && recall.originalOf(text)?.original) || text);
    };
  }
  const remember = (entries) => {
    for (const e of entries ?? []) if (e?.type === "custom" && e.customType === ENTRY_TYPE && e.data?.status === "translated") state.recall.remember(e.data);
  };
  // A session about to be switched to is refilled before its session_start.
  return { remember, rememberFile: (path) => { try { if (path) remember(readRecords(path)); } catch { /* Pi's own history stays. */ } } };
}

// /tree to a translated prompt, and /fork from one, set the editor to its stored
// row, which holds the English (the language instruction too). Armed with that row
// before Pi moves, the first text set in the editor once Pi has moved is the
// original when it is exactly that English; any other text disarms it. Pi sets it
// after every handler of session_tree or session_start has run, so this wraps
// Editor.prototype.setText, once per process, as addToHistory is wrapped above.
const EDITOR = Symbol.for("orbit-labs.translator.editor");
export function originalsInEditor(Editor) {
  const state = globalThis[EDITOR] ??= {};
  const editor = Editor?.prototype;
  if (typeof editor?.setText === "function" && !Object.hasOwn(editor, EDITOR)) {
    const set = editor.setText;
    Object.defineProperty(editor, EDITOR, { value: true });
    editor.setText = function (text) {
      const { armed } = globalThis[EDITOR];
      if (armed?.moved) {
        globalThis[EDITOR].armed = undefined;
        if (typeof text === "string" && text.trim() === armed.english.trim()) text = armed.original;
      }
      return set.call(this, text);
    };
  }
  return {
    arm(ctx, entryId) {
      state.armed = undefined;
      try {
        const card = ctx.sessionManager.getEntries().findLast((e) => e.type === "custom" && e.customType === ENTRY_TYPE &&
          e.data?.status === "translated" && e.data.userMessageId === entryId);
        if (card) state.armed = { english: card.data.submitted ?? card.data.translated, original: card.data.original };
      } catch { /* Pi's text stays. */ }
    },
    // Pi has moved: the editor's next text decides.
    moved() { if (state.armed) state.armed.moved = true; },
  };
}
