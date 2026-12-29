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

export type ShardOf = { index: number; of: number };
export type Share = { index: number; of: number; cases: AppCase[]; seconds: number };

export const shareCount = 10;
export const rehearsalShare = 4;
export const defaultSeconds = 12.8;
export const windowsCases: readonly string[] = [
  "test/e2e/crash-reopen.app.check.ts",
  "test/e2e/git-two.app.check.ts",
  "test/e2e/install-reopen.app.check.ts",
  "test/modules/agent/programs.app.check.ts",
  "test/modules/agent/seen.app.check.ts#restart",
  "test/modules/auth/keychain.app.check.ts",
  "test/modules/git/backup.app.check.ts",
  "test/modules/guard/versions.app.check.ts",
  "test/modules/identity/folders.app.check.ts",
  "test/modules/split/obsidian.app.check.ts",
  "test/modules/sync/sync.app.check.ts",
];

const measuredSeconds: Record<string, number> = {
  "test/e2e/crash-reopen.app.check.ts": 4.8,
  "test/e2e/install-reopen.app.check.ts": 7.8,
  "test/modules/agent/seen.app.check.ts#decide": 12.4,
  "test/modules/agent/seen.app.check.ts#given": 6.8,
  "test/modules/agent/seen.app.check.ts#hidden": 10.8,
  "test/modules/agent/seen.app.check.ts#restart": 9.2,
  "test/modules/agent/seen.app.check.ts#task": 7.2,
  "test/modules/alphaino/page.app.check.ts": 10.2,
  "test/modules/alphaino/passage.app.check.ts": 6.1,
  "test/modules/alphaino/shelf.app.check.ts": 10.8,
  "test/modules/anchor/anchor.app.check.ts": 7.0,
  "test/modules/auth/keychain.app.check.ts": 4.6,
  "test/modules/board/trash.app.check.ts#en": 14.6,
  "test/modules/board/trash.app.check.ts#zh": 16.3,
  "test/modules/board/views.app.check.ts": 16.1,
  "test/modules/card/card.app.check.ts": 9.8,
  "test/modules/card/change.app.check.ts": 5.2,
  "test/modules/cite/cite.app.check.ts": 12.9,
  "test/modules/comment/margin.app.check.ts": 15.7,
  "test/modules/comment/marks.app.check.ts": 19.4,
  "test/modules/comment/reading.app.check.ts": 11.1,
  "test/modules/comment/task.app.check.ts": 7.3,
  "test/modules/config/connected.app.check.ts#again": 9.6,
  "test/modules/config/connected.app.check.ts#find": 3.6,
  "test/modules/config/connected.app.check.ts#find-own": 3.3,
  "test/modules/config/connected.app.check.ts#first": 6.8,
  "test/modules/config/connected.app.check.ts#kept": 5.4,
  "test/modules/config/connected.app.check.ts#kept-own": 5.9,
  "test/modules/config/connected.app.check.ts#looks-en": 7.4,
  "test/modules/config/connected.app.check.ts#looks-zh": 9.1,
  "test/modules/config/connected.app.check.ts#off": 3.9,
  "test/modules/config/connected.app.check.ts#off-own": 4.1,
  "test/modules/config/connected.app.check.ts#ways-bar": 10.4,
  "test/modules/config/connected.app.check.ts#ways-ribbon": 7.4,
  "test/modules/detail/beside.app.check.ts": 6.8,
  "test/modules/detail/detail.app.check.ts#desk": 14.5,
  "test/modules/detail/detail.app.check.ts#history": 5.3,
  "test/modules/detail/detail.app.check.ts#judged": 7.1,
  "test/modules/detail/detail.app.check.ts#phone": 24.5,
  "test/modules/detail/detail.app.check.ts#tablet": 23.2,
  "test/modules/docmodel/docmodel.app.check.ts#desk": 25.6,
  "test/modules/docmodel/docmodel.app.check.ts#door": 42.9,
  "test/modules/docmodel/docmodel.app.check.ts#phone": 10.0,
  "test/modules/document/dialog.app.check.ts": 9.1,
  "test/modules/editor/editor-notes.app.check.ts": 9.3,
  "test/modules/editor/reading-marks.app.check.ts": 19.6,
  "test/modules/embed/embed.app.check.ts": 6.8,
  "test/modules/export/dialog.app.check.ts": 21.9,
  "test/modules/genui/figures.app.check.ts": 4.6,
  "test/modules/genui/form.app.check.ts": 7.0,
  "test/modules/graph/graph.app.check.ts": 6.6,
  "test/modules/guard/versions.app.check.ts": 10.7,
  "test/modules/history/timeline.app.check.ts": 14.0,
  "test/modules/identity/folders.app.check.ts": 12.3,
  "test/modules/identity/team.app.check.ts": 7.3,
  "test/modules/inbox/inbox.app.check.ts": 8.1,
  "test/modules/lifecycle/marks.app.check.ts": 5.6,
  "test/modules/lifecycle/menu.app.check.ts": 9.2,
  "test/modules/lint/lint.app.check.ts": 5.2,
  "test/modules/mention/buttons.app.check.ts": 4.6,
  "test/modules/mention/convert.app.check.ts": 5.9,
  "test/modules/mention/note.app.check.ts": 7.1,
  "test/modules/message/compose.app.check.ts": 14.6,
  "test/modules/project/project.app.check.ts": 9.5,
  "test/modules/search/door.app.check.ts#desktop": 6.8,
  "test/modules/search/door.app.check.ts#phone": 9.7,
  "test/modules/search/meaning.app.check.ts": 7.9,
  "test/modules/split/obsidian.app.check.ts": 5.7,
  "test/modules/sync/sync.app.check.ts": 8.5,
  "test/modules/system/build/version.app.check.ts": 44.8,
  "test/modules/system/care/device.app.check.ts": 6.5,
  "test/modules/system/guide/guide.app.check.ts": 19.9,
  "test/modules/system/reader/guide.app.check.ts": 9.0,
  "test/modules/task/repeat.app.check.ts": 6.9,
  "test/modules/template/template.app.check.ts": 6.2,
  "test/modules/transfer/takeover.app.check.ts": 17.1,
  "test/modules/ui/look.app.check.ts#first": 8.8,
  "test/modules/ui/look.app.check.ts#looks-en": 16.5,
  "test/modules/ui/look.app.check.ts#looks-zh": 18.0,
  "test/modules/ui/look.app.check.ts#own": 4.8,
  "test/modules/ui/look.app.check.ts#refused": 3.4,
  "test/modules/ui/look.app.check.ts#start": 9.7,
  "test/modules/ui/look.app.check.ts#updated": 4.7,
  "test/ui/rich-field/field.app.check.ts#can": 31.9,
  "test/ui/rich-field/field.app.check.ts#clicks": 63.4,
  "test/ui/rich-field/field.app.check.ts#cost": 17.6,
  "test/ui/rich-field/field.app.check.ts#files": 36.2,
  "test/ui/rich-field/field.app.check.ts#inplace": 28.5,
  "test/ui/rich-field/field.app.check.ts#internals": 31.8,
  "test/ui/rich-field/field.app.check.ts#session": 47.9,
  "test/ui/rich-field/field.app.check.ts#shapes": 28.2,
  "test/ui/rich-field/field.app.check.ts#strangers": 8.7,
  "test/ui/shell/obsidian.app.check.ts#detail": 5.0,
  "test/ui/shell/obsidian.app.check.ts#links": 2.9,
  "test/ui/shell/obsidian.app.check.ts#note": 3.0,
  "test/ui/shell/obsidian.app.check.ts#offered": 4.0,
  "test/ui/shell/obsidian.app.check.ts#restart": 9.9,
  "test/ui/shell/obsidian.app.check.ts#states": 3.7,
  "test/ui/shell/obsidian.app.check.ts#ways": 4.3,
  "test/ui/shell/places.app.check.ts": 5.0,
};

function caseKey(one: AppCase) {
  return one.part ? `${one.file}#${one.part}` : one.file;
}

export function secondsOf(one: AppCase) {
  return measuredSeconds[caseKey(one)] ?? defaultSeconds;
}

export function planShares(cases: readonly AppCase[], count: number): Share[] {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("--shard count must be a positive integer");
  const shares = Array.from({ length: count }, (_, at) => ({ index: at + 1, of: count, cases: [] as AppCase[], seconds: 0 }));
  const anchored = new Set<AppCase>();
  const rehearsal = shares[Math.min(rehearsalShare, count) - 1]!;
  for (const one of cases) {
    if (!windowsCases.includes(caseKey(one))) continue;
    anchored.add(one);
    rehearsal.cases.push(one);
    rehearsal.seconds += secondsOf(one);
  }
  const rest = cases.filter(one => !anchored.has(one)).sort((a, b) =>
    secondsOf(b) - secondsOf(a) || caseKey(a).localeCompare(caseKey(b)));
  for (const one of rest) {
    let at = 0;
    for (let i = 1; i < shares.length; i += 1) if (shares[i]!.seconds < shares[at]!.seconds) at = i;
    shares[at]!.cases.push(one);
    shares[at]!.seconds += secondsOf(one);
  }
  return shares;
}

export function parseShard(shard: string): ShardOf {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
  const index = Number(match?.[1]), of = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(index) || !Number.isSafeInteger(of) || index > of) {
    throw new Error("--shard takes a one-based index and count, e.g. 1/10");
  }
  return { index, of };
}

function shardOf(cases: readonly AppCase[], shard: string | undefined): readonly AppCase[] {
  if (shard === undefined) return cases;
  const { index, of } = parseShard(shard);
  return planShares(cases, of)[index - 1]!.cases;
}

export function workflowShards(ref: string): ShardOf[] {
  const chosen = ref === "ci/package-try" ? [rehearsalShare] : Array.from({ length: shareCount }, (_, at) => at + 1);
  return chosen.map(index => ({ index, of: shareCount }));
}

export function planText(cases: readonly AppCase[], count: number): string[] {
  const shares = planShares(cases, count);
  const lines = [`${count} shares by measured seconds (default ${defaultSeconds} s, rehearsal share ${Math.min(rehearsalShare, count)})`];
  for (const share of shares) {
    const mac = share.seconds / 120;
    const step = share.seconds / 40;
    const job = step + 1;
    const billed = Math.ceil(job);
    lines.push(`share ${share.index}/${share.of}: ${share.cases.length} cases, ${share.seconds.toFixed(1)} s, mac ${mac.toFixed(2)} min, step ${step.toFixed(2)} min, job ${job.toFixed(2)} min, billed ${billed} linux + ${billed * 2} windows`);
    lines.push("  " + share.cases.map(caseKey).sort().join(" "));
  }
  return lines;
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

if (import.meta.main) {
  try {
    const [command, argument] = process.argv.slice(2);
    if (command === "--shards") {
      process.stdout.write(JSON.stringify(workflowShards(argument ?? "")) + "\n");
    } else if (command === "--plan") {
      const count = argument === undefined ? shareCount : Number(argument);
      const cases = discoverApps(resolve(import.meta.dirname, ".."));
      for (const line of planText(cases, count)) console.log(line);
    } else {
      throw new Error("Usage: apps.ts --plan [count] | --shards <branch>");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
