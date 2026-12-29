export function replace<T extends object, K extends keyof T>(object: T, key: K, method: T[K]) {
  const before = Object.getOwnPropertyDescriptor(object, key);
  object[key] = method;
  return () => {
    if (object[key] !== method) return;
    if (before) Object.defineProperty(object, key, before);
    else Reflect.deleteProperty(object, key);
  };
}
