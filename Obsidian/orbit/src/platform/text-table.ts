import { unpack } from "./worker.ts";

declare const ORBIT_PACKED_TEXT: string;
declare function ORBIT_TEXT_TABLE(rows: readonly unknown[], copy: (index: number) => unknown): void;

function clone(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clone);
  const result = { ...value } as Record<string, unknown>;
  for (const key of Object.keys(result)) result[key] = clone(result[key]);
  return result;
}

const rows: readonly unknown[] = JSON.parse(new TextDecoder().decode(unpack(ORBIT_PACKED_TEXT)));
ORBIT_TEXT_TABLE(rows, index => clone(rows[index]));
