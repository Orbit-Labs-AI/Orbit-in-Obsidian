export function indexTasks<T extends { id: string; parent?: string }>(
  records: readonly T[],
  quarantine: (id: string) => T,
  compare?: (a: T, b: T) => number,
) {
  const byId = new Map<string, T>(), repeated = new Set<string>();
  for (const item of records) {
    if (!item.id) continue;
    if (byId.has(item.id)) {
      if (!repeated.has(item.id)) byId.set(item.id, quarantine(item.id));
      repeated.add(item.id);
    } else byId.set(item.id, item);
  }
  const duplicates = new Set([...repeated].sort());
  const tasks = [...byId.values()].sort((a, b) => compare?.(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const index = new Map<string, number>();
  tasks.forEach(({ id }, i) => index.set(id, i));
  const missing = new Map<number, string>(), detached = new Set<number>(), circles: string[][] = [];
  const parents = Int32Array.from(tasks, ({ parent }, i) => {
    if (!parent) return -1;
    const p = index.get(parent);
    if (p === undefined) missing.set(i, parent);
    return p ?? -1;
  });
  const seen = new Int32Array(tasks.length);
  for (let i = 0; i < tasks.length; i++) {
    let at = i;
    while (at >= 0 && !seen[at]) {
      seen[at] = i + 1;
      at = parents[at];
    }
    if (at < 0 || seen[at] !== i + 1) continue;
    let first = at;
    for (let p = parents[at]; p !== at; p = parents[p]) if (tasks[p].id < tasks[first].id) first = p;
    const path = [tasks[first].id];
    for (let p = parents[first]; p !== first; p = parents[p]) path.push(tasks[p].id);
    path.push(tasks[first].id);
    circles.push(path);
    detached.add(first);
    parents[first] = -1;
  }
  return { tasks, index, parents, duplicates, missing, detached, circles };
}
