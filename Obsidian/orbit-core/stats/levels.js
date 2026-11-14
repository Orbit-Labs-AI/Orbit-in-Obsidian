"use strict";

/**
 * Isolated heatmap quantization leaf (`V2-ARCH-02`, `PERF-03`) so charts do not pull the full stats engine.
 */

function levelsOf(values, steps = 4) {
  const sorted = Array.from(values || [], Number)
    .filter(value => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const count = Math.max(1, Math.trunc(steps));
  if (!sorted.length) return [];
  const at = ratio => {
    const position = ratio * (sorted.length - 1);
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  };
  return Array.from({ length: count - 1 }, (_, index) => at((index + 1) / count));
}

function levelOf(value, thresholds) {
  if (!(Number(value) > 0)) return 0;
  let level = 1;
  for (const threshold of thresholds || []) {
    if (value >= threshold) level++;
  }
  return Math.min(level, (thresholds || []).length + 1);
}

module.exports = { levelsOf, levelOf };
