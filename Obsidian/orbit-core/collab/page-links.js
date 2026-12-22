"use strict";

const pagesIn = links => (Array.isArray(links) ? links.filter(link => link?.kind === "page").map(link => link.target) : []);

function linkedSince(record, target) {
  let since = null;
  for (const { at, patch } of record?.history || []) if (Array.isArray(patch?.links)) since = pagesIn(patch.links).includes(target) ? since ?? Date.parse(at) : null;
  return since;
}

function linkedPages(record, placeOf) {
  const targets = pagesIn(record?.values?.links);
  return new Map(targets.map(target => {
    const place = placeOf(target, linkedSince(record, target));
    return [target, place !== target && targets.includes(place) ? placeOf(target, null) : place];
  }));
}

module.exports = { linkedPages, linkedSince };
