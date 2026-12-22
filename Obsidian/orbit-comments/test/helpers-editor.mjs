import { createEditor } from "../../orbit-testkit/obsidian/editor.mjs";
import { extensionRegistrations } from "../../orbit-testkit/obsidian/extensions.mjs";
import { commentsHost, installIdentity } from "./helpers-host.mjs";

function changeSet(changes) {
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

export function edit(text, changes) {
  const { cm } = createEditor({ text }), before = cm.state.doc;
  cm.dispatch({ changes: changes.map(({ fromA, toA, insert }) => ({ from: fromA, to: toA, insert })) });
  return { before, after: cm.state.doc, text: cm.state.doc.toString(), changes: changeSet(changes) };
}

function countingCodeMirror() {
  const counts = { sets: 0, maps: 0 }, overrides = extensionRegistrations();
  const empty = { map() { counts.maps++; return empty; } };
  overrides["@codemirror/view"].Decoration = {
    none: empty,
    set(list) { counts.sets++; const set = { list, map() { counts.maps++; return set; } }; return set; },
    mark(spec) { return { range: (from, to) => ({ from, to, spec }) }; },
    widget(spec) { return { range: pos => ({ from: pos, to: pos, spec }) }; },
  };
  return { counts, overrides };
}

export async function editorScene(t, { text, threads = [], facet } = {}) {
  const { counts, overrides } = countingCodeMirror();
  if (facet) overrides["@codemirror/state"].Facet = facet;
  const path = "note.md", host = commentsHost(t, { files: { [path]: text }, overrides });
  const { captureAnchor } = host.box.source("orbit-core/collab/comment-anchor.js");
  const { digest } = host.box.source("orbit-core/markdown/markdown.js");
  const hash = digest(text);
  const records = threads.map(({ id, from, to }) => ({ id, heads: ["h"], values: { documentId: id, owner: "alice", text: "x", anchor: captureAnchor(path, text, { from, to }) } }));
  const locations = new Map(threads.map(({ id, from, to }) => [id, { status: "attached", path, documentHash: hash, from, to, exact: true }]));
  const { api, service } = installIdentity(host, { documents: [{ path, documentHash: hash }] });
  api.list = kind => kind === "comment" ? records : [];
  Object.assign(service, {
    topicsOn: () => threads.map(thread => thread.id),
    location: id => locations.get(id) || { status: "detached" },
    canHint: () => false, noteMapped() {},
  });
  await host.start();
  const leaf = host.workspace.getLeaf(), file = host.vault.getFileByPath(path);
  await leaf.openFile(file);
  const plugin = await host.boot();
  plugin.settings.margin = false;
  plugin.sourceSnapshots.set(path, { file, hash, text });
  const [extension] = host.extensions, view = leaf.view.editor.cm;
  const attach = cm => {
    const instance = new extension.type(cm);
    host.cleanup.push(() => instance.destroy());
    return instance;
  };
  return { host, plugin, view, counts, attach, instance: attach(view) };
}

export function keystroke(instance, view, at, insert) {
  const startState = view.state, heightChanged = insert.includes("\n");
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input" });
  const changes = changeSet([{ fromA: at, toA: at, insert }]);
  instance.update({ docChanged: true, geometryChanged: true, heightChanged, changes, startState, state: view.state, transactions: [{ isUserEvent: event => event === "input", effects: [] }], selectionSet: true });
  return view.state.doc.toString();
}
