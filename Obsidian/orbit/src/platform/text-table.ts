import { unpack } from "./worker.ts";

type ReadRow = (index: number) => unknown;

declare const ORBIT_PACKED_TEXT: readonly [string, string];
declare function ORBIT_TEXT_TABLE(immediate: ReadRow, nested: ReadRow): void;

function clone(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clone);
  const result = { ...value } as Record<string, unknown>;
  for (const key of Object.keys(result)) result[key] = clone(result[key]);
  return result;
}

function reader(packed: string): ReadRow {
  let rows: readonly unknown[] | undefined;
  return index => {
    rows ??= JSON.parse(new TextDecoder().decode(unpack(packed))) as readonly unknown[];
    return clone(rows[index]);
  };
}

const [immediate, nested] = ORBIT_PACKED_TEXT;
ORBIT_TEXT_TABLE(reader(immediate), reader(nested));
