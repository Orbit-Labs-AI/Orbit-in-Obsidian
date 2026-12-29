import type { blockLimits } from "../../contracts/component.ts";

export const limits: typeof blockLimits = {
  characters: 8_192, lines: 60, values: 50, rows: 50, numbers: 6, places: 120, series: 5, blocks: 500, answer: 200_000, fields: 100, typed: 5_000,
};
