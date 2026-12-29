import assert from "node:assert/strict";

const sizes = [[375, 812], [390, 844], [430, 932], [507, 1180], [678, 1024], [820, 1180], [1024, 1366], [1366, 1024]] as const;
export const matrix = ["light", "dark"].flatMap(theme => sizes.map(([width, height]) => ({ width, height, theme })));

type View = typeof matrix[number];
export function verify(view: View, result: View & { controls: number; errors: readonly string[] }) {
  assert.equal(result.errors.length, 0, result.errors.join("\n"));
  for (const key of ["width", "height", "theme"] as const) assert.equal(result[key], view[key], key);
  assert.ok(result.controls > 0, "no controls");
}
