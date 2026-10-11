// Pure history-draft matching. The adapter uses only the public composer API;
// history files and model-facing prompts are never rewritten here.
export function createRecall() {
  const originals = new Map();
  let typed = '', revision = 0, selected;
  return {
    pending: undefined,
    busy: false,
    hasRecords() { return originals.size > 0; },
    remember(record) {
      if (typeof record?.original !== 'string') return;
      for (const text of [record.submitted, record.translated]) {
        if (typeof text !== 'string' || !text || text === record.original) continue;
        const previous = originals.get(text);
        originals.set(text, previous === undefined || previous?.original === record.original ? record : null);
      }
      while (originals.size > 1000) originals.delete(originals.keys().next().value);
    },
    edited(text) {
      typed = text;
      revision++;
      if (selected?.original !== text) selected = undefined;
    },
    recalled(ticket) { selected = ticket.record; },
    takeReplay(text) {
      const record = selected;
      selected = undefined;
      return record?.original === text ? record : undefined;
    },
    candidate(text) {
      const record = originals.get(text);
      return record && text !== typed ? { text, original: record.original, record, revision } : undefined;
    },
    current(ticket, text) { return revision === ticket.revision && text === ticket.text; },
  };
}
