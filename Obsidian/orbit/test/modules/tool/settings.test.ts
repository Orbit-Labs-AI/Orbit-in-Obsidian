import assert from "node:assert/strict";
import { test } from "node:test";
import { saveAs, secrets, type SaveAs, type Secrets } from "../../../src/contracts/services.ts";
import {
  accesses, approvals, approvalsPart, connectDialog, createAccess, createApproval, deleteAccess,
  deleteApproval, localDoor, markAccess, programsPart, saveSkill, skillTexts, toolModule, viewAccess,
} from "../../../src/contracts/tool.ts";
import {
  agentEntry, contract, dialogs, implement, offer, Orbit, Refusal, settingsParts,
  type Context, type Draw, type Gesture, type Item, type Key, type Line, type Lines, type Module,
} from "../../../src/kernel/index.ts";
import { finder, partLevelOf } from "../../../src/modules/config/finder.ts";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { buildTabGroups } from "../../../src/modules/config/tab.ts";
import { modules as allModules } from "../../../src/modules/index.ts";
import {
  buildProgramCommand, commandForProgram, drawProgramsPart, saveSkillHandler, skillInstructions,
} from "../../../src/modules/tool/view/programs.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { add, deskModule, words as kw } from "../../kernel/review/desk.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

interface StandInOptions {
  readonly workspace?: "solo" | "team";
  readonly device?: "computer" | "phone";
  readonly withOutside?: boolean;
  readonly withSaveAs?: SaveAs | null;
  readonly withSkillTexts?: Readonly<Record<string, { readonly zh: string; readonly en: string }>>;
  readonly language?: "zh" | "en";
}

async function openSettingsDesk(options: StandInOptions = {}) {
  const {
    workspace = "solo",
    device: deviceForm = "computer",
    withOutside = true,
    withSaveAs,
    withSkillTexts,
    language = "en",
  } = options;

  const toolMod = allModules.find(({ of }) => of === toolModule);
  assert.ok(toolMod);

  const dom = domHost();
  (dom.host.language as { value: "zh" | "en" }).value = language;
  const copied: string[] = [];
  Object.defineProperty(dom.win.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
  });

  const opened: { readonly what: unknown; readonly input: unknown }[] = [];
  const fakeScreens: Screens = {
    host: dom.host,
    stay: () => { throw new Error("unused"); },
    pressed: () => orbit.press(),
    here: dom.ground,
    note: { value: null, peek: () => null } as never,
    notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => {} },
    open: async (what, input) => { opened.push({ what, input }); },
    again: () => {},
    lines: () => [],
  };

  const secretStore = new Map<string, string>();
  const fakeSecrets: Secrets = {
    get: async name => secretStore.get(name),
    set: async (name, value) => {
      if (value === null) secretStore.delete(name);
      else secretStore.set(name, value);
    },
  };

  let outsideContext!: Context;
  const outsideContract = contract({
    id: "tool-outside-standin",
    name: kw("stand-in outside"),
    collections: [accesses],
    operations: { createAccess, viewAccess, deleteAccess, markAccess },
  });

  const mod = <C extends Parameters<typeof implement>[0]>(of: C, code: Parameters<typeof implement<C>>[1]): Module => ({
    of,
    load: async () => ({ default: implement(of, code) }),
  });

  const testAgent = contract({
    id: "agent",
    name: kw("test agent"),
    uses: [agentEntry],
  });

  const mods: Module[] = [
    deskModule,
    mod(testAgent, () => ({})),
    toolMod,
    ...(withOutside ? [mod(outsideContract, ctx => {
      outsideContext = ctx;
      let seq = 0;
      const keys = new Map<string, string>();
      return {
        operations: {
          createAccess: (tx, { agent, name }) => {
            for (const existing of tx.all(accesses)) {
              if (existing.agent === agent || existing.name === name) {
                throw new Refusal("taken", createAccess.refuses.taken);
              }
            }
            seq += 1;
            const secret = `sec-token-${seq}`;
            const access = tx.create(accesses, { agent, name, proof: `sha:${seq}`, port: 41870 + seq });
            keys.set(access, secret);
            return { access };
          },
          viewAccess: ({ access }, eye) => {
            const row = eye.get(accesses, access);
            if (!row) throw new Refusal("missing", { zh: "这个程序已经断开", en: "This program is no longer connected" });
            const secret = keys.get(access) ?? "sec-fallback";
            return { url: `http://127.0.0.1:${row.port}/mcp`, secret, line: null };
          },
          deleteAccess: (tx, { access }) => {
            if (tx.get(accesses, access)) {
              tx.delete(accesses, access);
              keys.delete(access);
            }
          },
          markAccess: (tx, { access, at }) => {
            tx.change(accesses, access, { used: at });
          },
        },
      };
    })] : []),
  ];

  const services: (readonly [any, unknown])[] = [
    offer(screens, { for: () => fakeScreens }),
    offer(secrets, { for: () => fakeSecrets }),
    ...(withSaveAs ? [offer(saveAs, { for: () => withSaveAs })] : []),
    ...(withSkillTexts ? [offer(skillTexts, { for: () => withSkillTexts })] : []),
  ];

  const world = new World(11);
  const mac = new Device(world, mods, "me");
  const orbit = await world.finish(Orbit.open(mac.host(), mods, {
    ...mac.setup(),
    environment: { device: deviceForm, carrier: "git", role: "maintainer" },
    workspace: workspace === "team" ? { kind: "team", name: "Harbour" } : { kind: "solo", name: "" },
    services,
  }));
  await world.finish(orbit.still());

  const stay = settingsStay(orbit.me, {
    device: { form: deviceForm, carrier: "git" },
    pressed: () => orbit.press(),
    open: async (what, input) => { opened.push({ what, input }); },
    note: () => null,
  });

  const getPart = async (id: string): Promise<Item<any, Lines>> => {
    let found: Item<any, Lines> | undefined;
    const stop = orbit.me.items(settingsParts, items => {
      found = items.find(one => one.id === id);
    });
    await world.finish(orbit.still());
    stop();
    if (!found) throw new Error(`settings part ${id} not found`);
    return found;
  };

  const getDialog = async (id: string): Promise<Item<any, Draw>> => {
    let found: Item<any, Draw> | undefined;
    const stop = orbit.me.items(dialogs, items => {
      found = items.find(one => one.id === id);
    });
    await world.finish(orbit.still());
    stop();
    if (!found) throw new Error(`dialog ${id} not found`);
    return found;
  };

  const close = async () => {
    await world.finish(orbit.close());
    dom.dispose();
  };

  return {
    world,
    orbit,
    dom,
    stay,
    opened,
    copied,
    getPart,
    getDialog,
    outsideContext: () => outsideContext,
    close,
  };
}

test("buildProgramCommand matches verified CLI --help syntax for Claude Code, Codex, and Pi", { tags: ["tool.programs"] }, () => {
  const url = "http://127.0.0.1:41873/mcp";
  const secret = "tok_abc123";

  const claude = buildProgramCommand("claude-code", url, secret);
  assert.equal(claude, `claude mcp add --transport http orbit ${url} --header "Authorization: Bearer ${secret}"`);

  const codex = buildProgramCommand("codex", url, secret);
  assert.equal(codex, `export ORBIT_MCP_TOKEN="${secret}" && codex mcp add orbit --url ${url} --bearer-token-env-var ORBIT_MCP_TOKEN`);
  assert.ok(!codex!.includes("--header"), "codex mcp add does not support --header");

  const pi = buildProgramCommand("pi", url, secret);
  assert.equal(pi, `pi mcp add orbit --url ${url} --header "Authorization=Bearer ${secret}"`);
  assert.ok(pi!.includes("Authorization=Bearer"), "pi mcp add uses KEY=VALUE header syntax");

  assert.equal(buildProgramCommand("cursor", url, secret), null);
  assert.equal(commandForProgram("cursor", url, secret, "custom-cli --url " + url), "custom-cli --url " + url);

  const tricky = buildProgramCommand("claude-code", url, 'a"b$c`d\\e')!;
  assert.ok(tricky.includes('a\\"b\\$c\\`d\\\\e'));
});

test("tool.approvals shows one solo-safe default sentence, orders AlphainO first, and enforces saw-time revision on delete", { tags: ["tool.without-asking"] }, async () => {
  const desk = await openSettingsDesk({ workspace: "solo" });
  try {
    const part = await desk.getPart(approvalsPart.id);
    const render = part.code ?? await desk.world.finish(part.load());
    let lines: readonly Line[] = [];
    const stop = render(desk.orbit.me, next => { lines = next; });

    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.kind, "says");
    if (lines[0]!.kind === "says") {
      assert.doesNotMatch(lines[0]!.says.en, /team|colleague|private|others/i);
      assert.doesNotMatch(lines[0]!.says.zh, /团队|同事|私密|别人/);
    }

    await desk.world.finish(desk.orbit.me.call(createApproval, {
      agent: "claude-code",
      rule: { kind: "ask", operation: add.id },
    }, { press: desk.orbit.press() }));
    await desk.world.finish(desk.orbit.me.call(createApproval, {
      agent: "alphaino",
      rule: { kind: "limits", operation: add.id, place: "desk:harbour" },
    }, { press: desk.orbit.press() }));
    await desk.world.finish(desk.orbit.still());

    const items = lines.filter((line): line is Extract<Line, { kind: "item" }> => line.kind === "item");
    assert.equal(items.length, 2);
    assert.match(items[0]!.beside!.en, /^AlphainO/);
    assert.equal(items[0]!.acts![0]!.name!.en, "Ask again");
    assert.match(items[1]!.beside!.en, /^Claude Code/);
    assert.equal(items[1]!.acts![0]!.name!.en, "Restore default");

    const act0 = items[0]!.acts![0]!;
    assert.ok("by" in act0 && act0.by.id === deleteApproval.id);
    assert.ok(act0.expect, "deleteApproval press must preserve saw-time revision in expect");

    const raw = JSON.parse(String(act0.expect)) as [string, string, Record<string, string>, string];
    const staleRev = JSON.stringify([raw[0], raw[1], raw[2], raw[3] + "-stale"]) as typeof act0.expect;
    await assert.rejects(
      () => desk.world.finish(desk.stay.invoke!({ ...act0, expect: staleRev })),
      (err: { code?: string }) => err.code === "changed",
    );

    await desk.world.finish(desk.stay.invoke!(act0));
    await desk.world.finish(desk.orbit.still());
    assert.equal(lines.filter(line => line.kind === "item").length, 1);

    stop?.();
  } finally {
    await desk.close();
  }
});

test("tool.approvals mentions private sharing only in a team workspace and places into Agents/Starting", { tags: ["tool.without-asking"] }, async () => {
  const desk = await openSettingsDesk({ workspace: "team" });
  try {
    const part = await desk.getPart(approvalsPart.id);
    const render = part.code ?? await desk.world.finish(part.load());
    let lines: readonly Line[] = [];
    const stop = render(desk.orbit.me, next => { lines = next; });
    assert.equal(lines[0]!.kind, "says");
    if (lines[0]!.kind === "says") {
      assert.match(lines[0]!.says.en, /private/i);
      assert.match(lines[0]!.says.zh, /私密/);
    }
    stop?.();

    const groups = buildTabGroups({
      host: desk.dom.host,
      stay: desk.stay,
      modules: [{ id: "tool", name: { zh: "工具", en: "Tools" }, what: { zh: "工具", en: "Tools" }, state: "running", takes: [] }],
      parts: [{
        id: part.id,
        module: part.module,
        data: part.data as never,
        code: render as never,
        load: async () => render as never,
      }],
    });
    const agentsPage = groups[0]?.rows.find(row => row.id === "agents");
    assert.ok(agentsPage && "groups" in agentsPage);
    const starting = agentsPage.groups.find(group => group.id === "agents/starting");
    assert.ok(starting?.rows.some(row => row.id === "part:tool.approvals"));
  } finally {
    await desk.close();
  }
});

test("tool.programs lists connected programs, updates last-used live, refuses stale disconnect after markAccess, and shows one sentence on phone", { tags: ["tool.programs"] }, async () => {
  const desk = await openSettingsDesk({ device: "computer", withOutside: true });
  try {
    const part = await desk.getPart(programsPart.id);
    const render = part.code ?? await desk.world.finish(part.load());
    let lines: readonly Line[] = [];
    const stop = render(desk.orbit.me, next => { lines = next; });

    assert.ok(lines.some(line => line.kind === "says" && line.id === "tool.programs.empty"));
    assert.ok(lines.some(line => line.kind === "act" && "opens" in line.act && line.act.opens.id === connectDialog.id));
    assert.ok(lines.some(line => line.kind === "act" && "by" in line.act && line.act.by.id === saveSkill.id));

    const { out: created } = await desk.world.finish(desk.orbit.me.call(
      createAccess,
      { agent: "claude-code", name: "Claude Code" },
      { press: desk.orbit.press() },
    ));
    await desk.world.finish(desk.orbit.still());

    const beforeUse = lines.find((line): line is Extract<Line, { kind: "item" }> => line.kind === "item");
    assert.ok(beforeUse);
    assert.equal(beforeUse.name.en, "Claude Code");
    assert.equal(beforeUse.waits, true);
    assert.equal(beforeUse.beside!.en, "Waiting for first call");

    const staleDisconnect = beforeUse.acts!.find(act => "by" in act && act.by.id === deleteAccess.id)!;
    assert.ok("by" in staleDisconnect && staleDisconnect.expect);

    await desk.world.finish(desk.outsideContext().own.call(markAccess, {
      access: created.access,
      at: "2026-12-29T14:25:00.000Z",
    }));
    await desk.world.finish(desk.orbit.still());

    const afterUse = lines.find((line): line is Extract<Line, { kind: "item" }> => line.kind === "item");
    assert.ok(afterUse);
    assert.equal(afterUse.waits, undefined);
    assert.match(afterUse.beside!.en, /^Last used/);

    await assert.rejects(
      () => desk.world.finish(desk.stay.invoke!(staleDisconnect)),
      (err: { code?: string }) => err.code === "changed",
    );

    const freshDisconnect = afterUse.acts!.find(act => "by" in act && act.by.id === deleteAccess.id)!;
    await desk.world.finish(desk.stay.invoke!(freshDisconnect));
    await desk.world.finish(desk.orbit.still());
    assert.equal(lines.filter(line => line.kind === "item").length, 0);

    stop?.();
  } finally {
    await desk.close();
  }

  const phone = await openSettingsDesk({ device: "phone", withOutside: true });
  try {
    await assert.rejects(() => phone.getPart(programsPart.id), /not found/);
    const render = drawProgramsPart({ has: () => false });
    let lines: readonly Line[] = [];
    const stop = render(phone.orbit.me, next => { lines = next; });
    await phone.world.finish(phone.orbit.still());
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.kind, "says");
    if (lines[0]!.kind === "says") {
      assert.equal(lines[0]!.says.en, localDoor.missing.en);
      assert.equal(lines[0]!.says.zh, localDoor.missing.zh);
    }
    stop?.();
  } finally {
    await phone.close();
  }

  const withoutOutside = await openSettingsDesk({ device: "computer", withOutside: false });
  try {
    const part = await withoutOutside.getPart(programsPart.id);
    const render = part.code ?? await withoutOutside.world.finish(part.load());
    let lines: readonly Line[] = [];
    const stop = render(withoutOutside.orbit.me, next => { lines = next; });
    assert.ok(lines.some(line => line.kind === "says" && line.id === "tool.programs.empty"));
    assert.ok(lines.some(line => line.kind === "act" && "by" in line.act && line.act.by.id === saveSkill.id));
    stop?.();
  } finally {
    await withoutOutside.close();
  }
});

test("connectDialog creates a program, copies the exact command, and announces first call live", { tags: ["tool.programs"] }, async () => {
  const desk = await openSettingsDesk({ device: "computer", withOutside: true, language: "en" });
  try {
    const item = await desk.getDialog(connectDialog.id);
    const draw = item.code ?? await desk.world.finish(item.load());
    const box = desk.dom.win.document.createElement("div");
    desk.dom.win.document.body.append(box);
    const ac = new AbortController();
    let closed = false;

    const screen = {
      el: box,
      signal: ac.signal,
      input: {},
      host: desk.dom.host,
      title() {},
      close() { closed = true; ac.abort(); },
      pressed: () => desk.orbit.press(),
    };

    await draw(screen as never, desk.orbit.me);
    await desk.world.finish(desk.orbit.still());

    const radios = [...box.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    assert.equal(radios.length, 4);
    const piRadio = radios.find(el => el.textContent?.includes("Pi"));
    assert.ok(piRadio);
    piRadio.click();
    await desk.world.finish(desk.orbit.still());

    const connectBtn = [...box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("Connect"));
    assert.ok(connectBtn);
    connectBtn.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();

    const commandEl = box.querySelector<HTMLElement>(".orbit-tool-command");
    assert.ok(commandEl);
    assert.match(commandEl.textContent ?? "", new RegExp('^pi mcp add orbit --url http://127\\.0\\.0\\.1:\\d+/mcp --header "Authorization=Bearer sec-token-1"$'));
    assert.match(box.querySelector(".orbit-tool-key-note")?.textContent ?? "", /It holds a key/);
    assert.equal(box.querySelector(".orbit-tool-connected-note"), null);

    const copyBtn = [...box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("Copy"));
    assert.ok(copyBtn);
    copyBtn.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();
    assert.equal(desk.copied.length, 1);
    assert.equal(desk.copied[0], commandEl.textContent);

    const [createdAccess] = [...desk.orbit.me.all(accesses)];
    assert.ok(createdAccess);
    await desk.world.finish(desk.outsideContext().own.call(markAccess, {
      access: createdAccess.access,
      at: "2026-12-29T14:30:00.000Z",
    }));
    await desk.world.finish(desk.orbit.still());

    const liveNote = box.querySelector(".orbit-tool-connected-note");
    assert.ok(liveNote);
    assert.match(liveNote.textContent ?? "", /Pi has called for the first time/);

    const doneBtn = [...box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("Done"));
    assert.ok(doneBtn);
    doneBtn.click();
    assert.equal(closed, true);
  } finally {
    await desk.close();
  }
});

test("connectDialog supports Codex, custom programs, duplicate refusal, Chinese labels, and live disconnect", { tags: ["tool.programs"] }, async () => {
  const desk = await openSettingsDesk({ device: "computer", withOutside: true, language: "zh" });
  try {
    const item = await desk.getDialog(connectDialog.id);
    const draw = item.code ?? await desk.world.finish(item.load());

    const mountOne = async (input: Record<string, unknown> = {}) => {
      const box = desk.dom.win.document.createElement("div");
      desk.dom.win.document.body.append(box);
      const ac = new AbortController();
      await draw({
        el: box,
        signal: ac.signal,
        input,
        host: desk.dom.host,
        title() {},
        close() { ac.abort(); },
        pressed: () => desk.orbit.press(),
      } as never, desk.orbit.me);
      await desk.world.finish(desk.orbit.still());
      return { box, stop: () => { ac.abort(); box.remove(); } };
    };

    const codexDlg = await mountOne();
    const codexRadio = [...codexDlg.box.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent?.includes("Codex"));
    assert.ok(codexRadio);
    codexRadio.click();
    await desk.world.finish(desk.orbit.still());
    const connectBtn = [...codexDlg.box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("连接"));
    assert.ok(connectBtn);
    connectBtn.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();

    assert.match(codexDlg.box.querySelector(".orbit-tool-command")?.textContent ?? "", new RegExp('export ORBIT_MCP_TOKEN="sec-token-1" && codex mcp add orbit --url http://127\\.0\\.0\\.1:\\d+/mcp --bearer-token-env-var ORBIT_MCP_TOKEN'));
    assert.match(codexDlg.box.querySelector(".orbit-tool-key-note")?.textContent ?? "", /ORBIT_MCP_TOKEN/);
    codexDlg.stop();

    const dupDlg = await mountOne();
    [...dupDlg.box.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent?.includes("Codex"))!.click();
    await desk.world.finish(desk.orbit.still());
    [...dupDlg.box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("连接"))!.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();
    assert.match(dupDlg.box.textContent ?? "", /已有同名的程序/);
    dupDlg.stop();

    const customDlg = await mountOne();
    [...customDlg.box.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(el => el.textContent?.includes("其他程序"))!.click();
    await desk.world.finish(desk.orbit.still());
    [...customDlg.box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("连接"))!.click();
    await desk.world.finish(desk.orbit.still());
    assert.match(customDlg.box.textContent ?? "", /请填写程序名称/);

    const nameInput = customDlg.box.querySelector<HTMLInputElement>("input");
    assert.ok(nameInput);
    nameInput.value = "Cursor IDE";
    nameInput.dispatchEvent(new desk.dom.win.Event("input", { bubbles: true }));
    await desk.world.finish(desk.orbit.still());
    [...customDlg.box.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.includes("连接"))!.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();

    const customCmd = customDlg.box.querySelector(".orbit-tool-command")?.textContent ?? "";
    assert.match(customCmd, new RegExp('^URL: http://127\\.0\\.0\\.1:\\d+/mcp\\nAuthorization: Bearer sec-token-2$'));

    const customRow = [...desk.orbit.me.all(accesses)].find(row => row.name === "Cursor IDE");
    assert.ok(customRow);
    await desk.world.finish(desk.orbit.me.call(
      deleteAccess,
      { access: customRow.access },
      { press: desk.orbit.press(), expect: customRow.$.revision },
    ));
    await desk.world.finish(desk.orbit.still());

    assert.equal(customDlg.box.querySelector(".orbit-tool-command"), null);
    assert.match(customDlg.box.textContent ?? "", /已经断开/);
    customDlg.stop();

    const existingRow = [...desk.orbit.me.all(accesses)].find(row => row.agent === "codex");
    assert.ok(existingRow);
    const revealDlg = await mountOne({ access: existingRow.access });
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();

    assert.equal(revealDlg.box.querySelector(".orbit-tool-command"), null, "secret stays hidden until person presses reveal");
    const revealBtn = [...revealDlg.box.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes("显示连接命令"));
    assert.ok(revealBtn, "Show connection command button present");
    revealBtn.click();
    await desk.world.finish(desk.orbit.still());
    desk.dom.flushFrames();

    const revealedCmd = revealDlg.box.querySelector(".orbit-tool-command")?.textContent ?? "";
    assert.match(revealedCmd, new RegExp("codex mcp add orbit --url http://127\\.0\\.0\\.1:\\d+/mcp --bearer-token-env-var ORBIT_MCP_TOKEN"));
    revealDlg.stop();
  } finally {
    await desk.close();
  }
});

test("saveSkill refuses without saveAs or without press, and saves orbit.md via saveAs once press is provided", { tags: ["tool.skills"] }, async () => {
  const withoutService = await openSettingsDesk({ withSaveAs: null });
  try {
    await assert.rejects(
      () => withoutService.world.finish(withoutService.orbit.me.call(saveSkill, {}, { press: withoutService.orbit.press() })),
      (err: { code?: string }) => err.code === "off",
    );
  } finally {
    await withoutService.close();
  }

  const saved: { readonly name: string; readonly text: string; readonly by: Gesture }[] = [];
  const fakeSaveAs: SaveAs = {
    async save(name, data, by) {
      saved.push({ name, text: new TextDecoder().decode(data), by });
      return `/Users/tester/${name}`;
    },
  };

  const withService = await openSettingsDesk({ withSaveAs: fakeSaveAs, workspace: "solo", language: "en" });
  try {
    await assert.rejects(
      () => withService.world.finish(withService.orbit.me.call(saveSkill, {}, { press: withService.orbit.press() })),
      (err: { code?: string }) => err.code === "person-only",
    );

    const mockContext = {
      workspace: { kind: "solo" as const, name: "" },
      has: (svc: unknown) => svc === saveAs || svc === screens,
      use: (svc: unknown) => svc === saveAs ? fakeSaveAs : { host: withService.dom.host },
    } as unknown as Context;

    const handler = saveSkillHandler(mockContext);
    const press = withService.orbit.press();
    const out = await handler.run({}, { press });
    assert.equal(out.path, "/Users/tester/orbit.md");
    assert.equal(saved.length, 1);
    assert.equal(saved[0]!.name, "orbit.md");
    assert.equal(saved[0]!.by, press);
    assert.ok(saved[0]!.text.split("\n").length <= 45);
    assert.doesNotMatch(saved[0]!.text, /team|colleague|private/i);

    const bundledContext = {
      has: (svc: unknown) => svc === skillTexts,
      use: () => ({ orbit: { zh: "# 捆绑技能", en: "# Bundled skill" } }),
    } as unknown as Context;
    assert.equal(skillInstructions(bundledContext, "en", false), "# Bundled skill");
    assert.equal(skillInstructions(bundledContext, "zh", true), "# 捆绑技能");
  } finally {
    await withService.close();
  }
});

test("settings finder finds tool.approvals by 权限 and tool.programs by MCP and Claude on computer and phone", { tags: ["tool.without-asking", "tool.programs", "config.search"] }, async () => {
  const desk = await openSettingsDesk({ device: "computer", withOutside: true });
  try {
    let emittedParts: readonly any[] = [];
    const stopParts = desk.stay.parts(next => { emittedParts = next; });
    await desk.world.finish(desk.orbit.still());

    const approvalItem = emittedParts.find(p => p.id === approvalsPart.id);
    const programItem = emittedParts.find(p => p.id === programsPart.id);
    assert.ok(approvalItem && programItem);
    assert.deepEqual(partLevelOf(approvalItem)?.page.id, "agents");
    assert.deepEqual(partLevelOf(approvalItem)?.advanced, false);
    assert.deepEqual(partLevelOf(programItem)?.page.id, "agents");
    assert.deepEqual(partLevelOf(programItem)?.advanced, true);

    const makeScope = (form: "computer" | "phone") => ({
      env: { workspace: { kind: "solo" as const }, form, carrier: "git" as const },
      modules: [{ id: "tool", name: { zh: "工具", en: "Tools" }, what: { zh: "工具", en: "Tools" }, state: "running" as const, takes: [] }],
      parts: emittedParts,
      commands: [],
      pages: new Set(PAGES.map(({ id }) => id)),
    });

    const computerAsk = finder(makeScope("computer"));
    assert.ok(computerAsk("权限").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.approvals"));
    assert.ok(computerAsk("permissions").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.approvals"));
    assert.ok(computerAsk("MCP").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));
    assert.ok(computerAsk("Claude").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));
    assert.ok(computerAsk("Codex").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));
    assert.ok(computerAsk("Pi").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));

    const phoneAsk = finder(makeScope("phone"));
    assert.ok(phoneAsk("MCP").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));
    assert.ok(phoneAsk("Claude").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.programs"));
    assert.ok(phoneAsk("权限").hits.some(hit => hit.kind === "part" && hit.of.id === "tool.approvals"));

    stopParts();
  } finally {
    await desk.close();
  }
});
