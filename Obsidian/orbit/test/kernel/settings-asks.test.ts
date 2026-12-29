import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  agentEntry,
  agree,
  contract,
  flag,
  implement,
  Orbit,
  questions,
  setting,
  switchModule,
  undo,
  updateSettings,
  type Module,
} from "../../src/kernel/index.ts";
import { settingAsks } from "../../src/kernel/gate.ts";
import { Device, World } from "../kit/world/world.ts";

type Category = "rights" | "money-or-limit" | "sends-data" | "protection";

const ASKING_SETTINGS: Readonly<Record<string, { readonly category: Category; readonly reason: string }>> = {
  "memory.along": { category: "sends-data", reason: "Allows memories to accompany a question sent to a model." },
  "memory.by-itself": { category: "protection", reason: "Allows agents to remember personal information while answering." },
  "memory.most-along": { category: "money-or-limit", reason: "Changes the limit on memories that may accompany one question." },
  "agent.full-access": { category: "rights", reason: "Lets agents change records directly without asking first." },
  "agent.program-paths": { category: "rights", reason: "Sets external agent executable paths run on this device." },
  "git.program": { category: "rights", reason: "Sets the external Git executable path run on this device." },
  "forge.auth-source": { category: "rights", reason: "Selects which credential source authenticates GitHub requests." },
  "agent.try-again": { category: "money-or-limit", reason: "Automatically retries interrupted requests and may spend more." },
  "agent.minutes": { category: "money-or-limit", reason: "Raises the maximum duration of an agent run." },
  "search.closed-folders": { category: "protection", reason: "Opening a closed folder exposes its notes to search and any model selected for indexing." },
  "agent.daily-remote": { category: "money-or-limit", reason: "Raises how many teammate requests may use this account each day." },
  "agent.at-once": { category: "money-or-limit", reason: "Raises the number of concurrent Swarm subtasks." },
  "model.longest-answer": { category: "money-or-limit", reason: "Raises or removes the per-answer token spending limit." },
  "model.month-limit": { category: "money-or-limit", reason: "Raises or removes the monthly model spending cap." },
  "telemetry.send": { category: "sends-data", reason: "Sends usage telemetry off the device." },
  "sync.method": { category: "sends-data", reason: "Selects how vault data is synced off this device." },
  "sync.git": { category: "sends-data", reason: "Sends and receives vault changes through a Git remote." },
  "git.backup": { category: "sends-data", reason: "Sends eligible vault changes to the approved Git backup destination." },
  "git.team-destination": { category: "rights", reason: "Approves the single repository to which team devices may send backups." },
  "git.branch": { category: "sends-data", reason: "Selects which Git branch is committed and synced to the remote." },
  "git.runner": { category: "sends-data", reason: "Selects which Git runner pushes and pulls vault changes." },
  "git.ask-github-first": { category: "sends-data", reason: "Sends pre-pull network requests to GitHub." },
  "card.fetch-online": { category: "sends-data", reason: "Fetches link card metadata from external websites." },
  "cite.ask-registers": { category: "sends-data", reason: "Sends the requested reference identifier or title to a register." },
  "cite.zotero": { category: "sends-data", reason: "Sends the requested search to a local Zotero library." },
  "card.show-in-archive": { category: "sends-data", reason: "Fetches and shows online link cards in archived notes." },
  "forge.api-address": { category: "sends-data", reason: "Directs GitHub API requests and tokens to a configured server." },
  "metrics.by-member": { category: "sends-data", reason: "Exposes per-member statistics and comparisons to the team." },
  "metrics.share-writing": { category: "sends-data", reason: "Shares daily writing word counts with the team." },
  "guard.private-folder": { category: "protection", reason: "Controls which additional folders stay excluded from team sync." },
  "guard.deletion-limit": { category: "protection", reason: "Controls the mass-deletion threshold before confirmation is required." },
  "document.excluded-folders": { category: "protection", reason: "Removing a folder allows Orbit to create and change notes there." },
  "access.enforce-rules": { category: "protection", reason: "Toggles enforcement of folder edit rules and read-only protection." },
  "review.enough": { category: "protection", reason: "Controls whether one approval or every reviewer is required." },
  "review.free-properties": { category: "protection", reason: "Controls which properties may change after approval without re-review." },
  "decision.tie-breaker": { category: "protection", reason: "Sets who holds authority to break a tied vote." },
  "notify.system-banners": { category: "protection", reason: "Controls system banners that can expose private text on a locked screen." },
};

const CONTRACTS_DIR = path.resolve(import.meta.dirname, "../../src/contracts");
const REGISTER_PATH = path.resolve(import.meta.dirname, "../../scripts/settings/register.jsonl");

function collectSettings(value: unknown, found: Map<string, { readonly agent?: unknown; readonly source: string }>, seen: Set<unknown>, source: string): void {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  const record = value as Record<string, unknown>;
  if (record.kind === "setting" && typeof record.id === "string") {
    if (!found.has(record.id)) found.set(record.id, { agent: record.agent, source });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSettings(item, found, seen, source);
    return;
  }
  for (const child of Object.values(record)) collectSettings(child, found, seen, source);
}

test("every setting in contracts and register.jsonl declares agent and every asking setting stands in the documented list", async () => {
  const codeSettings = new Map<string, { readonly agent?: unknown; readonly source: string }>();
  const declaredInSource = new Set<string>();
  const files = fs.readdirSync(CONTRACTS_DIR).filter(name => name.endsWith(".ts")).sort();
  for (const file of files) {
    const full = path.join(CONTRACTS_DIR, file);
    const raw = fs.readFileSync(full, "utf8");
    for (const match of raw.matchAll(/\b(?:setting|declareSetting)\(\{[\s\S]*?\bid:\s*"([^"]+)"/g)) declaredInSource.add(match[1]!);
    const mod = await import(pathToFileURL(full).href);
    collectSettings(mod, codeSettings, new Set(), `src/contracts/${file}`);
  }

  for (const id of declaredInSource) assert.ok(codeSettings.has(id), `unexported setting declaration in contracts: ${id}`);
  assert.ok(codeSettings.size >= 28, `expected at least 28 contract settings, found ${codeSettings.size}`);

  const registerRows = fs.readFileSync(REGISTER_PATH, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line) as { readonly id: string; readonly agent?: unknown });
  const registerSettings = new Map<string, { readonly agent?: unknown; readonly source: string }>();
  for (const row of registerRows) registerSettings.set(row.id, { agent: row.agent, source: "scripts/settings/register.jsonl" });

  const unmarked: string[] = [];
  const mismatches: string[] = [];
  const askingFound = new Set<string>();

  for (const [id, entry] of codeSettings) {
    if (entry.agent !== "may" && entry.agent !== "asks") unmarked.push(`${id} (${entry.source})`);
    if (entry.agent === "asks") askingFound.add(id);
  }
  for (const [id, entry] of registerSettings) {
    if (entry.agent !== "may" && entry.agent !== "asks") unmarked.push(`${id} (${entry.source})`);
    if (entry.agent === "asks") askingFound.add(id);
    const inCode = codeSettings.get(id);
    if (inCode && inCode.agent !== entry.agent) mismatches.push(`${id}: code=${String(inCode.agent)} register=${String(entry.agent)}`);
  }

  assert.deepEqual(unmarked, [], `unmarked settings found: ${unmarked.join(", ")}`);
  assert.deepEqual(mismatches, [], `code/register agent mismatches: ${mismatches.join(", ")}`);

  const listed = Object.keys(ASKING_SETTINGS).sort();
  const actual = [...askingFound].sort();
  assert.deepEqual(actual, listed, "asking settings must match the documented list with reasons");
  for (const [id, meta] of Object.entries(ASKING_SETTINGS)) assert.ok(meta.reason.trim().length > 0, `empty reason for ${id}`);
});

const words = (en: string, zh = en) => ({ en, zh });
const helper = { person: "ada", agent: { id: "helper" } };

test("an agent may change an ordinary value but must ask to lock or unlock that same team setting", () => {
  const allowed = new Set(["prefs.safe"]);
  assert.equal(settingAsks("values", "prefs.safe", allowed), false);
  assert.equal(settingAsks("locks", "prefs.safe", allowed), true);
});

test("agents change agent:may settings with undo, while agent:asks and unmarked settings still ask first", async () => {
  const safe = setting({ id: "prefs.safe", feature: "prefs.safe", for: "person", level: "main", type: flag(), normal: false, name: words("Safe"), what: words("Safe"), agent: "may" });
  const guarded = setting({ id: "prefs.guarded", feature: "prefs.guarded", for: "person", level: "main", type: flag(), normal: false, name: words("Guarded"), what: words("Guarded"), agent: "asks" });
  const unmarked = setting({ id: "prefs.unmarked", feature: "prefs.unmarked", for: "person", level: "main", type: flag(), normal: false, name: words("Unmarked"), what: words("Unmarked") });
  const prefs = contract({ id: "prefs", name: words("Prefs"), settings: [safe, guarded, unmarked] });
  const mod: Module = { of: prefs, load: async () => ({ default: implement(prefs, () => ({})) }) };

  const world = new World(7);
  const mac = new Device(world, [mod], "ada");
  const orbit = await mac.open();
  const agent = orbit.as(helper, "agent");

  const done = await world.finish(agent.call(updateSettings, { set: { [safe.id]: true }, for: "person" }, { key: "safe-on" }));
  assert.ok(done.act);
  assert.equal(orbit.me.setting(safe), true);
  await world.finish(agent.call(undo, { act: done.act! }));
  assert.equal(orbit.me.setting(safe), false);

  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [guarded.id]: true }, for: "person" }, { key: "guarded-on" })), { code: "ask-first" });
  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [unmarked.id]: true }, for: "person" }, { key: "unmarked-on" })), { code: "ask-first" });
  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [safe.id]: true, [guarded.id]: true }, for: "person" }, { key: "mixed-on" })), { code: "ask-first" });
  assert.equal(orbit.me.setting(guarded), false);
  assert.equal(orbit.me.setting(unmarked), false);

  const q = [...orbit.me.all(questions)].find(row => row.plan.records.some(r => Object.hasOwn(r.set, "values/" + guarded.id)))!;
  await world.finish(orbit.me.call(agree, { question: q.key }, { press: orbit.press() }));
  const approved = await world.finish(agent.call(updateSettings, { set: { [guarded.id]: true }, for: "person" }, { key: "guarded-on", plan: q.plan.seal }));
  assert.ok(approved.act);
  assert.equal(orbit.me.setting(guarded), true);

  await assert.rejects(world.finish(agent.call(undo, { act: approved.act! }, { key: "undo-guarded" })), { code: "ask-first" });
  assert.equal(orbit.me.setting(guarded), true);
});

test("agents switch regular modules with dependents and undo, while protected modules require a person press", async () => {
  const base = contract({ id: "base", name: words("Base", "基础") });
  const mid = contract({ id: "mid", name: words("Middle", "中间"), needs: [base] });
  const top = contract({ id: "top", name: words("Top", "顶层"), needs: [mid] });
  const sharedDep = contract({ id: "shareddep", name: words("Shared dep", "共享依赖") });
  const guardMod = contract({ id: "guard", name: words("Guard", "保护"), needs: [sharedDep] });
  const accessMod = contract({ id: "access", name: words("Access", "权限"), guards: true });
  const customGuard = contract({ id: "policy", name: words("Policy", "策略"), guards: true });
  const agentMod = contract({ id: "agent", name: words("Agent", "Agent"), uses: [agentEntry] });
  const entryUser = contract({ id: "runner", name: words("Runner", "运行器"), uses: [agentEntry] });
  const selfMod = contract({ id: "helper", name: words("Helper", "助手") });
  const all: Module[] = [base, mid, top, sharedDep, guardMod, accessMod, customGuard, agentMod, entryUser, selfMod].map(of => ({
    of,
    load: async () => ({ default: implement(of, () => "guards" in of && of.guards ? ({ guard: { may: () => ({ yes: true }), sees: () => true } }) : ({})) }),
  }));

  const world = new World(8);
  const mac = new Device(world, all, "ada");
  const orbit = await mac.open();
  const agent = orbit.as(helper, "agent");

  const off = await world.finish(agent.call(switchModule, { module: "base", on: false, for: "person" }, { key: "off-base" }));
  assert.ok(off.act);
  assert.deepEqual(off.out.along, ["mid", "top"]);
  assert.match(off.out.says.en, /Base/);
  assert.match(off.out.says.en, /Middle/);
  assert.match(off.out.says.en, /Top/);
  assert.match(off.out.says.zh, /基础/);
  assert.match(off.out.says.zh, /中间/);
  assert.match(off.out.says.zh, /顶层/);
  assert.equal(orbit.part("base").state, "off");
  assert.equal(orbit.part("mid").state, "off");
  assert.equal(orbit.part("top").state, "off");

  await world.finish(agent.call(undo, { act: off.act! }));
  assert.notEqual(orbit.part("base").state, "off");
  assert.notEqual(orbit.part("mid").state, "off");
  assert.notEqual(orbit.part("top").state, "off");

  const off2 = await world.finish(agent.call(switchModule, { module: "base", on: false, for: "person" }));
  assert.deepEqual(off2.out.along, ["mid", "top"]);
  const on2 = await world.finish(agent.call(switchModule, { module: "base", on: true, for: "person" }));
  assert.deepEqual(on2.out.along, ["mid", "top"]);
  assert.match(on2.out.says.en, /Switched on Base/);
  assert.match(on2.out.says.zh, /已启用“基础”/);

  for (const id of ["guard", "access", "policy", "agent", "runner", "shareddep", "alphaino"]) {
    assert.equal(agent.may(switchModule, { module: id, on: false, for: "person" }).yes, false, `agent.may should deny ${id}`);
    await assert.rejects(world.finish(agent.call(switchModule, { module: id, on: false, for: "person" })), { code: "person-only" }, `agent.call should refuse ${id}`);
    await assert.rejects(world.finish(orbit.me.call(switchModule, { module: id, on: false, for: "person" })), { code: "person-only" }, `person without press should refuse ${id}`);
  }
  assert.equal(agent.may(switchModule, { module: "helper", on: false, for: "person" }).yes, false, "agent.may should deny its own module");
  await assert.rejects(world.finish(agent.call(switchModule, { module: "helper", on: false, for: "person" })), { code: "person-only" }, "agent.call should refuse its own module");

  const personOff = await world.finish(orbit.me.call(switchModule, { module: "guard", on: false, for: "person" }, { press: orbit.press() }));
  assert.ok(personOff.act);
  assert.equal(orbit.part("guard").state, "off");
  await assert.rejects(world.finish(orbit.me.call(undo, { act: personOff.act! })), { code: "person-only" });
  await world.finish(orbit.me.call(undo, { act: personOff.act! }, { press: orbit.press() }));
  assert.notEqual(orbit.part("guard").state, "off");
});
