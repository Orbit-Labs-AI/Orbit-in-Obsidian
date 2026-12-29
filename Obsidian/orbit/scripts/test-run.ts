import { join, relative, sep } from "node:path";
import { run } from "node:test";

export type Fault = { readonly at: string; readonly name: string; readonly late: boolean; readonly text: string };
export type Answer = { readonly file: string; readonly ms: number; readonly cases: number; readonly skipped: number; readonly faults: readonly Fault[] };
export type Red = { readonly at: string; readonly name: string; readonly cause: "wrong" | "hung"; readonly text: string };
export type Verdict = {
  readonly file: string; readonly status: "pass" | "fail" | "skip" | "slow"; readonly durationMs: number; readonly cases: number; readonly skipped: number;
  readonly red?: readonly Red[]; readonly slow?: readonly string[];
};
type Question = { readonly limit: number; readonly signal: AbortSignal; readonly without?: readonly string[] };
type Told = {
  readonly type: string;
  readonly data: {
    readonly name: string; readonly nesting: number; readonly file?: string; readonly line?: number; readonly column?: number;
    readonly skip?: unknown; readonly todo?: unknown; readonly message?: string;
    readonly details?: { readonly type?: string; readonly error?: Error & { readonly failureType?: string } };
  };
};

const guard = new URL("./test-guard.mjs", import.meta.url).href;
const guarded = /^The process guard ended .+?: (.+?) (?:while the test "(.*)" ran|outside every test)\.$/m;
const outOfTime = new Set(["testTimeoutFailure", "cancelledByParent", "testAborted"]);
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

export async function ask(dir: string, file: string, { limit, signal, without = [] }: Question): Promise<Answer> {
  const path = join(dir, file), began = performance.now(), faults: Fault[] = [];
  let cases = 0, skipped = 0, printed = "";
  const placeOf = ({ file: declared = path, line = 1, column = 1 }: Told["data"]) => `${relative(dir, declared).split(sep).join("/")}:${line}:${column}`;
  const events: AsyncIterable<Told> = run({
    files: [path], cwd: dir, timeout: limit, signal, execArgv: ["--import", guard],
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
    if (data.details?.type !== "suite") cases += 1;
    if (data.skip !== undefined || data.todo !== undefined) skipped += 1;
    else if (error && error.failureType !== "subtestsFailed") faults.push({ at: placeOf(data), name: data.name, late: isLate(error), text: words(error) });
  }
  return { file, ms: Math.round(performance.now() - began), cases, skipped, faults };
}

const verdict = ({ file, ms, cases, skipped }: Answer, red: readonly Red[] = []): Verdict => ({
  file, status: red.length ? "fail" : cases > skipped ? "pass" : "skip", durationMs: ms, cases, skipped, ...red.length ? { red } : {},
});
const redOf = ({ at, name, late, text }: Fault): Red => ({ at, name, cause: late ? "hung" : "wrong", text });

/** Time alone proves nothing on a busy machine, and what follows a case that hangs may only be its trace: so both are asked again. */
export async function judge(first: Answer, again: (without: readonly string[]) => Promise<Answer>): Promise<Verdict> {
  if (!first.faults.some(({ late }) => late)) return verdict(first, first.faults.map(redOf));
  const alone = await again([]), hung = alone.faults.filter(({ late }) => late);
  if (!alone.faults.length) return { ...verdict(first), status: "slow", slow: first.faults.map(({ name }) => name) };
  if (!hung.length) return verdict(first, alone.faults.map(redOf));
  const others = hung.some(({ name }) => name !== END) ? await again(hung.map(({ name }) => name)) : alone;
  const rest = others.faults.filter(({ name }) => !hung.some(one => one.name === name));
  return verdict({ ...others, ms: first.ms }, [...hung, ...rest].map(redOf));
}

type Run = { readonly atOnce: number; readonly limit: number; readonly signal: AbortSignal; readonly told: (verdict: Verdict) => void };

/** Tells each verdict as soon as it is known and gives back the files that were not judged, because SIGNAL ended the run. */
export async function runTests(dir: string, files: readonly string[], { atOnce, limit, signal, told: tell }: Run): Promise<string[]> {
  const queue = files.values(), doubtful: Answer[] = [], open = new Set(files);
  const told = (verdict: Verdict) => { if (open.delete(verdict.file)) tell(verdict); };
  const lane = async () => {
    for (const file of queue) {
      const answer = await ask(dir, file, { limit, signal });
      if (signal.aborted) return;
      if (answer.faults.some(({ late }) => late)) doubtful.push(answer);
      else told(await judge(answer, () => Promise.resolve(answer)));
    }
  };
  await Promise.all(Array.from({ length: atOnce }, lane));
  for (const first of doubtful) {
    const said = await judge(first, without => ask(dir, first.file, { limit, signal, without }));
    if (signal.aborted) break;
    told(said);
  }
  return [...open];
}
