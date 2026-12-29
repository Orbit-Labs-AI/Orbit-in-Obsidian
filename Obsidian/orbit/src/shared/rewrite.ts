const MIN_NOTE_CHARS = 600;
const LOSS_NUMERATOR = 1;
const LOSS_DENOMINATOR = 4;
const KEPT_NUMERATOR = 3;
const KEPT_DENOMINATOR = 5;

export interface RewriteInput {
  readonly note: string;
  readonly goes: readonly string[];
  readonly comes: readonly string[];
}

export interface RewriteRisk {
  readonly lost: number;
  readonly kept: number;
}

function charCount(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 13 && text.charCodeAt(i + 1) === 10) continue;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

function countLines(text: string, target: Map<string, number>): number {
  let total = 0;
  let start = 0;
  const len = text.length;
  for (let i = 0; i <= len; i++) {
    const code = i < len ? text.charCodeAt(i) : 10;
    if (code !== 10 && code !== 13) continue;
    if (i > start) {
      const line = text.slice(start, i).trim();
      if (line.length > 0) {
        target.set(line, (target.get(line) ?? 0) + 1);
        total++;
      }
    }
    if (code === 13 && i + 1 < len && text.charCodeAt(i + 1) === 10) i++;
    start = i + 1;
  }
  return total;
}

export function riskOf({ note, goes, comes }: RewriteInput): RewriteRisk | null {
  const beforeChars = charCount(note);
  if (beforeChars < MIN_NOTE_CHARS) return null;

  let goesChars = 0;
  for (const part of goes) goesChars += charCount(part);
  let comesChars = 0;
  for (const part of comes) comesChars += charCount(part);

  const afterChars = Math.max(0, beforeChars - goesChars + comesChars);
  const lostChars = Math.max(0, beforeChars - afterChars);
  const lost = lostChars / beforeChars;
  const losesQuarter = lostChars * LOSS_DENOMINATOR >= beforeChars * LOSS_NUMERATOR;

  const beforeLines = new Map<string, number>();
  const beforeLineTotal = countLines(note, beforeLines);

  let keptLines = beforeLineTotal;
  if (beforeLineTotal > 0 && goes.length > 0) {
    const goesLines = new Map<string, number>();
    for (const part of goes) countLines(part, goesLines);
    const comesLines = new Map<string, number>();
    for (const part of comes) countLines(part, comesLines);
    keptLines = 0;
    for (const [line, beforeCount] of beforeLines) {
      const gone = goesLines.get(line) ?? 0;
      const arrived = comesLines.get(line) ?? 0;
      const afterCount = Math.max(0, beforeCount - gone) + arrived;
      keptLines += Math.min(beforeCount, afterCount);
    }
  }

  const kept = beforeLineTotal > 0 ? keptLines / beforeLineTotal : 1;
  const keptTooFew = beforeLineTotal > 0 && keptLines * KEPT_DENOMINATOR < beforeLineTotal * KEPT_NUMERATOR;

  if (!losesQuarter && !keptTooFew) return null;
  return { lost, kept };
}

export function riskSays(risk: RewriteRisk): { readonly zh: string; readonly en: string } {
  const lostPct = Math.round(Math.max(0, Math.min(1, risk.lost)) * 100);
  const keptPct = Math.round(Math.max(0, Math.min(1, risk.kept)) * 100);
  const heavyLoss = risk.lost >= LOSS_NUMERATOR / LOSS_DENOMINATOR;
  const heavyRewrite = risk.kept < KEPT_NUMERATOR / KEPT_DENOMINATOR;
  if (heavyLoss && heavyRewrite) {
    return {
      zh: `原文约 ${lostPct}% 会被删去，仅保留 ${keptPct}% 的原有行`,
      en: `Removes about ${lostPct}% of the note and keeps ${keptPct}% of its lines`,
    };
  }
  if (heavyLoss) {
    return {
      zh: `原文约 ${lostPct}% 会被删去`,
      en: `Removes about ${lostPct}% of the note`,
    };
  }
  return {
    zh: `仅保留笔记原有行的 ${keptPct}%`,
    en: `Keeps only ${keptPct}% of the note’s lines`,
  };
}
