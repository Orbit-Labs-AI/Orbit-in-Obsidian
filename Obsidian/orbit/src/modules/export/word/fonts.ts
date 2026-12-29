import type { StillFontPair, StillFonts, StillTheme } from "../../../shared/still-theme.ts";
import { fontChoices } from "../pdf/layout.ts";
import { escapeXml } from "./sanitize.ts";

export const songti = { primary: "Songti SC", fallback: "SimSun" };
export const pingFang = { primary: "PingFang SC", fallback: "Microsoft YaHei" };
const kaiTi = { primary: "Kaiti SC", fallback: "KaiTi" };

const serif = [songti.primary, songti.fallback, "Noto Serif CJK SC", "Source Han Serif SC"];
const sans = [pingFang.primary, pingFang.fallback, "Noto Sans CJK SC", "Source Han Sans SC", "SimHei", "Heiti SC", "PingFang TC"];

export function eastAsianFonts(fonts: StillFonts) {
  const available = new Set(fontChoices(true).map(([quoted]) => quoted.slice(1, -1)));
  const choose = (pair: StillFontPair): StillFontPair => {
    const { primary, fallback } = pair;
    if (available.has(primary)) return pair;
    if (available.has(fallback)) return { primary: fallback, fallback: primary };
    const builtIn = [songti, pingFang, kaiTi].find(font => primary === font.primary && fallback === font.fallback);
    if (!builtIn) return pair;
    const choices = builtIn === songti ? [...serif, ...sans] : [...sans, ...serif];
    const local = choices.find(name => available.has(name));
    return local ? { primary: local, fallback } : { primary: fallback, fallback: primary };
  };
  return {
    body: choose(fonts.eastAsia),
    heading: choose(fonts.headingEastAsia ?? fonts.eastAsia),
    table: choose(fonts.tableEastAsia ?? fonts.eastAsia),
    quote: choose(kaiTi),
  };
}

type FontDecl = {
  readonly name: string;
  readonly altName: string;
  readonly charset: string;
  readonly family: "roman" | "swiss" | "modern" | "script";
  readonly pitch: "variable" | "fixed";
};

function guessFontMeta(name: string): { charset: string; family: FontDecl["family"]; pitch: FontDecl["pitch"] } {
  const low = name.toLowerCase();
  if (/menlo|consolas|courier|mono|fira code|jetbrains/.test(low)) {
    return { charset: "00", family: "modern", pitch: "fixed" };
  }
  if (/song|simsun|mincho|serif|georgia|times|cambria|garamond/.test(low)) {
    const isCjk = /songti|simsun|mincho|cjk/.test(low);
    return { charset: isCjk ? "86" : "00", family: "roman", pitch: "variable" };
  }
  if (/kai/.test(low)) {
    return { charset: "86", family: "script", pitch: "variable" };
  }
  const isCjk = /pingfang|yahei|heiti|dengxian|hiragino|noto.*cjk|source han/.test(low);
  return { charset: isCjk ? "86" : "00", family: "swiss", pitch: "variable" };
}

export function buildFontTableXml(theme: StillTheme, east = eastAsianFonts(theme.fonts)): string {
  const seen = new Set<string>();
  const decls: FontDecl[] = [];

  const addPair = (primary: string, fallback: string) => {
    const p = primary.trim();
    const f = fallback.trim();
    if (p && !seen.has(p)) {
      seen.add(p);
      decls.push({ name: p, altName: f || p, ...guessFontMeta(p) });
    }
    if (f && !seen.has(f)) {
      seen.add(f);
      decls.push({ name: f, altName: p || f, ...guessFontMeta(f) });
    }
  };

  addPair(theme.fonts.latin.primary, theme.fonts.latin.fallback);
  addPair(theme.fonts.eastAsia.primary, theme.fonts.eastAsia.fallback);
  if (theme.fonts.headingLatin) addPair(theme.fonts.headingLatin.primary, theme.fonts.headingLatin.fallback);
  if (theme.fonts.headingEastAsia) addPair(theme.fonts.headingEastAsia.primary, theme.fonts.headingEastAsia.fallback);
  if (theme.fonts.tableLatin) addPair(theme.fonts.tableLatin.primary, theme.fonts.tableLatin.fallback);
  else addPair("Helvetica Neue", "Arial");
  if (theme.fonts.tableEastAsia) addPair(theme.fonts.tableEastAsia.primary, theme.fonts.tableEastAsia.fallback);
  addPair(theme.fonts.mono.primary, theme.fonts.mono.fallback);
  addPair(kaiTi.primary, kaiTi.fallback);
  for (const face of Object.values(east)) addPair(face.primary, face.fallback);
  addPair("Cambria Math", "STIX Two Math");
  addPair("Arial Unicode MS", "Segoe UI Symbol");

  const entries = decls
    .map(
      (d) =>
        `  <w:font w:name="${escapeXml(d.name)}"><w:altName w:val="${escapeXml(d.altName)}"/><w:charset w:val="${d.charset}"/><w:family w:val="${d.family}"/><w:pitch w:val="${d.pitch}"/></w:font>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
${entries}
</w:fonts>`;
}
