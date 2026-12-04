'use strict';

const FRONT_MATTER = /^-{3}\s*[\n\r][\s\S]*?[\n\r]-{3}\s*[\n\r]+/;

function withSize(text, type, width) {
  const w = Math.max(240, Math.round(width));
  const h = (max) => Math.round(Math.min(max, Math.max(220, w * 0.5)));
  let directive = null;
  if (type === 'gantt') directive = { gantt: { useWidth: w } };
  else if (type === 'xychart') directive = { xyChart: { width: w, height: h(380) } };
  else if (type === 'sankey') directive = { sankey: { width: w, height: h(420) } };
  else if (type === 'packet') directive = { packet: { bitWidth: Math.max(14, Math.min(32, Math.floor((w - 12) / 32))) } };
  if (!directive) return text;
  const front = FRONT_MATTER.exec(text)?.[0] || '';
  if (/\b(useWidth|width|height|bitWidth)\s*:/.test(front)) return text;
  if (/%%\{[^]*?\b(useWidth|width|height|bitWidth)\b[^]*?\}%%/.test(text)) return text;
  return `${front}%%{init:${JSON.stringify(directive)}}%%\n${text.slice(front.length)}`;
}

module.exports = { FRONT_MATTER, withSize };
