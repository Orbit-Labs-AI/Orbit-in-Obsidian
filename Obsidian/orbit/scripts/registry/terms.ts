import type { Hit, Label, Mismatch, Side, TeamOnlyHit, Term } from "./types.ts";

const RANK = { plain: 0, name: 1, value: 2, not: 3, mixed: 4 } as const;
const LATIN = /[a-z0-9]/;

export const fold = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[\s\u2010-\u2015-]+/g, " ").trim();
export const sideOf = (name: string): Side => /[\u3400-\u9fff]/.test(name) ? "zh" : "en";

function ownFoldedNames(word: Term): Set<string> {
  const out = new Set<string>([fold(word.zh), fold(word.en)]);
  for (const form of word.forms ?? []) out.add(fold(form));
  for (const value of word.values ?? []) {
    out.add(fold(value.zh));
    out.add(fold(value.en));
  }
  return out;
}

function endOf(text: string, name: string, at: number): number {
  const end = at + name.length;
  if (!LATIN.test(name.charAt(name.length - 1))) return end;
  if (name.endsWith("y") && text.startsWith("ies", end - 1)) return end + 2;
  if (text.startsWith("es", end) && !LATIN.test(text.charAt(end + 2))) return end + 2;
  return text.charAt(end) === "s" ? end + 1 : end;
}

function lengthAt(text: string, name: string, at: number): number {
  if (LATIN.test(name.charAt(0)) && LATIN.test(text.charAt(at - 1))) return 0;
  const plain = name.endsWith("y") && text.startsWith(name.slice(0, -1) + "ies", at);
  if (!plain && !text.startsWith(name, at)) return 0;
  const end = endOf(text, name, at);
  return LATIN.test(name.charAt(name.length - 1)) && LATIN.test(text.charAt(end)) ? 0 : end - at;
}

export function finder(words: readonly Term[], options?: { readonly includePlain?: boolean }): (text: string) => Hit[] {
  const hits: Hit[] = [];
  const add = (id: string, kind: Hit["kind"], as: string) => hits.push({ id, kind, name: fold(as), as });
  for (const word of words) {
    for (const name of [word.zh, word.en, ...(word.forms ?? [])]) add(word.id, "name", name);
    for (const value of word.values ?? []) for (const name of [value.zh, value.en]) add(word.id, "value", name);
    for (const name of word.not) add(word.id, "not", name);
    for (const mixed of word.mixed ?? []) add(word.id, "mixed", mixed.name);
    if (options?.includePlain && word.plain?.length) {
      const own = ownFoldedNames(word);
      for (const phrase of word.plain) {
        if (!own.has(fold(phrase))) add(word.id, "plain", phrase);
      }
    }
  }
  hits.sort((a, b) => b.name.length - a.name.length || RANK[a.kind] - RANK[b.kind]);
  const byStart = new Map<string, Hit[]>();
  for (const hit of hits) {
    const ch = hit.name.charAt(0);
    const list = byStart.get(ch);
    if (list) list.push(hit);
    else byStart.set(ch, [hit]);
  }
  return text => {
    const folded = fold(text.replace(/\{[^}]*\}/g, " \u0001 "));
    const found: Hit[] = [];
    const bestAt = (pos: number): [Hit, number] | null => {
      for (const candidate of byStart.get(folded.charAt(pos)) ?? []) {
        const length = lengthAt(folded, candidate.name, pos);
        if (length > 0) return [candidate, length];
      }
      return null;
    };
    for (let at = 0; at < folded.length;) {
      let hit: Hit | undefined;
      let length = 0;
      const matches: [Hit, number][] = [];
      for (const candidate of byStart.get(folded.charAt(at)) ?? []) {
        const len = lengthAt(folded, candidate.name, at);
        if (len > 0) matches.push([candidate, len]);
      }
      if (matches.length) {
        [hit, length] = matches[0]!;
        if (matches.length > 1) {
          const [shortHit, shortLen] = matches[1]!;
          const end = at + length;
          for (let k = at + shortLen; k < end; k++) {
            const next = bestAt(k);
            if (next && k + next[1] > end) {
              hit = shortHit;
              length = shortLen;
              break;
            }
          }
        }
        found.push(hit);
      }
      at += hit ? length : 1;
    }
    return found;
  };
}

export function mismatches<L extends Label>(words: readonly Term[], labels: readonly L[]): Mismatch<L>[] {
  const find = finder(words);
  const mixed = words.flatMap(word => (word.mixed ?? []).map(({ name, is }) => ({ id: word.id, as: name, is, side: sideOf(name), name: fold(name) })));
  return labels.flatMap(label => {
    const hits = { zh: find(label.zh), en: find(label.en) };
    const says = (side: Side) => new Set(hits[side].filter(hit => hit.kind === "name" || hit.kind === "value").map(hit => hit.id));
    const said = { zh: says("zh"), en: says("en") };
    return mixed.flatMap(({ id, as, is, side, name }) => {
      const other = said[side === "zh" ? "en" : "zh"];
      const wrong = other.has(id) && !said[side].has(id) && !other.has(is) && hits[side].some(hit => hit.name === name);
      return wrong ? [{ id, as, is, side, label }] : [];
    });
  });
}

export function teamOnlyHits<L extends Label>(words: readonly Term[], labels: readonly L[]): TeamOnlyHit<L>[] {
  const teamWords = words.filter(word => word.teamOnly);
  if (!teamWords.length) return [];
  const plainWordSides = new Set<string>();
  for (const word of teamWords) {
    if (!word.plain?.length) continue;
    const own = ownFoldedNames(word);
    for (const phrase of word.plain) {
      const folded = fold(phrase);
      if (own.has(folded)) plainWordSides.add(`${word.id}/${sideOf(phrase)}/${folded}`);
    }
  }
  const find = finder(teamWords, { includePlain: true });
  const out: TeamOnlyHit<L>[] = [];
  for (const label of labels) {
    const zhHits = find(label.zh).filter(hit => hit.kind === "name" || hit.kind === "value");
    const enHits = find(label.en).filter(hit => hit.kind === "name" || hit.kind === "value");
    const zhIds = new Set(zhHits.map(hit => hit.id));
    const enIds = new Set(enHits.map(hit => hit.id));
    const reported = new Set<string>();
    const pairs: readonly [Side, readonly Hit[], ReadonlySet<string>][] = [
      ["zh", zhHits, enIds],
      ["en", enHits, zhIds],
    ];
    for (const [side, sideHits, otherIds] of pairs) {
      for (const hit of sideHits) {
        if (reported.has(hit.id)) continue;
        const homonymKey = `${hit.id}/${side}/${fold(hit.as)}`;
        if (plainWordSides.has(homonymKey) && !otherIds.has(hit.id)) continue;
        reported.add(hit.id);
        out.push({ id: hit.id, as: hit.as, side, label });
      }
    }
  }
  return out;
}
