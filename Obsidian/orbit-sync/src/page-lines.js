"use strict";

const PROPERTIES = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/;
const linesOf = text => text.split(/[\r\n\0]+/).map(line => line.trim()).filter(Boolean);
const bodyOf = data => linesOf(data.toString("utf8").replace(PROPERTIES, ""));

function linesLeft(now, was) {
  const lines = bodyOf(was);
  return lines.length ? { left: bodyOf(now), lines } : { left: linesOf(now.toString("utf8")), lines: linesOf(was.toString("utf8")) };
}

function shareOf(now, was) {
  const { left, lines } = linesLeft(now, was), here = new Set(left);
  return lines.length ? lines.filter(line => here.has(line)).length / lines.length : 0;
}

const holdsMostOf = (now, was) => !linesLeft(now, was).lines.length || shareOf(now, was) >= 0.5;

function holdsNewLines(now, was) {
  const { left, lines } = linesLeft(now, was), isCut = line => now.includes(0) && lines.some(old => old.startsWith(line.replace(/\uFFFD+$/, "")));
  return left.some(line => !lines.includes(line) && !isCut(line));
}

module.exports = { bodyOf, linesLeft, shareOf, holdsMostOf, holdsNewLines };
