"use strict";

const { getShared } = require("./shared");

const ROUTES = Object.freeze({
  BOARD_OPEN_TASK: "board.openTask",
  BOARD_OPEN_DECISION: "board.openDecision",
  BOARD_OPEN_CHOICE: "board.openChoice",
  BOARD_OPEN_SECTION: "board.openSection",
  CHANGES_OPEN: "changes.open",
  PROJECTS_OPEN_ITEM: "projects.openItem",
});

function createRouter() {
  const handlers = new Map();
  const byOwner = new Map();

  function unregister(route, entry) {
    if (handlers.get(route) === entry) handlers.delete(route);
    const owned = byOwner.get(entry.owner);
    if (owned) {
      owned.delete(entry);
      if (!owned.size) byOwner.delete(entry.owner);
    }
  }

  return Object.freeze({
    routes: ROUTES,
    register(route, handler, owner = null) {
      const key = String(route || "").trim();
      if (!key) throw new TypeError("OrbitRouter.register requires a non-empty route.");
      if (typeof handler !== "function") throw new TypeError("OrbitRouter.register requires a handler function.");
      const token = owner || Symbol(key);
      const entry = { route: key, handler, owner: token };
      handlers.set(key, entry);
      if (!byOwner.has(token)) byOwner.set(token, new Set());
      byOwner.get(token).add(entry);
      return () => unregister(key, entry);
    },
    has(route) {
      return handlers.has(String(route || "").trim());
    },
    async open(route, payload = {}, options = {}) {
      const entry = handlers.get(String(route || "").trim());
      if (!entry) return false;
      const result = await entry.handler(payload, options);
      return result !== false;
    },
    releaseOwner(owner) {
      const owned = byOwner.get(owner);
      if (!owned) return;
      for (const entry of [...owned]) unregister(entry.route, entry);
    },
  });
}

function getRouter(app) {
  const shared = getShared(app);
  if (!shared.router) shared.router = createRouter();
  return shared.router;
}

module.exports = { ROUTES, createRouter, getRouter };
