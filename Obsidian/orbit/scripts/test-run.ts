import { join, relative, sep } from "node:path";
import { run } from "node:test";

export type Fault = { readonly at: string; readonly name: string; readonly late: boolean; readonly text: string };
export type CaseVerdict = { readonly id: string; readonly result: "passed" | "failed" | "skipped" };
export type NamedCaseVerdict = CaseVerdict & { readonly name: string };
export type Measurement = { readonly durationMs: number; readonly peakMiB?: number };

export function limits(last: Measurement | undefined, coldMs: number, coldMiB = 2048) {
  return {
    ms: last?.durationMs ? Math.max(30_000, Math.ceil(last.durationMs * 3)) : coldMs,
    mib: last?.peakMiB ? Math.max(2048, Math.ceil(last.peakMiB * 1.5)) : coldMiB,
  };
}

export type Answer = {
  readonly peakMiB?: number;
  readonly file: string; readonly ms: number; readonly cases: number; readonly skipped: number; readonly faults: readonly Fault[];
  readonly tagged?: readonly NamedCaseVerdict[];
};
export type Red = { readonly at: string; readonly name: string; readonly cause: "wrong" | "hung"; readonly text: string };
export type Verdict = Measurement & {
  readonly file: string; readonly status: "pass" | "fail" | "skip" | "slow"; readonly cases: number; readonly skipped: number;
  readonly red?: readonly Red[]; readonly slow?: readonly string[]; readonly tagged?: readonly CaseVerdict[];
};
type Question = { readonly limit: number; readonly mib?: number; readonly signal: AbortSignal; readonly without?: readonly string[] };
type Told = {
  readonly type: string;
  readonly data: {
    readonly name: string; readonly nesting: number; readonly file?: string; readonly line?: number; readonly column?: number;
    readonly skip?: unknown; readonly todo?: unknown; readonly message?: string; readonly tags?: readonly string[];
    readonly details?: { readonly type?: string; readonly error?: Error & { readonly failureType?: string } };
  };
};

const guard = new URL("./test-guard.mjs", import.meta.url).href;
const guarded = /^The process guard ended .+?: (.+?) (?:while the test "(.*)" ran|outside every test)\.$/m;
const outOfTime = new Set(["testTimeoutFailure", "cancelledByParent", "testAborted"]);
const cancelled = new Set(["cancelledByParent", "testAborted"]);
const LINES = 12, WIDTH = 300, KEPT = 20_000, END = "the end of the file";

const short = (text: string) => text.split("\n").filter(line => line.trim()).slice(0, LINES).map(line => line.slice(0, WIDTH)).join("\n");
const endsWith = (name: string) => new RegExp(`${name.split(" > ").at(-1)!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

function words(error: Error) {
  const cause = error.cause instanceof Error ? error.cause : error;
  const place = cause.stack?.split("\n").find(line => /^\s+at .*[/\\]orbit[/\\](?:test|src|scripts)[/\\]/.test(line));
  return short(cause.message) + (place ? `\n${place.trim()}` : "");
}

const isLate = (error: Error & { readonly failureType?: string }) =>
  outOfTime.has(error.failureType ?? "") || (error.cause as { code?: unknown } | undefined)?.code === "ERR_TOO_LATE";

export async function ask(dir: string, file: string, { limit, mib = 2048, signal, without = [] }: Question): Promise<Answer> {
  const path = join(dir, file), began = performance.now(), faults: Fault[] = [], tagged: NamedCaseVerdict[] = [];
  let cases = 0, skipped = 0, printed = "";
  const placeOf = ({ file: declared = path, line = 1, column = 1 }: Told["data"]) => `${relative(dir, declared).split(sep).join("/")}:${line}:${column}`;
  const events: AsyncIterable<Told> = run({
    files: [path], cwd: dir, timeout: limit, signal, execArgv: ["--import", `${guard}?ms=${limit}&mib=${mib}`],
    testSkipPatterns: without.map(endsWith),
  });
  for await (const { type, data } of events) {
    if (type === "test:stderr") printed = (printed + data.message).slice(-KEPT);
    if (type !== "test:pass" && type !== "test:fail") continue;
    const error = data.details?.error;
    if (data.nesting === 0 && data.name === path) {
      if (!error || error.failureType === "subtestsFailed") continue;
      const [, why, name] = guarded.exec(printed) ?? [];
      const late = why?.startsWith("nothing has moved") ?? false;
      faults.push({ at: `${file}:1:1`, name: name ?? (late ? END : "the whole file"), late, text: why ?? short(printed || words(error)) });
      continue;
    }
    const suite = data.details?.type === "suite";
    if (!suite) cases += 1;
    const quiet = data.skip !== undefined || data.todo !== undefined;
    if (quiet) skipped += 1;
    else if (error && error.failureType !== "subtestsFailed") faults.push({ at: placeOf(data), name: data.name, late: isLate(error), text: words(error) });
    if (suite || !data.tags?.length) continue;
    const result: CaseVerdict["result"] = quiet ? "skipped"
      : type === "test:pass" ? "passed"
        : error && cancelled.has(error.failureType ?? "") ? "skipped"
          : "failed";
    for (const tag of new Set(data.tags)) tagged.push({ name: data.name, id: tag.toLowerCase(), result });
  }
  const peakMiB = Number(/ORBIT_PEAK (\d+)/.exec(printed)?.[1]);
  return { file, ms: Math.round(performance.now() - began), cases, skipped, faults, tagged, ...peakMiB ? { peakMiB } : {} };
}

function tagSummary(tagged: readonly NamedCaseVerdict[] = []): CaseVerdict[] {
  const results = new Map<string, CaseVerdict["result"]>();
  for (const { id, result } of tagged) {
    const previous = results.get(id);
    if (previous === "failed") continue;
    if (result === "failed") results.set(id, "failed");
    else if (result === "passed") results.set(id, "passed");
    else if (previous === undefined) results.set(id, "skipped");
  }
  return [...results].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, result]) => ({ id, result }));
}

const verdict = ({ file, ms, cases, skipped, tagged, peakMiB }: Answer, red: readonly Red[] = []): Verdict => ({
  file, status: red.length ? "fail" : cases > skipped ? "pass" : "skip", durationMs: ms, cases, skipped, ...peakMiB ? { peakMiB } : {},
  ...red.length ? { red } : {}, tagged: tagSummary(tagged),
});
const redOf = ({ at, name, late, text }: Fault): Red => ({ at, name, cause: late ? "hung" : "wrong", text });

/** Time alone proves nothing on a busy machine, and what follows a case that hangs may only be its trace: so both are asked again. */
export async function judge(first: Answer, again: (without: readonly string[]) => Promise<Answer>): Promise<Verdict> {
  if (!first.faults.some(({ late }) => late)) return verdict(first, first.faults.map(redOf));
  const alone = await again([]), hung = alone.faults.filter(({ late }) => late);
  if (!alone.faults.length) return { ...verdict({ ...first, tagged: alone.tagged ?? [] }), status: "slow", slow: first.faults.map(({ name }) => name) };
  if (!hung.length) return verdict({ ...first, tagged: alone.tagged ?? [] }, alone.faults.map(redOf));
  const others = hung.some(({ name }) => name !== END) ? await again(hung.map(({ name }) => name)) : alone;
  const rest = others.faults.filter(({ name }) => !hung.some(one => one.name === name));
  const hungNames = new Set(hung.map(({ name }) => name));
  const tagged = [...(others.tagged ?? []), ...(alone.tagged ?? []).filter(({ name }) => hungNames.has(name))];
  return verdict({ ...others, ms: first.ms, tagged }, [...hung, ...rest].map(redOf));
}

type Run = { readonly history?: ReadonlyMap<string, Measurement>; readonly atOnce: number; readonly limit: number; readonly signal: AbortSignal; readonly told: (verdict: Verdict) => void };

/** Tells each verdict as soon as it is known and gives back the files that were not judged, because SIGNAL ended the run. */
export async function runTests(dir: string, files: readonly string[], { atOnce, limit, signal, told: tell, history }: Run): Promise<string[]> {
  const queue = files.values(), doubtful: Answer[] = [], open = new Set(files);
  const budget = (file: string) => {
    const { ms, mib } = limits(history?.get(file), limit);
    return { limit: ms, mib, signal };
  };
  const told = (verdict: Verdict) => { if (open.delete(verdict.file)) tell(verdict); };
  const lane = async () => {
    for (const file of queue) {
      const answer = await ask(dir, file, budget(file));
      if (signal.aborted) return;
      if (answer.faults.some(({ late }) => late)) doubtful.push(answer);
      else told(await judge(answer, () => Promise.resolve(answer)));
    }
  };
  await Promise.all(Array.from({ length: atOnce }, lane));
  for (const first of doubtful) {
    const said = await judge(first, without => ask(dir, first.file, { ...budget(first.file), without }));
    if (signal.aborted) break;
    told(said);
  }
  return [...open];
}
