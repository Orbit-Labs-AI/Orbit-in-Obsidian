"use strict";

function levelsOf(values, steps = 4) {
  const sorted = Array.from(values || [], Number).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const count = Math.max(1, Math.trunc(steps));
  if (!sorted.length) return [];
  return Array.from({ length: count - 1 }, (_, i) => {
    const pos = ((i + 1) / count) * (sorted.length - 1);
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  });
}

function levelOf(value, thresholds) {
  if (!(Number(value) > 0)) return 0;
  let lv = 1;
  for (const thr of thresholds || []) if (value >= thr) lv++;
  return Math.min(lv, (thresholds || []).length + 1);
}

module.exports = { levelsOf, levelOf };
