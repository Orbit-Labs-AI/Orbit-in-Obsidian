"use strict";

const documentOf = (split, win) => win?.document || split?.doc || split?.win?.document || split?.containerEl?.ownerDocument;

function inputDocuments(app) {
  const docs = new Set([document]);
  const add = item => { const doc = documentOf(item); if (doc) docs.add(doc); };
  for (const split of app.workspace?.floatingSplit?.children || []) add(split);
  app.workspace?.iterateAllLeaves?.(add);
  return docs;
}

function watchInput(plugin, events, onInput) {
  const docs = new Set(), ws = plugin.app.workspace;
  const listen = doc => {
    if (!doc?.addEventListener || docs.has(doc)) return;
    docs.add(doc);
    for (const name of events) doc.addEventListener(name, onInput, { capture: true, passive: true });
  };
  const forget = doc => {
    if (!docs.delete(doc)) return;
    for (const name of events) doc.removeEventListener(name, onInput, { capture: true });
  };
  for (const doc of inputDocuments(plugin.app)) listen(doc);
  plugin.registerEvent(ws.on("window-open", (split, win) => listen(documentOf(split, win))));
  plugin.registerEvent(ws.on("window-close", (split, win) => forget(documentOf(split, win))));
  plugin.unloading.signal.addEventListener("abort", () => { for (const doc of docs) forget(doc); }, { once: true });
  return docs;
}

module.exports = { inputDocuments, watchInput };
