"use strict";
const CLOCKS_APART_MS = 600000;

const lastVisit = ({ store, device }) => (store ? { head: store.get("visit:head"), at: store.get("visit:at") } : { ...device?.bulletinVisit });

function noteVisit({ store, device, saveDevice }, { head, at }) {
  const saved = lastVisit({ store, device }).at;
  if (Number.isSafeInteger(saved) && saved > at && saved <= Date.now() + CLOCKS_APART_MS) return;
  if (!store) { saveDevice({ bulletinVisit: { head, at } }); return; }
  const visit = { "visit:head": head, "visit:at": at };
  store.setMany(visit, at);
  if (store.get("visit:at") !== at) store.setMany(visit);
}

module.exports = { lastVisit, noteVisit };
