import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { git, noreply, prepareProfile } from "../../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../../orbit-collab-core/e2e/host.mjs";
import { openAndPlaceCursor, pollUntil } from "../../../../orbit-collab-core/e2e/lib.mjs";
import { guideOffSettings, seedGuideOffProfile } from "../../e2e/app.ts";
import { Hand, pastFirstPage } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders, type Asking } from "../../kit/accounts.ts";
import { COMMENT_BOX, composerFocused, SURFACE } from "../../kit/comment-surface.ts";
import { agentsPage } from "../../kit/model-account.ts";
import { OrbitAdapter, resolvePendingIdentity } from "../../kit/two-host/app.ts";
import { machineTag } from "../../kit/two-host/machine.ts";
import { startOrbitTeam } from "../../kit/two-host/team-guard.ts";
import type { PeerOrder } from "./two-macs.run.ts";

const SSH_CMD =
  "ssh -o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no -o ControlPath=none -o IdentityAgent=none -o UpdateHostKeys=no";
const NOTE = "产品与研发/协作测试/并发编辑.md";
const NOTE_QUOTE = "春天的早晨";
const MODEL = "Gemini 4 Neon";
const RELAY_PREFIX = "ORBIT_PAIR ";

interface Frame {
  readonly kind: string;
  readonly cue: string;
  readonly data?: Record<string, unknown>;
}

const order: PeerOrder = JSON.parse(process.argv[2] ?? "");
const { ORBIT_GATE_SCRATCH: scratch, ORBIT_GATE_ID: pairId, ORBIT_GATE_OUT: out } = process.env;
if (!scratch || !pairId || !out) throw new Error("two-macs.peer runs only inside gate pair");

const root = await mkdtemp(join(scratch, "two-macs-agent-"));
const frames = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

const log = (msg: string) => console.error(`[${order.role}@${order.side}] ${msg}`);
const sendFrame = (frame: object) => process.stdout.write(`${RELAY_PREFIX}${JSON.stringify(frame)}\n`);
const say = (cue: string, data?: Record<string, unknown>) => {
  log(`say ${cue}`);
  sendFrame({ kind: "control", cue, ...(data ? { data } : {}) });
};
async function hear(cue: string): Promise<Record<string, unknown>> {
  const { value, done } = await frames.next();
  if (done) throw new Error(`peer disconnected before cue "${cue}"`);
  const frame = JSON.parse(value.slice(RELAY_PREFIX.length)) as Frame;
  if (frame.cue !== cue) throw new Error(`expected cue "${cue}", got "${frame.cue}"`);
  log(`heard ${cue}`);
  return frame.data ?? {};
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const roleName = order.role === "alice" ? "Alice" : "Bob";
const deviceName = order.role === "alice" ? "Alice Mac" : "Bob Mac";
const agentName = order.role === "alice" ? "Alice’s helper" : "Bob’s helper";
const otherDeviceName = order.role === "alice" ? "Bob Mac" : "Alice Mac";
const otherAgentName = order.role === "alice" ? "Bob’s helper" : "Alice’s helper";

const folder = join(root, order.role);
const home = join(folder, "home");
const vault = join(folder, `vault-${order.role}`);
const userdata = join(folder, "userdata");
const logFile = join(folder, "obsidian.log");
await mkdir(home, { recursive: true });
await writeFile(join(home, ".gitconfig"), "");

let remote = "";
if (order.seed) {
  const info = await hear("repo");
  remote = "peer-host:" + String(info.remote);
  await git(order.seed, ["-c", `core.sshCommand=${SSH_CMD}`, "push", "-q", remote, "collab"], home);
  say("seeded");
} else {
  remote = join(folder, "shared.git");
  await git(folder, ["init", "-q", "--bare", "-b", "collab", remote], home);
  say("repo", { remote });
  await hear("seeded");
}

const cloneArgs = ["clone", "-q", "--branch", "collab"];
if (order.seed) cloneArgs.push("-c", `core.sshCommand=${SSH_CMD}`);
cloneArgs.push(remote, vault);
await git(folder, cloneArgs, home);
for (const [k, v] of [
  ["user.name", roleName],
  ["user.email", noreply(order.role)],
  ["commit.gpgsign", "false"],
  ["core.hooksPath", ".git/hooks"],
] as const) {
  await git(vault, ["config", k, v], home);
}

const providers = new StandInProviders();
const standIn = await providers.serve();
let host: Host | null = null;
const getHost = (): Host | null => host;
let hand!: Hand;
const shotsSent: string[] = [];

async function capture(name: string): Promise<void> {
  if (!order.shots || !host?.cdp) return;
  await hand.run(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await sleep(200);
  const { data } = await host.cdp.send("Page.captureScreenshot", { format: "png" }) as { data: string };
  const file = `${name}.png`;
  await writeFile(join(out!, file), Buffer.from(data, "base64"), { flag: "wx" });
  shotsSent.push(file);
  log(`shot ${file} (${data.length} b64)`);
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms)),
  ]);
}

async function callOp<T = any>(name: string, input: Record<string, unknown> = {}, press = false): Promise<{ ok: true; value: T } | { ok: false; code?: string; error: string }> {
  return withTimeout(hand.run(async (opName: string, payload: Record<string, unknown>, withPress: boolean) => {
    const running = (window as any).app?.plugins?.plugins?.orbit?.running;
    const orbit = running?.orbit;
    if (!orbit) return { ok: false as const, error: "orbit kernel unavailable" };
    try {
      const op = orbit.named(opName);
      const res = await orbit.me.call(op, payload, withPress ? { press: orbit.press() } : {});
      return { ok: true as const, value: JSON.parse(JSON.stringify(res?.out ?? null)) as T };
    } catch (error: any) {
      const detail = error?.says?.en ? `${error.code ?? "refused"}: ${error.says.en}` : String(error?.message ?? error);
      return { ok: false as const, code: error?.code, error: detail };
    }
  }, name, input, press), 25_000, `callOp(${name})`);
}

async function mustOp<T = any>(name: string, input: Record<string, unknown> = {}, press = false): Promise<T> {
  const res = await callOp<T>(name, input, press);
  if (!res.ok) throw new Error(`${name} failed: ${res.error}`);
  return res.value;
}

async function see(label: string, probe: () => Promise<boolean | null>, options: { tries: number; waitMs: number }): Promise<void> {
  if (!await pollUntil(probe, options)) throw new Error(`${label} timed out: ${(await readDialogText()).slice(-600)}`);
}

async function syncSettled(tries = 12): Promise<number> {
  const start = Date.now();
  for (let i = 0; i < tries; i += 1) {
    const res = await callOp<{ phase?: string; waiting?: number }>("sync.now", {});
    if (res.ok && res.value?.phase === "settled" && (res.value?.waiting ?? 0) === 0) return Date.now() - start;
    await sleep(300);
  }
  return Date.now() - start;
}

async function remoteRefsDigest(): Promise<string> {
  try {
    return (await git(vault, ["ls-remote", "origin"], home)).trim();
  } catch {
    return "";
  }
}

async function waitAnyRemoteChange(prev: string, timeoutMs = 8_000): Promise<{ ms: number; next: string; auto: boolean }> {
  const start = Date.now();
  const end = start + timeoutMs;
  while (Date.now() < end) {
    const next = await remoteRefsDigest();
    if (next && next !== prev) return { ms: Date.now() - start, next, auto: true };
    await sleep(150);
  }
  await syncSettled(4);
  const next = await remoteRefsDigest();
  return { ms: Date.now() - start, next, auto: false };
}

async function launch(firstBoot: boolean): Promise<void> {
  if (firstBoot) {
    await prepareProfile(userdata);
    const appJsonPath = join(vault, ".obsidian/app.json");
    const current = existsSync(appJsonPath) ? JSON.parse(await readFile(appJsonPath, "utf8")) : {};
    current.userName = roleName;
    await writeFile(appJsonPath, JSON.stringify(current, null, 2) + "\n");
  }
  const port = await freePort();
  host = new Host({ name: order.role, home, userdata, vault, port, log: logFile }, { log });
  await host.launch({ earlyAttach: !firstBoot });
  await host.openVault();
  if (firstBoot) await host.eval(seedGuideOffProfile, guideOffSettings(), false);
  hand = new Hand((method, params) => host!.cdp!.send(method, params), undefined, 15_000);
  await hand.run(() => {
    localStorage.setItem("language", "en");
    const logs: string[] = ((window as any).__orbitConsole = []);
    const push = (kind: string, args: unknown[]) => {
      try {
        logs.push(kind + ": " + args.map(a => a instanceof Error ? (a.stack ?? a.message) : typeof a === "object" && a ? JSON.stringify(a) : String(a)).join(" ").slice(0, 1200));
        if (logs.length > 100) logs.shift();
      } catch {}
    };
    for (const level of ["error", "warn"] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => { push(level, args); orig(...args); };
    }
    window.addEventListener("error", e => push("window.error", [e.message, e.error ?? e.filename]));
    window.addEventListener("unhandledrejection", e => push("unhandledrejection", [e.reason]));
    const notices: string[] = ((window as any).__orbitNotices = []);
    const recordNotice = (el: Element | null) => {
      if (!(el instanceof HTMLElement)) return;
      const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");
      if (text && notices.at(-1) !== text) {
        notices.push(text.slice(0, 600));
        if (notices.length > 200) notices.shift();
      }
    };
    const scanNotices = (node: Node) => {
      if (!(node instanceof Element)) return;
      if (node.matches(".orbit-toast-card, .orbit-alert-bar, .notice")) recordNotice(node);
      for (const el of node.querySelectorAll(".orbit-toast-card, .orbit-alert-bar, .notice")) recordNotice(el);
    };
    if (document.body) {
      scanNotices(document.body);
      new MutationObserver(mutations => {
        for (const m of mutations) {
          if (m.type === "characterData") recordNotice(m.target.parentElement?.closest(".orbit-toast-card, .orbit-alert-bar, .notice") ?? null);
          else for (const added of m.addedNodes) scanNotices(added);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  });
  await hand.run(routeToStandIn, standIn.port, Object.values(hosts));
  const { missing } = await host.enablePlugins(["orbit"]);
  if (missing.length) throw new Error(`plugins did not start: ${missing.join(", ")}`);
  await hand.until("orbit kernel runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
  if (await hand.run(resolvePendingIdentity)) {
    await hand.until("orbit kernel runs after identity choice", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
  }
  await hand.run(async () => {
    const plugin = (window as any).app.plugins.plugins.orbit;
    await plugin.running.orbit.settled;
    if (plugin.shell?.host?.language) plugin.shell.host.language.value = "en";
  });
  await pastFirstPage(hand);
  await callOp("config.update", { set: { "ui.language": "en" }, for: "device" }, true);
  if (firstBoot && order.role === "alice") {
    await startOrbitTeam((operation, input, press) => callOp(operation, input, press), { canFound: true });
  }
  await openAndPlaceCursor(host, NOTE, NOTE_QUOTE);
}

async function setupIdentityAndPair(): Promise<{ myKey: string; myPerson: string; myDevice: string; otherKey: string; otherPerson: string }> {
  await mustOp("identity.update-agent", { agent: "alphaino", name: agentName, answers: true }, true);
  await mustOp("identity.update", { called: roleName, device: deviceName }, true);
  await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
  const mine = await mustOp<{ key: string; person: string; device: string; agents: { name: string; answers: boolean }[] }>("identity.get", {});
  if (!mine.agents.some(a => a.name === agentName && a.answers)) throw new Error(`${agentName} is not accepting requests`);
  await mustOp("config.update", { set: { "sync.git": true }, for: "device" }, true);
  await syncSettled(12);

  let otherKey = "";
  let otherPerson = "";
  if (order.role === "alice") {
    say("id-pushed", { key: mine.key, person: mine.person, device: mine.device });
    const other = await hear("id-pushed");
    otherKey = String(other.key);
    otherPerson = String(other.person);
  } else {
    const other = await hear("id-pushed");
    otherKey = String(other.key);
    otherPerson = String(other.person);
    say("id-pushed", { key: mine.key, person: mine.person, device: mine.device });
  }

  await see("named device arrived", async () => {
    await callOp("sync.now", {});
    const listed = await mustOp<{ source: string; name: string }[]>("identity.list-devices", {});
    return listed.some(d => d.source === otherKey && d.name === otherDeviceName);
  }, { tries: 20, waitMs: 500 });

  await mustOp("identity.trust-device", { key: otherKey, person: otherPerson }, true);
  await syncSettled(12);

  if (order.role === "alice") {
    say("trusted");
    await hear("trusted");
  } else {
    await hear("trusted");
    say("trusted");
  }

  await see("remote agent available", async () => {
    await callOp("sync.now", {});
    const agents = await mustOp<{ key: string; name: string; on: string }[]>("identity.list-agents", {});
    return agents.some(p => p.key === otherKey && p.name === otherAgentName && p.on === otherDeviceName);
  }, { tries: 20, waitMs: 500 });

  return { myKey: mine.key, myPerson: mine.person, myDevice: mine.device, otherKey, otherPerson };
}

const hasSurfaceText = (surface: string, ...needles: string[]): boolean => {
  const txt = [...document.querySelectorAll<HTMLElement>(surface)]
    .filter(el => el.getClientRects().length)
    .map(el => el.innerText)
    .join("\n");
  return needles.every(needle => txt.includes(needle));
};

async function clickComposer(): Promise<void> {
  await hand.until("composer ready", (sel: string) => Boolean(document.querySelector(sel)), COMMENT_BOX);
  await hand.reach("composer", (sel: string) => document.querySelector<HTMLElement>(sel), COMMENT_BOX);
}

async function readDialogEntries(): Promise<{ id: string; text: string }[]> {
  return hand.run((surface: string) =>
    [...document.querySelectorAll<HTMLElement>(`${surface} [data-entry]`)].map(el => ({
      id: el.dataset.entry ?? "",
      text: el.innerText.trim(),
    })),
    SURFACE,
  );
}

async function readDialogText(): Promise<string> {
  return hand.run((surface: string) =>
    [...document.querySelectorAll<HTMLElement>(surface)]
      .filter(el => el.getClientRects().length)
      .map(el => el.innerText)
      .join("\n"),
    SURFACE,
  );
}

async function mentionRemoteAgent(targetAgentName: string, targetDeviceName: string, words: string): Promise<void> {
  await hand.until("composer has focus", composerFocused, SURFACE);
  await hand.type("@");
  await hand.until("picker open", () => !!document.querySelector(".suggestion-container .suggestion-item"));
  for (const ch of targetAgentName.slice(0, 2)) await hand.type(ch);
  await hand.until(
    `suggestion for ${targetAgentName}`,
    (name: string, dev: string) =>
      [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")].some(
        el => el.innerText.includes(name) && el.innerText.includes(dev),
      ),
    targetAgentName,
    targetDeviceName,
  );
  const pos = await hand.run((name: string, dev: string) => {
    const found = [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")].find(
      el => el.innerText.includes(name) && el.innerText.includes(dev),
    );
    if (!found) return null;
    const r = found.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, targetAgentName, targetDeviceName);
  if (!pos) throw new Error(`missing suggestion row for ${targetAgentName} (${targetDeviceName})`);
  await hand.click(pos.x, pos.y);
  await hand.until("suggestion closed", () => !document.querySelector(".suggestion-container"));
  for (const ch of words) await hand.type(ch);
}

async function pressDialogButton(label: string, text: string): Promise<void> {
  await hand.until(`${label} button "${text}"`, (surface: string, target: string) => {
    const btn = [...document.querySelectorAll<HTMLElement>(`${surface} button, .modal button`)]
      .filter(el => el.getClientRects().length && el.innerText.trim() === target)
      .at(-1);
    btn?.scrollIntoView({ block: "center" });
    return Boolean(btn);
  }, SURFACE, text);
  await hand.press(label, text);
}

async function waitAsking(timeoutMs = 20_000): Promise<Asking> {
  return Promise.race([
    providers.next(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("stand-in provider received no request within " + timeoutMs + "ms")), timeoutMs)),
  ]);
}

async function listThreadsForNote(): Promise<{ thread: string; on: string; at: string }[]> {
  const ensured = await mustOp<{ file: string }>("document.ensure-key", { path: NOTE });
  return withTimeout(hand.run(async (fileKey: string) => {
    const orbit = (window as any).app?.plugins?.plugins?.orbit?.running?.orbit;
    const cols = orbit?.part("comment")?.of?.collections ?? [];
    const threadsCol = cols.find((c: { id: string }) => c.id === "comment.threads");
    if (!threadsCol) return [];
    await orbit.store.load(threadsCol);
    const all = [...orbit.store.lookUp.all(threadsCol)] as { thread: string; on?: string; $?: { made?: { at?: string } } }[];
    return all
      .filter(row => row.on === fileKey)
      .map(row => ({ thread: row.thread, on: row.on ?? "", at: row.$?.made?.at ?? "" }))
      .sort((a, b) => a.at.localeCompare(b.at));
  }, ensured.file), 20_000, "listThreadsForNote");
}

async function openThreadDialog(thread: string): Promise<void> {
  await mustOp("comment.open", { thread });
  await hand.until("thread surface open", (surface: string) => Boolean(document.querySelector(`${surface} [data-entry]`)), SURFACE);
}

async function closeDialogs(): Promise<void> {
  const OPEN = ".orbit-dialog, .orbit-pdf-dialog, .modal-container .modal, .orbit-margin-card[data-open]";
  await hand.run(() => {
    for (const btn of document.querySelectorAll<HTMLElement>(".orbit-dialog .modal-close-button, .modal-container .modal-close-button")) {
      btn.click();
    }
  });
  for (let turn = 0; turn < 6 && await hand.run((open: string) => Boolean(document.querySelector(open)), OPEN); turn += 1) {
    await hand.run((forceFocus: boolean) => {
      if (!document.querySelector(".orbit-dialog, .orbit-pdf-dialog, .modal-container .modal")) {
        const card = document.querySelector<HTMLElement>(".orbit-margin-card[data-open]");
        if (card && (forceFocus || !card.contains(document.activeElement))) card.focus({ preventScroll: true });
      }
    }, turn > 0);
    await hand.key("Escape", "Escape", 27);
    await sleep(250);
  }
}

async function trace(label: string) {
  const records = await hand.run(() => {
    const orbit = (window as any).app.plugins.plugins.orbit.running.orbit;
    const all = (part: string, id: string) => {
      const col = orbit.part(part)?.of?.collections?.find((c: { id: string }) => c.id === id);
      return col ? [...orbit.store.lookUp.all(col)] : [];
    };
    const runs = all("agent", "agent.requests").map(({ request, state, why, answer, from, run, on }: any) => ({ request, state, why, answer, from, run, on }));
    const keptAnswers = all("agent", "agent.answers").map(({ request, state, why, says, whole, text, to, agent }: any) => ({ request, state, why, says, whole, text: typeof text === "string" ? text.slice(0, 300) : text, to, agent }));
    const events = all("delivery", "delivery.evidence").map(({ id, letter: { route, state, why } }: any) => ({ id, request: route.request, comment: route.comment, state, why }));
    const aside = all("delivery", "delivery.set-aside");
    const problems = orbit.problems.map(({ where, error }: any) => ({ where, code: error?.code, says: error?.says, message: error?.message, stack: error?.stack }));
    const consoleLogs = ((window as any).__orbitConsole ?? []) as string[];
    return { runs, keptAnswers, events, aside, problems, consoleLogs };
  });
  const entries = await readDialogEntries();
  const calls = providers.answers.map(a => ({ provider: a.provider, firstQuestion: a.body.includes("Please check both paragraphs."), passage: a.body.includes(NOTE_QUOTE), left: a.left }));
  const hostConsoleErrors = getHost()?.consoleErrors ?? [];
  log(`${label}: model calls=${calls.length} runs=${records.runs.map(r => r.state + (r.why ? ":" + r.why : "")).join(",")} receipts=${records.events.map(e => e.state + (e.why ? ":" + e.why : "")).join(",")}`);
  if (label === "failure" || records.runs.some(r => r.state === "failed")) {
    log(`${label} keptAnswers: ${JSON.stringify(records.keptAnswers)}`);
    log(`${label} problems: ${JSON.stringify(records.problems)}`);
    log(`${label} hostConsoleErrors: ${JSON.stringify(hostConsoleErrors)}`);
    log(`${label} consoleLogs: ${JSON.stringify(records.consoleLogs)}`);
    if (records.aside.length) log(`${label} deliveryAside: ${JSON.stringify(records.aside)}`);
    const obsLog = await readFile(logFile, "utf8").catch(() => "");
    if (obsLog) log(`${label} obsidian.log tail:\n${obsLog.slice(-3000)}`);
    const orbitLogDir = join(vault, "Orbit-Ob", "log");
    const orbitLogFiles = await readdir(orbitLogDir).catch(() => [] as string[]);
    for (const f of orbitLogFiles.slice(-3)) {
      const content = await readFile(join(orbitLogDir, f), "utf8").catch(() => "");
      if (content) log(`${label} Orbit-Ob/log/${f}:\n${content.slice(-2000)}`);
    }
    const noticesNow = await readNotices().catch(() => [] as string[]);
    if (noticesNow.length) log(`${label} notices: ${JSON.stringify(noticesNow)}`);
    report.diagnostics = { hostConsoleErrors, notices: noticesNow, ...records, obsidianLogTail: obsLog.slice(-3000) };
  }
  traces.push({ label, entries, calls, hostConsoleErrors, ...records });
}
const traces: unknown[] = [];
const issues: string[] = [];

async function sendReply(question: string): Promise<void> {
  await clickComposer();
  await mentionRemoteAgent(otherAgentName, otherDeviceName, question);
  await hand.until("remote terms", hasSurfaceText, SURFACE, otherDeviceName);
  await pressDialogButton(question, "Reply");
  await hand.until("reply posted", (surface: string, words: string) => [...document.querySelectorAll<HTMLElement>(`${surface} [data-entry]`)].some(el => el.innerText.includes(words)), SURFACE, question);
  await syncSettled();
}

async function seeProgress(question: string, state: string): Promise<void> {
  await see(state + " on " + question, async () => {
    await callOp("sync.now", {});
    const dialog = await readDialogText();
    const start = dialog.lastIndexOf(question);
    return start >= 0 && dialog.slice(start).includes(state);
  }, { tries: 20, waitMs: 350 });
}

const network = new OrbitAdapter({ login: order.role, home, vault, userdata, logFile, log, useSsh: !!order.seed, sshCommand: SSH_CMD });

async function offline(work: () => Promise<void>) {
  try {
    if (await network.cutOff()) throw new Error("Remote reachable during simulated outage");
    await work();
  } finally {
    await network.reconnect();
  }
}

async function questionOnAlice(question: string): Promise<Asking> {
  await see("Alice received " + question, async () => {
    await callOp("sync.now", {});
    return (await readDialogText()).includes(question);
  }, { tries: 30, waitMs: 350 });
  const asking = await waitAsking();
  if (!asking.body.includes(question)) throw new Error("Wrong question reached the model");
  return asking;
}

async function checkAnswer(question: string, words: string, expectedCalls: number, credited = "Alice’s helper") {
  const checkStore = () => hand.run((question: string, words: string) => {
    const orbit = (window as any).app.plugins.plugins.orbit.running.orbit;
    const collection = orbit.part("comment").of.collections.find((c: { id: string }) => c.id === "comment.comments");
    const rows = [...orbit.store.lookUp.all(collection)];
    const asks = rows.filter(row => row.said.text.includes(question));
    const replies = rows.filter(row => row.after === asks[0]?.comment && row.$.made.by.agent);
    return asks.length === 1 && replies.length === 1 && replies[0].said.text === words && replies[0].thread === asks[0].thread && replies[0].$.made.by.agent.id === "alphaino";
  }, question, words);
  await see("agent reply " + words, async () => {
    await callOp("sync.now", {});
    const placed = (await readDialogEntries()).some(
      entry => entry.text.includes(words) && entry.text.includes(credited) && !entry.text.includes(question) && !entry.text.includes("Being written"),
    );
    return placed && await checkStore();
  }, { tries: 30, waitMs: 350 });
  if (!(await checkStore()) || providers.answers.length !== expectedCalls) throw new Error("Expected exactly one agent run and one reply to " + question);
}

async function afterOutage() {
  const before = providers.answers.length;
  const question = "Please answer after reconnecting.";
  const answer = "I received the question after reconnecting.";
  if (order.role === "alice") {
    await offline(async () => {
      await callOp("sync.now", {});
      say("s3-offline");
      await hear("s3-sent");
      if ((await readDialogText()).includes(question) || providers.answers.length !== before) throw new Error("The isolated Mac received the question");
      await capture("s3-1-alice-offline");
    });
    const asking = await questionOnAlice(question);
    asking.say(answer);
    asking.end();
    await syncSettled();
    await checkAnswer(question, answer, before + 1);
    await syncSettled();
    say("s3-answered");
    await hear("s3-seen");
  } else {
    await hear("s3-offline");
    await sendReply(question);
    await seeProgress(question, "Nothing heard yet");
    await capture("s3-1-bob-waiting");
    say("s3-sent");
    await hear("s3-answered");
    await checkAnswer(question, answer, before);
    say("s3-seen");
  }
  await capture("s3-2-" + order.role + "-back");
  await trace("after reconnect");
  return { modelCalls: providers.answers.length - before };
}

async function withdrawalAndStop() {
  const before = providers.answers.length;
  const withdrawn = "Withdraw this before it starts.";
  const running = "Stop this while in progress.";
  if (order.role === "alice") {
    await offline(async () => {
      say("s4-offline");
      await hear("s4-withdrawn");
    });
    await seeProgress(withdrawn, "The request was withdrawn");
    await capture("s4-2-alice-withdrawn");
    await syncSettled();
    say("s4-withdrawal-received");
    await hear("s4-start");
    const asking = await questionOnAlice(running);
    asking.say("This is not a finished answer.");
    await seeProgress(running, "Working");
    await capture("s4-3-alice-working");
    say("s4-working");
    await hear("s4-seen");
    await pressDialogButton("stop work", "Stop");
    await seeProgress(running, "You stopped this request");
    if (!await pollUntil(async () => asking.left, { tries: 25, waitMs: 150 })) throw new Error("The model connection remained open after Stop");
    await syncSettled();
    say("s4-stopped");
    await hear("s4-done");
  } else {
    await hear("s4-offline");
    await sendReply(withdrawn);
    await pressDialogButton("withdraw before start", "Withdraw");
    await seeProgress(withdrawn, "Withdrawal sent");
    await capture("s4-1-bob-withdraw");
    await syncSettled();
    say("s4-withdrawn");
    await hear("s4-withdrawal-received");
    await seeProgress(withdrawn, "The request was withdrawn");
    await capture("s4-2-bob-withdrawn");
    await sendReply(running);
    say("s4-start");
    await hear("s4-working");
    await seeProgress(running, "Working");
    await capture("s4-3-bob-working");
    say("s4-seen");
    await hear("s4-stopped");
    await seeProgress(running, "The agent’s owner stopped this request");
    say("s4-done");
  }
  await capture("s4-4-" + order.role + "-stopped");
  await trace("after withdrawal and stop");
  const calls = providers.answers.length - before;
  if (calls !== (order.role === "alice" ? 1 : 0)) throw new Error("An unexpected call started during withdrawal or stop");
  return { modelCalls: calls };
}

async function whileWorking() {
  const before = providers.answers.length;
  const question = "Can we keep editing while you answer?";
  const alice = "Alice added a date: Friday.";
  const bob = "Bob added a time: noon.";
  const edit = "Shared note edited during this question.";
  const answer = "The discussion is still open.";
  const write = async (words: string) => {
    await clickComposer();
    await hand.type(words);
    await pressDialogButton("plain reply", "Reply");
    await hand.until("person posted", (surface: string, text: string) => [...document.querySelectorAll<HTMLElement>(`${surface} [data-entry]`)].some(row => row.innerText.includes(text)), SURFACE, words);
  };
  const together = async () => {
    await see("both replies and changed page", async () => {
      await callOp("sync.now", {});
      const entries = await readDialogEntries();
      return [alice, bob].every(words => entries.filter(entry => entry.text.includes(words)).length === 1) && (await readFile(join(vault, NOTE), "utf8")).includes(edit);
    }, { tries: 30, waitMs: 400 });
  };
  if (order.role === "alice") {
    await hear("s5-asked");
    const asking = await questionOnAlice(question);
    asking.say("The discussion ");
    await seeProgress(question, "Working");
    await syncSettled();
    await offline(async () => {
      say("s5-working");
      await write(alice);
      await hear("s5-bob-wrote");
      if ((await readDialogText()).includes(bob)) throw new Error("The two writers never diverged");
      await capture("s5-1-alice-writes");
    });
    await together();
    await capture("s5-2-alice-together");
    await hand.run(async () => {
      const store = (window as any).app.plugins.plugins.orbit.running.orbit.store;
      await store.look(undefined, true);
    });
    await syncSettled();
    say("s5-together");
    await hear("s5-saw-both");
    asking.say("is still open.");
    asking.end();
    await checkAnswer(question, answer, before + 1);
    await syncSettled();
    say("s7-answered");
    await hear("s7-verified");
  } else {
    await sendReply(question);
    say("s5-asked");
    await hear("s5-working");
    await seeProgress(question, "Working");
    await write(bob);
    await hand.run(async (path: string, words: string) => {
      const vault = (window as any).app.vault;
      await vault.process(vault.getAbstractFileByPath(path), (old: string) => old + "\n" + words + "\n");
    }, NOTE, edit);
    await capture("s5-1-bob-writes");
    await syncSettled();
    say("s5-bob-wrote");
    await hear("s5-together");
    await together();
    await capture("s5-2-bob-together");
    say("s5-saw-both");
    await hear("s7-answered");
    await checkAnswer(question, answer, before);
    say("s7-verified");
  }
  await together();
  await capture("s7-1-" + order.role + "-answer");
  await trace("after concurrent replies and replay");
  return { entries: await readDialogEntries(), modelCalls: providers.answers.length - before, note: edit };
}

async function onTask() {
  const title = "Review the two launch paragraphs";
  const question = "Which paragraphs belong on this task?";
  const forward = "Both paragraphs belong here.";
  const back = "Can you confirm the task milestone?";
  const reverse = "The milestone is Friday.";
  const noteThread = (await listThreadsForNote()).at(0)?.thread;
  if (!noteThread) throw new Error("No original thread to return to");
  await closeDialogs();
  const before = providers.answers.length;
  const beforeNotices = await readNotices();
  let item: string;
  const atTask = async (comment?: string) => {
    await mustOp("detail.open", { item, at: comment ? "comments/" + comment : "comments" });
    await hand.until("task composer", (sel: string) => !!document.querySelector(sel), COMMENT_BOX);
    await hand.run((sel: string) => document.querySelector(sel)!.scrollIntoView({ block: "center" }), COMMENT_BOX);
  };
  const reply = async (question: string, answer: string) => {
    const asking = await waitAsking();
    if (!asking.body.includes(title) || !asking.body.includes(question)) throw new Error("The model did not read this task and question");
    asking.say(answer);
    asking.end();
    await checkAnswer(question, answer, before + 1, agentName);
    await syncSettled();
  };
  if (order.role === "bob") {
    const created = await mustOp<{ tasks: string[] }>("task.create", { title }, true);
    item = created.tasks[0]!;
    await atTask();
    await clickComposer();
    await mentionRemoteAgent(otherAgentName, otherDeviceName, question);
    await hand.until("task terms", hasSurfaceText, SURFACE, otherDeviceName);
    await capture("s2-1-bob-task");
    await pressDialogButton("send in task", "Comment");
    await hand.until("task comment", (surface: string, text: string) => [...document.querySelectorAll<HTMLElement>(`${surface} [data-entry]`)].some(el => el.innerText.includes(text)), SURFACE, question);
    const message = (await readDialogEntries()).find(entry => entry.text.includes(question));
    if (!message) throw new Error("No posted question in the task");
    await syncSettled();
    say("s2-sent", { item, comment: message.id });
    await hear("s2-first");
    await checkAnswer(question, forward, before, otherAgentName);
    await capture("s2-2-bob-answered");
    say("s2-seen");
    await hear("s2-reverse");
    await seeProgress(back, "Working");
    await reply(back, reverse);
    say("s2-back");
    await hear("s2-done");
  } else {
    const sent = await hear("s2-sent");
    item = String(sent.item);
    await see("task arrived", async () => {
      await callOp("sync.now", {});
      return (await callOp("task.get", { task: item })).ok;
    }, { tries: 20, waitMs: 300 });
    await atTask(String(sent.comment));
    await hand.until("task request", words => document.body.innerText.includes(words), question);
    await capture("s2-1-alice-task");
    await reply(question, forward);
    await capture("s2-2-alice-answered");
    say("s2-first");
    await hear("s2-seen");
    await sendReply(back);
    say("s2-reverse");
    await hear("s2-back");
    await checkAnswer(back, reverse, before + 1, otherAgentName);
    say("s2-done");
  }
  await capture("s2-3-" + order.role + "-reverse");
  await trace("task answers");
  await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
  await see("s2 kept private sources locally", async () => {
    const files = await listPrivateFiles(vault);
    const list = await listPrivateReadings();
    return files.some(f => f.startsWith("Orbit-Ob/private/")) && list.some(r => r.private && r.sources > 0);
  }, { tries: 20, waitMs: 300 });
  const privateFiles = await listPrivateFiles(vault);
  const readings = await listPrivateReadings();
  const gitAudit = await gitPrivateAudit(vault);
  const excludeCounts = countPrivateRules(await readGitInfoExclude());
  const remoteAudit = !order.seed ? await gitPrivateAudit(remote, true) : null;
  const newNotices = (await readNotices()).slice(beforeNotices.length);
  const unexpectedNotice = findSourcesNotice(newNotices, "");
  if (hasPrivateGitignoreRules(await readGitignore())) {
    throw new Error(`s2 (${order.role}): .gitignore unexpectedly changed to include Orbit private rules`);
  }
  if (excludeCounts.current !== 1 || excludeCounts.legacy !== 1) {
    throw new Error(`s2 (${order.role}): expected one Orbit private exclude block in .git/info/exclude, got ${JSON.stringify(excludeCounts)}`);
  }
  if (gitAudit.status.length || gitAudit.tracked.length || gitAudit.history.length) {
    throw new Error(`s2 (${order.role}): private files entered git state: ${JSON.stringify(gitAudit)}`);
  }
  if (remoteAudit && (remoteAudit.history.length || remoteAudit.tree.length)) {
    throw new Error(`s2: private files entered shared remote repo: ${JSON.stringify(remoteAudit)}`);
  }
  if (unexpectedNotice) {
    issues.push(`s2 (${order.role}): unexpected unkept-sources notice after auto-exclude: ${unexpectedNotice}`);
  }
  const entries = await readDialogEntries();
  await closeDialogs();
  await openThreadDialog(noteThread);
  return { item, entries, modelCalls: providers.answers.length - before, privateFiles, readings, excludeCounts, gitAudit, remoteAudit };
}

async function observeAnswer(label: string, question: string) {
  const ended = await pollUntil(async () => {
    const text = await readDialogText(), start = text.lastIndexOf(question);
    return start >= 0 && !text.slice(start).includes("Working");
  }, { tries: 20, waitMs: 150 });
  await trace(label);
  if (!ended) issues.push(label + ": the posted reply still says Working");
}

async function permissions() {
  const calls = providers.answers.length;
  const reset = "Ask again after revocation.";
  const blocked = "Test the refusal rule.";
  if (order.role === "alice") {
    await pressDialogButton("reset permission", "Stop allowing this device");
    await hand.until("standing permission cleared", () => !document.body.innerText.includes("Stop allowing this device"));
    say("permission-reset");
    await hear("permission-ask");
    await seeProgress(reset, "Your approval is needed");
    await capture("s6-1-alice-asks-again");
    await pressDialogButton("refuse future requests", "Always decline this device");
    await seeProgress(reset, "You declined this request");
    say("permission-refused");
    await hear("permission-block");
    await seeProgress(blocked, "You declined this request");
    await capture("s6-2-alice-rule");
    await syncSettled();
    say("permission-applied");
    await hear("permission-done");
    await pressDialogButton("clear the standing refusal", "Ask me again");
    await hand.until("future requests need approval", () => !document.body.innerText.includes("Ask me again") && !document.body.innerText.includes("Stop allowing this device"));
    say("permission-restored");
  } else {
    await hear("permission-reset");
    await sendReply(reset);
    await capture("s6-1-bob-asked");
    say("permission-ask");
    await hear("permission-refused");
    await seeProgress(reset, "The owner declined this request");
    await sendReply(blocked);
    say("permission-block");
    await hear("permission-applied");
    await seeProgress(blocked, "The owner declined this request");
    await capture("s6-2-bob-rule");
    say("permission-done");
    await hear("permission-restored");
  }
  await trace("after refusal");
  if (providers.answers.length !== calls) throw new Error("A model was called after permission was withdrawn");
  return { modelCalls: providers.answers.length - calls, entries: await readDialogEntries() };
}

async function listPrivateFiles(rootDir: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (rel: string) => {
    const abs = join(rootDir, rel);
    if (!existsSync(abs)) return;
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else found.push(child);
    }
  };
  await walk("Orbit-Ob/private");
  await walk("Orbit/private");
  return found.sort();
}

async function gitPrivateAudit(repoDir: string, bare = false): Promise<{ status: string[]; tracked: string[]; history: string[]; tree: string[] }> {
  const lines = (text: string) => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (bare) {
    const history = lines(await git(repoDir, ["rev-list", "--all", "--full-history", "--", ":(icase,literal)Orbit-Ob/private", ":(icase,literal)Orbit/private"], home));
    const tree = lines(await git(repoDir, ["ls-tree", "-r", "--name-only", "collab"], home)).filter(p => /^(?:Orbit-Ob|Orbit)\/private(?:\/|$)/i.test(p));
    return { status: [], tracked: [], history, tree };
  }
  const status = lines(await git(repoDir, ["status", "--porcelain", "--", "Orbit-Ob/private", "Orbit/private"], home));
  const tracked = lines(await git(repoDir, ["ls-files", "--cached", "--", ":(icase,literal)Orbit-Ob/private", ":(icase,literal)Orbit/private"], home));
  const history = lines(await git(repoDir, ["rev-list", "--all", "--reflog", "--full-history", "--", ":(icase,literal)Orbit-Ob/private", ":(icase,literal)Orbit/private"], home));
  return { status, tracked, history, tree: [] };
}

async function readGitignore(): Promise<string> {
  return readFile(join(vault, ".gitignore"), "utf8").catch(() => "");
}

function hasPrivateGitignoreRules(text: string): boolean {
  const { current, legacy } = countPrivateRules(text);
  return current > 0 || legacy > 0;
}

async function gitInfoExcludePath(repoDir: string): Promise<string> {
  const rel = (await git(repoDir, ["rev-parse", "--git-path", "info/exclude"], home)).trim();
  return resolve(repoDir, rel || ".git/info/exclude");
}

async function readGitInfoExclude(): Promise<string> {
  return readFile(await gitInfoExcludePath(vault), "utf8").catch(() => "");
}

function countPrivateRules(text: string): { current: number; legacy: number } {
  const lines = text.split(/\r?\n/).map(line => line.trim().replace(/^\/|\/$/g, ""));
  const current = lines.filter(line => line === "Orbit-Ob/private").length;
  const legacy = lines.filter(line => line === "Orbit/private").length;
  return { current, legacy };
}

function hasPrivateExcludeRules(text: string): boolean {
  const { current, legacy } = countPrivateRules(text);
  return current > 0 && legacy > 0;
}

async function gitCheckIgnorePrivate(repoDir: string): Promise<{ current: string; legacy: string }> {
  const check = async (folder: string) => {
    try {
      return (await git(repoDir, ["check-ignore", "--verbose", "--no-index", "--", folder], home)).trim();
    } catch {
      return "";
    }
  };
  return {
    current: await check("Orbit-Ob/private/"),
    legacy: await check("Orbit/private/"),
  };
}

async function gitDryRunAddPrivate(repoDir: string): Promise<string[]> {
  const out = await git(repoDir, ["add", "-n", "-A"], home);
  return out
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(line => /(?:Orbit-Ob|Orbit)\/private(?:\/|$)/i.test(line));
}

async function searchVaultForNeedles(rootDir: string, needles: readonly string[]): Promise<{ file: string; needle: string }[]> {
  const hits: { file: string; needle: string }[] = [];
  const walk = async (rel: string) => {
    const abs = rel ? join(rootDir, rel) : rootDir;
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (child === ".git" || child === ".obsidian/plugins") continue;
        await walk(child);
      } else if (entry.isFile()) {
        const raw = await readFile(join(rootDir, child), "utf8").catch(() => "");
        for (const needle of needles) {
          if (raw.includes(needle)) hits.push({ file: child, needle });
        }
      }
    }
  };
  await walk("");
  return hits;
}

async function listPrivateReadings(): Promise<{ id: string; sources: number; private: boolean }[]> {
  return hand.run(() => {
    const orbit = (window as any).app?.plugins?.plugins?.orbit?.running?.orbit;
    const col = orbit?.part("alphaino")?.of?.collections?.find((c: { id: string }) => c.id === "alphaino.readings");
    if (!col) return [];
    return [...orbit.store.lookUp.all(col)].map((row: any) => ({
      id: String(row.reading ?? ""),
      sources: Array.isArray(row.sources) ? row.sources.length : 0,
      private: Boolean(row.$?.private),
    }));
  });
}

async function readNotices(): Promise<string[]> {
  return hand.run(() => {
    const recorded: string[] = Array.isArray((window as any).__orbitNotices) ? [...(window as any).__orbitNotices] : [];
    for (const el of document.querySelectorAll<HTMLElement>(".orbit-toast-card, .orbit-alert-bar, .notice")) {
      const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ");
      if (text && !recorded.includes(text)) recorded.push(text.slice(0, 600));
    }
    return recorded;
  });
}

function findSourcesNotice(notices: readonly string[], dialogText: string): string | null {
  const pattern = /(?:Could not keep the sources|sources?.{0,50}(?:not|couldn['’]t|could not|unable|failed)|Orbit-Ob\/private|Update Orbit \.gitignore rules|未能记下回答的依据|无法(?:保存|记录).{0,16}(?:来源|依据)|未能(?:保留|记录).{0,16}(?:来源|依据))/i;
  for (const text of notices) if (pattern.test(text)) return text;
  for (const line of dialogText.split(/\r?\n/)) if (pattern.test(line)) return line.trim();
  return null;
}

async function privateChatAsMember(ranEarlier: boolean) {
  await closeDialogs();
  await syncSettled(12);

  const teamStatus = await mustOp<{ maintains: boolean | null; maintainers: string[] }>("guard.team-status", {});
  const expectedMaintainer = order.role === "alice";
  if (teamStatus.maintains !== expectedMaintainer) {
    throw new Error(`s8 (${order.role}): expected maintains=${expectedMaintainer}, got ${JSON.stringify(teamStatus.maintains)}`);
  }
  if (hasPrivateGitignoreRules(await readGitignore())) {
    throw new Error(`s8 before (${order.role}): .gitignore unexpectedly contained Orbit private rules`);
  }
  const excludeBefore = await readGitInfoExclude();
  const excludeBeforeCounts = countPrivateRules(excludeBefore);
  if (!ranEarlier && (excludeBeforeCounts.current > 0 || excludeBeforeCounts.legacy > 0)) {
    throw new Error(`s8 before (${order.role}): .git/info/exclude already had Orbit private rules before any private write: ${JSON.stringify(excludeBeforeCounts)}`);
  }

  if (order.role === "alice") {
    say("s8-ready");
    await hear("s8-ready");
    const synced = await hear("s8-bob-synced");
    const chatId = String(synced.chatId ?? "");
    const qCanary = String(synced.qCanary ?? "");
    const aCanary = String(synced.aCanary ?? "");
    const q2Canary = String(synced.q2Canary ?? "");
    const a2Canary = String(synced.a2Canary ?? "");
    const sharedMarker = String(synced.sharedMarker ?? "");
    if (!chatId || !qCanary || !aCanary || !q2Canary || !a2Canary || !sharedMarker) {
      throw new Error(`s8 (alice): incomplete sync payload from Bob: ${JSON.stringify(synced)}`);
    }

    await see("Alice pulled Bob's post-private shared edit", async () => {
      await callOp("sync.now", {});
      const noteText = await readFile(join(vault, NOTE), "utf8").catch(() => "");
      return noteText.includes(sharedMarker);
    }, { tries: 25, waitMs: 400 });
    await syncSettled(12);

    if (hasPrivateGitignoreRules(await readGitignore())) {
      throw new Error("s8 (alice): .gitignore unexpectedly changed to include Orbit private rules");
    }
    const aliceChats = await mustOp<{ chats: { chat: string; member?: string; title: string; turns: number }[] }>("alphaino.list-chats", {});
    if (aliceChats.chats.some(c => c.chat === chatId || c.title.includes(qCanary) || c.title.includes(q2Canary))) {
      throw new Error(`s8 (alice): Bob's private chat leaked into Alice's alphaino.list-chats: ${JSON.stringify(aliceChats.chats)}`);
    }
    const directRead = await callOp("alphaino.get-chat", { chat: chatId });
    if (directRead.ok) {
      throw new Error(`s8 (alice): Alice could read Bob's private chat ${chatId}`);
    }
    const leakHits = await searchVaultForNeedles(vault, [qCanary, aCanary, q2Canary, a2Canary, chatId]);
    if (leakHits.length) {
      throw new Error(`s8 (alice): Bob's private chat leaked into Alice's vault: ${JSON.stringify(leakHits)}`);
    }
    const aliceAudit = await gitPrivateAudit(vault);
    if (aliceAudit.status.length || aliceAudit.tracked.length || aliceAudit.history.length) {
      throw new Error(`s8 (alice): private files entered Alice's git state: ${JSON.stringify(aliceAudit)}`);
    }
    const excludeAfterCounts = countPrivateRules(await readGitInfoExclude());
    if (!ranEarlier && (excludeAfterCounts.current > 0 || excludeAfterCounts.legacy > 0)) {
      throw new Error(`s8 (alice): Alice's .git/info/exclude was written without a local private write: ${JSON.stringify(excludeAfterCounts)}`);
    }
    await hand.run(async (notePath: string) => {
      const { app } = window as any;
      await app.workspace.openLinkText(notePath, "", false);
      await new Promise(r => setTimeout(r, 250));
      app.commands.executeCommandById("orbit:alphaino.open");
    }, NOTE);
    await hand.until("Alice AlphainO open", () => Boolean(document.querySelector(".orbit-chat-writing .cm-content")?.getClientRects().length));
    await capture("s8-3-alice-no-leak");
    say("s8-alice-checked");
    await hear("s8-bob-checked");
    await hand.run(() => { (window as any).app.workspace.detachLeavesOfType("orbit-alphaino.chat"); });
    await trace("after member private chat");
    return {
      maintains: teamStatus.maintains,
      pulledSharedMarker: sharedMarker,
      aliceChatsCount: aliceChats.chats.length,
      directReadRefused: !directRead.ok,
      leakHits,
      gitAudit: aliceAudit,
      excludeCounts: excludeAfterCounts,
    };
  }

  await hear("s8-ready");
  say("s8-ready");

  const beforeCalls = providers.answers.length;
  const beforeNotices = await readNotices();
  const tag = order.run.replace(/[^a-z0-9]/gi, "").slice(0, 8);
  const qCanary = `amber lantern harbor ${tag}`;
  const aCanary = `velvet compass ${tag}`;
  const q2Canary = `silver lighthouse ${tag}`;
  const a2Canary = `copper sextant ${tag}`;
  const question = `Bob private note ${qCanary}: check both paragraphs quietly.`;
  const question2 = `Follow-up ${q2Canary}: confirm the private history stayed local.`;

  await hand.run(async (notePath: string) => {
    const { app } = window as any;
    await app.workspace.openLinkText(notePath, "", false);
    await new Promise(r => setTimeout(r, 250));
    app.workspace.activeEditor?.editor?.focus();
    await new Promise(r => setTimeout(r, 100));
    app.commands.executeCommandById("orbit:alphaino.open-new");
  }, NOTE);
  await hand.until(
    "Bob private chat composer open",
    () => Boolean(document.querySelector<HTMLElement>(".orbit-chat-writing .cm-content")?.getClientRects().length),
  );
  await hand.until(
    "Bob private chat device-only notice",
    () => Boolean(document.querySelector<HTMLElement>('.orbit-thread[data-look="exchange"]')?.innerText.includes("This private chat stays on this device")),
  );
  await capture("s8-1-bob-private-open");

  await hand.reach(
    "Bob private chat box",
    () => document.querySelector<HTMLElement>(".orbit-chat-writing .cm-content"),
  );
  for (const ch of question) await hand.type(ch);

  const askingP = waitAsking(20_000);
  await hand.reach(
    "Bob send private chat",
    () => document.querySelector<HTMLElement>(".orbit-chat-writing .orbit-composer-foot button.mod-cta"),
  );
  const asking = await askingP;
  if (!asking.body.includes(qCanary) || !asking.body.includes(NOTE_QUOTE)) {
    throw new Error(`s8 (bob): private chat model request missed question or note passage: ${asking.body.slice(0, 600)}`);
  }
  asking.say(`Private reply for Bob only (${aCanary}): `);
  await sleep(150);
  asking.say("both paragraphs stay on this device.");
  asking.end();

  await hand.until(
    "Bob private chat answered (1st)",
    (q: string, a: string) => {
      const thread = document.querySelector<HTMLElement>('.orbit-thread[data-look="exchange"]');
      if (!thread) return false;
      const entries = [...thread.querySelectorAll<HTMLElement>("[data-entry]")];
      const text = thread.innerText;
      return entries.length >= 2 && text.includes(q) && text.includes(a) && !text.includes("Working");
    },
    qCanary,
    aCanary,
  );

  // Send a second follow-up question in the same private chat (#25156).
  await hand.reach(
    "Bob private chat box (2nd)",
    () => document.querySelector<HTMLElement>(".orbit-chat-writing .cm-content"),
  );
  for (const ch of question2) await hand.type(ch);
  const asking2P = waitAsking(20_000);
  await hand.reach(
    "Bob send 2nd private chat",
    () => document.querySelector<HTMLElement>(".orbit-chat-writing .orbit-composer-foot button.mod-cta"),
  );
  const asking2 = await asking2P;
  if (!asking2.body.includes(q2Canary) || !asking2.body.includes(qCanary) || !asking2.body.includes(aCanary)) {
    throw new Error(`s8 (bob): 2nd private chat request missed follow-up or prior exchange: ${asking2.body.slice(0, 600)}`);
  }
  asking2.say(`Second private reply for Bob only (${a2Canary}): `);
  await sleep(150);
  asking2.say("history stayed private on this device.");
  asking2.end();

  await hand.until(
    "Bob private chat answered (2nd)",
    (q2: string, a2: string) => {
      const thread = document.querySelector<HTMLElement>('.orbit-thread[data-look="exchange"]');
      if (!thread) return false;
      const entries = [...thread.querySelectorAll<HTMLElement>("[data-entry]")];
      const text = thread.innerText;
      return entries.length >= 4 && text.includes(q2) && text.includes(a2) && !text.includes("Working");
    },
    q2Canary,
    a2Canary,
  );
  await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
  await capture("s8-2-bob-private-answered");

  const allCanaries = [qCanary, aCanary, q2Canary, a2Canary] as const;
  const listed = await mustOp<{ chats: { chat: string; member?: string; title: string; turns: number }[] }>("alphaino.list-chats", {});
  const bobChat = listed.chats.find(c => !c.member && c.title.includes(qCanary));
  if (!bobChat) {
    throw new Error(`s8 (bob): private chat not found in alphaino.list-chats: ${JSON.stringify(listed.chats)}`);
  }
  const chatDetail = await mustOp<{ title: string; turns: { words: string }[] }>("alphaino.get-chat", { chat: bobChat.chat });
  for (const needle of allCanaries) {
    if (!chatDetail.turns.some(t => t.words.includes(needle))) {
      throw new Error(`s8 (bob): alphaino.get-chat missing "${needle}": ${JSON.stringify(chatDetail)}`);
    }
  }

  let privateChatHits: { file: string; needle: string }[] = [];
  await see("Bob persisted both private exchanges under Orbit-Ob/private/", async () => {
    const files = await listPrivateFiles(vault);
    const hits: { file: string; needle: string }[] = [];
    for (const rel of files) {
      if (!rel.startsWith("Orbit-Ob/private/")) continue;
      const raw = await readFile(join(vault, rel), "utf8").catch(() => "");
      for (const needle of allCanaries) {
        if (raw.includes(needle)) hits.push({ file: rel, needle });
      }
    }
    privateChatHits = hits;
    return allCanaries.every(needle => hits.some(h => h.needle === needle));
  }, { tries: 25, waitMs: 300 });

  const afterPrivate = await listPrivateFiles(vault);
  const afterGitignore = await readGitignore();
  if (hasPrivateGitignoreRules(afterGitignore)) {
    throw new Error("s8 (bob): .gitignore unexpectedly changed to include Orbit private rules");
  }
  const excludeAfter = await readGitInfoExclude();
  const excludeAfterCounts = countPrivateRules(excludeAfter);
  if (excludeAfterCounts.current !== 1 || excludeAfterCounts.legacy !== 1) {
    throw new Error(`s8 (bob): expected one Orbit private exclude block in .git/info/exclude, got ${JSON.stringify(excludeAfterCounts)}`);
  }
  const checkIgnore = await gitCheckIgnorePrivate(vault);
  if (!checkIgnore.current.includes("info/exclude") || !checkIgnore.legacy.includes("info/exclude")) {
    throw new Error(`s8 (bob): git check-ignore did not resolve through info/exclude: ${JSON.stringify(checkIgnore)}`);
  }
  const bobAudit = await gitPrivateAudit(vault);
  const dryAdd = await gitDryRunAddPrivate(vault);
  if (bobAudit.status.length || bobAudit.tracked.length || bobAudit.history.length || dryAdd.length) {
    throw new Error(`s8 (bob): private files entered git or dry-run git add -A: ${JSON.stringify({ bobAudit, dryAdd })}`);
  }
  const newNotices = (await readNotices()).slice(beforeNotices.length);
  const unexpectedNotice = findSourcesNotice(newNotices, "");
  if (unexpectedNotice) {
    issues.push(`s8 (bob): unexpected private/sources notice during member private chat: ${unexpectedNotice}`);
  }

  // Restart Bob's Obsidian and prove the private chat + answer survive restart (#25115).
  const runningBob = getHost();
  if (!runningBob) throw new Error("s8 (bob): missing Obsidian host before restart");
  const quitRes = await runningBob.quit();
  host = null;
  if (!quitRes.gone || !quitRes.portClosed) {
    throw new Error(`s8 (bob): Obsidian did not close cleanly before restart: ${JSON.stringify(quitRes)}`);
  }
  await launch(false);
  await syncSettled(12);
  const listedAfterRestart = await mustOp<{ chats: { chat: string; member?: string; title: string; turns: number }[] }>("alphaino.list-chats", {});
  const bobChatAfterRestart = listedAfterRestart.chats.find(c => c.chat === bobChat.chat && !c.member);
  if (!bobChatAfterRestart) {
    throw new Error(`s8 (bob): private chat ${bobChat.chat} missing after restart: ${JSON.stringify(listedAfterRestart.chats)}`);
  }
  const chatAfterRestart = await mustOp<{ title: string; turns: { words: string }[] }>("alphaino.get-chat", { chat: bobChat.chat });
  for (const needle of allCanaries) {
    if (!chatAfterRestart.turns.some(t => t.words.includes(needle))) {
      throw new Error(`s8 (bob): private chat turn missing "${needle}" after restart: ${JSON.stringify(chatAfterRestart)}`);
    }
  }
  await mustOp("alphaino.open", { chat: bobChat.chat });
  await hand.until(
    "Bob private chat visible after restart",
    (needles: readonly string[]) => {
      const thread = document.querySelector<HTMLElement>('.orbit-thread[data-look="exchange"]');
      if (!thread) return false;
      const text = thread.innerText;
      return needles.every(n => text.includes(n));
    },
    allCanaries,
  );
  await capture("s8-2b-bob-after-restart");

  const sharedMarker = `Shared sync check after Bob private chat (${tag}).`;
  const beforeRefs = await remoteRefsDigest();
  await hand.run(async (path: string, line: string) => {
    const v = (window as any).app.vault;
    await v.process(v.getAbstractFileByPath(path), (old: string) => old + "\n" + line + "\n");
  }, NOTE, sharedMarker);
  const pushed = await waitAnyRemoteChange(beforeRefs, 12_000);
  if (pushed.next === beforeRefs) {
    await see("Bob pushed post-private shared edit to remote", async () => {
      await callOp("sync.now", {});
      const now = await remoteRefsDigest();
      return Boolean(now && now !== beforeRefs);
    }, { tries: 20, waitMs: 500 });
  }
  await syncSettled(12);
  say("s8-bob-synced", { chatId: bobChat.chat, qCanary, aCanary, q2Canary, a2Canary, sharedMarker });
  await hear("s8-alice-checked");

  const linesOf = (text: string) => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const remoteAudit = await gitPrivateAudit(remote, true);
  const remoteCanaryHits: Record<string, string[]> = {};
  for (const needle of allCanaries) {
    const hits = linesOf(await git(remote, ["log", "--all", "-S", needle, "--oneline"], home));
    if (hits.length) remoteCanaryHits[needle] = hits;
  }
  const remoteQHits = remoteCanaryHits[qCanary] ?? [];
  const remoteAHits = remoteCanaryHits[aCanary] ?? [];
  const remoteGitignore = await git(remote, ["show", "collab:.gitignore"], home);
  if (remoteAudit.history.length || remoteAudit.tree.length || Object.keys(remoteCanaryHits).length) {
    throw new Error(`s8 (bob): private content leaked into shared remote repo: ${JSON.stringify({ remoteAudit, remoteCanaryHits })}`);
  }
  if (hasPrivateGitignoreRules(remoteGitignore)) {
    throw new Error("s8 (bob): remote collab:.gitignore unexpectedly contains Orbit private rules");
  }
  const bobAuditFinal = await gitPrivateAudit(vault);
  const dryAddFinal = await gitDryRunAddPrivate(vault);
  if (bobAuditFinal.status.length || bobAuditFinal.tracked.length || bobAuditFinal.history.length || dryAddFinal.length) {
    throw new Error(`s8 (bob): private files entered Bob git state after sync: ${JSON.stringify({ bobAuditFinal, dryAddFinal })}`);
  }
  say("s8-bob-checked");
  await hand.run(() => { (window as any).app.workspace.detachLeavesOfType("orbit-alphaino.chat"); });
  await trace("after member private chat");
  return {
    maintains: teamStatus.maintains,
    chatId: bobChat.chat,
    turns: chatDetail.turns.length,
    survivedRestart: true,
    turnsAfterRestart: chatAfterRestart.turns.length,
    modelCalls: providers.answers.length - beforeCalls,
    privateFiles: afterPrivate,
    privateChatHits,
    excludeBeforeCounts,
    excludeAfterCounts,
    checkIgnore,
    dryAdd: dryAddFinal,
    gitAudit: bobAuditFinal,
    remoteAudit,
    remoteQHits,
    remoteAHits,
    newNotices,
  };
}

async function runStory1() {
  const details: Record<string, unknown> = {};
  if (hasPrivateGitignoreRules(await readGitignore())) {
    throw new Error("s1: kit .gitignore unexpectedly already includes Orbit private rules");
  }
  const beforeNotices = await readNotices();
  const timings: {
    trial: number;
    sendToAtWorkMs: number;
    sendToAnswerMs: number;
    carrierMs: number;
    breakdown: Record<string, number>;
  }[] = [];

  if (order.role === "bob") {
    await hand.run(async (notePath: string) => {
      const { app } = window as any;
      await app.workspace.openLinkText(notePath, "", false);
      await new Promise(r => setTimeout(r, 250));
      app.commands.executeCommandById("orbit:comment.open-new");
    }, NOTE);
    await clickComposer();
    await mentionRemoteAgent(otherAgentName, otherDeviceName, "Please check both paragraphs.");
    await hand.until("terms strip shows Alice Mac", hasSurfaceText, SURFACE, "Alice Mac", "shared discussion");
    await capture("s1-1-bob-before-send");

    const beforeRefs = await remoteRefsDigest();
    await pressDialogButton("bob comment", "Comment");
    await hand.until("first-use confirm", () => document.body.innerText.includes("Send request"));
    await capture("s1-1b-bob-confirm");
    log("s1a: pressing Send request");
    await hand.press("confirm send", "Send request");
    log("s1a: waiting for bob comment posted");
    await hand.until("bob comment posted", (surface: string) => document.querySelectorAll(`${surface} [data-entry]`).length >= 1, SURFACE);
    log("s1a: bob comment posted; waiting remote change");
    const push1 = await waitAnyRemoteChange(beforeRefs, 8_000);
    log(`s1a: remote changed in ${push1.ms}ms (auto=${push1.auto}); settling sync`);
    await syncSettled(6);
    log("s1a: listing threads");
    const threads = await listThreadsForNote();
    const threadId = threads.at(-1)?.thread ?? "";
    log(`s1a: threadId=${threadId}`);
    say("s1a-sent", { thread: threadId, autoPushMs: push1.ms, auto: push1.auto });

    await hear("s1a-working");
    log("s1a: pulling for Working");
    await see("Bob saw Working", async () => {
      await callOp("sync.now", {});
      const txt = await readDialogText();
      return txt.includes("Working") ? true : null;
    }, { tries: 25, waitMs: 400 });
    await capture("s1-3-bob-working");
    say("s1a-bob-saw-working");

    await hear("s1a-answered");
    log("s1a: pulling for answer");
    await see("Bob saw first answer", async () => {
      await callOp("sync.now", {});
      const txt = await readDialogText();
      return txt.includes("Alice’s helper checked both paragraphs: they match.") ? true : null;
    }, { tries: 25, waitMs: 400 });
    await observeAnswer("first on Bob", "Please check both paragraphs.");
    await capture("s1-4-bob-answered");
    details.s1aEntries = await readDialogEntries();
    details.s1aDialog = await readDialogText();

    await clickComposer();
    await mentionRemoteAgent(otherAgentName, otherDeviceName, "Second check please.");
    await hand.until("terms strip second", hasSurfaceText, SURFACE, "Alice Mac");
    const beforeRefs2 = await remoteRefsDigest();
    await pressDialogButton("bob reply", "Reply");
    await sleep(400);
    const askedAgain = await hand.run(() => document.body.innerText.includes("Send request"));
    if (askedAgain) throw new Error("Bob was asked Send request a second time for the same confirmed agent");
    await waitAnyRemoteChange(beforeRefs2, 8_000);
    await syncSettled(6);
    say("s1b-sent", { thread: threadId });

    await hear("s1b-answered");
    await see("Bob saw second answer", async () => {
      await callOp("sync.now", {});
      const txt = await readDialogText();
      return txt.includes("Second check from Alice’s helper: confirmed without asking again.") ? true : null;
    }, { tries: 20, waitMs: 400 });
    await observeAnswer("second on Bob", "Second check please.");
    await capture("s1-5-bob-second");
    details.s1bEntries = await readDialogEntries();

    const s1cInfo = await hear("s1c-sent");
    const reverseThread = String(s1cInfo.thread ?? "");
    await closeDialogs();
    await see("Bob saw reverse thread", async () => {
      await callOp("sync.now", {});
      const list = await listThreadsForNote();
      return list.some(t => t.thread === reverseThread) ? true : null;
    }, { tries: 20, waitMs: 400 });
    await openThreadDialog(reverseThread);
    await hand.until("bob approval needed", hasSurfaceText, SURFACE, "Your approval is needed", "Always allow this device");
    await capture("s1-6-bob-approval");

    const askingP = waitAsking(20_000);
    await pressDialogButton("bob always allow", "Always allow this device");
    const asking = await askingP;
    asking.say("Bob’s helper checked the schedule: all clear.");
    asking.end();
    await hand.until("bob reverse answered", hasSurfaceText, SURFACE, "Bob’s helper checked the schedule: all clear.");
    await trace("reverse on Bob");
    await capture("s1-7-bob-answered");
    details.s1cEntries = await readDialogEntries();
    await syncSettled(10);
    say("s1c-answered");
    await hear("s1c-done");

    await closeDialogs();
    await openThreadDialog(threadId);
    for (let trial = 1; trial <= 3; trial += 1) {
      await clickComposer();
      await mentionRemoteAgent(otherAgentName, otherDeviceName, `Timing check #${trial}.`);
      await hand.until("terms strip timing", hasSurfaceText, SURFACE, "Alice Mac");
      const prevRefs = await remoteRefsDigest();
      const t0 = Date.now();
      await pressDialogButton(`timing ${trial} reply`, "Reply");
      const push1Res = await waitAnyRemoteChange(prevRefs, 8_000);
      const tPushed = Date.now();
      say(`timing-${trial}-sent`, { trial, t0, push1Ms: push1Res.ms, auto: push1Res.auto });

      const workMsg = await hear(`timing-${trial}-working`);
      const tPullWorkStart = Date.now();
      await see("Bob saw Working on trial", async () => {
        await callOp("sync.now", {});
        const txt = await readDialogText();
        const start = txt.lastIndexOf(`Timing check #${trial}.`);
        return start >= 0 && txt.slice(start).includes("Working");
      }, { tries: 20, waitMs: 250 });
      const tBobWorking = Date.now();
      const pull2Ms = tBobWorking - tPullWorkStart;
      say(`timing-${trial}-saw-working`);

      const ansMsg = await hear(`timing-${trial}-answered`);
      const tPullAnsStart = Date.now();
      const expectedAns = `Timing answer #${trial} from Alice’s helper.`;
      await see("Bob saw trial answer", async () => {
        await callOp("sync.now", {});
        const txt = await readDialogText();
        return txt.includes(expectedAns) ? true : null;
      }, { tries: 20, waitMs: 250 });
      const tBobAnswered = Date.now();
      const pull3Ms = tBobAnswered - tPullAnsStart;
      say(`timing-${trial}-done`);

      const carrierPush1 = tPushed - t0;
      const carrierPull1 = Number(workMsg.pull1Ms ?? 0);
      const carrierPush2 = Number(workMsg.push2Ms ?? 0);
      const carrierPush3 = Number(ansMsg.push3Ms ?? 0);
      const carrierMs = carrierPush1 + carrierPull1 + carrierPush2 + pull2Ms + carrierPush3 + pull3Ms;
      timings.push({
        trial,
        sendToAtWorkMs: tBobWorking - t0,
        sendToAnswerMs: tBobAnswered - t0,
        carrierMs,
        breakdown: { carrierPush1, carrierPull1, carrierPush2, carrierPull2: pull2Ms, carrierPush3, carrierPull3: pull3Ms },
      });
    }
    details.timings = timings;
  } else {
    const s1aInfo = await hear("s1a-sent");
    const threadId = String(s1aInfo.thread ?? "");
    log(`s1a: pulling thread ${threadId}`);
    await see("Alice received thread", async () => {
      await callOp("sync.now", {});
      const list = await listThreadsForNote();
      return list.some(t => t.thread === threadId) ? true : null;
    }, { tries: 25, waitMs: 400 });
    await openThreadDialog(threadId);
    await hand.until("alice approval needed", hasSurfaceText, SURFACE, "Your approval is needed", "Always allow this device");
    await capture("s1-2-alice-approval");

    const beforeWorkRefs = await remoteRefsDigest();
    const asking1P = waitAsking(20_000);
    await pressDialogButton("alice always allow", "Always allow this device");
    const asking1 = await asking1P;
    asking1.say("Alice’s helper checked both paragraphs: ");
    await hand.until("alice working visible", hasSurfaceText, SURFACE, "Working");
    await capture("s1-3-alice-working");
    await waitAnyRemoteChange(beforeWorkRefs, 8_000);
    await syncSettled(6);
    say("s1a-working");

    await hear("s1a-bob-saw-working");
    asking1.say("they match.");
    asking1.end();
    await hand.until("alice answered", hasSurfaceText, SURFACE, "Alice’s helper checked both paragraphs: they match.");
    await observeAnswer("first on Alice", "Please check both paragraphs.");
    await capture("s1-4-alice-answered");
    details.s1aEntries = await readDialogEntries();
    details.s1aDialog = await readDialogText();
    await syncSettled(10);
    say("s1a-answered");

    await hear("s1b-sent");
    const asking2P = waitAsking(20_000);
    await see("Alice saw second request", async () => {
      await callOp("sync.now", {});
      const txt = await readDialogText();
      return txt.includes("Second check please.") ? true : null;
    }, { tries: 20, waitMs: 400 });
    const askedOnSecond = await hand.run(() => document.body.innerText.includes("Your approval is needed"));
    if (askedOnSecond) throw new Error("Alice was asked for approval again on the second request");
    const asking2 = await asking2P;
    asking2.say("Second check from Alice’s helper: confirmed without asking again.");
    asking2.end();
    await hand.until("alice second answered", hasSurfaceText, SURFACE, "Second check from Alice’s helper: confirmed without asking again.");
    await syncSettled(6);
    await observeAnswer("second on Alice", "Second check please.");
    await capture("s1-5-alice-second");
    details.s1bEntries = await readDialogEntries();
    await syncSettled(10);
    say("s1b-answered");

    await closeDialogs();
    await hand.run(async (notePath: string) => {
      const { app } = window as any;
      await app.workspace.openLinkText(notePath, "", false);
      await new Promise(r => setTimeout(r, 250));
      app.commands.executeCommandById("orbit:comment.open-new");
    }, NOTE);
    await clickComposer();
    await mentionRemoteAgent(otherAgentName, otherDeviceName, "Please confirm the schedule.");
    await hand.until("terms strip shows Bob Mac", hasSurfaceText, SURFACE, "Bob Mac");
    await capture("s1-6-alice-before-send");
    await pressDialogButton("alice comment", "Comment");
    await hand.until("alice first-use confirm", () => document.body.innerText.includes("Send request"));
    await hand.press("alice confirm send", "Send request");
    await hand.until("alice comment posted", (surface: string) => document.querySelectorAll(`${surface} [data-entry]`).length >= 1, SURFACE);
    await syncSettled(10);
    const allThreads = await listThreadsForNote();
    const reverseThread = allThreads.find(t => t.thread !== threadId)?.thread;
    if (!reverseThread) throw new Error("The reverse question has no separate thread");
    say("s1c-sent", { thread: reverseThread });

    await hear("s1c-answered");
    await see("Alice saw reverse answer", async () => {
      await callOp("sync.now", {});
      const txt = await readDialogText();
      return txt.includes("Bob’s helper checked the schedule: all clear.") ? true : null;
    }, { tries: 20, waitMs: 400 });
    await trace("reverse on Alice");
    await capture("s1-7-alice-answered");
    details.s1cEntries = await readDialogEntries();
    say("s1c-done");

    await closeDialogs();
    await openThreadDialog(threadId);
    for (let trial = 1; trial <= 3; trial += 1) {
      await hear(`timing-${trial}-sent`);
      const askingP = waitAsking(20_000);
      const tPull1Start = Date.now();
      await see("Alice saw trial request", async () => {
        await callOp("sync.now", {});
        const txt = await readDialogText();
        return txt.includes(`Timing check #${trial}.`) ? true : null;
      }, { tries: 20, waitMs: 250 });
      const pull1Ms = Date.now() - tPull1Start;
      const beforeWork = await remoteRefsDigest();
      const asking = await askingP;
      asking.say(`Timing answer #${trial} `);
      await hand.until("alice timing working", (surface: string, question: string) => {
        const text = [...document.querySelectorAll<HTMLElement>(surface)].filter(el => el.getClientRects().length).map(el => el.innerText).join("\n");
        const start = text.lastIndexOf(question);
        return start >= 0 && text.slice(start).includes("Working");
      }, SURFACE, `Timing check #${trial}.`);
      const push2Res = await waitAnyRemoteChange(beforeWork, 8_000);
      await syncSettled(4);
      say(`timing-${trial}-working`, { pull1Ms, push2Ms: push2Res.ms });

      await hear(`timing-${trial}-saw-working`);
      const beforeAns = await remoteRefsDigest();
      asking.say("from Alice’s helper.");
      asking.end();
      const expectedAns = `Timing answer #${trial} from Alice’s helper.`;
      await hand.until("alice timing answered", hasSurfaceText, SURFACE, expectedAns);
      const push3Res = await waitAnyRemoteChange(beforeAns, 8_000);
      await syncSettled(4);
      say(`timing-${trial}-answered`, { push3Ms: push3Res.ms });
      await hear(`timing-${trial}-done`);
    }
  }

  await trace("after trials");
  await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.still());
  await see("s1 kept private sources under Orbit-Ob/private/", async () => {
    const files = await listPrivateFiles(vault);
    const list = await listPrivateReadings();
    return files.some(f => f.startsWith("Orbit-Ob/private/")) && list.some(r => r.private && r.sources > 0);
  }, { tries: 25, waitMs: 300 });
  const privateFiles = await listPrivateFiles(vault);
  const readings = await listPrivateReadings();
  const gitAudit = await gitPrivateAudit(vault);
  const remoteAudit = !order.seed ? await gitPrivateAudit(remote, true) : null;
  const excludeCounts = countPrivateRules(await readGitInfoExclude());
  const checkIgnore = await gitCheckIgnorePrivate(vault);
  const dryAdd = await gitDryRunAddPrivate(vault);
  const notices = (await readNotices()).slice(beforeNotices.length);
  const sourcesNotice = findSourcesNotice(notices, await readDialogText());
  if (hasPrivateGitignoreRules(await readGitignore())) {
    throw new Error(`s1 (${order.role}): .gitignore unexpectedly changed to include Orbit private rules`);
  }
  if (excludeCounts.current !== 1 || excludeCounts.legacy !== 1) {
    throw new Error(`s1 (${order.role}): expected one Orbit private exclude block in .git/info/exclude, got ${JSON.stringify(excludeCounts)}`);
  }
  if (!checkIgnore.current.includes("info/exclude") || !checkIgnore.legacy.includes("info/exclude")) {
    throw new Error(`s1 (${order.role}): git check-ignore did not match info/exclude: ${JSON.stringify(checkIgnore)}`);
  }
  if (gitAudit.status.length || gitAudit.tracked.length || gitAudit.history.length || dryAdd.length) {
    throw new Error(`s1 (${order.role}): private files entered git or dry-run add: ${JSON.stringify({ gitAudit, dryAdd })}`);
  }
  if (remoteAudit && (remoteAudit.history.length || remoteAudit.tree.length)) {
    throw new Error(`s1: private files entered shared remote repo: ${JSON.stringify(remoteAudit)}`);
  }
  if (sourcesNotice) {
    issues.push(`s1 (${order.role}): unexpected unkept-sources notice after auto-exclude: ${sourcesNotice}`);
  }
  details.privateFiles = privateFiles;
  details.readings = readings;
  details.gitAudit = gitAudit;
  details.remoteAudit = remoteAudit;
  details.excludeCounts = excludeCounts;
  details.checkIgnore = checkIgnore;
  details.dryAdd = dryAdd;
  details.notices = notices;
  details.sourcesNotice = sourcesNotice;
  return details;
}

const report: Record<string, unknown> = {
  run: order.run,
  side: order.side,
  role: order.role,
  machine: machineTag(order.run),
  stories: {},
  issues,
  traces,
  shots: shotsSent,
  consoleErrors: [],
  ok: false,
};

try {
  if (order.role === "alice") {
    await launch(true);
    await syncSettled(12);
    say("team-founded");
  } else {
    await hear("team-founded");
    await git(vault, ["pull", "--ff-only", "origin", "collab"], home);
    await launch(true);
  }
  await hand.run(async () => {
    const { app } = window as any;
    const { orbit } = app.plugins.plugins.orbit.running;
    app.vault.setConfig("settingsPopoutWindow", false);
    await orbit.me.call(orbit.named("config.open"), { page: "agents" });
  });
  await agentsPage({ hand: () => hand, providers }).connectAndUse({
    key: sampleKeys.google,
    model: MODEL,
    byKey: true,
    submitByEnter: true,
  });
  await hand.run(() => { (window as any).app.setting.close(); });
  await hand.until("settings closed", () => !document.querySelector(".modal-container .vertical-tab-content"));
  const pairing = await setupIdentityAndPair();
  report.pairing = pairing;
  if (order.role === "bob") {
    await startOrbitTeam((operation, input, press) => callOp(operation, input, press), { canFound: false });
    await syncSettled(12);
  }
  if (hasPrivateGitignoreRules(await readGitignore())) {
    throw new Error(`init (${order.role}): .gitignore unexpectedly contains Orbit private rules at startup`);
  }
  if (hasPrivateExcludeRules(await readGitInfoExclude())) {
    throw new Error(`init (${order.role}): .git/info/exclude unexpectedly contains Orbit private rules before any private write`);
  }
  const storyOut: Record<string, unknown> = {};
  report.stories = storyOut;
  for (const story of order.stories) {
    if (story === "s1") storyOut.s1 = await runStory1();
    else if (story === "s2" && storyOut.s1) storyOut.s2 = await onTask();
    else if (story === "s3" && storyOut.s1) storyOut.s3 = await afterOutage();
    else if (story === "s4" && storyOut.s1) storyOut.s4 = await withdrawalAndStop();
    else if (story === "s5" && storyOut.s1) storyOut.s5 = storyOut.s7 = await whileWorking();
    else if (story === "s6" && storyOut.s1) storyOut.s6 = await permissions();
    else if (story === "s8") storyOut.s8 = await privateChatAsMember(Boolean(storyOut.s1));
    else throw new Error(`unknown story: ${story}`);
  }
  report.consoleErrors = getHost()?.consoleErrors ?? [];
  report.ok = !issues.length;
} catch (error) {
  report.consoleErrors = getHost()?.consoleErrors ?? [];
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  if (!String(report.error).includes('got "failed"')) say("failed");
  if (getHost()?.cdp && report.pairing) {
    try { await trace("failure"); } catch (traceError) { log("Trace unavailable: " + String(traceError)); }
  }
  if (getHost()?.cdp && String(report.error).includes("timed out")) {
    const devices = await callOp<{ name: string; is: string; knowsMe: boolean }[]>("identity.list-devices", {});
    if (devices.ok) log("devices: " + JSON.stringify(devices.value.map(({ name, is, knowsMe }) => ({ name, is, knowsMe }))));
    const agents = await callOp<{ name: string; on: string }[]>("identity.list-agents", {});
    if (agents.ok) log("agents: " + JSON.stringify(agents.value.map(({ name, on }) => ({ name, on }))));
    log("sync: " + JSON.stringify(await callOp("sync.status", {})));
  }
  try { await capture(`error-${order.role}`); } catch (captureError) { log("No failure screenshot: " + String(captureError)); }
  log(`FAILED: ${report.error}`);
} finally {
  let closed = { gone: true, portClosed: true };
  const running = getHost();
  if (running) {
    closed = await running.quit().catch(() => ({ gone: false, portClosed: false }));
    host = null;
  }
  await standIn.close();
  await rm(root, { recursive: true, force: true });
  report.cleanup = { ...closed, scratchGone: !existsSync(root) };
  await writeFile(join(out, "report.json"), JSON.stringify(report));
  const clean = closed.gone && closed.portClosed && !existsSync(root);
  sendFrame({ kind: "cleanup", ok: clean, pidsGone: closed.gone, portsClosed: closed.portClosed });
  process.exit(clean ? 0 : 1);
}
