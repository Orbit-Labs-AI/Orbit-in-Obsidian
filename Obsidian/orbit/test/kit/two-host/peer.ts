import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { git, noreply, prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host, listProcesses, ownsProcess } from "../../../../orbit-collab-core/e2e/host.mjs";
import {
  actor, openAndPlaceCursor, pauseSync, pluginRequest, pollUntil, resumeSync, runCommand, syncNow, waitSynced
} from "../../../../orbit-collab-core/e2e/lib.mjs";
import type { Look, Moment, Report, Side } from "./judge.ts";
import { machineTag } from "./machine.ts";

export interface Order {
  side: Side;
  run: string;
  login: string;
  words: string;
  seed?: { repository: string; host: string };
}

interface Thread {
  id: string;
  heads: string[];
  comments: { id: string; parentId: string | null; author: string; body: string }[];
}

type Word = "ready" | "posted" | "answered" | "done";

const note = "产品与研发/协作测试/并发编辑.md";
const passage = "春天的早晨，团队在讨论第一段的内容。";
const agent = { harness: "E2E Harness", model: "Model X" };
const ssh =
  "ssh -o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no -o ControlPath=none -o IdentityAgent=none -o UpdateHostKeys=no";

const order: Order = JSON.parse(process.argv[2] ?? "");
const { ORBIT_GATE_SCRATCH: scratch, ORBIT_GATE_ID: pair } = process.env;
if (!scratch || !pair) throw new Error("a peer runs only inside gate pair");

const folder = await mkdtemp(join(scratch, "two-host-"));
const home = join(folder, "home");
const vault = join(folder, `vault-${order.login}`);
const userdata = join(folder, "userdata");

const frames = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

function send(frame: object) {
  process.stdout.write(`ORBIT_PAIR ${JSON.stringify(frame)}\n`);
}

function say(word: Word, place?: string) {
  console.error(`${order.login}: ${word}`);
  send({ kind: "control", word, place });
}

async function hear(word: Word): Promise<string> {
  const { value, done } = await frames.next();
  if (done) throw new Error(`the other Mac left before it said "${word}"`);
  const frame = JSON.parse(value.slice("ORBIT_PAIR ".length));
  if (frame.word !== word) throw new Error(`the other Mac said "${frame.word}" instead of "${word}"`);
  return frame.place ?? "";
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function clone(remote: string): Promise<string> {
  await git(folder, ["clone", "-q", "--branch", "collab", "-c", `core.sshCommand=${ssh}`, remote, vault], home);
  for (const [key, value] of [["user.name", order.login], ["user.email", noreply(order.login)], ["commit.gpgsign", "false"]] as const) {
    await git(vault, ["config", key, value], home);
  }
  return (await git(vault, ["rev-parse", "HEAD^{tree}"], home)).trim();
}

async function start(host: Host) {
  const plugins: string[] = JSON.parse(await readFile(join(vault, ".obsidian/community-plugins.json"), "utf8"));
  await prepareProfile(userdata);
  await host.launch();
  await host.openVault();
  const { missing } = await host.enablePlugins(plugins);
  if (missing.length) throw new Error(`plugins that did not start: ${missing.join(", ")}`);
  await host.verifyRecorder();
  await waitSynced(host, 90_000);
  await request(host, { operation: "workspace.scan" });
  await openAndPlaceCursor(host, note, passage);
  await runCommand(host, "orbit-comments:show-sidebar");
}

async function ownsApp(host: Host): Promise<boolean> {
  const { port } = host.device;
  const listener = Number(execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }));
  const process = (await listProcesses()).find(row => row.pid === listener);
  const base = await host.eval(() => (window as unknown as { app: { vault: { adapter: { basePath: string } } } }).app.vault.adapter.basePath);
  return listener === host.pid && process !== undefined && ownsProcess(process.command, userdata) && base === vault;
}

async function request<T>(host: Host, body: object): Promise<T> {
  const answer = await pluginRequest(host, "orbit-identity", body);
  if (!answer.ok) throw new Error(`the app refused ${JSON.stringify(body)}: ${answer.error}`);
  return answer.value as T;
}

const threads = async (host: Host) =>
  (await request<{ threads: Thread[] }>(host, { operation: "comment.threads", state: "all", document: "any" })).threads;

const wordsInPane = (host: Host) =>
  host.eval(() =>
    [...document.querySelectorAll<HTMLElement>('.workspace-leaf-content[data-type="orbit-comments-sidebar"] .orbit-discussion-comment')]
      .filter(row => row.getClientRects().length > 0)
      .map(row => row.querySelector(".orbit-discussion-text")?.textContent?.trim() ?? "")
  );

async function look(host: Host): Promise<Look> {
  const found = await threads(host);
  const comments = found.flatMap(thread =>
    thread.comments.map(({ id, parentId, author, body }) => ({ id, parent: parentId, author, words: body }))
  );
  const settled = async () => ((await wordsInPane(host)).length === comments.length ? true : null);
  await pollUntil(settled, { tries: 20, waitMs: 500 });
  return { threads: found.length, comments, shown: await wordsInPane(host) };
}

async function pull(host: Host, comments: number): Promise<Look> {
  await resumeSync(host);
  await pollUntil(async () => {
    await syncNow(host);
    await request(host, { operation: "workspace.scan" });
    return (await threads(host)).flatMap(thread => thread.comments).length >= comments;
  });
  await git(vault, ["ls-remote", "--exit-code", "origin", "collab"], home);
  return look(host);
}

async function ask(host: Host, seed: NonNullable<Order["seed"]>) {
  const remote = seed.host + (await hear("ready"));
  await git(seed.repository, ["-c", `core.sshCommand=${ssh}`, "push", "-q", remote, "collab"], home);
  say("ready");
  const tree = await clone(remote);
  await start(host);
  const before = await look(host);
  await hear("ready");
  await request(host, { operation: "comment.post", path: note, selector: { quote: passage }, text: order.words, agent });
  await syncNow(host);
  await pauseSync(host);
  say("posted");
  await hear("answered");
  const question = await look(host);
  const answer = await pull(host, 2);
  return { tree, looks: { before, question, answer } };
}

async function reply(host: Host) {
  const remote = join(folder, "shared.git");
  await git(folder, ["init", "-q", "--bare", "-b", "collab", remote], home);
  say("ready", remote);
  await hear("ready");
  const tree = await clone(remote);
  await start(host);
  await pauseSync(host);
  say("ready");
  await hear("posted");
  const before = await look(host);
  const question = await pull(host, 1);
  const [thread] = await threads(host);
  if (thread) {
    const { id: threadId, heads: expectedHeads } = await request<Thread>(host, { operation: "comment.thread", id: thread.id });
    await request(host, { operation: "comment.reply", threadId, expectedHeads, text: order.words, agent });
  }
  const answer = await look(host);
  await syncNow(host);
  say("answered");
  await hear("done");
  return { tree, looks: { before, question, answer } };
}

async function handIn(host: Host, tree: string, looks: Record<Moment, Look>) {
  const { run, side } = order;
  const report: Report = {
    run, pair: pair ?? "", side, seed: tree, person: (await actor(host)) ?? "", machine: machineTag(run), ownApp: await ownsApp(host), looks
  };
  console.error(`ORBIT_REPORT ${JSON.stringify(report)}`);
}

await mkdir(home);
await writeFile(join(home, ".gitconfig"), "");
const device = { name: order.login, home, userdata, vault, port: await freePort(), log: join(folder, "obsidian.log") };
const host = new Host(device, { log: line => console.error(line) });
let left;
try {
  const { tree, looks } = order.seed ? await ask(host, order.seed) : await reply(host);
  await handIn(host, tree, looks);
} catch (error) {
  console.error(`${order.login}: ${error instanceof Error ? error.stack : error}`);
  process.exitCode = 1;
} finally {
  left = await host.quit();
}
if (order.seed && !process.exitCode) say("done");
await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
send({ kind: "cleanup", ok: !existsSync(folder), pidsGone: left.gone, portsClosed: left.portClosed });
process.stdin.destroy();
