import type { Build, Fault, Message, Use, Why } from "../../../src/shared/usage.ts";

export const today = "2027-01-02";
export const builds: Readonly<Record<string, Build>> = {
  "0.1.0-dev.24": {
    version: "0.1.0-dev.24",
    operations: ["comment.create", "search.find", "task.create", "task.update"],
    modules: ["comment", "search", "task"],
    reasons: ["changed", "failed", "not-allowed", "stopped", "too-long"],
  },
  "0.1.0-dev.23": { version: "0.1.0-dev.23", operations: [], modules: [], reasons: [], ended: true },
};
export const buildOf = (version: string): Build | undefined => Object.hasOwn(builds, version) ? builds[version] : undefined;

const create: Use = { op: "task.create", who: "person", ms: [3, 1, 0, 0], bad: {}, fresh: true };
const find: Use = { op: "search.find", who: "agent", ms: [5, 2, 0, 1], bad: { failed: 1, "too-long": 1 }, fresh: false };
const fault: Fault = { in: "search.find", kind: "TypeError", at: ["1:623", "1:705", "1:599"], times: 1, fresh: true };
const full: Message = {
  v: 1, id: "8f14e45fceea167a5a36dedd4bea2543", day: "2027-01-01", version: "0.1.0-dev.24", app: "1.16", system: "mac",
  workspace: "team", carrier: "git", notes: 2, first: { day: true, week: false, month: true }, uses: [find, create], errors: [fault],
};
const quiet: Message = { ...full, first: { day: false, week: false, month: false }, uses: [], errors: [] };
const numbers = [...Array(300).keys()].map(n => String(n).padStart(3, "0"));

export const good: Readonly<Record<string, Message>> = {
  "a day with use and an error": full,
  "a day on which Orbit was only open": quiet,
  "the second message of a day with an update in it": { ...full, first: { day: false, week: false, month: false } },
  "the oldest day that is taken": { ...quiet, day: "2026-12-18" },
  "today, from a clock that runs ahead": { ...quiet, day: today },
  "an error without a frame of ours": { ...quiet, errors: [{ ...fault, in: "orbit", kind: "other", at: [] }] },
  "the same operation by a person and by itself": { ...quiet, uses: [{ ...create, who: "itself" }, create] },
};

type Bad = { readonly why: Why; readonly at: string; readonly body: unknown };
const without = (name: keyof Message): unknown => { const { [name]: _, ...rest } = full; return rest; };
const use = (more: object): unknown => ({ ...full, uses: [{ ...find, ...more }] });
const error = (more: object): unknown => ({ ...full, errors: [{ ...fault, ...more }] });

/** A text is sent as it stands, anything else as JSON. */
export const bad: Readonly<Record<string, Bad>> = {
  "too long": { why: "size", at: "", body: JSON.stringify(full) + " ".repeat(65_536) },
  "too long in bytes, not in letters": { why: "size", at: "", body: "\"" + "中".repeat(30_000) + "\"" },
  "too long in bytes by letters of four": { why: "size", at: "", body: "\"" + "🪐".repeat(16_400) + "\"" },
  "cut off": { why: "json", at: "", body: JSON.stringify(full).slice(0, -1) },
  "two messages": { why: "json", at: "", body: JSON.stringify(full) + "\n" + JSON.stringify(quiet) },
  "nested ten thousand deep": { why: "json", at: "", body: "[".repeat(10_000) },
  "empty": { why: "json", at: "", body: "" },
  "a list": { why: "form", at: "v", body: [full] },
  "nothing": { why: "form", at: "v", body: null },
  "nothing in place of a use": { why: "form", at: "uses[0]", body: { ...full, uses: [null] } },
  "a list in place of names": { why: "form", at: "first", body: { ...full, first: [] } },
  "a newer form": { why: "version", at: "v", body: { ...full, v: 2 } },
  "a form that never was": { why: "form", at: "v", body: { ...full, v: 0 } },
  "a form that is no number": { why: "form", at: "v", body: { ...full, v: "1" } },
  "a field missing": { why: "form", at: "", body: without("carrier") },
  "a field too many": { why: "form", at: "", body: { ...full, vault: "Family" } },
  "a hidden field": { why: "form", at: "", body: JSON.stringify(full).replace("{", "{\"__proto__\":{\"path\":\"a.md\"},") },
  "a device instead of a number for once": { why: "form", at: "id", body: { ...full, id: "a41c9e20-1b3e-4c91-8a11-90ef12a40011" } },
  "a version that nobody released": { why: "version", at: "version", body: { ...full, version: "0.1.0-dev.99" } },
  "a version named like a path": { why: "form", at: "version", body: { ...full, version: "../../builds/x" } },
  "a version that is no longer counted": { why: "ended", at: "version", body: { ...full, version: "0.1.0-dev.23" } },
  "a day that does not exist": { why: "form", at: "day", body: { ...full, day: "2026-02-30" } },
  "a moment instead of a day": { why: "form", at: "day", body: { ...full, day: "2027-01-01T09:14:00Z" } },
  "tomorrow": { why: "future", at: "day", body: { ...full, day: "2027-01-03" } },
  "a day that is closed": { why: "day", at: "day", body: { ...full, day: "2026-12-17" } },
  "the exact Obsidian": { why: "form", at: "app", body: { ...full, app: "1.16.2" } },
  "an Obsidian that never was": { why: "form", at: "app", body: { ...full, app: "00.000" } },
  "an Obsidian with a nought too many": { why: "form", at: "app", body: { ...full, app: "1.016" } },
  "the name of a computer": { why: "form", at: "system", body: { ...full, system: "Annas-MacBook" } },
  "the name of a workspace": { why: "form", at: "workspace", body: { ...full, workspace: "Orbit Labs" } },
  "an address as carrier": { why: "form", at: "carrier", body: { ...full, carrier: "git@example.org:a/b.git" } },
  "the exact number of notes": { why: "form", at: "notes", body: { ...full, notes: 1501 } },
  "first of the week, but not of the day": { why: "first", at: "first", body: { ...full, first: { day: false, week: true, month: false } } },
  "first as a number": { why: "form", at: "first.month", body: { ...full, first: { day: true, week: false, month: 1 } } },
  "an operation that nobody declared": { why: "unknown", at: "uses[0].op", body: use({ op: "task.salaries" }) },
  "a number for an operation": { why: "unknown", at: "uses[0].op", body: use({ op: 7 }) },
  "an operation with its input": { why: "unknown", at: "uses[0].op", body: use({ op: "search.find layoffs" }) },
  "a person's name": { why: "form", at: "uses[0].who", body: use({ who: "anna" }) },
  "exact calls": { why: "form", at: "uses[0].ms", body: use({ ms: [140, 0, 0, 0] }) },
  "three durations": { why: "form", at: "uses[0].ms", body: use({ ms: [1, 0, 0] }) },
  "used, but never called": { why: "form", at: "uses[0].ms", body: use({ ms: [0, 0, 0, 0] }) },
  "a reason in words": { why: "unknown", at: "uses[0].bad", body: use({ bad: { "Salary review.md is locked": 1 } }) },
  "five reasons": { why: "form", at: "uses[0].bad", body: use({ bad: { changed: 1, failed: 1, "not-allowed": 1, stopped: 1, "too-long": 1 } }) },
  "a reason that never came": { why: "form", at: "uses[0].bad", body: use({ bad: { failed: 0 } }) },
  "a use with a note": { why: "form", at: "uses[0]", body: use({ note: "a.md" }) },
  "the same use twice": { why: "order", at: "uses[1]", body: { ...full, uses: [create, create] } },
  "an operation that is new and not new": { why: "first", at: "uses[1].fresh", body: { ...full, uses: [{ ...create, who: "itself", fresh: false }, create] } },
  "uses out of order": { why: "order", at: "uses[1]", body: { ...full, uses: [create, find] } },
  "too many uses": { why: "form", at: "uses", body: { ...full, uses: [...numbers, "300"].map(n => ({ ...create, op: "task.x" + n })) } },
  "an error with its message": { why: "form", at: "errors[0]", body: error({ message: "cannot open Salary review.md" }) },
  "an error with a name of its own": { why: "form", at: "errors[0].kind", body: error({ kind: "SalaryReviewError" }) },
  "an error in an unknown place": { why: "unknown", at: "errors[0].in", body: error({ in: "save:Salary review.md" }) },
  "a frame with the function's name": { why: "form", at: "errors[0].at", body: error({ at: ["Salary review (plugin:orbit:1:705)"] }) },
  "a frame of another plugin": { why: "form", at: "errors[0].at", body: error({ at: ["plugin:dataview:1:705"] }) },
  "nine frames": { why: "form", at: "errors[0].at", body: error({ at: Array(9).fill("1:1") }) },
  "an error that never came": { why: "form", at: "errors[0].times", body: error({ times: 0 }) },
  "the same error twice": { why: "order", at: "errors[1]", body: { ...full, errors: [fault, fault] } },
  "too many errors": { why: "form", at: "errors", body: { ...full, errors: numbers.slice(0, 21).map(n => ({ ...fault, at: ["1:1" + n] })) } },
};

/** The largest message that has the right form, for the limit of the body. */
export const largest = (): { body: string; build: Build } => {
  const long = (n: string): string => ("module." + "o".repeat(60)).slice(0, 60) + n;
  const build: Build = { version: "100.100.100-dev.1000", operations: numbers.map(long), modules: ["m"], reasons: ["not-allowed", "on-its-way", "plan-changed", "person-only"] };
  const uses = build.operations.map((op): Use => ({ op, who: "person", ms: [5, 5, 5, 5], bad: Object.fromEntries(build.reasons.map(r => [r, 5 as const])), fresh: false }));
  const errors = numbers.slice(0, 20).map((n): Fault => ({ in: long("299"), kind: "QuotaExceededError", at: Array(8).fill("100000:10000" + n), times: 5, fresh: false }));
  return { build, body: JSON.stringify({ ...full, version: build.version, carrier: "obsidian-sync", uses, errors }) };
};
