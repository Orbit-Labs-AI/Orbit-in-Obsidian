import type { StillFontPair, StillFonts, StillTheme } from "../../../shared/still-theme.ts";
import { fontChoices } from "../pdf/layout.ts";
import { escapeXml } from "./sanitize.ts";

export const songti = { primary: "Songti SC", fallback: "SimSun" };
export const pingFang = { primary: "PingFang SC", fallback: "Microsoft YaHei" };
const kaiTi = { primary: "Kaiti SC", fallback: "KaiTi" };

const serif = [songti.primary, songti.fallback, "Noto Serif CJK SC", "Source Han Serif SC", "FangSong", "STFangsong"];
const sans = [
  pingFang.primary, pingFang.fallback, "Noto Sans CJK SC", "Source Han Sans SC", "Noto Sans SC",
  "WenQuanYi Micro Hei", "WenQuanYi Zen Hei", "SimHei", "Heiti SC", "PingFang TC",
];
const script = [kaiTi.primary, kaiTi.fallback, "LXGW WenKai"];
const alternatives = [
  { ...songti, choices: [...serif, ...sans, ...script] },
  { ...pingFang, choices: [...sans, ...serif, ...script] },
  { ...kaiTi, choices: [...script, ...serif, ...sans] },
];

export function eastAsianFonts(
  fonts: StillFonts,
  available: ReadonlySet<string> = new Set(fontChoices(true).map(([quoted]) => quoted.slice(1, -1))),
) {
  const choose = (pair: StillFontPair): StillFontPair => {
    const { primary, fallback } = pair;
    if (available.has(primary)) return pair;
    if (available.has(fallback)) return { primary: fallback, fallback: primary };
    const builtIn = alternatives.find(font => primary === font.primary && fallback === font.fallback);
    if (!builtIn) return pair;
    const local = builtIn.choices.find(name => available.has(name));
    return local ? { primary: local, fallback } : { primary: fallback, fallback: primary };
  };
  return {
    body: choose(fonts.eastAsia),
    heading: choose(fonts.headingEastAsia ?? fonts.eastAsia),
    table: choose(fonts.tableEastAsia ?? fonts.eastAsia),
    quote: choose(kaiTi),
  };
}

function fontMeta(name: string) {
  if (/menlo|consolas|courier|mono|fira code|jetbrains/i.test(name)) {
    return { charset: "00", family: "modern", pitch: "fixed" };
  }
  if (/kai/i.test(name)) return { charset: "86", family: "script", pitch: "variable" };
  const cjk = serif.includes(name) || sans.includes(name)
    || /song|simsun|mincho|cjk|pingfang|yahei|heiti|dengxian|hiragino|source han/i.test(name);
  const roman = /song|simsun|mincho|serif|georgia|times|cambria|garamond/i.test(name);
  return { charset: cjk ? "86" : "00", family: roman ? "roman" : "swiss", pitch: "variable" };
}

export function buildFontTableXml({ fonts }: StillTheme, east = eastAsianFonts(fonts)): string {
  const pairs = [
    fonts.latin, fonts.eastAsia, fonts.headingLatin, fonts.headingEastAsia,
    fonts.tableLatin ?? { primary: "Helvetica Neue", fallback: "Arial" },
    fonts.tableEastAsia, fonts.mono, kaiTi, ...Object.values(east),
    { primary: "Cambria Math", fallback: "STIX Two Math" },
    { primary: "Arial Unicode MS", fallback: "Segoe UI Symbol" },
  ];
  const names = new Map<string, string>();
  for (const pair of pairs) {
    if (!pair) continue;
    const primary = pair.primary.trim();
    const fallback = pair.fallback.trim();
    if (primary && !names.has(primary)) names.set(primary, fallback || primary);
    if (fallback && !names.has(fallback)) names.set(fallback, primary || fallback);
  }
  const entries = Array.from(names, ([name, alt]) => {
    const { charset, family, pitch } = fontMeta(name);
    return `  <w:font w:name="${escapeXml(name)}"><w:altName w:val="${escapeXml(alt)}"/>`
      + `<w:charset w:val="${charset}"/><w:family w:val="${family}"/><w:pitch w:val="${pitch}"/></w:font>`;
  }).join("\n");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
${entries}
</w:fonts>`;
}
