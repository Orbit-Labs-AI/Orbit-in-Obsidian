import type { Host } from "../../../orbit-collab-core/e2e/host.mjs";

export interface TraceEntry {
  name: string; ts: number; dur?: number; pid: number; tid: number;
}

const milliseconds = (us: number) => Math.round(us / 100) / 10;

export function measured(trace: TraceEntry[], name: string) {
  const start = trace.find(event => event.name === "cost:" + name + ":start");
  const end = trace.find(event => event.name === "cost:" + name + ":end");
  if (!start || !end || end.ts <= start.ts || start.pid !== end.pid || start.tid !== end.tid) {
    throw new Error("Missing or inconsistent frame marks: " + name);
  }
  let longest = 0;
  for (const event of trace) {
    if (event.name !== "RunTask" || !event.dur || event.pid !== start.pid || event.tid !== start.tid) continue;
    const overlap = Math.min(end.ts, event.ts + event.dur) - Math.max(start.ts, event.ts);
    longest = Math.max(longest, overlap);
  }
  if (!longest) throw new Error("No renderer RunTask entries: " + name);
  return { visibleMs: milliseconds(end.ts - start.ts), blockMs: milliseconds(longest) };
}

export type Step = (name: string, act: () => Promise<unknown>, selector: string, words?: string) => Promise<void>;

export async function traceActions(host: Host, run: (step: Step) => Promise<void>) {
  const trace: TraceEntry[] = [], names: string[] = [];
  const cdp = host.cdp!;
  const done = Promise.withResolvers<void>();
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value as TraceEntry[]) if (event.name === "RunTask" || event.name.startsWith("cost:")) trace.push(event);
  });
  cdp.on("Tracing.tracingComplete", ({ dataLossOccurred }) => {
    if (dataLossOccurred) done.reject(new Error("Lost trace events"));
    else done.resolve();
  });
  await cdp.send("Tracing.start", { categories: "blink.user_timing,disabled-by-default-devtools.timeline", transferMode: "ReportEvents" });
  try {
    await run(async (name, act, selector, words = "") => {
      names.push(name);
      await host.eval(key => { performance.mark("cost:" + key + ":start"); }, name);
      await act();
      await host.eval(async (key, selector, words) => {
        const drew = () => [...document.querySelectorAll<HTMLElement>(selector)].some(node => {
          const box = node.getBoundingClientRect();
          const text = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : node.innerText;
          return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight &&
            box.right > 0 && box.left < innerWidth && text.includes(words);
        });
        const frame = () => new Promise<number>(done => requestAnimationFrame(done));
        for (const end = performance.now() + 12_000; performance.now() < end;) {
          await frame();
          if (drew()) {
            await frame();
            if (drew()) { performance.mark("cost:" + key + ":end"); return; }
          }
        }
        throw new Error("Never drew " + key + " at " + selector);
      }, name, selector, words);
    });
  } finally {
    await cdp.send("Tracing.end");
    const timer = setTimeout(() => done.reject(new Error("Trace did not end")), 10_000);
    try { await done.promise; } finally { clearTimeout(timer); }
  }
  return Object.fromEntries(names.map(key => [key, measured(trace, key)]));
}
