import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, globSync } from "node:fs";
import { join } from "node:path";
import { cpus, release, totalmem } from "node:os";
import { createEnv, git, noreply, prepareProfile } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host, profileProcesses, type E2EDevice } from "../../../orbit-collab-core/e2e/host.mjs";
import { allocateLoopbackPort } from "../../test/e2e/app.ts";
import { Hand, pastFirstPage } from "../../test/e2e/hand.ts";
import { writePlugin } from "../build.ts";
import { compileMeter, exclusive, memory, settled, untilBusy, type Meter } from "./machine.ts";
import { actions } from "./actions.ts";
import { candidateTasks, legacyTasks, thousand } from "./tasks.ts";
import { idle, probe } from "./idle.ts";
import { budgets, summarize } from "./summary.ts";
import type { packages } from "./size.ts";

type Packages = Awaited<ReturnType<typeof packages>>;
export const order = ["legacy", "candidate", "bare"] as const;
export type Variant = typeof order[number];
export interface Plan { mode: "start" | "exercise" | "board" | "closed" | "verify"; runs: number; minutes: number; variants: readonly Variant[] }

async function seed(root: string) {
  const { remote } = await createEnv({ devices: [], fixture: "teamhub", tmp: root });
  const dir = join(root, "seed");
  await git(root, ["clone", "-q", remote, dir], root);
  await git(dir, ["rm", "-q", "--", "*.md"], root);
  const notes = join(dir, "Notes");
  mkdirSync(notes);
  const count = 1000;
  for (let n = 0; n < count; n++) {
    writeFileSync(join(notes, "Draft " + n + ".md"), "---\nAuthor: [maint]\n---\n\n# Draft " + n + "\n\n" +
      ("The next page is [[Draft " + (n + 1) % count + "]]. An offline Orbit measurement.\n\n").repeat(16));
  }
  await git(dir, ["add", "Notes"], root);
  await git(dir, ["-c", "user.name=maint", "-c", "user.email=" + noreply("maint"), "commit", "-qm", "Synthetic notes"], root);
  await git(dir, ["push", "-q", "origin", "collab"], root);
  return remote;
}

async function profile(root: string, seed: string, build: Packages, variant: Variant) {
  const dir = mkdtempSync(join(root, "run-"));
  const vault = join(dir, "vault-cost"), home = join(dir, "h"), userdata = join(dir, "profile");
  mkdirSync(home);
  writeFileSync(join(home, ".gitconfig"), "");
  await prepareProfile(userdata);
  const remote = join(dir, "remote.git");
  await git(dir, ["clone", "-q", "--bare", seed, remote], home);
  await git(dir, ["clone", "-q", remote, vault], home);
  await git(vault, ["config", "user.name", "maint"], home);
  await git(vault, ["config", "user.email", noreply("maint")], home);
  const ids = variant === "legacy" ? [...build.team.keys()] : variant === "candidate" ? ["orbit"] : [];
  if (variant !== "legacy") {
    for (const path of [".obsidian/plugins", "Tools/obsidian", "Collaboration/team", "Collaboration/store.json", "Collaboration/records"]) {
      rmSync(join(vault, path), { recursive: true });
    }
    writeFileSync(join(vault, ".obsidian/community-plugins.json"), JSON.stringify(ids));
    for (const id of ids) writePlugin(join(vault, ".obsidian/plugins", id), build.current.get(id)!);
  }
  const corpus = createHash("sha256");
  const files = globSync("**/*.md", { cwd: vault }).sort();
  if (files.length !== 1000) throw new Error("Unexpected notes in the synthetic fixture");
  for (const file of files) corpus.update(file).update(readFileSync(join(vault, file)));
  return { dir, ids, corpus: corpus.digest("hex"), device: { name: variant, home, userdata, vault, port: 0, log: join(dir, "obsidian.log") } };
}

async function answer(host: Host, meter: Meter, variant: Variant, ids: string[]) {
  const ready = await host.waitFor(async (variant: Variant, ids: string[]) => {
    const { app } = window as any;
    if (!app.workspace.layoutReady || ids.some(id => !app.plugins.plugins[id]?._loaded)) return null;
    if (variant === "candidate") {
      const plugin = app.plugins.plugins.orbit;
      await plugin.ready;
      if (!plugin.running || !app.commands.commands["orbit:board.open"]) return null;
      const { orbit } = plugin.running;
      await orbit.me.call(orbit.named("task.list"), { in: "all" });
    } else if (variant === "legacy") {
      const board = app.plugins.plugins["orbit-board"];
      if (!board.provider() || !app.commands.commands["orbit-board:open-board"]) return null;
      await board.readyProvider();
      if (!board.snapshot().available || board.snapshot().loading) return null;
    } else if (Object.keys(app.plugins.plugins).length) throw new Error("Unexpected plugin on the bare profile");
    const ready = performance.timeOrigin + performance.now();
    const created = (window as any).require("@electron/remote").process.getCreationTime();
    return { created, answerMs: Math.round(ready - created) };
  }, [variant, ids], { interval: 20, timeout: 30_000, label: variant + " answers" });
  if (!ready) throw new Error(variant + " did not answer");
  await host.waitFor(() => {
    const { vault, metadataCache } = (window as any).app;
    return vault.getMarkdownFiles().every((file: unknown) => !!metadataCache.getFileCache(file));
  }, [], { timeout: 30_000, interval: 100, label: "all Markdown indexed" });
  const quiet = await settled(host, meter);
  return { ...ready, quiet };
}

async function launch(host: Host, meter: Meter, variant: Variant, ids: string[], cold: boolean, counted = false) {
  await host.launch({ earlyAttach: counted });
  await host.openVault();
  const [enabled, { created, answerMs, quiet }] = await Promise.all([
    cold && ids.length ? host.enablePlugins(ids) : undefined,
    answer(host, meter, variant, ids),
  ]);
  if (enabled && (!enabled.settled || enabled.enabled.length !== ids.length)) throw new Error("Incomplete enable: " + JSON.stringify(enabled));
  if (!(created > 0 && answerMs > 0)) throw new Error("No application process timestamp");
  const state = await host.eval(async () => {
    const w = window as any;
    const report = JSON.parse(await w.handleCli(["dev:startup", "format=json"]));
    return { usable: performance.timeOrigin + report.total, notes: w.app.vault.getMarkdownFiles().length,
      version: navigator.userAgent.match(/obsidian\/\S+/i)?.[0] };
  });
  if (state.notes < 1000 || !Number.isFinite(state.usable)) throw new Error("Wrong corpus or no Obsidian startup report: " + JSON.stringify(state));
  const after = await memory(host, meter);
  if (cold) {
    if (variant === "candidate") await pastFirstPage(new Hand((method, args) => host.cdp!.send(method, args)));
    await host.eval(() => (window as any).require("@electron/remote").getCurrentWebContents().session.flushStorageData());
  }
  return { ...after, usableMs: Math.round(state.usable - created), answerMs, quietMs: Math.round(quiet.start - created),
    proofMs: quiet.observedUntil - quiet.start, notes: state.notes, version: state.version };
}

async function withApp<T>(device: E2EDevice, run: (host: Host) => Promise<T>, count = false) {
  device.port = await allocateLoopbackPort();
  const host = new Host(device, { probe: count ? probe : "" });
  try { return await run(host); }
  finally {
    if (host.pid) {
      const quit = await host.quit();
      if (!quit.gone || !quit.portClosed || (await profileProcesses(device.userdata)).length) throw new Error("Incomplete cleanup: " + JSON.stringify(quit));
    }
  }
}

export async function measure(root: string, build: Packages, plan: Plan) {
  const meter = compileMeter(root), original = await seed(root);
  type Row = {
    variant: Variant; round: number;
    cold: Awaited<ReturnType<typeof launch>>; warm: Awaited<ReturnType<typeof launch>>;
    quiet?: Awaited<ReturnType<typeof idle>>;
    exercise?: Awaited<ReturnType<typeof actions>>;
  };
  const rows: Row[] = [];
  const queued: { fixture: Awaited<ReturnType<typeof profile>>; row: Row }[] = [];
  const verify = plan.mode === "verify", exercising = plan.mode === "exercise" || verify;
  const board = plan.mode === "board", counting = board || plan.mode === "closed";
  const isolated = <T extends object>(device: E2EDevice, work: () => Promise<T>) => verify ? work() : exclusive(device.userdata, work);
  let corpus: string | undefined;
  let trial: { round: number; variant: Variant; phase: string } | undefined;
  const rejected = await untilBusy(async () => {
    for (let round = 1; round <= plan.runs; round++) for (const variant of plan.variants) {
      trial = { round, variant, phase: "launch" };
      const fixture = await profile(root, original, build, variant);
      const { device, ids } = fixture;
      corpus ??= fixture.corpus;
      if (corpus !== fixture.corpus) throw new Error("Markdown differs between vaults");
      const row = await isolated(device, async () => {
        const cold = await withApp(device, async host => {
          const opened = await launch(host, meter, variant, ids, true);
          if (variant === "candidate" && plan.mode !== "start") await candidateTasks(host);
          return opened;
        });
        if (variant === "legacy" && plan.mode !== "start") await legacyTasks(device);
        return withApp(device, async host => {
          const warm = await launch(host, meter, variant, ids, false, counting || verify);
          const result: Row = { round, variant, cold, warm };
          if (board) await actions(host, meter, 0, true);
          if (counting && !board && variant !== "bare") await thousand(host);
          if (counting || verify) result.quiet = await idle(host, meter, board, verify ? 1000 : plan.minutes * 60_000);
          return result;
        }, counting || verify);
      });
      if (!verify) console.error(JSON.stringify(row));
      rows.push(row);
      if (exercising) queued.push({ fixture, row });
      else rmSync(fixture.dir, { recursive: true, force: true });
    }
    for (const { fixture, row } of queued) {
      trial = { round: row.round, variant: row.variant, phase: "exercise" };
      const { device, ids, dir } = fixture;
      row.exercise = await isolated(device, () => withApp(device, async host => {
        await launch(host, meter, row.variant, ids, false);
        const exercise = await actions(host, meter, verify ? 1 : 20);
        if (!exercise) throw new Error("No action measurements for " + row.variant);
        return exercise;
      }));
      console.error(verify ? "Verified " + row.variant + ": " + Object.keys(row.exercise.times).join(", ") :
        JSON.stringify({ round: row.round, variant: row.variant, exercise: row.exercise }));
      rmSync(dir, { recursive: true, force: true });
    }
  });
  if (verify) return { verified: plan.variants };
  const observations = rows.map(({ variant, cold, warm, quiet, exercise }) => {
    const values: Record<string, number> = {};
    if (!counting) for (const [phase, start] of Object.entries({ cold, warm })) {
      for (const key of ["usableMs", "answerMs", "quietMs", "heap", "footprint"] as const) values[phase + "." + key] = start[key];
    }
    if (exercise?.drawn) values.boardElements = exercise.drawn.elements;
    if (exercise) for (const [name, interval] of Object.entries(exercise.times)) {
      values[name + ".visibleMs"] = interval.visibleMs;
      values[name + ".blockMs"] = interval.blockMs;
    }
    if (quiet) {
      const { cpuMs, childMs, programs, reads, wakeups, interrupts } = quiet;
      Object.assign(values, { cpuMs: cpuMs + childMs, programs, reads, wakeups, interrupts });
    }
    const window = quiet ?? exercise;
    if (window) {
      values.retainedHeap = window.after.heap;
      values.retainedFootprint = window.after.footprint;
      values.heapGrowth = window.after.heap - window.before.heap;
      values.footprintGrowth = window.after.footprint - window.before.footprint;
    }
    return { variant, values };
  });
  const summary = summarize(observations, budgets(exercising, plan.minutes));
  const machine = { model: cpus()[0]?.model, cores: cpus().length, memory: totalmem(), system: release() };
  return { machine, corpus, plan, rows, summary, ...counting && { observations }, ...rejected && { rejected: { ...trial, reason: rejected } } };
}
