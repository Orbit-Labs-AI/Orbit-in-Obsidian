import { foldText } from "../../shared/match/fold.ts";
import { buildQueryPlan, computeTextMasks, passesPrefilter, type QueryPlan } from "../../shared/match/query.ts";
import { buildRanges, scoreField } from "../../shared/match/score.ts";
import type { FieldScore } from "../../shared/match/types.ts";
import { tokenEditBudget } from "../../shared/match/words.ts";
import type { Fit, Sheet, Span } from "../../shared/search/types.ts";

const FLAG_HAS_HAN = 1;
const FLAG_TITLE_HAN = 2;
const FLAG_TITLE_ASCII = 4;
const FLAG_ISO_IUV_SHIFT = 3;

interface PreparedAlias {
  readonly raw: string;
  readonly fold: string;
  readonly charMask: number;
  readonly directAsciiMask: number;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly hasHan: boolean;
  readonly hasAscii: boolean;
  readonly wordInitMask: number;
  readonly isoIuv: number;
}

interface PreparedName {
  readonly title: string;
  readonly aliases: readonly string[];
  readonly titleFold: string;
  readonly titleCharMask: number;
  readonly titleDirectAsciiMask: number;
  readonly titleHanMaskLo: number;
  readonly titleHanMaskHi: number;
  readonly titleWordInitMask: number;
  readonly aliasEntries: readonly PreparedAlias[] | null;
  readonly charMask: number;
  readonly directAsciiMask: number;
  readonly hanMaskLo: number;
  readonly hanMaskHi: number;
  readonly sylBloom: Uint32Array | null;
  readonly initPairBloom: Uint32Array | null;
  readonly flags: number;
}

class NameMatcher {
  readonly #preparedCache = new WeakMap<Sheet, PreparedName>();
  readonly #planCache = new Map<string, QueryPlan>();
  #lastNames = "";
  #lastPlan: QueryPlan | null = null;
  readonly #sylScratch = new Uint32Array(8);
  readonly #initPairScratch = new Uint32Array(4);

  planOf(names: string): QueryPlan {
    if (this.#lastPlan !== null && names === this.#lastNames) return this.#lastPlan;
    const cached = this.#planCache.get(names);
    if (cached) {
      this.#lastNames = names;
      this.#lastPlan = cached;
      return cached;
    }
    const plan = buildQueryPlan(names);
    if (this.#planCache.size >= 16) this.#planCache.delete(this.#planCache.keys().next().value!);
    this.#planCache.set(names, plan);
    this.#lastNames = names;
    this.#lastPlan = plan;
    return plan;
  }

  prepare(sheet: Sheet): PreparedName {
    const cached = this.#preparedCache.get(sheet);
    if (cached && cached.title === sheet.title && cached.aliases === sheet.aliases) return cached;

    this.#sylScratch.fill(0);
    this.#initPairScratch.fill(0);

    const titleFold = foldText(sheet.title);
    const titleMasks = computeTextMasks(titleFold, sheet.title, this.#sylScratch, this.#initPairScratch);

    let charMask = titleMasks.charMask;
    let directAsciiMask = titleMasks.directAsciiMask;
    let hanMaskLo = titleMasks.hanMaskLo;
    let hanMaskHi = titleMasks.hanMaskHi;
    let flags = titleMasks.isoIuvMask << FLAG_ISO_IUV_SHIFT;
    if (titleMasks.hasHan) flags |= FLAG_HAS_HAN | FLAG_TITLE_HAN;
    if (titleMasks.directAsciiMask !== 0) flags |= FLAG_TITLE_ASCII;

    let aliasEntries: PreparedAlias[] | null = null;
    if (sheet.aliases.length > 0) {
      aliasEntries = [];
      for (let i = 0; i < sheet.aliases.length; i++) {
        const raw = sheet.aliases[i]!;
        const fold = foldText(raw);
        const m = computeTextMasks(fold, raw, this.#sylScratch, this.#initPairScratch);
        aliasEntries.push({
          raw,
          fold,
          charMask: m.charMask,
          directAsciiMask: m.directAsciiMask,
          hanMaskLo: m.hanMaskLo,
          hanMaskHi: m.hanMaskHi,
          hasHan: m.hasHan,
          hasAscii: m.directAsciiMask !== 0,
          wordInitMask: m.wordInitMask,
          isoIuv: m.isoIuvMask,
        });
        charMask |= m.charMask;
        directAsciiMask |= m.directAsciiMask;
        hanMaskLo |= m.hanMaskLo;
        hanMaskHi |= m.hanMaskHi;
        if (m.hasHan) flags |= FLAG_HAS_HAN;
        flags |= m.isoIuvMask << FLAG_ISO_IUV_SHIFT;
      }
    }

    const hasHan = (flags & FLAG_HAS_HAN) !== 0;
    const prepared: PreparedName = {
      title: sheet.title,
      aliases: sheet.aliases,
      titleFold,
      titleCharMask: titleMasks.charMask,
      titleDirectAsciiMask: titleMasks.directAsciiMask,
      titleHanMaskLo: titleMasks.hanMaskLo,
      titleHanMaskHi: titleMasks.hanMaskHi,
      titleWordInitMask: titleMasks.wordInitMask,
      aliasEntries,
      charMask,
      directAsciiMask,
      hanMaskLo,
      hanMaskHi,
      sylBloom: hasHan ? this.#sylScratch.slice() : null,
      initPairBloom: hasHan ? this.#initPairScratch.slice() : null,
      flags,
    };
    this.#preparedCache.set(sheet, prepared);
    return prepared;
  }
}

const matcher = new NameMatcher();

function osaDistance(a: string, b: string, maxEdits: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxEdits) return maxEdits + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev2 = new Int32Array(lb + 1);
  let prev1 = new Int32Array(lb + 1);
  let curr = new Int32Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev1[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = prev1[j]! + 1;
      const ins = curr[j - 1]! + 1;
      if (ins < val) val = ins;
      const sub = prev1[j - 1]! + cost;
      if (sub < val) val = sub;
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const trans = prev2[j - 2]! + 1;
        if (trans < val) val = trans;
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxEdits) return maxEdits + 1;
    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }
  return prev1[lb]!;
}

function matchesCase(raw: string, query: string, hit: FieldScore, spans: readonly Span[]): boolean {
  if (hit.reason === "reading") return query === query.toLowerCase();
  const trimmed = query.trim();
  if (!/[\p{Lu}\p{Ll}]/u.test(trimmed)) return true;
  if (!spans.length) return false;

  const compact = trimmed.replace(/\s+/g, "");
  const picked = spans.map(s => raw.slice(s.from, s.to)).join("");
  if (picked.length === compact.length && picked.toLowerCase() === compact.toLowerCase()) {
    return picked === compact;
  }

  const rawLower = raw.toLowerCase();
  const tokens = trimmed.split(/\s+/);
  for (const tok of tokens) {
    if (!/[\p{Lu}\p{Ll}]/u.test(tok)) continue;
    if (raw.includes(tok)) continue;
    const tokLower = tok.toLowerCase();
    if (rawLower.includes(tokLower)) return false;
    const budget = tokenEditBudget(tokLower);
    if (budget <= 0) return false;
    const ok = spans.some(s => {
      const piece = raw.slice(s.from, s.to);
      return piece.toLowerCase() !== tokLower && osaDistance(tok, piece, budget) <= budget;
    });
    if (!ok) return false;
  }
  return true;
}

function toSpans(raw: string, hit: FieldScore): Span[] {
  const ranges = buildRanges(raw, hit);
  const out: Span[] = [];
  for (const range of ranges) {
    const from = Math.max(0, Math.min(raw.length, range.start));
    const to = Math.max(0, Math.min(raw.length, range.end));
    if (to > from) out.push({ from, to });
  }
  return out;
}

export function nameFit(sheet: Sheet, names: string, matchCase: boolean): Fit | null {
  const plan = matcher.planOf(names);
  if (!plan.norm) return null;

  const rec = matcher.prepare(sheet);
  const hasHanAny = (rec.flags & FLAG_HAS_HAN) !== 0;
  if (!passesPrefilter(rec.charMask, rec.directAsciiMask, rec.hanMaskLo, rec.hanMaskHi, hasHanAny, false, plan)) {
    return null;
  }

  const isoIuv = (rec.flags >>> FLAG_ISO_IUV_SHIFT) & 7;
  const titleHasHan = (rec.flags & FLAG_TITLE_HAN) !== 0;
  const checkTitle = rec.aliasEntries === null
    || passesPrefilter(rec.titleCharMask, rec.titleDirectAsciiMask, rec.titleHanMaskLo, rec.titleHanMaskHi, titleHasHan, false, plan);

  if (checkTitle) {
    const titleFast = scoreField(
      rec.titleFold,
      sheet.title,
      "name",
      titleHasHan,
      (rec.flags & FLAG_TITLE_ASCII) !== 0,
      isoIuv,
      rec.titleWordInitMask,
      rec.sylBloom,
      rec.initPairBloom,
      plan,
      false,
    );
    if (titleFast !== null) {
      const detailed = scoreField(
        rec.titleFold,
        sheet.title,
        "name",
        titleHasHan,
        (rec.flags & FLAG_TITLE_ASCII) !== 0,
        isoIuv,
        rec.titleWordInitMask,
        rec.sylBloom,
        rec.initPairBloom,
        plan,
        true,
      );
      if (detailed !== null) {
        const spans = toSpans(sheet.title, detailed);
        if (!matchCase || matchesCase(sheet.title, names, detailed, spans)) {
          return { title: spans, text: [] };
        }
      }
    }
  }

  if (rec.aliasEntries !== null) {
    for (let i = 0; i < rec.aliasEntries.length; i++) {
      const alias = rec.aliasEntries[i]!;
      if (!passesPrefilter(alias.charMask, alias.directAsciiMask, alias.hanMaskLo, alias.hanMaskHi, alias.hasHan, false, plan)) {
        continue;
      }
      const hit = scoreField(
        alias.fold,
        alias.raw,
        "oldName",
        alias.hasHan,
        alias.hasAscii,
        alias.isoIuv,
        alias.wordInitMask,
        rec.sylBloom,
        rec.initPairBloom,
        plan,
        matchCase,
      );
      if (hit === null) continue;
      if (matchCase) {
        const spans = toSpans(alias.raw, hit);
        if (!matchesCase(alias.raw, names, hit, spans)) continue;
      }
      return { title: [], text: [] };
    }
  }

  return null;
}
