import os from 'node:os';

export const PERF_REPEAT = 3;
export const PERF_REGRESSION_RATIO = 1.2;
export const PERF_FLOORS = Object.freeze({ ms: 50, bytes: 5 * 1024 * 1024, count: 2, ratio: 0.1 });
export const SYNC_FLOOR_MS = 1000;
export const PERF_STATS = Object.freeze(['median', 'p90', 'p95', 'min', 'max', 'mean']);

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];

export function summarize(values) {
  const numbers = values.filter(value => Number.isFinite(value));
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return { n: sorted.length, median: quantile(sorted, 0.5), p90: quantile(sorted, 0.9), p95: quantile(sorted, 0.95), min: sorted[0], max: sorted.at(-1), mean };
}

export function repeatCount(env = process.env) {
  const value = Number(env.ORBIT_E2E_PERF_REPEAT);
  return Number.isInteger(value) && value >= 1 ? value : PERF_REPEAT;
}

export function createPerfRecorder({ side = 'after', now = Date.now } = {}) {
  const metrics = new Map();
  const notes = [];
  const entryOf = (name, unit) => {
    if (!metrics.has(name)) metrics.set(name, { unit, values: [], attrs: [] });
    return metrics.get(name);
  };
  return {
    side,
    record(name, value, unit = 'ms', attrs = null) {
      if (typeof name !== 'string' || !name) throw new TypeError('A perf metric needs a name.');
      const entry = entryOf(name, unit);
      entry.values.push(Number.isFinite(value) ? value : null);
      entry.attrs.push(attrs);
      return value;
    },
    async sample(name, measure, { repeat = repeatCount(), unit = 'ms' } = {}) {
      const values = [];
      for (let index = 0; index < repeat; index++) {
        const startedAt = now();
        const measured = await measure(index);
        const value = Number.isFinite(measured) ? measured : now() - startedAt;
        values.push(this.record(name, value, unit, { run: index + 1 }));
      }
      return summarize(values);
    },
    note(text) { notes.push(String(text)); },
    toJSON() {
      return {
        side,
        notes,
        metrics: Object.fromEntries([...metrics].map(([name, entry]) => [name, { unit: entry.unit, values: entry.values, attrs: entry.attrs, summary: summarize(entry.values) }])),
      };
    },
  };
}

export function floorOf(name, unit, floors = PERF_FLOORS) {
  if (name.startsWith('sync.') && unit === 'ms') return floors.sync ?? SYNC_FLOOR_MS;
  return floors[unit] ?? 0;
}

export function comparePerf({ before = null, after = null, budgets = {} } = {}) {
  const ratio = Number(budgets.regressionRatio) || PERF_REGRESSION_RATIO;
  const floors = { ...PERF_FLOORS, ...(budgets.floors || {}) };
  const limits = budgets.metrics || {};
  const names = [...new Set([...Object.keys(before?.metrics || {}), ...Object.keys(after?.metrics || {}), ...Object.keys(limits)])].sort();
  return names.map(name => {
    const limit = limits[name] || null;
    const stat = PERF_STATS.includes(limit?.stat) ? limit.stat : 'median';
    const unit = after?.metrics?.[name]?.unit || before?.metrics?.[name]?.unit || limit?.unit || 'ms';
    const valueOf = side => side?.metrics?.[name]?.summary?.[stat] ?? null;
    const previous = valueOf(before), current = valueOf(after);
    const row = { metric: name, stat, unit, before: previous, after: current, delta: previous !== null && current !== null ? current - previous : null, budget: Number.isFinite(limit?.max) ? limit.max : null, verdict: 'pass', reason: '' };
    if (current === null) {
      row.verdict = row.budget !== null && after ? 'fail' : 'n/a';
      row.reason = row.verdict === 'fail' ? 'missing on this checkout although it has a budget' : 'missing on one side';
      return row;
    }
    if (row.budget !== null && current > row.budget) {
      row.verdict = 'fail';
      row.reason = `over its budget of ${row.budget} ${unit}`;
      return row;
    }
    if (previous !== null && current > previous * ratio && current - previous > floorOf(name, unit, floors)) {
      row.verdict = 'fail';
      row.reason = `${Math.round((current / Math.max(previous, Number.EPSILON) - 1) * 100)} % more than before (floor ${floorOf(name, unit, floors)} ${unit})`;
      return row;
    }
    if (previous === null && row.budget === null) row.verdict = 'n/a';
    return row;
  });
}

const shown = (value, unit) => {
  if (value === null || value === undefined) return 'n/a';
  if (unit === 'bytes') return `${(value / 1048576).toFixed(1)} MB`;
  if (unit === 'ms') return `${Math.round(value)} ms`;
  return `${Number.isInteger(value) ? value : value.toFixed(2)} ${unit}`;
};

export function perfTable(rows) {
  const lines = [['metric', 'before', 'after', 'delta', 'budget', 'verdict']];
  for (const row of rows) {
    const delta = row.delta === null ? 'n/a' : `${row.delta >= 0 ? '+' : ''}${shown(row.delta, row.unit)}`;
    lines.push([`${row.metric}${row.stat === 'median' ? '' : ` (${row.stat})`}`, shown(row.before, row.unit), shown(row.after, row.unit), delta, row.budget === null ? '—' : shown(row.budget, row.unit), row.verdict + (row.reason ? `: ${row.reason}` : '')]);
  }
  const widths = lines[0].map((_, column) => Math.max(...lines.map(line => String(line[column]).length)));
  return lines.map(line => line.map((cell, column) => (column === line.length - 1 ? cell : String(cell).padEnd(widths[column]))).join('  ').trimEnd());
}

export function machineInfo() {
  const cpus = os.cpus();
  return { cpu: cpus[0]?.model || 'unknown', cpus: cpus.length, memoryBytes: os.totalmem(), platform: `${os.platform()} ${os.release()}`, node: process.version };
}

export const PERF_CAVEATS = Object.freeze([
  'The remote is a local bare repository: propagation numbers measure scheduling (debounces, idle gates, poll intervals), not the network.',
  'The hosts run with background timer throttling off and focus emulation on: idle CPU is that of a focused window.',
  'The fixture is synthetic and small: startup numbers are lower bounds for a vault of TeamHub\'s size.',
  'Each side ran in its own environment on the same machine, one after the other, never at the same time.',
]);
