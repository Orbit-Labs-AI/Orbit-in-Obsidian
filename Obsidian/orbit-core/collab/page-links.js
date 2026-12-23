"use strict";

const { causalOrder } = require("./core-constants");

const pagesIn = links => (Array.isArray(links) ? links.filter(link => link?.kind === "page").map(link => link.target) : []);
const nfc = path => path.normalize("NFC");
const stepOf = ({ id, at }) => ({ since: Date.parse(at), event: id });

function whenWritten(record, field) {
  const step = (record?.history || []).findLast(({ patch }) => patch?.[field]);
  return step ? stepOf(step) : null;
}

function whenTaskLinked(task) {
  const { createdAt, createdBy = "", updatedAt } = task?.values || {};
  return whenWritten(task, "note") || { since: Date.parse(createdAt) || 0, until: Date.parse(updatedAt) || Number.MAX_SAFE_INTEGER, writer: createdBy };
}

function linksAfter(held, step, moves) {
  const now = stepOf(step), targets = pagesIn(step.patch.links), named = new Map(targets.map(target => [nfc(target), target]));
  const placeThen = (target, written) => { try { const place = moves.resolve(target, { ...written, at: { ...now, names: targets } }) || ""; return named.get(nfc(place)) ?? place; } catch { return ""; } };
  const links = new Map(targets.map(target => [target, held.get(target) || now])), stood = new Map([...held].map(([target, written]) => [target, placeThen(target, written)]));
  const isNow = target => links.get(target) === now;
  const isRound = (target, place = stood.get(target), left = targets.length) => place === target || (left > 0 && links.has(place) && isRound(target, stood.get(place), left - 1));
  const isTaken = target => [...stood].some(([other, place]) => other !== target && place === target && (links.get(other) !== held.get(other) || !stood.get(target)));
  const isRenewed = target => !isNow(target) && (isRound(target) || isNow(stood.get(target)) || isTaken(target));
  for (let next; (next = targets.find(isRenewed));) links.set(next, now);
  return links;
}

function whenLinked(record, moves) {
  return causalOrder(record?.history || []).filter(({ patch }) => Array.isArray(patch?.links)).reduce((links, step) => linksAfter(links, step, moves), new Map());
}

function linkedPages(record, moves, placeOf) {
  const written = whenLinked(record, moves);
  return new Map(pagesIn(record?.values?.links).map(target => [target, placeOf(target, written.get(target) || null)]));
}

function storedLinks(shown, moved) {
  const isAlsoShown = (path, stored) => stored !== path && shown.includes(stored);
  return [...new Set(shown.flatMap(path => (Object.hasOwn(moved || {}, path) && !moved[path].some(stored => isAlsoShown(path, stored)) ? moved[path] : [path])))];
}

const chosenLinks = (shown, moved) => shown.filter(path => !Object.hasOwn(moved || {}, path) && Object.values(moved || {}).some(stored => stored.includes(path)));

module.exports = { storedLinks, chosenLinks, linkedPages, whenLinked, whenTaskLinked, whenWritten };
