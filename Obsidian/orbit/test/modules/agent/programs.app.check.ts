// An agent program of this computer in the real Obsidian with the build that people get; only the program is a stand-in: node test/modules/agent/programs.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asks } from "../../../src/contracts/mention.ts";
import type { Key } from "../../../src/kernel/index.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";
import { VIEW } from "../comment/side-walk.ts";

const { shots } = appCheckArgs(), dir = mkdtempSync(join(tmpdir(), "orbit-program-walk-")), program = join(dir, "claude.mjs");
copyFileSync(join(import.meta.dirname, "fixtures/program.mjs"), program);
const seen = (): readonly { readonly checked?: readonly string[]; readonly pid?: number; readonly cwd?: string; readonly input?: string }[] =>
  existsSync(join(dir, "seen")) ? readFileSync(join(dir, "seen"), "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

const WORDS = "How many boats pay?", session = await openOrbitApp({ name: "programs", deadlineMs: 120_000, seedFiles: { "Notes/Harbour.md": "# Harbour fees\n\nTwelve boats lie in the harbour, and nine of them pay.\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "programs-"));
const call = (name: string, input: object, press = false, shown = false): Promise<any> => hand.run(async (name: string, input: object, press: boolean, shown: boolean) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running, op = orbit.named(name);
  try {
    const plan = shown ? (await orbit.me.call(op, input, { dry: true })).plan.seal : undefined;
    return (await orbit.me.call(op, input, press ? { press: orbit.press(), ...plan ? { plan } : {} } : {})).out ?? null;
  } catch (error: any) { return { refused: error.code, says: error.says?.en ?? String(error) }; }
}, name, input, press, shown);
const done = (out: any): any => { assert.ok(!out?.refused, JSON.stringify(out)); return out; };
const about = async () => done(await call("agent.list-programs", {})).programs.find((one: { kind: string }) => one.kind === "claude");

let question = "", me = "";
const ask = async (key: string) => {
  const [one] = asks({ key, asker: me, words: WORDS, names: [], to: [{ agent: { person: me, agent: "claude" }, wish: null }], about: [{ on: { to: "item", item: question as Key }, seen: null, words: null, why: "here" }], answer: "reply" });
  return call("agent.create-request", { ask: one, until: new Date(Date.now() + 3_600_000).toISOString() }, true, true);
};
const until = async (what: string, is: () => boolean) => { for (const end = Date.now() + 8_000; !is(); await new Promise(next => setTimeout(next, 30))) assert.ok(Date.now() < end, what); };
const SURFACE = `:is(${VIEW}, .orbit-margin-card[data-open], .orbit-dialog)`;
const composerFocused = (surface: string) => {
  const active = document.activeElement as HTMLElement | null;
  return !!active?.classList.contains("cm-content") && active.getClientRects().length > 0 && !!active.closest(".orbit-composer")?.closest(surface);
};

const ready = () => hand.until("Orbit", () => !!(window as any).app.plugins.plugins.orbit?.running?.orbit);
try {
  await walk(session, hand, "an agent program", ready, [
    ["nothing starts until Check is pressed, and a check only asks for the version", async () => {
      done(await call("config.update", { for: "device", set: { "agent.program-paths": [program] } }));
      assert.equal((await about()).status, "unchecked");
      assert.equal((await call("agent.scan-programs", { kinds: ["claude"] })).refused, "person-only");
      assert.deepEqual(seen(), []);
      done(await call("agent.scan-programs", { kinds: ["claude"] }, true));
      assert.deepEqual(seen(), [{ kind: "claude", checked: ["--version"] }]);
      const { status, connected, act } = await about();
      assert.deepEqual({ status, connected, act }, { status: "ready", connected: false, act: "choose" });
    }],
    ["he writes a question, and before he has connected the program it isn't asked", async () => {
      await hand.run(async () => {
        const { app } = window as any;
        await app.workspace.openLinkText("Notes/Harbour.md", "", false);
        await new Promise(next => setTimeout(next, 300));
        app.commands.executeCommandById("orbit:comment.open-new");
      });
      await hand.until("the box", composerFocused, SURFACE);
      await hand.type(WORDS);
      await hand.press("send", "Comment");
      await hand.until("the comment", (surface: string) => !!document.querySelector(surface)?.querySelector("[data-entry]"), SURFACE);
      question = await hand.run((surface: string) => document.querySelector<HTMLElement>(surface)!.querySelector<HTMLElement>("[data-entry]")!.dataset.entry!, SURFACE);
      me = await hand.run(() => (window as any).app.plugins.plugins.orbit.running.orbit.me.me);
      assert.equal((await ask("early")).refused, "unavailable");
      assert.equal(seen().length, 1);
      done(await call("agent.connect-program", { kind: "claude", notice: (await about()).notice.id }, true));
    }],
    ["while it works, the line at the question names the program, and Stop ends it", async () => {
      writeFileSync(join(dir, "act"), "hangs");
      done(await ask("stopped"));
      await hand.until("at work", shows, "Claude Code · Working");
      await hand.until("the first words", shows, "Nine");
      await hand.picture("1-at-work");
      const { pid, cwd } = seen().findLast(one => one.pid)!;
      assert.ok(isAlive(pid!));
      await hand.press("stop", "Stop");
      await hand.until("stopped", shows, "Claude Code · Stopped");
      await until("the program goes on after Stop", () => !isAlive(pid!) && !existsSync(cwd!));
    }],
    ["the next answer stands below the question, and the program has gone", async () => {
      writeFileSync(join(dir, "act"), "lingers");
      done(await ask("answered"));
      await hand.until("the answer", (surface: string) => {
        const box = document.querySelector<HTMLElement>(surface);
        return !!box && box.querySelectorAll("[data-entry]").length === 2 && document.body.innerText.includes("Nine boats pay.");
      }, SURFACE);
      await hand.picture("2-answer");
      const last = seen().findLast(one => one.pid)!;
      assert.ok(seen().findLast(one => one.input !== undefined)!.input!.includes("nine of them pay"));
      await until("the program stays after its answer", () => !isAlive(last.pid!) && !existsSync(last.cwd!));
      assert.equal((await about()).signIn, "in");
    }],
    ["a program that isn't signed in says so in words", async () => {
      writeFileSync(join(dir, "act"), "signed-out");
      done(await ask("signed-out"));
      await hand.until("the reason", shows, "This program isn’t signed in.");
      await hand.picture("3-signed-out");
    }],
  ]);
} finally { rmSync(dir, { recursive: true, force: true }); }
