import type { About, PropertyValues } from "../../../../src/contracts/property.ts";
import type { Scheme } from "../../../../src/modules/property/parts.ts";

export const listOf = (value: unknown): string[] | null => value === undefined ? null : Array.isArray(value) ? value.map(String) : value === null ? [] : [String(value)];
/** What the rules of this module make of values, as far as people and agents are concerned. */
export const read = (path: string, scheme: Scheme, values: PropertyValues): About => ({
  path, added: null, updated: null, types: null, agents: listOf(values["Agent"]),
  people: scheme === "seven" ? { authors: listOf(values["Author"] ?? values["orbit_author"]), owner: listOf(values["Owner"])?.[0] ?? null, reviewers: listOf(values["Reviewer"]) } : null,
  unclear: Object.entries(values).filter(([, value]) => value === "?").map(([name]) => name),
});
