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

module.exports = { bodyOf, linesLeft, shareOf, holdsMostOf };
