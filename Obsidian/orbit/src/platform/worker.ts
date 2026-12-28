declare const ORBIT_WORKERS: Record<string, string>;

export function startWorker(id: string): Worker {
  const source = ORBIT_WORKERS[id];
  if (typeof source !== "string") throw new Error(`Unknown worker: ${id}`);
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    return new Worker(url, { name: id, type: "module" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
