const REGEX_PREFIX = /^re:\s*\//i;

export function isRegexPattern(pattern: string): boolean {
  return REGEX_PREFIX.test(pattern.trim());
}

/**
 * Non-backtracking two-pointer glob matcher within a single path segment (no '/').
 * Worst-case O(|pattern| * |text|), zero exponential backtracking on repeated '*'.
 * Works on Unicode code points so surrogate pairs match '?' as one character.
 */
export function matchSegment(pattern: readonly string[], text: readonly string[]): boolean {
  let pi = 0;
  let ti = 0;
  let starPi = -1;
  let starTi = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === "?" || pattern[pi] === text[ti])) {
      pi += 1;
      ti += 1;
    } else if (pi < pattern.length && pattern[pi] === "*") {
      starPi = pi;
      starTi = ti;
      pi += 1;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      starTi += 1;
      ti = starTi;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === "*") pi += 1;
  return pi === pattern.length;
}

export interface CompiledGlob {
  readonly raw: string;
  readonly anchored: boolean;
  readonly hasWild: boolean;
  readonly literal: string | null;
  readonly exactName: string | null;
  readonly prefixName: string | null;
  readonly suffixName: string | null;
  readonly segments: readonly (readonly string[] | "**")[];
  readonly hasDoubleStar: boolean;
}

function toCodePoints(value: string): readonly string[] {
  return [...value.toLowerCase()];
}

function collapseStars(segment: string): string {
  return segment.replace(/\*{2,}/g, "*");
}

export function compileGlob(pattern: string, anchored: boolean): CompiledGlob {
  const lowered = pattern.toLowerCase();
  const hasWild = /[*?]/.test(pattern);
  if (!hasWild) {
    return {
      raw: pattern,
      anchored,
      hasWild: false,
      literal: anchored ? lowered : null,
      exactName: anchored ? null : lowered,
      prefixName: null,
      suffixName: null,
      segments: [],
      hasDoubleStar: false,
    };
  }
  const suffixName = !anchored && pattern[0] === "*" && !/[*?]/.test(pattern.slice(1)) ? lowered.slice(1) : null;
  const prefixName = !anchored && pattern.endsWith("*") && !/[*?]/.test(pattern.slice(0, -1)) ? lowered.slice(0, -1) : null;

  const rawSegments = anchored ? pattern.split("/") : [pattern];
  const segments: (readonly string[] | "**")[] = [];
  let hasDoubleStar = false;
  for (const seg of rawSegments) {
    if (anchored && seg === "**") {
      if (segments.at(-1) !== "**") segments.push("**");
      hasDoubleStar = true;
    } else if (anchored && seg.includes("**")) {
      const collapsed = collapseStars(seg);
      segments.push(toCodePoints(collapsed));
    } else {
      segments.push(toCodePoints(collapseStars(seg)));
    }
  }

  return {
    raw: pattern,
    anchored,
    hasWild: true,
    literal: null,
    exactName: null,
    prefixName,
    suffixName,
    segments,
    hasDoubleStar,
  };
}

/**
 * Dynamic-programming matcher over path segments for '**' combined with
 * non-backtracking two-pointer matchSegment for each segment.
 * Guaranteed polynomial O(|patSegs| * |pathSegs| * segLen) with zero backtracking.
 */
export function matchGlob(compiled: CompiledGlob, pathOrName: string, lowerCached?: string): boolean {
  const low = lowerCached ?? pathOrName.toLowerCase();
  if (compiled.literal !== null) return low === compiled.literal;
  if (compiled.exactName !== null) return low === compiled.exactName;
  if (compiled.suffixName !== null) return low.endsWith(compiled.suffixName);
  if (compiled.prefixName !== null) return low.startsWith(compiled.prefixName);

  const pSegs = compiled.segments;
  if (!compiled.anchored) {
    const seg = pSegs[0];
    if (!seg || seg === "**") return true;
    return matchSegment(seg, [...low]);
  }

  const tSegs = low.split("/");
  if (!compiled.hasDoubleStar) {
    if (pSegs.length !== tSegs.length) return false;
    for (let i = 0; i < pSegs.length; i += 1) {
      const p = pSegs[i]!;
      if (p !== "**" && !matchSegment(p, [...tSegs[i]!])) return false;
    }
    return true;
  }

  const tChars = tSegs.map(seg => [...seg]);
  const n = pSegs.length;
  const m = tChars.length;
  let prev = new Uint8Array(m + 1);
  let curr = new Uint8Array(m + 1);
  prev[0] = 1;

  for (let i = 0; i < n; i += 1) {
    const p = pSegs[i]!;
    curr.fill(0);
    if (p === "**") {
      let seen = 0;
      for (let j = 0; j <= m; j += 1) {
        if (prev[j]) seen = 1;
        curr[j] = seen;
      }
    } else {
      for (let j = 1; j <= m; j += 1) {
        if (prev[j - 1] && matchSegment(p, tChars[j - 1]!)) {
          curr[j] = 1;
        }
      }
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[m] === 1;
}
