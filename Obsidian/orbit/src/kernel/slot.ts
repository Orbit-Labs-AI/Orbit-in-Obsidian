export const slot = <K, V>(all: { get(k: K): V | undefined; set(k: K, v: V): unknown }, key: K, make: () => V): V => {
  let found = all.get(key);
  if (found === undefined) all.set(key, found = make());
  return found;
};
