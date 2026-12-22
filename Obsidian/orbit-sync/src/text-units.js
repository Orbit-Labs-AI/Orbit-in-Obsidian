"use strict";

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef";
const EMOJI = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?";
const DATE_OR_AMOUNT = "\\d+(?:[-./:,年月日号时点分]\\d+)+[年月日号时分秒]?";
const TOKEN = new RegExp([
  "\\n", "[^\\S\\n]+", DATE_OR_AMOUNT, `${EMOJI}(?:\\u200D${EMOJI})*`, `[${CJK}]\\p{M}*`, `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_])+`, "[\\s\\S]",
].join("|"), "gu");
const WORD = /[\p{L}\p{N}]/u;

const tokens = text => text.match(TOKEN) || [];
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const join = parts => parts.join("");
const same = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);
const blank = text => !text.trim();
const wordy = text => WORD.test(text);
const wordsOf = text => tokens(text).filter(wordy);

module.exports = { tokens, lines, join, same, blank, wordy, wordsOf };
