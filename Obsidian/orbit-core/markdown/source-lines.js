"use strict";

function lineStartsOf(text) {
  const s = String(text ?? "");
  let count = 1;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) count++;
  const starts = new Int32Array(count);
  for (let i = 0, k = 1; i < s.length; i++) if (s.charCodeAt(i) === 10) starts[k++] = i + 1;
  return starts;
}

function editableLines(raw, line, endLine = line) {
  const starts = lineStartsOf(raw);
  if (!Number.isInteger(line) || !Number.isInteger(endLine) || line < 0 || endLine < line || endLine >= starts.length) throw new Error("Source paragraph changed. Refresh and review before editing.");
  if (raw.startsWith("\uFEFF")) starts[0] = 1;
  const ending = i => i < 0 || i + 1 >= starts.length ? "" : raw[starts[i + 1] - 2] === "\r" ? "\r\n" : "\n";
  const read = i => raw.slice(starts[i], (starts[i + 1] ?? raw.length) - ending(i).length);
  const lines = Array.from({ length: endLine - line + 1 }, (_, i) => read(line + i));
  return {
    lines, following: endLine + 1 < starts.length ? read(endLine + 1) : undefined,
    replaceLine(i, replacement) { lines[i] = replacement.join(ending(line + i) || ending(line + i - 1) || "\n"); },
    render() {
      const text = lines.map((value, i) => value + ending(line + i)).join("");
      return raw.slice(0, starts[line]) + text + raw.slice(starts[endLine + 1] ?? raw.length);
    },
  };
}

module.exports = { lineStartsOf, editableLines };
