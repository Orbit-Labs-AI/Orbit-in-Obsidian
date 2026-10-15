// Generated from shared/recall.mjs; run npm run sync:shared. Do not edit.
// Prompt history keeps what the person typed; the model reads the English. These
// pairs map a stored row's English that a host puts back in the prompt box to its
// original (never text the person's own last edit left, never ambiguous English),
// and an unchanged original the person did not type there to its saved record.
// Pure: Claude uses a generated in-plugin copy.
export function createRecall(limit = 1000) {
  const byOriginal = new Map(), byEnglish = new Map();
  let typed;
  const keep = (map, key, value) => {
    map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
  };
  return {
    // `replay` false: the pair only maps a stored English back (another session's).
    remember(record, { replay = true } = {}) {
      if (typeof record?.original !== "string" || !record.original.trim()) return;
      if (replay) keep(byOriginal, record.original, record);
      for (const text of new Set([record.submitted, record.translated])) {
        if (typeof text !== "string" || !text.trim() || text === record.original) continue;
        const previous = byEnglish.get(text);
        keep(byEnglish, text, previous === undefined || previous?.original === record.original ? record : null);
      }
    },
    hasEnglish() { return byEnglish.size > 0; },
    edited(text) { typed = text; },
    originalOf(text) { return (text !== typed && byEnglish.get(text)) || undefined; },
    takeReplay(text) {
      const record = text !== typed ? byOriginal.get(text) : undefined;
      typed = undefined;
      return record;
    },
  };
}
