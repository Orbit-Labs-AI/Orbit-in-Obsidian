import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { git, noreply } from "../../../../orbit-collab-core/e2e/env.mjs";
import { createAdapter, installOrbitSwitch, readSharedNotes, type AdapterContext, type PeerAdapter } from "./app.ts";
import { PULL_BUDGET_MS, withinBudget } from "./budget.ts";
import { journeys } from "./journeys.ts";
import { machineTag } from "./machine.ts";
import { readReports, writeReport } from "./reports.ts";
import type { JourneyId, JourneyOrder, Look, Order, Report, ReportChecks, Step } from "./types.ts";

const ssh =
  "ssh -o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no -o ControlPath=none -o IdentityAgent=none -o UpdateHostKeys=no";

const remotePeer = process.argv[2] === "--remote";
const order: Order = JSON.parse(remotePeer ? Buffer.from(process.argv[3]!, "base64url").toString() : process.argv[2] ?? "");
const scratch = remotePeer ? tmpdir() : process.env.ORBIT_GATE_SCRATCH;
const pair = remotePeer ? order.run : process.env.ORBIT_GATE_ID;
if (!scratch || !pair || (!remotePeer && !process.env.ORBIT_GATE_OUT)) throw new Error("A peer needs an isolated pair directory");

class PeerAborted extends Error {}

const root = await mkdtemp(join(scratch, "two-host-"));
const out = remotePeer ? join(root, "reports") : process.env.ORBIT_GATE_OUT!;
const frames = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

function send(frame: object) {
  process.stdout.write(`ORBIT_PAIR ${JSON.stringify(frame)}\n`);
}

function say(journey: JourneyId, cue: string, place?: string) {
  console.error(`${order.login} [${journey}]: ${cue}`);
  send({ kind: "control", journey, cue, place });
}

async function hear(journey: JourneyId, cue: string): Promise<string> {
  for (;;) {
    const { value, done } = await frames.next();
    if (done) throw new Error(`the other Mac left before it said "${cue}" in ${journey}`);
    const frame = JSON.parse(value.slice("ORBIT_PAIR ".length));
    if (frame.kind === "control" && frame.cue === "abort") {
      throw new PeerAborted(String(frame.place ?? "the other Mac failed"));
    }
    if (frame.journey !== journey || frame.cue !== cue) {
      throw new Error(`the other Mac said "${frame.journey}:${frame.cue}" instead of "${journey}:${cue}"`);
    }
    return frame.place ?? "";
  }
}

async function waitForAbortAck(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return;
    const next = await Promise.race([
      frames.next(),
      new Promise<{ timeout: true }>(resolve => setTimeout(() => resolve({ timeout: true }), left)),
    ]);
    if ("timeout" in next || next.done) return;
    const frame = JSON.parse(next.value.slice("ORBIT_PAIR ".length));
    if (frame.kind === "control" && (frame.cue === "aborted" || frame.cue === "abort")) return;
  }
}

async function cloneVault(folder: string, home: string, remote: string, vault: string, useSsh: boolean): Promise<string> {
  const args = ["clone", "-q", "--branch", "collab"];
  if (useSsh) args.push("-c", `core.sshCommand=${ssh}`);
  args.push(remote, vault);
  await git(folder, args, home);
  for (const [key, value] of [
    ["user.name", order.login],
    ["user.email", noreply(order.login)],
    ["commit.gpgsign", "false"],
    ["core.autocrlf", "false"],
    ["core.hooksPath", ".git/hooks"],
  ] as const) {
    await git(vault, ["config", key, value], home);
  }
  return (await git(vault, ["rev-parse", "HEAD^{tree}"], home)).trim();
}

async function runJourney(entry: JourneyOrder): Promise<{ gone: boolean; portClosed: boolean }> {
  const spec = journeys[entry.journey];
  const folder = join(root, entry.journey);
  const home = join(folder, "home");
  const vault = join(folder, `vault-${order.login}`);
  const userdata = join(folder, "userdata");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, ".gitconfig"), "");

  let remote: string;
  let useSsh = false;
  if (order.seed) {
    const remotePath = await hear(entry.journey, "repo");
    useSsh = order.seed.host.length > 0;
    remote = order.seed.host + remotePath;
    const pushArgs = useSsh
      ? ["-c", `core.sshCommand=${ssh}`, "push", "-q", remote, "collab"]
      : ["push", "-q", remote, "collab"];
    await git(order.seed.repository, pushArgs, home);
    say(entry.journey, "seeded");
  } else {
    remote = join(folder, "shared.git");
    await git(folder, ["init", "-q", "--bare", "-b", "collab", remote], home);
    say(entry.journey, "repo", remote);
    await hear(entry.journey, "seeded");
  }

  let cloneRemote = remote;
  let localRemote: { link: string; target: string } | undefined;
  if (order.adapter === "orbit") {
    if (useSsh) {
      await writeFile(join(home, ".gitconfig"), `[core]\n\tsshCommand = ${ssh}\n`);
    } else {
      const link = join(folder, "remote-link.git");
      await symlink(remote, link);
      cloneRemote = link;
      localRemote = { link, target: remote };
    }
  }
  const tree = await cloneVault(folder, home, cloneRemote, vault, useSsh);
  const baseContext: AdapterContext = {
    login: order.login,
    ...(order.otherLogin ? { otherLogin: order.otherLogin } : {}),
    autoTrust: order.adapter === "orbit",
    home,
    vault,
    userdata,
    logFile: join(folder, "obsidian.log"),
    log: line => console.error(line),
    shots: order.shots === true,
    founding: order.seed !== undefined,
    useSsh,
    ...(useSsh ? { sshCommand: ssh } : {}),
    ...(localRemote ? { localRemote } : {}),
  };
  let adapter: PeerAdapter = createAdapter(order.adapter, baseContext);
  const adaptersUsed: ("dev23" | "orbit")[] = [order.adapter];

  const looks: Record<string, Look> = {};
  const shots: string[] = [];
  const checks: ReportChecks = {};
  let rememberedRevision = "";
  let rememberedRemote = "";
  let allGone = true;
  let allPortsClosed = true;

  const execute = async (step: Step) => {
    switch (step.do) {
      case "say":
        say(entry.journey, step.cue);
        return;
      case "hear":
        await hear(entry.journey, step.cue);
        return;
      case "look":
        looks[step.moment] = await adapter.look(spec.note);
        return;
      case "shot": {
        const file = await adapter.captureScreenshot(`${step.name}-${order.side}`);
        if (file) shots.push(file);
        return;
      }
      case "reviewConflict":
        looks[step.moment] = await adapter.reviewConflict(spec.note);
        return;
      case "chooseConflict": {
        const wording = entry.words.note;
        if (!wording) throw new Error(`${entry.journey} (${order.side}): missing planned wording to choose`);
        await adapter.chooseConflict(spec.note, wording);
        return;
      }
      case "closeConflict":
        await adapter.closeConflict();
        return;
      case "pause":
        await adapter.pauseSync();
        return;
      case "resume":
        await adapter.resumeSync();
        return;
      case "sync":
        await adapter.syncOnce();
        return;
      case "pull": {
        const outcome = await withinBudget(adapter.pull({ note: step.goal.vaultWide ? "" : spec.note, goal: step.goal, rememberedRevision }), PULL_BUDGET_MS);
        if (outcome === "late") console.error(`${order.login} [${entry.journey}]: the pull step gave up after ${PULL_BUDGET_MS} ms`);
        return;
      }
      case "cutoff":
        checks.cutOffReachedRemote = await adapter.cutOff();
        return;
      case "reconnect":
        await adapter.reconnect();
        return;
      case "edit": {
        const text = entry.words.note;
        if (!text) throw new Error(`${entry.journey} (${order.side}): missing planned note text`);
        await adapter.editNote(spec.note, step.anchor, text);
        return;
      }
      case "comment": {
        const text = entry.words.comment;
        if (!text) throw new Error(`${entry.journey} (${order.side}): missing planned comment text`);
        await adapter.postComment(spec.note, step.anchor, text);
        return;
      }
      case "reply": {
        const text = entry.words.comment;
        if (!text) throw new Error(`${entry.journey} (${order.side}): missing planned reply text`);
        await adapter.replyComment(text);
        return;
      }
      case "rememberRevision":
        rememberedRevision = await adapter.revision();
        return;
      case "rememberRemote":
        rememberedRemote = await adapter.remoteTip();
        return;
      case "quit": {
        const closed = await adapter.quit();
        allGone = allGone && closed.gone;
        allPortsClosed = allPortsClosed && closed.portClosed;
        return;
      }
      case "checkRemoteUnchanged": {
        const nowTip = await adapter.remoteTip();
        checks.remoteUnchangedBeforeReopen = Boolean(rememberedRemote) && nowTip === rememberedRemote;
        return;
      }
      case "reopen":
        await adapter.reopen({ openNote: spec.note, openQuote: spec.openQuote });
        return;
      case "waitAutoSync":
        await adapter.waitAutoSync();
        return;
      case "appendNote":
        await adapter.appendNote(step.path, step.text);
        return;
      case "createNote":
        await adapter.createNote(step.path, step.content);
        return;
      case "renameNote":
        await adapter.renameNote(step.from, step.to);
        return;
      case "moveFolder":
        await adapter.moveFolder(step.from, step.to);
        return;
      case "deleteNote":
        await adapter.deleteNote(step.path);
        return;
      case "createTask":
        await adapter.createTask(step.title);
        return;
      case "createDecision":
        await adapter.createDecision(step.question, step.options);
        return;
      case "finishTask":
        await adapter.finishTask(step.title);
        return;
      case "voteDecision":
        await adapter.voteDecision(step.question, step.option);
        return;
      case "answerReview":
        await adapter.answerReview(step.path, step.verdict);
        return;
      case "upgrade": {
        const left = await adapter.quit();
        allGone = allGone && left.gone;
        allPortsClosed = allPortsClosed && left.portClosed;
        if (step.adapter === "orbit") await installOrbitSwitch(vault);
        adapter = createAdapter(step.adapter, { ...baseContext, founding: step.founding === true });
        adaptersUsed.push(step.adapter);
        await adapter.start({ openNote: spec.note, openQuote: spec.openQuote });
        return;
      }
      case "commentText":
        await adapter.postComment(step.note, step.anchor, step.text);
        return;
      case "markLidClosed":
        if (step.side === "here") checks.hereLidClosed = true;
        else checks.miniLidClosed = true;
        return;
      case "lookVault":
        looks[step.moment] = await adapter.lookVault(step.readPaths);
        return;
      case "rights": {
        if (adapter.name !== "orbit") return;
        const evidence = await adapter.rights(step.check);
        checks.rights = { ...checks.rights, ...evidence };
        return;
      }
    }
  };

  try {
    if (order.seed) {
      await adapter.start({ openNote: spec.note, openQuote: spec.openQuote });
      await adapter.syncOnce();
      say(entry.journey, "started");
      await hear(entry.journey, "started");
    } else {
      await hear(entry.journey, "started");
      await git(vault, ["pull", "--ff-only", "origin", "collab"], home);
      await adapter.start({ openNote: spec.note, openQuote: spec.openQuote });
      await adapter.syncOnce();
      say(entry.journey, "started");
    }
    await adapter.trustPeer();
    await adapter.syncOnce();
    if (order.seed) {
      say(entry.journey, "trusted");
      await hear(entry.journey, "trusted");
    } else {
      await hear(entry.journey, "trusted");
      say(entry.journey, "trusted");
    }
    const steps = spec.buildSteps ? spec.buildSteps(entry, order.adapter)[order.side] : spec.steps[order.side];
    for (const step of steps) {
      await execute(step);
    }
    const gaps = adapter.unproven();
    const personId = await adapter.personId();
    const report: Report = {
      run: order.run,
      pair: pair ?? "",
      journey: entry.journey,
      side: order.side,
      seed: tree,
      person: await adapter.person(),
      ...(personId ? { personId } : {}),
      machine: machineTag(order.run),
      ownApp: await adapter.ownsApp(),
      adapter: adapter.name,
      adapters: adaptersUsed,
      ...(entry.orderSeed ? { orderSeed: entry.orderSeed } : {}),
      looks,
      ...(Object.keys(checks).length ? { checks } : {}),
      ...(gaps.length ? { unproven: gaps } : {}),
      ...(shots.length ? { shots } : {}),
    };
    if (!order.seed) {
      await hear(entry.journey, "done");
      if (order.adapter === "orbit") {
        const paths = entry.dayActions
          ? entry.dayActions.filter(action => action.kind === "edit-note" || action.kind === "new-note").map(action => action.path!)
          : [spec.note];
        report.shared = await readSharedNotes(remote, home, paths);
      }
    }
    const file = await writeReport(out, report);
    console.error(`${order.login} [${entry.journey}]: report ${file}`);
    if (order.seed) say(entry.journey, "done");
  } finally {
    const left = await adapter.quit();
    allGone = allGone && left.gone;
    allPortsClosed = allPortsClosed && left.portClosed;
  }
  return { gone: allGone, portClosed: allPortsClosed };
}

let pidsGone = true;
let portsClosed = true;
let currentJourney: JourneyId | null = null;
try {
  for (const entry of order.journeys) {
    currentJourney = entry.journey;
    const res = await runJourney(entry);
    pidsGone = pidsGone && res.gone;
    portsClosed = portsClosed && res.portClosed;
    if (remotePeer) {
      for (const report of await readReports({ mini: out }, [entry.journey])) send({ kind: "report", report });
    }
  }
} catch (error) {
  if (error instanceof PeerAborted) {
    console.error(`${order.login}: stopped because the other Mac failed: ${error.message}`);
    send({ kind: "control", journey: currentJourney ?? "", cue: "aborted", place: error.message });
  } else {
    console.error(`${order.login}: ${error instanceof Error ? error.stack : error}`);
    process.exitCode = 1;
    const reason = error instanceof Error ? error.message : String(error);
    send({ kind: "control", journey: currentJourney ?? "", cue: "abort", place: reason });
    await waitForAbortAck(60_000);
    await new Promise<void>(resolve => setTimeout(resolve, 5_000));
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  send({ kind: "cleanup", ok: !existsSync(root), pidsGone, portsClosed });
  process.stdin.destroy();
}
