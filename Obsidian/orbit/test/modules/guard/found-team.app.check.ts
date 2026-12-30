// Founding a team and reading what its members wrote, in the real Obsidian: node test/modules/guard/found-team.app.check.ts [zh|en] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { acquireProfileLease, openOrbitApp, OrbitAppSession, type OrbitAppSession as OrbitAppSessionType } from "../../e2e/app.ts";
import { prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { buildPlugin } from "../../../scripts/build.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import {
  CONTENT, checkCloneGitPrivacy, localChannel, pressSyncNow,
  pressFoundingDialog, runFounderAlone, runFounderConfirmJoiner, runFounderFinalChecks, runFounderTeamSetup, runJoinerWalk,
  runRecordsProof,
} from "./found-team-walk.ts";

export const appParts = ["zh", "en"] as const;

const { part: language, shots } = appCheckArgs(appParts);
const zh = language === "zh";
const orbitDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const tmpRoot = mkdtempSync(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-found-walk-"));
const shotsRoot = shots ?? join(tmpRoot, "shots");
const distDir = join(tmpRoot, "dist");
const remoteRoot = join(tmpRoot, "remote");
const remote = join(remoteRoot, "team.git");
const home = join(tmpRoot, "home");

mkdirSync(distDir, { recursive: true });
mkdirSync(remoteRoot, { recursive: true });
mkdirSync(home, { recursive: true });
const files = await buildPlugin(orbitDir);
for (const [name, data] of files) writeFileSync(join(distDir, name), data);
process.env.ORBIT_APP_BUILD = distDir;

const gitEnv = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }).trim();

git(remoteRoot, "init", "-q", "--bare", "-b", "main", remote);

let founder: OrbitAppSessionType | null = null;
let joiner: OrbitAppSessionType | null = null;
let failed = false;
const began = Date.now();
const stamp = (s: string) => console.log(((Date.now() - began) / 1000).toFixed(1) + "s [" + language + "] " + s);

try {
  founder = await openOrbitApp({
    name: "founder-" + language,
    tmp: tmpRoot,
    guide: true,
    deadlineMs: 420_000,
    seedFiles: {
      [CONTENT.note]: "# Shared note\n\nWe plan the spring budget together.\n",
      [CONTENT.privateNote]: "# Private note\n\n" + CONTENT.privateNoteBody + "\n",
      ".gitignore": ".obsidian/workspace.json\n.DS_Store\n",
    },
  });
  await git(founder.vault, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.name", "linlan"], ["user.email", "linlan@users.noreply.github.com"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]] as const) await git(founder.vault, "config", k, v);
  await git(founder.vault, "add", ".gitignore", CONTENT.note, ".obsidian/community-plugins.json");
  await git(founder.vault, "commit", "-qm", "init");
  await git(founder.vault, "remote", "add", "origin", remote);
  await git(founder.vault, "push", "-q", "-u", "origin", "main");

  await founder.launch({ enableOrbit: true });
  const fHand = new Hand((m, p) => founder!.host.cdp!.send(m, p), join(shotsRoot, language + "-f-"), 9000);
  await fHand.run(l => { localStorage.setItem("language", l); }, language);
  await founder.relaunch({ enableOrbit: true });
  await fHand.until("founder kernel running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
  await pastFirstPage(fHand);
  await fHand.run(() => { (window as any).app.changeTheme("moonstone"); });
  await fHand.run(() => new Promise<void>(r => requestAnimationFrame(() => r())));
  await sessionMetrics(founder, fHand);
  stamp("founder solo Obsidian ready");

  await runFounderAlone(fHand, founder.vault, { zh, vaultDir: founder.vault, home });
  stamp("founder wrote task, shared comment, private comment and draft while alone");

  const [fChan, jChan] = localChannel();
  let markReady!: () => void;
  const teamReady = new Promise<void>(done => { markReady = done; });
  const founderChain = (async () => {
    await runFounderTeamSetup(fHand, founder.vault, fChan, {
      zh, vaultDir: founder.vault, home,
      dialogFound: async () => { await pressFoundingDialog(fHand, zh, CONTENT.founderName); },
    });
    stamp("founder set up the team through the dialog and pushed to remote");
    markReady();
    await runFounderConfirmJoiner(fHand, zh, fChan);
    stamp("founder confirmed joiner device");
    await runFounderFinalChecks(fHand, zh, fChan, { zh, vaultDir: founder.vault, home });
    stamp("founder saw answer and remote git log is clean of private words");
    await runRecordsProof(fHand, zh, fChan, { vaultDir: founder!.vault, home, forges: false });
    stamp("founder's screen: her records stand under her name, the forged ones carry the sign");
  })();

  const joinerChain = (async () => {
    await teamReady;
    const jRoot = mkdtempSync(join(tmpRoot, "joiner-"));
    const cloneVault = join(jRoot, "vault"), jHome = join(jRoot, "home"), jUserdata = join(jRoot, "userdata");
    mkdirSync(jHome, { recursive: true });
    git(jRoot, "clone", "-q", "--branch", "main", remote, cloneVault);
    for (const [k, v] of [["user.name", "chenmo"], ["user.email", "chenmo@users.noreply.github.com"], ["commit.gpgSign", "false"], ["core.autocrlf", "false"]] as const) git(cloneVault, "config", k, v);
    mkdirSync(join(cloneVault, ".obsidian/plugins/orbit"), { recursive: true });
    for (const name of files.keys()) writeFileSync(join(cloneVault, ".obsidian/plugins/orbit", name), readFileSync(join(distDir, name)));
    writeFileSync(join(cloneVault, ".obsidian/community-plugins.json"), JSON.stringify(["orbit"]));
    const appJsonPath = join(cloneVault, ".obsidian/app.json");
    const appJson = JSON.parse(existsSync(appJsonPath) ? readFileSync(appJsonPath, "utf8") : "{}");
    appJson.settingsPopoutWindow = false;
    writeFileSync(appJsonPath, JSON.stringify(appJson));

    await prepareProfile(jUserdata);
    const lease = await acquireProfileLease(jUserdata, "joiner-" + language);
    joiner = new OrbitAppSession({
      name: "joiner-" + language, root: jRoot, vault: cloneVault, userdata: jUserdata, home: jHome,
      pluginDir: join(cloneVault, ".obsidian/plugins/orbit"), lease, build: founder!.build,
      deadlineAt: Date.now() + 420_000, guide: true, log: () => {},
    });
    await joiner.launch({ enableOrbit: true });
    const jHand = new Hand((m, p) => joiner!.host.cdp!.send(m, p), join(shotsRoot, language + "-j-"), 9000);
    await jHand.run(l => { localStorage.setItem("language", l); }, language);
    await joiner.relaunch({ enableOrbit: true });
    await jHand.until("joiner kernel running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
  await sessionMetrics(joiner, jHand);
    stamp("joiner clone Obsidian launched");

    await runJoinerWalk(jHand, zh, jChan);
    stamp("joiner saw task and comment, answered, founder sees answer");
    await pressSyncNow(jHand, zh, 2);
    await checkCloneGitPrivacy(cloneVault, jHome);
    stamp("clone git log -p --all has shared work and no private words");
    await runRecordsProof(jHand, zh, jChan, { vaultDir: cloneVault, home: jHome, forges: true });
    stamp("joiner's screen: her records stand under her name, the forged ones carry the sign");
  })();

  await Promise.all([founderChain, joinerChain]);
  stamp("ALL WALK STEPS DONE");

  const fSess = founder as OrbitAppSessionType | null;
  const fCons = (fSess?.host.consoleErrors ?? []).filter((e: string) => /orbit/i.test(e));
  const jSess = joiner as OrbitAppSessionType | null;
  const jCons = (jSess?.host.consoleErrors ?? []).filter((e: string) => /orbit/i.test(e));
  assert.deepEqual(fCons, [], "founder console errors");
  assert.deepEqual(jCons, [], "joiner console errors");
  stamp("ALL PASSED");
} catch (error) {
  failed = true;
  console.error("WALK FAILED: " + (error instanceof Error ? error.stack : String(error)));
  for (const [tag, sess] of [["founder", founder], ["joiner", joiner]] as const) {
    if (!sess) continue;
    try { await new Hand((m, p) => sess.host.cdp!.send(m, p), join(shotsRoot, language + "-" + tag + "-")).picture("failed-state"); } catch (e) { console.error("picture failed", e); }
  }
} finally {
  for (const [label, s] of [["founder", founder], ["joiner", joiner]] as const) {
    if (!s) continue;
    try {
      const clean = await s.close();
      if (!clean.allPidsGone || !clean.dirGone) { failed = true; console.error(label + " did not close cleanly", JSON.stringify(clean)); }
    } catch (e) { failed = true; console.error(label + " close error", e); }
  }
  if (!failed) rmSync(tmpRoot, { recursive: true, force: true });
  else console.log("ARTIFACTS KEPT AT " + tmpRoot + " and pictures in " + shotsRoot);
}
process.exit(failed ? 1 : 0);

async function sessionMetrics(s: OrbitAppSessionType, hand: Hand): Promise<void> {
  await s.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 820, deviceScaleFactor: 1, mobile: false });
  await hand.run(() => (window as any).app.changeTheme("moonstone"));
  await hand.run(() => new Promise<void>(r => setTimeout(r, 250)));
}
