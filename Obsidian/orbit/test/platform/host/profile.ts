export function memoryProfile() {
  const db = new Map<string, unknown>();
  return (prefix: string) => ({
    async read(keys: readonly string[]) {
      const result = new Map<string, unknown>();
      for (const key of keys) if (db.has(prefix + "/" + key)) result.set(key, structuredClone(db.get(prefix + "/" + key)));
      return result;
    },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const key of remove) db.delete(prefix + "/" + key);
      for (const [key, value] of put) db.set(prefix + "/" + key, structuredClone(value));
    },
    async keys(start: string) {
      const full = prefix + "/" + start;
      return [...db.keys()].filter(key => key.startsWith(full)).map(key => key.slice(prefix.length + 1));
    },
  });
}
