export function lazy<T>(create: () => T): () => T {
  let ready: { readonly value: T } | undefined;
  return () => (ready ??= { value: create() }).value;
}

export function perObject<Key extends object, Value, Context = void>(derive: (owner: Key, context: Context) => Value) {
  const known = new WeakMap<Key, Value>();
  return (owner: Key, context: Context): Value => {
    const cached = known.get(owner);
    if (cached !== undefined) return cached;
    const value = derive(owner, context);
    known.set(owner, value);
    return value;
  };
}

export function bounded<Key, Value>(limit: number, derive: (key: Key) => Value) {
  const known = new Map<Key, Value>();
  return (key: Key): Value => {
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    const value = derive(key);
    if (known.size >= limit) known.clear();
    known.set(key, value);
    return value;
  };
}
