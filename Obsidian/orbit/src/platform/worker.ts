declare const ORBIT_WORKERS: Record<string, string>;

export function startWorker(id: string): Worker {
  if (!Object.hasOwn(ORBIT_WORKERS, id)) throw new Error(`Unknown worker: ${id}`);
  const url = URL.createObjectURL(new Blob([ORBIT_WORKERS[id]], { type: "text/javascript" }));
  try {
    return new Worker(url, { name: id, type: "module" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
