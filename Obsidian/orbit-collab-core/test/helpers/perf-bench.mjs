import assert from "node:assert/strict";
import fs from "node:fs";

export async function measureRun(id, fn, { io = null } = {}) {
  if (typeof global.gc === "function") {
    global.gc();
    global.gc();
  }
  const ioBefore = io ? { ...io } : null;
  const memBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  const t0 = process.hrtime.bigint();
  const detail = (await fn()) || {};
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const cpu = process.cpuUsage(cpuBefore);
  const memAfter = process.memoryUsage();

  let ioOps = 0;
  let ioReadBytes = 0;
  let ioWriteBytes = 0;
  if (io && ioBefore) {
    for (const k of ["exists", "list", "stat", "read", "write", "mkdir", "remove"]) {
      ioOps += Math.max(0, (io[k] || 0) - (ioBefore[k] || 0));
    }
    ioReadBytes = Math.max(0, (io.readBytes || 0) - (ioBefore.readBytes || 0));
    ioWriteBytes = Math.max(0, (io.writeBytes || 0) - (ioBefore.writeBytes || 0));
  }

  return {
    id,
    wallMs: +wallMs.toFixed(2),
    cpuMs: +((cpu.user + cpu.system) / 1000).toFixed(2),
    heapDeltaMB: +((memAfter.heapUsed - memBefore.heapUsed) / 1048576).toFixed(2),
    heapAfterMB: +(memAfter.heapUsed / 1048576).toFixed(2),
    rssMB: +(memAfter.rss / 1048576).toFixed(2),
    ioOps,
    ioReadKB: +(ioReadBytes / 1024).toFixed(1),
    ioWriteKB: +(ioWriteBytes / 1024).toFixed(1),
    detail,
  };
}

export function assertBudget(metric, limits = {}) {
  const strict = process.env.ORBIT_PERF_STRICT === "1";
  const maxWallMs = strict && limits.strictWallMs !== undefined ? limits.strictWallMs : limits.maxWallMs;
  const maxHeapMB = strict && limits.strictHeapMB !== undefined ? limits.strictHeapMB : limits.maxHeapMB;
  const maxIoOps = strict && limits.strictIoOps !== undefined ? limits.strictIoOps : limits.maxIoOps;

  if (maxWallMs !== undefined) {
    assert.ok(
      metric.wallMs <= maxWallMs,
      `${metric.id} wallMs=${metric.wallMs}ms exceeded ${strict ? "strict " : ""}budget ${maxWallMs}ms`
    );
  }
  if (maxHeapMB !== undefined) {
    assert.ok(
      metric.heapDeltaMB <= maxHeapMB,
      `${metric.id} heapDeltaMB=${metric.heapDeltaMB}MB exceeded ${strict ? "strict " : ""}budget ${maxHeapMB}MB`
    );
  }
  if (maxIoOps !== undefined) {
    assert.ok(
      metric.ioOps <= maxIoOps,
      `${metric.id} ioOps=${metric.ioOps} exceeded ${strict ? "strict " : ""}budget ${maxIoOps}`
    );
  }
  return metric;
}

export function compareBaseline(currentList, baselineInput) {
  const baseObj = typeof baselineInput === "string"
    ? JSON.parse(fs.readFileSync(baselineInput, "utf8"))
    : baselineInput;
  const baseMap = new Map((baseObj?.results || []).map(r => [r.id, r]));
  const rows = [];
  for (const cur of currentList) {
    const base = baseMap.get(cur.id);
    if (!base) continue;
    const wallSpeedup = base.wallMs > 0 ? +(base.wallMs / Math.max(0.01, cur.wallMs)).toFixed(2) : null;
    const cpuSpeedup = base.cpuTotalMs > 0 ? +(base.cpuTotalMs / Math.max(0.01, cur.cpuMs)).toFixed(2) : null;
    const heapDeltaPct = base.heapDeltaMB > 0
      ? +(((base.heapDeltaMB - cur.heapDeltaMB) / base.heapDeltaMB) * 100).toFixed(1)
      : null;
    const ioReductionPct = base.ioOps > 0
      ? +(((base.ioOps - cur.ioOps) / base.ioOps) * 100).toFixed(1)
      : null;
    rows.push({
      id: cur.id,
      baseWallMs: base.wallMs,
      curWallMs: cur.wallMs,
      wallSpeedup,
      baseCpuMs: base.cpuTotalMs,
      curCpuMs: cur.cpuMs,
      cpuSpeedup,
      baseHeapMB: base.heapDeltaMB,
      curHeapMB: cur.heapDeltaMB,
      heapDeltaPct,
      baseIoOps: base.ioOps,
      curIoOps: cur.ioOps,
      ioReductionPct,
    });
  }
  return rows;
}

export function formatComparisonMarkdown(rows) {
  const header = [
    "| Benchmark | Baseline Wall | Current Wall | Speedup | Baseline Heap | Current Heap | Baseline I/O | Current I/O |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of rows) {
    header.push(
      `| ${r.id} | ${r.baseWallMs} ms | ${r.curWallMs} ms | ${r.wallSpeedup ?? "-"}x | ${r.baseHeapMB} MB | ${r.curHeapMB} MB | ${r.baseIoOps} | ${r.curIoOps} |`
    );
  }
  return header.join("\n");
}
