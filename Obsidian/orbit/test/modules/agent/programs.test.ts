import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { requests } from "../../../src/contracts/agent.ts";
import { askProgram, connectProgram, crewRefusals, disconnectProgram, listPrograms, noteModels, programs, scanPrograms } from "../../../src/contracts/crew.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { acp } from "../../../src/modules/agent/acp.ts";
import { once } from "../../../src/modules/agent/once.ts";
import { rpc } from "../../../src/modules/agent/rpc.ts";
import { programLines } from "../../../src/modules/agent/programs-view.ts";
import { piOwner } from "../../../src/modules/agent/pi-profile.ts";
import { placesOf, Programs } from "../../../src/modules/agent/programs.ts";
import { here, LINE, NOTE } from "../alphaino/harbour.ts";
import { desk, ready, refusedAs, Rules, SECRET, secrets } from "./program-lab.ts";


test("no program starts before the person presses Check, and then each is asked for its version only", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("claude", "codex");
  const offered = await at.sends(await at.ask("claude", "early"));
  await assert.rejects(at.real(at.orbit.me.call(scanPrograms, {})), refusedAs("person-only"));
  await assert.rejects(at.real(at.orbit.me.call(askProgram, { request: "request:none", run: "run:none" })), refusedAs("over"));
  await assert.rejects(at.real(at.orbit.me.call(noteModels, { run: "run:none", kind: "claude", models: [] })), refusedAs("over"));
  assert.deepEqual(at.seen(), []);
  const { says, ...early } = await at.about("claude");
  assert.deepEqual([early.status, early.act], ["unchecked", "check"]);
  assert.deepEqual(offered, { cannot: "unavailable", says });
  await at.check();
  const offeredPrograms = (await at.real(at.orbit.me.call(listPrograms, {}))).out;
  const codex = programLines(offeredPrograms).find(line => line.id === "agent.program-codex");
  assert.ok(codex?.kind === "item");
  assert.equal(codex.acts?.[0] && "by" in codex.acts[0] && codex.acts[0].by.id, connectProgram.id);
  assert.ok(codex.beside?.en.includes(offeredPrograms.programs.find(one => one.kind === "codex")!.notice.says.en));
  assert.deepEqual(programLines({ ...offeredPrograms, canRunHere: false, note: crewRefusals["desktop-only"] }).map(line => line.kind === "row" && line.what), [crewRefusals["desktop-only"]]);
  assert.deepEqual(at.seen().map(({ checked }) => checked), [["--version"], ["--version"]]);
  const { status, version, connected, act } = await at.about("codex");
  assert.deepEqual({ status, version, connected, act }, { status: "ready", version: "0.180.0", connected: false, act: "choose" });
});

test("a program is asked only after the person has read where his words go and has connected it", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("claude");
  await at.check();
  const unread = await at.sends(await at.ask("claude", "unread"));
  await at.pass(500);
  assert.equal(at.starts(), 0);
  const { notice, says } = await at.about("claude"), press = () => ({ press: at.orbit.press() });
  assert.deepEqual(unread, { cannot: "unavailable", says });
  assert.match(notice.says.en, /go to Anthropic/);
  assert.match(notice.says.zh, /发给 Anthropic/);
  await assert.rejects(at.real(at.orbit.me.call(connectProgram, { kind: "claude", notice: "another" }, press())), refusedAs("notice-changed"));
  await assert.rejects(at.real(at.orbit.me.call(connectProgram, { kind: "claude", notice: notice.id })), refusedAs("person-only"));
  assert.equal(at.starts(), 0);

  await at.connect("claude");
  const request = await at.ask("claude", "agreed"), offered = await at.real(at.port().offer(request));
  assert.equal("offer" in offered && "destination" in offered.offer && offered.offer.destination, "anthropic");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.match(at.note, /Nine boats pay\./);
  assert.equal((await at.about("claude")).signIn, "in");

  await at.real(at.orbit.me.call(disconnectProgram, { kind: "claude" }));
  assert.equal((await at.about("claude")).connected, false);
  assert.ok("cannot" in (await at.real(at.port().offer(await at.ask("claude", "after")))));
  assert.equal(at.starts(), 1);
});

test("a program runs in an empty folder of its own, which goes with it, and gets none of the other variables of this computer", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t), request = await at.ask("claude", "folder");
  assert.equal(await at.sends(request), null);
  await at.over(request);
  const { cwd, beside, env } = at.seen().findLast(one => one.pid !== undefined)!;
  assert.notEqual(cwd, process.cwd());
  assert.deepEqual(beside, []);
  assert.equal(existsSync(cwd!), false);
  const passed = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "__CF_USER_TEXT_ENCODING"];
  assert.deepEqual(env!.filter(name => !passed.includes(name)), []);
});

test("the question goes in through the input, and the command holds nothing of it", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t);
  const expected = {
    claude: ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--restricted", "--strict-mcp-config", "--tools", "", "--permission-prompts", "none", "--disable-slash-commands", "--no-session-persistence", "--model", "opus", "--effort", "high"],
    codex: ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--web-search", "disabled", "--no-subagents", "--no-read-memories",
      ...["shell_tool", "view_image", "goals", "image_generation", "multi_agent", "plugins", "apps", "hooks", "tool_suggest", "browser_use", "computer_use"].flatMap(tool => ["--disable", tool]), "--effort", "high"],
  };
  for (const kind of ["claude", "codex"] as const) {
    const request = await at.ask(kind, kind, { wish: { model: kind === "claude" ? "opus" : null, thinking: "high" } });
    assert.equal(await at.sends(request), null);
    assert.deepEqual(await at.over(request), ["answered", null]);
    const { args } = at.seen().findLast(one => one.kind === kind && one.pid !== undefined)!, { input } = at.seen().findLast(one => one.kind === kind && one.input !== undefined)!;
    assert.deepEqual(args, expected[kind]);
    assert.ok(input!.includes(LINE) && input!.includes(request.ask.words));
    assert.equal(at.orbit.me.get(requests, request.ask.request)!.cost!.inputTokens, 120);
  }
});

test("a question longer than a command line may be arrives whole", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t), long = `# Long\n\n${`${"潮水表".repeat(400)}\n\n`.repeat(40)}`;
  at.notes.files.set("Notes/Long.md", long);
  const { ask } = await at.ask("claude", "place"), { file } = (await at.real(at.orbit.me.call(ensureFile, { path: "Notes/Long.md" }))).out;
  const request = await at.ask("claude", "long", { about: [ask.about[0], { ...here({ to: "file", file }), why: "chosen" }] });
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  assert.ok(at.seen().findLast(one => one.input !== undefined)!.input!.length > 32_767);
});

test("a private source stays out of a question that is asked where others read", { tags: ["agent.programs", "context.privacy"] }, async t => {
  const at = await ready(t, { more: [secrets] });
  at.notes.files.set(SECRET, "Offer: 41 boats.");
  const { ask } = await at.ask("claude", "place"), { file } = (await at.real(at.orbit.me.call(ensureFile, { path: SECRET }))).out;
  const request = await at.ask("claude", "private", { about: [ask.about[0], { ...here({ to: "file", file }), why: "chosen" }] });
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["answered", null]);
  const { input } = at.seen().findLast(one => one.input !== undefined)!;
  assert.ok(input!.includes(LINE) && !input!.includes("41 boats"));
  assert.match(input!, /1 part is missing here/);
});

test("nothing starts for what the agent may not read or do, nor for words that were taken out of the note", { tags: ["agent.programs", "agent.offer"] }, async t => {
  const rules = new Rules(), at = await ready(t, { more: [rules.part] });
  rules.denies = asked => asked.by.agent?.id === "claude" && asked.operation.id === getBlocks.id;
  assert.ok("cannot" in (await at.real(at.port().offer(await at.ask("claude", "unreadable")))));
  rules.denies = asked => asked.by.agent?.id === "claude";
  const offered = await at.real(at.port().offer(await at.ask("claude", "forbidden")));
  assert.equal("cannot" in offered && offered.cannot, "rule");
  rules.denies = () => false;

  const request = await at.ask("claude", "withdrawn"), shown = await at.real(at.port().offer(request));
  assert.ok("seal" in shown);
  at.notes.files.set(NOTE, "# Harbour\n\nThat sentence is gone.\n");
  await at.real(at.port().create(request, shown.seal)).then(sent => sent === null ? at.over(request) : undefined, () => undefined);
  assert.notEqual(at.orbit.me.get(requests, request.ask.request)?.state, "answered");
  assert.equal(at.starts(), 0);
});

test("words that are taken back while the program starts do not reach it", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t), service = at.programs.service as { open: typeof at.programs.service.open }, open = service.open.bind(service);
  service.open = (command, signal) => { at.notes.files.set(NOTE, "# Harbour\n\nThat sentence is gone.\n"); return open(command, signal); };
  const request = await at.ask("claude", "late");
  assert.equal(await at.sends(request), null);
  assert.deepEqual(await at.over(request), ["failed", "changed"]);
  assert.deepEqual(at.seen().filter(one => one.input), []);
});

test("an answer of a program that could read by itself waits for the person where others read, and only there", { tags: ["agent.programs", "agent.answer-in-note"] }, async t => {
  const team = await ready(t, { isTeam: true }), alone = await ready(t);
  for (const [at, state, why] of [[team, "kept", "private"], [alone, "placed", null]] as const) {
    const request = await at.ask("codex", "own");
    assert.equal(await at.sends(request), null);
    await at.over(request);
    assert.deepEqual([at.answer(request)!.state, at.answer(request)!.why], [state, why]);
    assert.equal(/Nine boats pay\./.test(at.note), state === "placed");
  }
  assert.match((await team.about("codex")).notice.says.en, /waits for you first/);
  assert.doesNotMatch((await alone.about("codex")).notice.says.en, /waits for you|others can read/);
  const bounded = await team.ask("claude", "bounded");
  assert.equal(await team.sends(bounded), null);
  assert.deepEqual(await team.over(bounded), ["answered", null]);
});

test("a check holds for the place it looked at, and a file that answers like another program is not taken", { tags: ["agent.programs"] }, async t => {
  const at = await desk(t);
  await at.install("claude");
  await at.places(`claude=${join(at.dir, "nothing", "claude.mjs")}`);
  await at.check();
  assert.equal((await at.about("claude")).status, "missing");
  await at.places(join(at.dir, "claude.mjs"));
  assert.equal((await at.about("claude")).status, "unchecked");
  writeFileSync(join(at.dir, "version"), "v26.15.1");
  await at.check();
  assert.equal((await at.about("claude")).status, "failed");
  writeFileSync(join(at.dir, "claude.cmd"), "@echo off");
  await at.places(join(at.dir, "claude.cmd"));
  await at.check();
  const { status, says, why } = await at.about("claude");
  assert.equal(status, "refused-wrapper");
  assert.match(says.en, /launcher script/);
  assert.ok(why?.zh && why.en);
  assert.equal(at.starts(), 0);
});

test("changing the path of a connected program clears its consent after a new check", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t);
  await at.check();
  assert.equal((await at.about("claude")).connected, true);
  const moved = join(at.dir, "other");
  mkdirSync(moved, { recursive: true });
  copyFileSync(join(at.dir, "claude.mjs"), join(moved, "claude.mjs"));
  await at.places(`claude=${join(moved, "claude.mjs")}`);
  assert.equal((await at.about("claude")).status, "unchecked");
  await at.check();
  const after = await at.about("claude");
  assert.deepEqual([after.status, after.connected, after.act], ["ready", false, "choose"]);
  const owner = piOwner({ device: at.orbit.store.device, me: at.orbit.person });
  assert.equal(at.orbit.me.get(programs, `program:claude-${owner}`)?.agreed, null);
  assert.ok("cannot" in (await at.real(at.port().offer(await at.ask("claude", "moved")))));
  assert.equal(at.starts(), 0);
});

test("the places in the settings are read by the name of the program or by the one written before them", { tags: ["agent.programs"] }, () => {
  assert.deepEqual(placesOf(["/opt/bin/codex", " pi = /opt/pi/dist/cli.js ", "C:\\tools\\claude.exe", "/somewhere/else", "", "gemini=/opt/gemini"]), {
    codex: "/opt/bin/codex", pi: "/opt/pi/dist/cli.js", claude: "C:\\tools\\claude.exe",
  });
});

test("Pi RPC cannot inherit a default login or accept an arbitrary agent directory", { tags: ["agent.programs"] }, () => {
  const input = { kind: "pi", executable: "pi", model: null, thinking: null } as const;
  assert.throws(() => rpc.command(input), refusedAs("not-connected"));
  assert.throws(() => rpc.command({ ...input, folder: "./vault" }), refusedAs("not-connected"));
});

test("somebody else's request and a phone start no program and say why", { tags: ["agent.programs"] }, async t => {
  const at = await ready(t), phone = await desk(t, { onComputer: false });
  const foreign = await at.real(at.port().offer(await at.ask("claude", "bob", { asker: "bob" })));
  assert.equal("cannot" in foreign && foreign.cannot, "not-trusted");
  const { out } = await phone.real(phone.orbit.me.call(listPrograms, {}));
  assert.deepEqual(out, { canRunHere: false, note: crewRefusals["desktop-only"], programs: [] });
  await assert.rejects(phone.check(), refusedAs("off"));
  const there = await phone.real(phone.port().offer(await phone.ask("claude", "phone")));
  assert.equal("cannot" in there && there.cannot, "no-home");
  assert.equal(at.starts() + phone.starts(), 0);
});

test("no harness puts a flag that skips a program's own questions into its command", { tags: ["agent.programs"] }, () => {
  for (const [kind, harness] of [["claude", once], ["codex", once], ["agy", acp], ["pi", rpc]] as const) {
    const { args } = harness.command({ kind, executable: `/bin/${kind}`, model: null, thinking: null, ...kind === "pi" && { folder: "~/.orbit-pi-12345678901234567890" } });
    assert.deepEqual(args.filter(arg => /dangerous|yolo|bypass|full-access|approve-for-me|^-y$|^--trust$/i.test(arg)), []);
  }
});

test("legacy non-Pi rows migrate on check, disconnect cleanly and stay hidden from other members", { tags: ["agent.programs"] }, () => {
  const rows = new Map<string, Record<string, unknown>>();
  const metadata = (person: string, revision: string) => {
    const made = { device: "desk", by: { person }, n: 1 };
    return { made, last: made, revision };
  };
  const makeContext = (me: string) => ({
    me, device: "desk", workspace: { kind: "team" as const, name: "Harbour" },
    has: () => true, setting: () => [], items: () => () => {},
    get: (_of: unknown, key: string) => rows.get(key),
    all: () => [],
  }) as unknown as ConstructorParameters<typeof Programs>[0];
  const txFor = (me: string) => ({
    now: "2026-12-29T12:00:00.000Z",
    get: (_of: unknown, key: string) => rows.get(key),
    all: () => [],
    create: (_of: unknown, values: Record<string, unknown>, more: { key: string }) => {
      rows.set(more.key, { ...values, program: more.key, $: metadata(me, "r1") });
      return more.key;
    },
    change: (_of: unknown, key: string, patch: Record<string, unknown>) => {
      const had = rows.get(key);
      if (!had) throw new Error("missing " + key);
      rows.set(key, { ...had, ...patch });
    },
  }) as unknown as Parameters<Programs["keep"]>[0];

  const ada = new Programs(makeContext("ada")), bob = new Programs(makeContext("bob"));
  const notice = ada.about("claude").notice.id;
  rows.set("program:claude", {
    program: "program:claude", status: "ready", executable: "/opt/bin/claude", version: "1.0.0",
    models: [], why: null, place: null, checkedAt: "2026-12-29T11:00:00.000Z", agreed: notice,
    $: metadata("ada", "r0"),
  });
  assert.equal(ada.about("claude").connected, true);
  assert.equal(bob.about("claude").status, "unchecked");
  assert.equal(bob.about("claude").connected, false);

  bob.disconnect(txFor("bob"), "claude");
  assert.equal(rows.get("program:claude")?.agreed, notice);
  assert.equal(ada.about("claude").connected, true);

  ada.keep(txFor("ada"), [{ kind: "claude", status: "ready", executable: "/opt/bin/claude", version: "1.0.0", models: [], why: null, place: null }]);
  const adaKey = `program:claude-${piOwner({ device: "desk", me: "ada" })}`;
  assert.equal(rows.get("program:claude")?.agreed, null);
  assert.equal(rows.get(adaKey)?.agreed, notice);
  assert.equal(ada.about("claude").connected, true);

  ada.disconnect(txFor("ada"), "claude");
  assert.equal(rows.get(adaKey)?.agreed, null);
  assert.equal(ada.about("claude").connected, false);
});
