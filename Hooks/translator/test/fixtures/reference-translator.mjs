// A deterministic "perfect translator" for the hard-prompt corpus: it finds the
// case a masked text came from (or the source inside a repair request) and
// answers with that case's reference translation under the same placeholders.
import { splitLiterals } from "../../shared/literals.mjs";

const TOKEN = /__PT_[a-f0-9]{8}_\d+__/gu;

/** The masked source a repair request quotes, or the text itself. */
export function maskedSource(text) {
  const repair = /\n\nSource:\n([\s\S]*)\n\nDraft:\n/u.exec(text);
  return repair ? repair[1] : text;
}

export function referenceTranslator(cases, target) {
  const table = cases.map((item) => ({ item, literals: splitLiterals(item.source).filter((part) => part.literal).map((part) => part.text) }));
  return (text) => {
    const masked = maskedSource(text);
    for (const { item, literals } of table) {
      // A placeholder's random prefix never occurs in the source; token-like text
      // the user typed (an injection attempt) is ordinary prose.
      const tokens = (masked.match(TOKEN) || []).filter((token) => !item.source.includes(token));
      if (tokens.length !== literals.length) continue;
      let restored = masked;
      tokens.forEach((token, index) => { restored = restored.replace(token, () => literals[index]); });
      if (restored !== item.source) continue;
      let translated = item[target];
      literals.forEach((value, index) => { translated = translated.replace(value, () => tokens[index]); });
      return translated;
    }
    throw new Error(`Not a corpus source: ${masked.slice(0, 80)}`);
  };
}
