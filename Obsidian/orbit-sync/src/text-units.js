"use strict";

const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef";
const EMOJI = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?";
const DATE_OR_AMOUNT = "\\d+(?:[-./:,年月日号时点分]\\d+)+[年月日号时分秒]?";
const TOKEN = new RegExp([
  "\\n", "[^\\S\\n]+", DATE_OR_AMOUNT, `${EMOJI}(?:\\u200D${EMOJI})*`, `[${CJK}]\\p{M}*`, `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}_])+`, "[\\s\\S]",
].join("|"), "gu");
const WORD = /[\p{L}\p{N}]/u, STOP = /^[。！？；\n]$/, STOP_ASCII = /^[.!?;]$/;

const tokens = text => text.match(TOKEN) || [];
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) || [];
const join = parts => parts.join("");
const same = (a, b) => a.length === b.length && a.every((part, i) => part === b[i]);
const blank = text => !text.trim();
const wordy = text => WORD.test(text);
const wordsOf = text => tokens(text).filter(wordy);
const isStop = (list, i) => STOP.test(list[i]) || (STOP_ASCII.test(list[i]) && /^\s/.test(list[i + 1] || ""));

function tally(words) {
  const counts = new Map();
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  return counts;
}

function beyond(words, known) {
  const left = tally(known);
  return words.filter(word => { const n = left.get(word) || 0; if (n) left.set(word, n - 1); return !n; });
}

module.exports = { tokens, lines, join, same, blank, wordy, wordsOf, isStop, tally, beyond };
