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
  const handlers = new Map(), byOwner = new Map();
  const unregister = (route, entry) => {
    if (handlers.get(route) === entry) handlers.delete(route);
    const owned = byOwner.get(entry.owner);
    if (owned) { owned.delete(entry); if (!owned.size) byOwner.delete(entry.owner); }
  };
  return Object.freeze({
    routes: ROUTES,
    register(route, handler, owner = null) {
      const key = String(route || "").trim();
      if (!key) throw new TypeError("OrbitRouter.register requires a non-empty route.");
      if (typeof handler !== "function") throw new TypeError("OrbitRouter.register requires a handler function.");
      const token = owner || Symbol(key), entry = { route: key, handler, owner: token };
      handlers.set(key, entry);
      let owned = byOwner.get(token);
      if (!owned) byOwner.set(token, (owned = new Set()));
      owned.add(entry);
      return () => unregister(key, entry);
    },
    has: route => handlers.has(String(route || "").trim()),
    async open(route, payload = {}, options = {}) {
      const entry = handlers.get(String(route || "").trim());
      return entry ? (await entry.handler(payload, options)) !== false : false;
    },
    releaseOwner(owner) {
      const owned = byOwner.get(owner);
      if (owned) for (const entry of [...owned]) unregister(entry.route, entry);
    },
  });
}

function getRouter(app) {
  const shared = getShared(app);
  return (shared.router ||= createRouter());
}

module.exports = { ROUTES, createRouter, getRouter };
