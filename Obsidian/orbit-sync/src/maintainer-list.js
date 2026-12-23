"use strict";

const together = lists => [...new Set(lists.flat())];
const without = (list, others) => list.filter(name => !others.includes(name));
const samePeople = (a, b) => a.length === b.length && !without(a, b).length;
const sameText = (a, b) => a === b || Boolean(a && b && samePeople(a, b));

function allOf(sets) {
  const largest = sets.reduce((a, b) => (b.size > a.size ? b : a), new Set());
  return sets.every(set => [...set].every(change => largest.has(change))) ? largest : new Set(sets.flatMap(set => [...set]));
}

function listAfter(changes) {
  const all = [...changes], isBack = (name, removal) => all.some(({ added, known }) => added.includes(name) && known.has(removal));
  return together(all.map(({ added }) => added)).filter(name => all.every(change => !change.removed.includes(name) || isBack(name, change)));
}

function changedBy(names, found, list) {
  if (found.includes(null)) return list;
  const sides = found.some(Boolean) ? found.filter(Boolean) : [list];
  const everywhere = sides.reduce((some, side) => some.filter(name => side.includes(name)));
  return together([without(list, without(everywhere, names)), without(names, together(sides))]);
}

function replay({ order, parents }, first, writeAt) {
  const texts = new Map(), compared = new Map(), known = new Map(), lists = new Map(), entitled = new Map(), listOf = new Map(), changes = [];
  const adopt = (from, list) => {
    for (const left = [...from]; left.length;) {
      const sha = left.pop();
      if (!entitled.has(sha)) { entitled.set(sha, list); left.push(...parents.get(sha) || []); }
    }
  };
  for (const sha of order) {
    const from = parents.get(sha) || [], write = writeAt(sha), text = write ? write.names : texts.get(from[0]);
    const sides = from.map(p => lists.get(p)).filter(Boolean), twin = from.find(p => sameText(texts.get(p), text));
    texts.set(sha, text);
    compared.set(sha, twin ? compared.get(twin) : text);
    if (!sides.length && sha !== first) continue;
    const seen = allOf(from.map(p => known.get(p)).filter(Boolean));
    if (!listOf.has(seen)) listOf.set(seen, listAfter(seen));
    const given = listOf.get(seen), before = given.length ? given : sides.length ? together(sides) : text;
    let list = before;
    if (sha !== first && write && before.includes(write.author)) {
      const wanted = write.isSigned && text ? changedBy(text, write.isMerge ? from.map(p => texts.get(p)) : [compared.get(from[0])], before) : [];
      if (wanted.length) list = wanted;
      if (!write.isMerge) compared.set(sha, wanted.length ? text : compared.get(from[0]));
    }
    const change = { added: without(list, given), removed: without(before, list), known: seen }, isChange = change.added.length + change.removed.length > 0;
    known.set(sha, isChange ? new Set([...seen, change]) : seen);
    listOf.set(known.get(sha), list);
    lists.set(sha, list);
    entitled.set(sha, before);
    adopt(from, before);
    if (isChange || !from.some(p => known.get(p) === seen)) changes.push({ sha, maintainers: list, before: sides });
  }
  return { lists, entitled, changes };
}

module.exports = { replay, samePeople };
