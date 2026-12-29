import { contract, implement, type Module } from "../../../../src/kernel/index.ts";

/** Rights that a test takes away while a window stands: what is hidden can't be read any more. */
export function rights() {
  const hidden = new Set<string>(), of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const module: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (_by, _of, key) => !hidden.has(key), may: () => ({ yes: true }) } })) }) };
  return { module, hidden };
}
