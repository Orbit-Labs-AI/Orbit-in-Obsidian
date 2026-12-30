import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { openOrbitApp } from "../../e2e/app.ts";
import { buildDigest, peerBuildPath } from "../../kit/two-host/seed.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import {
  CONTENT, checkCloneGitPrivacy, pressFoundingDialog, pressSyncNow, runFounderAlone,
  runFounderConfirmJoiner, runFounderFinalChecks, runFounderTeamSetup, runJoinerWalk, runRecordsProof, type Channel,
} from "./found-team-walk.ts";
import type { PeerOrder } from "../delivery/two-macs.run.ts";

const SSH_CMD = "ssh -o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no -o ControlPath=none -o IdentityAgent=none -o UpdateHostKeys=no";
const RELAY = "ORBIT_PAIR ";
const order = JSON.parse(process.argv[2] ?? "{}") as PeerOrder;
if (order.candidate) process.env.ORBIT_APP_BUILD = await peerBuildPath(process.cwd(), order.candidate);
const role = order.role === "bob" ? "joiner" : "founder";
const zh = role === "founder";
const scratch = process.env.ORBIT_GATE_SCRATCH ?? tmpdir();
const outDir = process.env.ORBIT_GATE_OUT!;
const started = Date.now();
const shotsSent: string[] = [];
const log = (msg: string) => console.error("[found-" + role + " " + ((Date.now() - started) / 1000).toFixed(1) + "s] " + msg);

const frames: { cue: string; data: Record<string, unknown> }[] = [];
const waiters: { cue: string; resolve: (d: Record<string, unknown>) => void }[] = [];
const frameLines = createInterface({ input: process.stdin });
frameLines.on("line", line => {
  if (!line.startsWith(RELAY)) return;
  try {
    const msg = JSON.parse(line.slice(RELAY.length)) as { cue?: string; data?: Record<string, unknown> };
    const key = String(msg.cue ?? "");
    const i = waiters.findIndex(w => w.cue === key);
    if (i >= 0) { const [w] = waiters.splice(i, 1); w!.resolve(msg.data ?? {}); }
    else frames.push({ cue: key, data: msg.data ?? {} });
  } catch {}
});

const channel: Channel = {
  say(cue, data = {}) { process.stdout.write(RELAY + JSON.stringify({ kind: "control", cue, data }) + "\n"); },
  hear(cue) {
    const i = frames.findIndex(f => f.cue === cue);
    if (i >= 0) return Promise.resolve(frames.splice(i, 1)[0]!.data);
    return new Promise(resolve => { waiters.push({ cue, resolve }); });
  },
};

const shEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } as Record<string, string>;
const gitAt = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: { ...shEnv, HOME: process.env.HOME }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();

let session: Awaited<ReturnType<typeof openOrbitApp>> | null = null;
let bareRoot = "";
let ok = false;
let failure = "";
try {
  if (role === "joiner") {
    bareRoot = mkdtempSync(join(scratch, "found-bare-"));
    gitAt(bareRoot, "init", "-q", "--bare", "-b", "main", join(bareRoot, "team.git"));
    channel.say("bare-repo", { path: join(bareRoot, "team.git") });
  }

  const bareInfo = role === "founder" ? await channel.hear("bare-repo") : null;
  const remoteUrl = role === "founder" ? "peer-host:" + String(bareInfo!.path) : join(String(bareRoot), "team.git");

  session = await openOrbitApp({
    name: "found-peer-" + role,
    guide: true,
    deadlineMs: 480_000,
    seedFiles: role === "founder" ? {
      [CONTENT.note]: "# Shared note\n\nWe plan the spring budget together.\n",
      [CONTENT.privateNote]: "# Private note\n\n" + CONTENT.privateNoteBody + "\n",
      ".gitignore": ".obsidian/workspace.json\n.DS_Store\n",
    } : {},
  });
  if (order.candidate && await buildDigest(session.pluginDir) !== order.candidate.digest) {
    throw Error("Installed founding plugin differs from the tested input");
  }
  const vault = session.vault, home = session.home;
  const localGit = (...args: string[]) =>
    execFileSync("git", args, { cwd: vault, env: { ...shEnv, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(home, ".gitconfig") }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();

  gitAt(vault, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", role === "founder" ? "linlan" : "chenmo"], ["user.email", role === "founder" ? "linlan@users.noreply.github.com" : "chenmo@users.noreply.github.com"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]] as const) gitAt(vault, "config", k, v);
  gitAt(vault, "remote", "add", "origin", remoteUrl);
  if (role === "founder") {
    gitAt(vault, "config", "core.sshCommand", SSH_CMD);
    gitAt(vault, "add", ".gitignore", CONTENT.note, ".obsidian/community-plugins.json");
    gitAt(vault, "commit", "-qm", "init");
    gitAt(vault, "push", "-q", "-u", "origin", "main");
  }

  if (role === "founder") {
    await session.launch({ enableOrbit: true });
    const hand = new Hand((m, p) => session!.host.cdp!.send(m, p), outDir ? join(outDir, "founder-") : undefined, 10_000);
    await hand.run(l => { localStorage.setItem("language", l); }, "zh");
    await session.relaunch({ enableOrbit: true });
    await hand.until("kernel running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
    await pastFirstPage(hand);

    await runFounderAlone(hand, vault, { zh: true, vaultDir: vault, home });
    await runFounderTeamSetup(hand, vault, channel, {
      zh: true, vaultDir: vault, home,
      dialogFound: async () => { await pressFoundingDialog(hand, true, CONTENT.founderName); },
    });
    await runFounderConfirmJoiner(hand, true, channel);
    await runFounderFinalChecks(hand, true, channel, { zh: true, vaultDir: vault, home });
    await runRecordsProof(hand, true, channel, { vaultDir: vault, home, forges: false });
  } else {
    await channel.hear("team-ready");
    localGit("fetch", "-q", "origin");
    localGit("checkout", "-f", "-q", "-B", "main", "--track", "origin/main");
    writeFileSync(join(vault, ".obsidian/community-plugins.json"), JSON.stringify(["orbit"]));
    const appJsonPath = join(vault, ".obsidian/app.json");
    const appJson = JSON.parse(existsSync(appJsonPath) ? readFileSync(appJsonPath, "utf8") : "{}");
    appJson.settingsPopoutWindow = false;
    writeFileSync(appJsonPath, JSON.stringify(appJson));

    await session.launch({ enableOrbit: true });
    const hand = new Hand((m, p) => session!.host.cdp!.send(m, p), outDir ? join(outDir, "joiner-") : undefined, 10_000);
    await hand.run(l => { localStorage.setItem("language", l); }, "en");
    await session.relaunch({ enableOrbit: true });
    await hand.until("kernel running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));

    const jChan: Channel = { say: (c, d) => channel.say(c, d), hear: c => c === "team-ready" ? Promise.resolve({}) : channel.hear(c) };
    await runJoinerWalk(hand, false, jChan);
    await pressSyncNow(hand, false, 2);
    await checkCloneGitPrivacy(vault, home);
    await runRecordsProof(hand, false, jChan, { vaultDir: vault, home, forges: true });
    void randomUUID;
  }

  ok = true;
  log("role walk PASSED");
} catch (error) {
  failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
  if (session) {
    try {
      const logPath = join(session.root, "obsidian-1.log");
      if (existsSync(logPath)) failure += "\nobsidian log:\n" + readFileSync(logPath, "utf8").slice(-4000);
    } catch {}
  }
  console.error("FOUND PEER FAILED (" + role + "): " + failure);
  if (session) {
    try { await new Hand((m, p) => session!.host.cdp!.send(m, p), outDir ? join(outDir, role + "-") : undefined).picture("failed-" + role); } catch {}
  }
} finally {
  let proof = { ok: true, pidsGone: true, portsClosed: true };
  if (session) {
    try {
      const clean = await session.close();
      proof = { ok: clean.allPidsGone && clean.allPortsClosed && clean.dirGone, pidsGone: clean.allPidsGone, portsClosed: clean.allPortsClosed };
      if (!proof.ok) { ok = false; failure += "\nsession did not close cleanly " + JSON.stringify(clean); }
    } catch (e) { ok = false; failure += "\nclose error " + String(e); proof = { ok: false, pidsGone: false, portsClosed: false }; }
  }
  if (outDir) {
    const { readdirSync } = await import("node:fs");
    if (existsSync(outDir)) {
      for (const f of readdirSync(outDir)) if (/^[a-z0-9-]+\.png$/.test(f)) shotsSent.push(f);
    }
    writeFileSync(join(outDir, "report.json"), JSON.stringify({ run: order.run, side: order.side, role: order.role, ok, shots: shotsSent.sort(), seconds: (Date.now() - started) / 1000, failure }, null, 2) + "\n");
  }
  void relative;
  void mkdirSync;
  void rmSync;
  if (bareRoot && ok) rmSync(bareRoot, { recursive: true, force: true });
  process.stdout.write(RELAY + JSON.stringify({ kind: "cleanup", ...proof }) + "\n");
}
process.exit(ok ? 0 : 1);
