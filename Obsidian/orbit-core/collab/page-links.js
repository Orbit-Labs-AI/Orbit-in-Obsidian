"use strict";

const pagesIn = links => (Array.isArray(links) ? links.filter(link => link?.kind === "page").map(link => link.target) : []);
const stepOf = ({ id, at }) => ({ since: Date.parse(at), event: id });

function whenWritten(record, field) {
  const step = (record?.history || []).findLast(({ patch }) => patch?.[field]);
  return step ? stepOf(step) : null;
}

function whenLinked(record, target) {
  let first = null;
  for (const step of record?.history || []) if (Array.isArray(step.patch?.links)) first = pagesIn(step.patch.links).includes(target) ? first || step : null;
  return first && stepOf(first);
}

function linkedPages(record, placeOf) {
  const targets = pagesIn(record?.values?.links);
  return new Map(targets.map(target => {
    const place = placeOf(target, whenLinked(record, target));
    return [target, place !== target && targets.includes(place) ? placeOf(target, null) : place];
  }));
}

module.exports = { linkedPages, whenLinked, whenWritten };
