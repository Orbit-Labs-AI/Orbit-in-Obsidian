"use strict";
// Fonts for the PDF: the fallback for Chinese, Japanese and Korean text, and the fonts the export dialog offers.
const obsidian = require('obsidian');

// Chinese, Japanese and Korean text.
const CJK_PATTERN = /[\u2E80-\u2FDF\u3000-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE10-\uFE1F\uFE30-\uFE4F\uFF00-\uFFEF]|[\uD840-\uD88F][\uDC00-\uDFFF]/;

// On macOS the app shows these scripts with a hidden system font (".PingFang UI")
// that cannot be put into a PDF: the characters would be missing. Naming the
// public fonts at the end of every font list keeps the text, with the same design.
function cjkFallbackFonts(custom) {
  const chosen = String(custom || '').replace(/[;{}<>]/g, '').trim();
  if (chosen) return chosen;
  if (!obsidian.Platform.isMacOS) return '';
  const fonts = ['"PingFang SC"', '"PingFang TC"', '"Hiragino Sans"', '"Apple SD Gothic Neo"'];
  let first = fonts[0];
  for (const language of (navigator.languages || [navigator.language || ''])) {
    const code = String(language).toLowerCase();
    if (/^zh-(tw|hant)/.test(code)) first = '"PingFang TC"';
    else if (/^zh-(hk|mo)/.test(code)) first = '"PingFang HK"';
    else if (/^ja/.test(code)) first = '"Hiragino Sans"';
    else if (/^ko/.test(code)) first = '"Apple SD Gothic Neo"';
    else if (!/^zh/.test(code)) continue;
    break;
  }
  return [first].concat(fonts.filter((font) => font !== first)).join(', ');
}

// Fonts the dialog offers when they are installed. `cjk` marks fonts made for Chinese, Japanese or Korean text; the
// name in brackets is the font's own name in that script. Font names are names, so they are not translated.
const FONT_LIST = [
  { family: 'PingFang SC', label: 'PingFang SC (苹方)', cjk: true },
  { family: 'Songti SC', label: 'Songti SC (宋体)', cjk: true },
  { family: 'Heiti SC', label: 'Heiti SC (黑体)', cjk: true },
  { family: 'Kaiti SC', label: 'Kaiti SC (楷体)', cjk: true },
  { family: 'STFangsong', label: 'STFangsong (仿宋)', cjk: true },
  { family: 'Source Han Sans SC', label: 'Source Han Sans SC (思源黑体)', cjk: true },
  { family: 'Source Han Serif SC', label: 'Source Han Serif SC (思源宋体)', cjk: true },
  { family: 'Noto Sans CJK SC', label: 'Noto Sans CJK SC', cjk: true },
  { family: 'Noto Serif CJK SC', label: 'Noto Serif CJK SC', cjk: true },
  { family: 'LXGW WenKai', label: 'LXGW WenKai (霞鹜文楷)', cjk: true },
  { family: 'Microsoft YaHei', label: 'Microsoft YaHei (微软雅黑)', cjk: true },
  { family: 'SimSun', label: 'SimSun (宋体)', cjk: true },
  { family: 'SimHei', label: 'SimHei (黑体)', cjk: true },
  { family: 'KaiTi', label: 'KaiTi (楷体)', cjk: true },
  { family: 'FangSong', label: 'FangSong (仿宋)', cjk: true },
  { family: 'PingFang TC', label: 'PingFang TC (蘋方)', cjk: true },
  { family: 'Hiragino Sans', label: 'Hiragino Sans', cjk: true },
  { family: 'Hiragino Mincho ProN', label: 'Hiragino Mincho ProN', cjk: true },
  { family: 'Yu Gothic', label: 'Yu Gothic', cjk: true },
  { family: 'Apple SD Gothic Neo', label: 'Apple SD Gothic Neo', cjk: true },
  { family: 'Malgun Gothic', label: 'Malgun Gothic', cjk: true },
  { family: 'Times New Roman', label: 'Times New Roman' },
  { family: 'Georgia', label: 'Georgia' },
  { family: 'Palatino', label: 'Palatino' },
  { family: 'Charter', label: 'Charter' },
  { family: 'Helvetica Neue', label: 'Helvetica Neue' },
  { family: 'Avenir Next', label: 'Avenir Next' },
  { family: 'Arial', label: 'Arial' },
  { family: 'Segoe UI', label: 'Segoe UI' },
];

// Whether a font is installed: text set in it is as wide as in a generic font only when the font is missing.
let installed = null;
function installedFonts() {
  if (installed) return installed;
  installed = [];
  try {
    const context = document.createElement('canvas').getContext('2d');
    const sample = 'mmmmmmmmlli0123 中文字体測試あア한';
    const width = (font) => {
      context.font = '72px ' + font;
      return context.measureText(sample).width;
    };
    const bases = ['monospace', 'serif'].map((base) => [base, width(base)]);
    for (const font of FONT_LIST) {
      if (bases.some(([base, plain]) => width('"' + font.family + '", ' + base) !== plain)) installed.push(font);
    }
  } catch (e) {
    installed = [];
  }
  return installed;
}

// The choices of a font menu: [value, label]. The value is the font family as CSS writes it.
function fontChoices(onlyCjk) {
  return installedFonts()
    .filter((font) => !onlyCjk || font.cjk)
    .map((font) => ['"' + font.family + '"', font.label]);
}

module.exports = { CJK_PATTERN, cjkFallbackFonts, fontChoices };
