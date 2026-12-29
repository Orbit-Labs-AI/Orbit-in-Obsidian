import { execFileSync, spawn } from "node:child_process";
import { closeSync, copyFileSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { listProcesses, onInterrupt, stopProcessSync } from "../../orbit-collab-core/e2e/host.mjs";
import { paths } from "./imports.ts";

type Attempt = {
  seconds: number; exit: number | null; signal: NodeJS.Signals | null; timedOut: boolean; log: string; pictures: string[];
};
export type AppCase = { file: string; part: string | null };
export type Check = {
  file: string; part: string | null; state: "passed" | "moody" | "failed" | "missing"; why: string | null; tries: Attempt[];
};
type Options = {
  atOnce: number; on?: string | undefined; json?: string | undefined;
  packageDir?: string | undefined; shard?: string | undefined; previousDir?: string; selection?: readonly AppCase[];
};

const walk = "test/e2e/person.app.check.ts";
const elapsed = (start: number) => Math.round(performance.now() - start) / 1000;

function parts(api: API, dir: string, file: string): (string | null)[] {
  const lease = api.createSourceFile(file, readFileSync(join(dir, file), "utf8"));
  try {
    for (const statement of lease.sourceFile.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (!ts.isIdentifier(name) || name.text !== "appParts") continue;
        const array = initializer && ts.isAsExpression(initializer) ? initializer.expression : initializer;
        const names = array && ts.isArrayLiteralExpression(array)
          ? array.elements.map(item => ts.isStringLiteral(item) ? item.text : "") : [];
        if (!names.length || new Set(names).size !== names.length || names.some(name => !/^[\w-]+$/.test(name))) {
          throw new Error(`${file}: appParts must be a literal array of distinct part names`);
        }
        return names;
      }
    }
    return [null];
  } finally {
    lease.dispose();
  }
}

export function discoverApps(dir: string): AppCase[] {
  const files = paths(dir, "test/**/*.app.check.ts");
  if (!files.length) throw new Error("No .app.check.ts files found");
  const api = new API();
  try {
    return files.sort((a, b) => Number(b === walk) - Number(a === walk)).flatMap(file =>
      parts(api, dir, file).map(part => ({ file, part })),
    );
  } finally {
    api.close();
  }
}

function shardOf(cases: readonly AppCase[], shard: string | undefined) {
  if (shard === undefined) return cases;
  const [part, total] = shard.split("/").map(Number) as [number, number];
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(shard) || !Number.isSafeInteger(total) || part > total) {
    throw new Error("--shard takes a one-based index and count, e.g. 1/3");
  }
  return cases.filter((_, index) => index % total === part - 1);
}

function kill(pid: number, signal: NodeJS.Signals) {
  if (process.platform === "win32") {
    stopProcessSync(Math.abs(pid), { force: signal === "SIGKILL", tree: pid < 0 });
    return;
  }
  try { process.kill(pid, signal); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return;
    if (code === "EPERM") {
      const rows = execFileSync("ps", [process.platform === "darwin" ? "-axo" : "-eo", "pid=,pgid=,stat="], { encoding: "utf8", timeout: 1500 });
      const alive = rows.trim().split("\n").some(line => {
        const [id, group, state] = line.trim().split(/\s+/);
        return !/^Z|E/.test(state ?? "") && (pid < 0 ? Number(group) === -pid : Number(id) === pid);
      });
      if (!alive) return;
    }
    throw error;
  }
}

export async function launch(dir: string, args: string[], env: NodeJS.ProcessEnv, timeout: number, stop: AbortSignal, log: string) {
  stop.throwIfAborted();
  const start = performance.now();
  const fd = openSync(log, "wx+");
  try {
    const child = spawn(process.execPath, args, { cwd: dir, env, detached: true, stdio: ["ignore", fd, fd] });
    let timedOut = false;
    let force: NodeJS.Timeout | undefined;
    function terminate() {
      if (child.pid && !force) {
        kill(-child.pid, "SIGTERM");
        force = setTimeout(() => kill(-child.pid!, "SIGKILL"), 2000);
      }
    }
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeout);
    stop.addEventListener("abort", terminate, { once: true });
    try {
      const result = await new Promise<{ exit: number | null; signal: NodeJS.Signals | null }>((done, fail) => {
        child.once("error", fail);
        child.once("exit", (exit, signal) => done({ exit, signal }));
      });
      const size = fstatSync(fd).size;
      const bytes = Buffer.alloc(Math.min(size, 32_768));
      readSync(fd, bytes, 0, bytes.length, size - bytes.length);
      const lines = bytes.toString().trim().split("\n");
      const failures = lines.slice(0, -50).filter((line, index) => /^(?:✔|ORBIT_(?:RED|SWEEP) |SKIP )/.test(line) || failureLine.test(line) || (index > 0 && failureLine.test(lines[index - 1]!)));
      const tail = [...failures, ...lines.slice(-50)].join("\n");
      return { ...result, seconds: elapsed(start), timedOut, tail };
    } finally {
      clearTimeout(timer);
      clearTimeout(force);
      stop.removeEventListener("abort", terminate);
      if (child.pid && process.platform !== "win32") kill(-child.pid, "SIGKILL");
    }
  } finally {
    closeSync(fd);
  }
}

async function endProfileProcesses(profile: string): Promise<void> {
  const pids = new Set<number>();
  if (process.platform === "win32") {
    for (const row of await listProcesses()) {
      if (row.pid > 1 && row.command.includes("--user-data-dir=" + profile + sep)) pids.add(row.pid);
    }
  } else {
    const flags = process.platform === "darwin" ? ["-Eww", "-axo", "pid=,command="] : ["axeww", "-o", "pid=,command="];
    const out = execFileSync("ps", flags, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 5000 });
    const envPattern = new RegExp(`(?:ORBIT_E2E_TMP|TMPDIR)=${profile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`);
    for (const line of out.split("\n")) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!match) continue;
      const pid = Number(match[1]);
      if (pid > 1 && pid !== process.pid && (envPattern.test(line) || line.includes("--user-data-dir=" + profile))) pids.add(pid);
    }
  }
  for (const pid of pids) kill(pid, "SIGKILL");
  for (const end = Date.now() + 3000; pids.size > 0 && Date.now() < end;) {
    const waiting = [...pids].filter(pid => {
      try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
    });
    if (!waiting.length) return;
    await new Promise(done => setTimeout(done, 50));
  }
}

const failureLine = /^\s*(✖|FAIL|\w*Error[: ])/i;

function diagnosis(tail: string, attempt: Attempt) {
  if (attempt.timedOut) return "Timed out.";
  if (attempt.signal) return `Stopped by ${attempt.signal}.`;
  if (attempt.exit === 0) return "No result was printed.";
  const lines = tail.split("\n").map(line => line.trim()).filter(Boolean);
  return (lines.find(line => failureLine.test(line)) ?? lines.at(-1) ?? `Exited with ${attempt.exit}.`).slice(0, 400);
}

export async function runApps(dir: string, { atOnce, json, on = "desktop", packageDir, shard, previousDir, selection }: Options) {
  const start = performance.now();
  const startedAt = new Date().toISOString();
  const commit = process.env.ORBIT_COMMIT ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8", timeout: 3000 }).trim();
  if (!/^[a-f\d]{40}$/i.test(commit)) throw new Error("Expected ORBIT_COMMIT or a Git checkout with a full commit ID");
  const machine = process.env.ORBIT_GATE_MACHINE;
  const checks: Check[] = [];
  const run = { schema: 1, commit, platform: on === "android" ? on : process.platform, machine: machine === "mini" || machine === "here" ? machine : "other", startedAt, seconds: 0, state: "broken", checks };
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "orbit-apps-")));
  const build = packageDir ? resolve(dir, packageDir) : join(scratch, "build");
  const output = json ? dirname(resolve(json)) : scratch;
  const controller = new AbortController();
  const stop = controller.signal;
  const off = onInterrupt(signal => controller.abort(new Error(`Stopped by ${signal}.`)));
  const save = () => {
    run.seconds = elapsed(start);
    if (!json) return;
    const temp = resolve(json) + "." + basename(scratch);
    writeFileSync(temp, JSON.stringify(run, null, 2) + "\n");
    renameSync(temp, resolve(json));
  };
  const line = (check: Check) => console.log(`${check.state} ${check.file}${check.part ? " " + check.part : ""} ${check.tries.map(t => t.seconds + "s").join(", ")}${check.why ? ": " + check.why : ""}`);

  async function attempt(check: Check) {
    const file = check.file.slice("Obsidian/orbit/".length);
    const profile = mkdtempSync(join(scratch, "check-"));
    const shots = join(profile, "shots");
    mkdirSync(shots);
    const stem = `${basename(file, ".app.check.ts")}-${check.part ?? "all"}-${check.tries.length + 1}-${basename(profile)}`;
    const log = "logs/" + stem + ".txt";
    try {
      const env = {
        ...process.env, ORBIT_APP_HOST: on, ORBIT_E2E_TMP: profile, TMPDIR: profile, TMP: profile, TEMP: profile,
        ORBIT_APP_BUILD: build, ORBIT_BUILD_REF: commit, ORBIT_APP_PICTURES: shots,
      };
      if (previousDir) Object.assign(env, { ORBIT_PREVIOUS_BUILD: resolve(dir, previousDir) });
      const args = check.part ? [file, check.part] : [file];
      const { tail, ...result } = await launch(dir, args, env, on === "android" ? 300_000 : file === walk || file === "test/e2e/package/update.ts" || file === "test/ui/centre.app.check.ts" ? 320_000 : 210_000, stop, join(profile, "output"));
      const record: Attempt = { ...result, log, pictures: [] };
      check.tries.push(record);
      writeFileSync(join(output, log), tail + "\n");
      const red = !stop.aborted && !record.timedOut && record.exit !== null && record.exit !== 0;
      if (!stop.aborted && !record.timedOut && record.exit === 0 && tail) {
        check.state = check.tries.length === 1 ? "passed" : "moody";
      } else {
        check.why = stop.aborted ? stop.reason.message : diagnosis(tail, record);
        if (red && check.tries.length === 2) check.state = "failed";
        if (!json && tail) console.error(tail);
      }
      const passed = check.state === "passed" || check.state === "moody";
      const keep = packageDir && (file === walk || file.includes("/package/") || file.endsWith("touch.app.check.ts"));
      if (on === "android" || !passed || keep) {
        const pictures = paths(shots, "**/*.{png,jpg,jpeg,webp}");
        const chosen = passed && on !== "android" ? pictures.slice(0, 1) : pictures;
        for (const picture of chosen) {
          const dest = `pictures/${stem}-${record.pictures.length}-${basename(picture)}`;
          copyFileSync(join(shots, picture), join(output, dest));
          record.pictures.push(dest);
        }
      }
      if (red && check.tries.length === 1) return true;
      if (check.state === "passed") check.why = null;
      line(check);
      return false;
    } finally {
      save();
      try { await endProfileProcesses(profile); } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    }
  }

  try {
    mkdirSync(join(output, "logs"), { recursive: true });
    mkdirSync(join(output, "pictures"), { recursive: true });
    save();
    if (!Number.isSafeInteger(atOnce) || atOnce < 1) throw new Error("--at-once must be a positive integer");
    if (on !== "desktop" && on !== "android") throw new Error("--on must be desktop or android");
    const all = selection ?? discoverApps(dir);
    const eligible = on === "android" ? all.filter(check => check.file === "test/e2e/touch.app.check.ts" && check.part === "phone") : all;
    const planned = shardOf(eligible, shard);
    if (!planned.length) throw new Error(on === "android" ? "Android needs the phone touch check" : "No app checks selected");
    for (const { file, part } of planned) {
      if (!/^test\/(?:[\w-]+\/)*[\w.-]+\.ts$/.test(file) || (part !== null && !/^[\w-]+$/.test(part))) {
        throw new Error("Invalid app check: " + file);
      }
      checks.push({ file: "Obsidian/orbit/" + file, part, state: "missing", why: "Not run.", tries: [] });
    }
    save();
    if (!packageDir) {
      const built = await launch(dir, ["scripts/build.ts", "--out", build], process.env, 60_000, stop, join(scratch, "build.log"));
      stop.throwIfAborted();
      if (built.timedOut || built.exit !== 0) throw new Error("Build failed: " + built.tail.slice(-1500));
    }
    const retry = new Set<Check>();
    async function first(check: Check) {
      if (!stop.aborted && await attempt(check)) retry.add(check);
    }
    const drain = async (queue: Check[], limit: number, run: (check: Check) => Promise<unknown>) => {
      let index = 0;
      await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
        try {
          while (index < queue.length && !stop.aborted) await run(queue[index++]!);
        } catch (error) {
          controller.abort(error);
        }
      }));
    };
    const person = selection ? [] : checks.filter(check => check.file === "Obsidian/orbit/" + walk);
    for (const check of person) await first(check);
    await drain(checks.slice(person.length), atOnce, first);
    await drain(checks.filter(check => retry.has(check)), packageDir ? atOnce : 1, attempt);
    stop.throwIfAborted();
    run.state = checks.some(check => check.state === "failed") ? "failed" : checks.some(check => check.state === "missing") ? "broken" : "passed";
  } catch (error) {
    const reason: unknown = stop.aborted ? stop.reason : error;
    const why = (reason instanceof Error ? reason.message : String(reason)).split("\n")[0]!;
    console.error(error);
    for (const check of checks) if (!check.tries.length) { check.why = why; line(check); }
  } finally {
    off();
    rmSync(scratch, { recursive: true, force: true });
    save();
  }
  return run.state === "passed" ? 0 : run.state === "failed" ? 1 : 2;
}
