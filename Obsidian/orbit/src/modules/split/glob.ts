const REGEX_PREFIX = /^re:\s*\//i;

export function isRegexPattern(pattern: string): boolean {
  return REGEX_PREFIX.test(pattern.trim());
}

export function compileGlob(pattern: string, anchored: boolean) {
  const low = pattern.toLowerCase(), plain = !/[*?]/.test(low);
  return {
    literal: anchored && plain ? low : null,
    exactName: !anchored && plain ? low : null,
    suffix: !anchored && /^\*[^*?]*$/.test(low) ? low.slice(1) : null,
    prefix: !anchored && /^[^*?]*\*$/.test(low) ? low.slice(0, -1) : null,
    tokens: plain ? [] : low.match(/\*\*\/?|./gu) ?? [],
  };
}

export type CompiledGlob = ReturnType<typeof compileGlob>;

export function matchGlob(glob: CompiledGlob, pathOrName: string, lowerCached?: string): boolean {
  const low = lowerCached ?? pathOrName.toLowerCase();
  if (glob.literal !== null) return low === glob.literal;
  if (glob.exactName !== null) return low === glob.exactName;
  if (glob.suffix !== null) return low.endsWith(glob.suffix);
  if (glob.prefix !== null) return low.startsWith(glob.prefix);
  const chars = [...low], ends = new Uint8Array(chars.length + 1);
  ends[0] = 1;
  for (const token of glob.tokens) {
    if (token === "**/" || token === "**" || token === "*") {
      let reached = ends[0]!;
      for (let j = 1; j <= chars.length; j++) {
        const slash = chars[j - 1] === "/";
        if (token === "*" && slash) reached = 0;
        if (token !== "**/" || slash) ends[j] = ends[j]! | reached;
        reached |= ends[j]!;
      }
    } else {
      for (let j = chars.length; j > 0; j--) {
        const char = chars[j - 1]!;
        ends[j] = (token === "?" ? char !== "/" : token === char) ? ends[j - 1]! : 0;
      }
      ends[0] = 0;
    }
  }
  return ends[chars.length] === 1;
}
