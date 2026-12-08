"use strict";

const { t } = require("../runtime/i18n");

const SHARED_TAB = Object.freeze([
  Object.freeze({ type: "orbit-board", label: "Board", icon: "kanban-square" }),
  Object.freeze({ type: "orbit-notify-bulletin", label: "Team activity", icon: "megaphone" }),
]);

const typeOf = leaf => leaf?.view?.getViewType?.() || leaf?.getViewState?.()?.type || "";
const inMainArea = (app, leaf) => typeof leaf?.getRoot !== "function" || leaf.getRoot() === app.workspace.rootSplit;
const available = (app, type) => typeof app?.viewRegistry?.getViewCreatorByType !== "function" || Boolean(app.viewRegistry.getViewCreatorByType(type));

function sharedTabLeaf(app, prefer = "") {
  const types = SHARED_TAB.map(view => view.type).sort((a, b) => (b === prefer) - (a === prefer));
  for (const type of types) {
    const leaf = (app.workspace.getLeavesOfType?.(type) || []).find(item => inMainArea(app, item));
    if (leaf) return leaf;
  }
  return null;
}

async function openInSharedTab(app, type, { active = true } = {}) {
  const ws = app.workspace;
  const leaf = sharedTabLeaf(app, type) || ws.getLeaf("tab");
  if (typeOf(leaf) !== type) await leaf.setViewState({ type, active });
  if (active) {
    ws.setActiveLeaf?.(leaf, { focus: true });
    await ws.revealLeaf?.(leaf);
  }
  if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
  return leaf;
}

function sharedTabSwitch(parent, { app, current, onError = () => {} }) {
  const views = SHARED_TAB.filter(view => view.type === current || available(app, view.type));
  if (views.length < 2) return null;
  const control = require("../ui/ui-kit").segmented(parent, {
    iconsOnly: true, label: t("Board and team activity"), value: current,
    options: views.map(view => ({ id: view.type, label: t(view.label), icon: view.icon })),
    onChange: type => { if (type !== current) openInSharedTab(app, type).catch(onError); },
  });
  control.el.dataset.action = "shared-tab";
  return control;
}

module.exports = { SHARED_TAB, sharedTabLeaf, openInSharedTab, sharedTabSwitch };
