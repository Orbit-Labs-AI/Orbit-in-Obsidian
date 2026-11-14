'use strict';

const FRONT_MATTER = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;

// Per-diagram settings for the width a chart will have, as an init directive after the front
// matter. Sizes the author set stay: a directive is added only when the source names none.
function sizeDirective(type, width) {
  const w = Math.max(240, Math.round(width));
  switch (type) {
    case 'gantt': return { gantt: { useWidth: w } };
    case 'xychart': return { xyChart: { width: w, height: Math.round(Math.min(380, Math.max(220, w * 0.5))) } };
    case 'sankey': return { sankey: { width: w, height: Math.round(Math.min(420, Math.max(220, w * 0.5))) } };
    case 'packet': return { packet: { bitWidth: Math.max(14, Math.min(32, Math.floor((w - 12) / 32))) } };
    default: return null;
  }
}

function withSize(text, type, width) {
  const directive = sizeDirective(type, width);
  if (!directive) return text;
  const head = FRONT_MATTER.exec(text);
  const front = head ? head[0] : '';
  if (/\b(useWidth|width|height|bitWidth)\s*:/.test(front) || /%%\{[^]*?\b(useWidth|width|height|bitWidth)\b[^]*?\}%%/.test(text)) return text;
  return `${front}%%{init: ${JSON.stringify(directive)}}%%\n${text.slice(front.length)}`;
}

// The same flowchart drawn top-down, or null when it is not a left-to-right one.
function turnDown(text) {
  const head = FRONT_MATTER.exec(text);
  const start = head ? head[0].length : 0;
  const lines = text.slice(start).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*%%/.test(line)) continue;
    const m = /^(\s*(?:flowchart|graph)\s+)(LR|RL)\b/.exec(line);
    if (!m) return null;
    lines[i] = m[1] + 'TD' + line.slice(m[0].length);
    return text.slice(0, start) + lines.join('\n');
  }
  return null;
}

// The facts that a top-down redraw of a turned flowchart keeps.
const keepTurn = (info) => (info.original ? { original: info.original, wideWidth: info.wideWidth } : {});

module.exports = { FRONT_MATTER, sizeDirective, withSize, turnDown, keepTurn };
