import type { Words } from "../../../../src/kernel/index.ts";

export function called(en: string, zh: string): { name: Words; what: Words; says(): string } {
  const name = { en, zh };
  return { name, what: name, says: () => en };
}
