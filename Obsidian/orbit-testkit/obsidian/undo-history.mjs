function apply(units, changes, undoable) {
  const after = [], event = [];
  let next = 0, offset = 0;
  const passTo = (end, remove) => {
    while (offset < end) {
      const unit = units[next++];
      after.push(unit);
      if (!unit.shown) continue;
      offset++;
      if (!remove) continue;
      unit.shown = false;
      event.push({ unit, shown: false });
    }
  };
  const add = insert => {
    for (const text of insert.split("")) {
      const unit = { text, shown: true };
      after.push(unit);
      event.push({ unit, shown: true });
    }
  };
  for (const { from, to, insert } of changes) {
    passTo(from, false);
    if (!undoable) add(insert);
    passTo(to, true);
    if (undoable) add(insert);
  }
  return { units: after.concat(units.slice(next)), event };
}

function step(source, target, wanted) {
  while (source.length) {
    const event = source.pop().filter(({ unit, shown }) => unit.shown !== wanted(shown));
    for (const { unit, shown } of event) unit.shown = wanted(shown);
    if (!event.length) continue;
    target.push(event);
    return true;
  }
  return false;
}

export function createUndoHistory(start) {
  const log = [];

  function replay() {
    let units = start.split("").map(text => ({ text, shown: true })), moved = false;
    const done = [], undone = [];
    for (const { kind, changes, undoable } of log) {
      if (kind === "undo") moved = step(done, undone, shown => !shown);
      else if (kind === "redo") moved = step(undone, done, shown => shown);
      else {
        const applied = apply(units, changes, undoable);
        units = applied.units;
        if (!undoable) continue;
        done.push(applied.event);
        undone.length = 0;
      }
    }
    return { moved, text: units.filter(unit => unit.shown).map(unit => unit.text).join("") };
  }

  return {
    record(changes, undoable) { log.push({ kind: "change", changes, undoable }); },
    move(kind) {
      log.push({ kind });
      const { moved, text } = replay();
      if (moved) return text;
      log.pop();
      return null;
    },
  };
}
