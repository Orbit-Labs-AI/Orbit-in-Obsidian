import assert from "node:assert/strict";

const SAMPLE_US = 20_000;
const MAX_GROWTH_PER_UNIT = 2.5;

function cpuPerCall(run) {
  const start = process.cpuUsage();
  let calls = 0;
  for (let batch = 1; ; batch *= 2) {
    for (let i = 0; i < batch; i++) run();
    calls += batch;
    const { user, system } = process.cpuUsage(start);
    if (user + system >= SAMPLE_US) return (user + system) / calls;
  }
}

export function assertLinearCost(label, small, large, prepare) {
  const short = prepare(small), long = prepare(large);
  short();
  const result = long();
  const samples = Array.from({ length: 3 }, () => {
    const base = cpuPerCall(short);
    return cpuPerCall(long) / base;
  });
  const growth = samples.sort((a, b) => a - b)[1];
  assert.ok(growth <= large / small * MAX_GROWTH_PER_UNIT,
    `${label}: CPU per call grew ${growth.toFixed(2)} times from ${small} to ${large}`);
  return result;
}
