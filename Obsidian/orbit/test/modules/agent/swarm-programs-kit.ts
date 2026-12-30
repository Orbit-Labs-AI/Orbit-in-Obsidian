import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reasons, type Why } from "../../../src/contracts/agent-state.ts";
import { openOrbitApp, type OrbitAppSession } from "../../e2e/app.ts";
import { Hand, MOD, pastFirstPage } from "../../e2e/hand.ts";
import { hosts, routeToStandIn, sampleKeys, StandInProviders, type Asking } from "../../kit/accounts.ts";
import { VIEW } from "../comment/side-walk.ts";

export interface Seen { readonly kind?: string; readonly pid?: number; readonly checked?: string[]; readonly input?: string; readonly cwd?: string }

export const isAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};

export function toolTurn(asking: Asking, calls: readonly { key: string; title: string; prompt: string; agent: string }[], answerWords?: string) {
  const payload = {
    candidates: [{ content: { role: "model", parts: calls.map(c => ({ functionCall: { name: "swarm", args: c } })) }, finishReason: "STOP", index: 0 }],
    usageMetadata: { promptTokenCount: 60, candidatesTokenCount: 40, totalTokenCount: 100 },
  };
  asking.raw(new TextEncoder().encode("data: " + JSON.stringify(payload) + "\n\n"));
  if (answerWords !== undefined) { asking.say(answerWords); asking.end({ read: 60, written: 30, thinking: 0 }); }
  else asking.end({ read: 60, written: 40, thinking: 0 });
}

export async function setupSwarmCase(caseName: string) {
  const gateOut = process.env.ORBIT_GATE_OUT || process.env.ORBIT_APP_PICTURES;
  const shotsDir = gateOut ? join(gateOut, "shots-" + caseName) : undefined;
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(process.env.ORBIT_E2E_TMP ?? tmpdir(), "orbit-sw-" + caseName + "-")));
  const dirA = join(dir, "claude"), dirB = join(dir, "codex");
  mkdirSync(dirA, { recursive: true });
  mkdirSync(dirB, { recursive: true });
  const fixture = join(import.meta.dirname, "fixtures/program.mjs");
  const pathA = join(dirA, "claude.mjs"), pathB = join(dirB, "codex.mjs");
  copyFileSync(fixture, pathA);
  copyFileSync(fixture, pathB);
  writeFileSync(join(dirA, "act"), "");
  writeFileSync(join(dirB, "act"), "");

  const providers = new StandInProviders();
  const server = await providers.serve();
  let stopModel = false;
  let modelHandler: ((asking: Asking) => void | Promise<void>) | null = null;
  const modelLog: string[] = [];
  void (async () => {
    while (!stopModel) {
      const asking = await providers.next();
      if (stopModel) break;
      const h = modelHandler as ((asking: Asking) => void | Promise<void>) | null;
      try {
        modelLog.push(asking.path + " len=" + asking.body.length + " swarmTool=" + (asking.body.includes('"name":"swarm"') || asking.body.includes('"name": "swarm"')) + " err=" + (asking.body.match(/\\"error\\"[^,}]{0,120}/)?.[0] || ""));
        if (h) await h(asking);
        else { asking.say("好的"); asking.end({ read: 60, written: 10, thinking: 0 }); }
      } catch (error) {
        modelLog.push("HANDLER_ERR " + String(error));
        try { asking.say("出错了"); asking.end({ read: 60, written: 10, thinking: 0 }); } catch { /* closed */ }
      }
    }
  })();

  const session: OrbitAppSession = await openOrbitApp({ name: "swarm-walk-" + caseName, deadlineMs: 180_000, seedFiles: { "Notes/海港费用.md": "# 海港费用\n\n十二艘船停在港内，九艘缴费。\n" } });
  const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shotsDir ? join(shotsDir, caseName + "-") : undefined, 20_000);
  const SURFACE = ":is(" + VIEW + ", .orbit-margin-card[data-open], .orbit-dialog)";
  const summary: { caseName: string; steps: { name: string; ok: boolean; ms: number; detail?: unknown; error?: string }[]; facts: Record<string, unknown> } = { caseName, steps: [], facts: {} };
  const saveSummary = () => { if (shotsDir) writeFileSync(join(shotsDir, "summary.json"), JSON.stringify(summary, null, 2)); };

  const seenIn = (sub: "a" | "b"): Seen[] => {
    const f = join(sub === "a" ? dirA : dirB, "seen");
    return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as Seen) : [];
  };
  const pidsIn = (sub: "a" | "b") => seenIn(sub).filter(s => Number.isInteger(s.pid)).map(s => s.pid!);
  const allKnownPids = new Set<number>();

  const call = (name: string, input: object, press = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean) => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    try { return (await orbit.me.call(orbit.named(name), input, press ? { press: orbit.press() } : {})).out ?? null; }
    catch (error: any) { return { refused: error?.code || "unknown", says: error?.says?.zh || error?.message || String(error) }; }
  }, name, input, press);

  const partsRows = (): Promise<any[]> => hand.run(() => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const coll = orbit.part("agent").of.collections.find((c: any) => c.id === "agent.parts");
    return [...orbit.me.all(coll)].map((r: any) => ({ part: r.part, root: r.root, agent: r.agent, title: r.title, state: r.state, why: r.why ?? null, activity: r.activity, result: r.result ?? null }));
  });

  const requestRows = (): Promise<any[]> => hand.run(() => {
    const { orbit } = (window as any).app.plugins.plugins.orbit.running;
    const coll = orbit.part("agent").of.collections.find((c: any) => c.id === "agent.requests");
    return [...orbit.me.all(coll)].map((r: any) => ({ request: r.request, state: r.state, why: r.why ?? null }));
  });

  const postReady = async () => {
    await hand.until("Orbit runs", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running?.orbit));
    await hand.run(routeToStandIn, server.port, Object.values(hosts));
    await hand.run(() => {
      localStorage.setItem("language", "zh");
      const p = (window as any).app.plugins.plugins.orbit;
      if (p.shell?.host?.language) p.shell.host.language.value = "zh";
    });
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await pastFirstPage(hand);
  };

  const waitFor = async (what: string, test: () => Promise<boolean> | boolean, ms = 25_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(done => setTimeout(done, 100))) if (await test()) return;
    throw new Error("timed out waiting for " + what);
  };

  const initModelAndPrograms = async (openSettingsShot = false) => {
    await session.launch({ enableOrbit: true });
    await postReady();
    const model = await hand.run(async (key: string) => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const press = (name: string, input: object, plan?: string) => orbit.me.call(orbit.named(name), input, { press: orbit.press(), ...(plan ? { plan } : {}) });
      const entry = await new Promise<any>(found => { orbit.me.items(orbit.part("auth").of.points.find((one: any) => one.id === "auth.key-entry"), (items: any[]) => { if (items[0]) found(items[0]); }); });
      const { account } = await (await entry.load()).connect({ provider: "google", label: "My key", key }, { caller: orbit.me, press: orbit.press() });
      const { models } = (await orbit.me.call(orbit.named("model.list"), { find: "gemini" })).out, { model, levels: [level] } = models.find((one: any) => /flash/i.test(one.model));
      await press("model.choose", { model, ...(level ? { level } : {}) });
      await press("model.choose-account", { account });
      const { notice } = (await orbit.me.call(orbit.named("model.status"), {})).out.terms;
      const { plan } = await orbit.me.call(orbit.named("model.create-consent"), { account, model, notice }, { dry: true });
      await press("model.create-consent", { account, model, notice }, plan.seal);
      return (await orbit.me.call(orbit.named("model.status"), {})).out;
    }, sampleKeys.google);
    if (model.blocked !== null) throw new Error("model blocked: " + JSON.stringify(model.blocked));

    await call("config.update", { for: "device", set: { "agent.program-paths": [pathA, pathB] } });
    const scanned = await call("agent.scan-programs", { kinds: ["claude", "codex"] }, true);
    if (scanned?.refused) throw new Error("scan refused: " + JSON.stringify(scanned));
    await waitFor("stand-ins ready", async () => {
      const l: any = await call("agent.list-programs", {});
      return l.programs?.filter((p: any) => p.kind === "claude" || p.kind === "codex").length === 2
        && l.programs.filter((p: any) => p.kind === "claude" || p.kind === "codex").every((p: any) => p.status === "ready");
    }, 20_000);
    for (const kind of ["claude", "codex"] as const) {
      const listed: any = await call("agent.list-programs", {});
      const one = listed.programs.find((p: any) => p.kind === kind);
      const connected = await call("agent.connect-program", { kind, notice: one.notice.id }, true);
      if (connected?.refused) throw new Error("connect refused: " + JSON.stringify(connected));
    }
    const listed: any = await call("agent.list-programs", {});
    const programs = listed.programs.filter((p: any) => ["claude", "codex"].includes(p.kind)).map((p: any) => ({ kind: p.kind, status: p.status, connected: p.connected, executable: p.executable }));
    for (const p of programs) {
      if (!p.connected || p.status !== "ready" || !p.executable?.startsWith(dir)) throw new Error("program not connected to stand-in: " + JSON.stringify(p));
    }
    let settingsInfo: any = { opened: false };
    if (openSettingsShot) {
      await call("config.open", { page: "agents", setting: "agent.program-paths" });
      await new Promise(done => setTimeout(done, 1500));
      settingsInfo = await hand.run(() => ({
        hasClaude: document.body.innerText.includes("Claude Code"), hasCodex: document.body.innerText.includes("Codex"),
        hasProgramsSection: document.body.innerText.includes("这台电脑上的 Agent 程序"), snippet: document.body.innerText.slice(0, 1200),
      }));
      await hand.picture("0-settings");
      await hand.run(() => { (window as any).app.setting?.close(); });
      await hand.key("Escape", "Escape", 27);
      await new Promise(done => setTimeout(done, 400));
    }
    return { programs, settingsInfo, model: model.terms?.model };
  };

  const openNote = async () => {
    await hand.run(async () => { await (window as any).app.workspace.openLinkText("Notes/海港费用.md", "", false); });
    await new Promise(done => setTimeout(done, 400));
  };

  const askAlphaino = async (words: string) => {
    await openNote();
    await hand.run(() => { (window as any).app.commands.executeCommandById("orbit:comment.open-new"); });
    const composer = SURFACE + " .orbit-composer .cm-content";
    await hand.until("comment composer stands", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].some(e => e.getClientRects().length), composer);
    await hand.reach("focus composer", (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter(e => e.getClientRects().length).at(-1), composer);
    await hand.key("a", "KeyA", 65, MOD);
    await hand.key("Backspace", "Backspace", 8);
    await new Promise(done => setTimeout(done, 200));
    for (const ch of "@al") await hand.type(ch);
    await hand.until("mention list", () => [...document.querySelectorAll<HTMLElement>(".suggestion-container .suggestion-item")].some(el => el.innerText.includes("AlphainO")));
    await hand.key("Enter", "Enter", 13);
    await hand.type(words);
    await hand.reach("press send comment", (surface: string) => {
      const comps = [...document.querySelectorAll<HTMLElement>(surface + " .orbit-composer")].filter(c => c.getClientRects().length);
      const box = comps.at(-1);
      return [...(box?.querySelectorAll<HTMLElement>("button, [role=button]") ?? [])].find(b => b.getClientRects().length && (b.innerText.trim() === "评论" || b.innerText.trim() === "发送"));
    }, SURFACE);
  };

  const openThreadWith = async (words: string) => {
    await openNote();
    await hand.run((words: string) => {
      const sel = '.orbit-margin button, .workspace-leaf-content[data-type="orbit-comment.side"] [role=row]';
      const btns = [...document.querySelectorAll<HTMLElement>(sel)].filter(el => el.getClientRects().length && el.innerText.includes(words));
      if (btns.length) btns[0]!.click();
      const cards = [...document.querySelectorAll<HTMLElement>(".orbit-margin-card[data-open], .orbit-margin")];
      return { clicked: btns.length, cards: cards.length };
    }, words);
    await new Promise(done => setTimeout(done, 900));
  };

  const unfoldSwarm = async () => {
    for (let i = 0; i < 12; i++) {
      const clicked = await hand.run(() => {
        const b = [...document.querySelectorAll<HTMLElement>("button, [role=button]")].find(el => el.getClientRects().length && el.innerText.trim().startsWith("Swarm") && el.getAttribute("aria-expanded") !== "true" && el.dataset.done !== "1") as HTMLElement | undefined;
        if (!b) return false;
        b.dataset.done = "1";
        b.click();
        return true;
      });
      if (!clicked) break;
      await new Promise(done => setTimeout(done, 150));
    }
    await new Promise(done => setTimeout(done, 400));
  };

  const bodyText = (): Promise<string> => hand.run(() => document.body.innerText);

  const stopPartUi = async (title: string) => {
    await hand.reach("Stop button of " + title, (title: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => {
      if (!b.getClientRects().length || b.innerText.trim() !== "停止") return false;
      let p: HTMLElement | null = b.parentElement;
      for (let i = 0; p && i < 8; i++, p = p.parentElement) if (p.innerText.includes(title) && p.innerText.length < 400) return true;
      return false;
    }), title);
  };

  const endOwned = (pid: number) => {
    if (!isAlive(pid)) return;
    const seen = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
    const command = (seen.stdout ?? "").trim();
    if (seen.status !== 0 || !command.includes(dir)) {
      console.log("left process " + pid + " not started by this run: " + (command.slice(0, 160) || "not visible"));
      return;
    }
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  };

  const calmDown = async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const coll = orbit.part("agent").of.collections.find((c: any) => c.id === "agent.parts");
      for (const r of orbit.me.all(coll)) {
        if (["waiting", "working", "publishing"].includes(r.state)) {
          try { await orbit.me.call(orbit.named("agent.stop-part"), { part: r.part }, { press: orbit.press() }); } catch { /* gone */ }
        }
      }
      const rq = orbit.part("agent").of.collections.find((c: any) => c.id === "agent.requests");
      for (const r of orbit.me.all(rq)) {
        if (["waiting", "working"].includes(r.state)) {
          try { await orbit.me.call(orbit.named("agent.stop-request"), { request: r.request }, { press: orbit.press() }); } catch { /* gone */ }
        }
      }
    }).catch(() => {});
    await new Promise(done => setTimeout(done, 800));
    for (const sub of ["a", "b"] as const) for (const pid of pidsIn(sub)) endOwned(pid);
  };

  let failed = 0;
  const runSteps = async (steps: readonly (readonly [string, () => Promise<unknown>])[]) => {
    for (const [name, work] of steps) {
      const began = Date.now();
      try {
        const detail = await work();
        summary.steps.push({ name, ok: true, ms: Date.now() - began, detail });
        console.log("PASS " + caseName + " | " + name + " (" + (Date.now() - began) + " ms)");
      } catch (error) {
        failed++;
        const message = String(error instanceof Error ? error.message : error).slice(0, 1800);
        await hand.failure(name, error).catch(() => {});
        summary.steps.push({ name, ok: false, ms: Date.now() - began, error: message });
        console.log("FAIL " + caseName + " | " + name + "\n  " + message);
        await calmDown();
      } finally {
        for (const sub of ["a", "b"] as const) for (const pid of pidsIn(sub)) allKnownPids.add(pid);
        summary.facts.modelLog = [...modelLog];
        summary.facts.lastParts = await partsRows().catch(e => [{ err: String(e) }]);
        summary.facts.lastRequests = await requestRows().catch(e => [{ err: String(e) }]);
        saveSummary();
      }
    }
  };

  const cleanup = async () => {
    stopModel = true;
    for (const pid of [...allKnownPids, ...pidsIn("a"), ...pidsIn("b")]) endOwned(pid);
    await session.close().catch(() => {});
    await server.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  };

  return {
    session, hand, dir, dirA, dirB, pathA, pathB, summary, saveSummary,
    setModelHandler: (h: ((asking: Asking) => void | Promise<void>) | null) => { modelHandler = h; },
    seenIn, pidsIn, isAlive, call, partsRows, requestRows, postReady, waitFor,
    initModelAndPrograms, askAlphaino, openThreadWith, unfoldSwarm, bodyText, stopPartUi, runSteps, cleanup,
    finish: async () => {
      const failedCount = summary.steps.filter(s => !s.ok).length;
      console.log("WALK_SUMMARY " + caseName + " " + JSON.stringify({ total: summary.steps.length, failed: failedCount, failedNames: summary.steps.filter(s => !s.ok).map(s => s.name) }));
      saveSummary();
      process.exit(failedCount || failed ? 1 : 0);
    },
  };
}

export const reasonZh = (why: string | null) => why && Object.hasOwn(reasons, why) ? reasons[why as Why].zh : "";
