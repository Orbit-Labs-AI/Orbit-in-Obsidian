export function textDoc(text) {
  const starts = [0];
  for (let index = 0; index < text.length; index++) if (text[index] === "\n") starts.push(index + 1);
  return {
    length: text.length,
    lines: starts.length,
    sliceString: (from, to = text.length) => text.slice(from, to),
    toString: () => text,
    lineAt(pos) {
      let number = 1;
      while (number < starts.length && starts[number] <= pos) number++;
      return { number, from: starts[number - 1] };
    },
    line(number) { return { number, from: starts[Math.max(0, Math.min(starts.length, number) - 1)] }; },
  };
}

export function changeSet(changes) {
  const sorted = [...changes].sort((first, second) => first.fromA - second.fromA);
  let shift = 0;
  const placed = sorted.map(change => {
    const fromB = change.fromA + shift, insert = change.insert || "";
    shift += insert.length - (change.toA - change.fromA);
    return { fromA: change.fromA, toA: change.toA, fromB, toB: fromB + insert.length, insert };
  });
  return {
    iterChanges(visit) { for (const change of placed) visit(change.fromA, change.toA, change.fromB, change.toB); },
    mapPos(pos, assoc = -1) {
      let delta = 0;
      for (const change of placed) {
        const removed = change.toA - change.fromA, inserted = change.toB - change.fromB;
        if (change.toA > pos || (change.toA === pos && assoc < 0 && !removed)) {
          if (pos < change.fromA) return pos + delta;
          return pos === change.fromA || assoc < 0 ? change.fromB : change.toB;
        }
        delta += inserted - removed;
      }
      return pos + delta;
    },
    touchesRange(from, to = from) {
      for (const change of placed) if (change.fromA <= to && change.toA >= from) return change.fromA < from && change.toA > to ? "cover" : true;
      return false;
    },
  };
}

export function apply(text, changes) {
  let result = text;
  for (const change of [...changes].sort((first, second) => second.fromA - first.fromA)) result = result.slice(0, change.fromA) + (change.insert || "") + result.slice(change.toA);
  return result;
}

export function countingCodeMirror() {
  const counts = { sets: 0, maps: 0, dispatches: 0 };
  const none = { none: true, map() { counts.maps++; return none; } };
  class WidgetType {}
  const Decoration = {
    none,
    set(list) { counts.sets++; const set = { list, map() { counts.maps++; return set; } }; return set; },
    mark(spec) { return { range: (from, to) => ({ from, to, spec }) }; },
    widget(spec) { return { range: pos => ({ from: pos, to: pos, spec }) }; },
  };
  const StateEffect = { define() { const token = {}; return { of: value => ({ value, is: type => type === token || type?.token === token }), token }; } };
  return {
    counts,
    modules: {
      "@codemirror/view": { ViewPlugin: { fromClass(Type, spec) { return { Type, spec }; } }, Decoration, WidgetType, EditorView: { scrollIntoView: () => ({}) } },
      "@codemirror/state": { StateEffect },
    },
  };
}

export function editorScene({ text, threads = [], dom, scrollDOM = null }) {
  const path = "note.md", file = { path };
  const records = threads.map(thread => ({ id: thread.id, heads: ["h"], values: { documentId: thread.id, owner: thread.owner || "alice", text: "x", anchor: { kind: "range", path } } }));
  const locations = new Map(threads.map(thread => [thread.id, { status: "attached", path, documentHash: "hash", from: thread.from, to: thread.to, exact: true }]));
  const api = {
    version: 1,
    journalRevision: () => 1,
    list: kind => (kind === "comment" ? records : []),
    comments: {
      version: 1,
      document: requested => (requested === path ? { path, documentHash: "hash" } : null),
      topicsOn: () => threads.map(thread => thread.id),
      location: id => locations.get(id) || { status: "detached" },
      healthy: () => true,
      canHint: () => false,
      noteMapped() {},
    },
  };
  const source = { file, contentEl: { contains: node => node === dom }, editor: { cm: null } };
  const toolbar = { hide() {}, show() {}, control: {}, snapshot: null };
  const plugin = {
    active: true,
    settings: { margin: false },
    app: { workspace: { getLeavesOfType: type => (type === "markdown" ? [{ view: source }] : []) } },
    sourceSnapshots: new Map([[path, { file, hash: "hash", text }]]),
    provider: () => api,
    toolbar: () => toolbar,
    toolbars: new Map(),
    run: action => action(),
  };
  return { plugin, api, source, path, file, toolbar, scrollDOM };
}
