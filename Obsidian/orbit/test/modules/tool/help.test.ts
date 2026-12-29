import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { drivers } from "../../../src/contracts/agent.ts";
import { getHelp, limits, skillTexts, toolModule } from "../../../src/contracts/tool.ts";
import { agentEntry, collection, contract, give, key, offer, operation, shape, text, writes } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { bundledSkillTexts } from "../../../src/platform/skills.ts";
import { drive, start, words } from "../../kernel/review/desk.ts";

const readSample = operation({
  id: "harbour.read-log",
  feature: "harbour.read",
  does: "read",
  agent: "may",
  name: { zh: "读取港口日志", en: "Read harbour log" },
  what: { zh: "查看港口最新记录。", en: "Reads the latest harbour log." },
  input: shape({ dock: text(80, { zh: "码头编号", en: "Dock identifier" }) }),
  output: shape({ line: text(200) }),
  replaces: ["team/orbit-harbour/op/Harbour.readLog"],
  example: { input: { dock: "north-3" } },
});

const askSample = operation({
  id: "harbour.close-dock",
  feature: "harbour.close",
  does: "write",
  agent: "asks",
  writes: [],
  name: { zh: "关闭码头", en: "Close dock" },
  what: { zh: "临时关闭一个码头。", en: "Temporarily closes a dock." },
  input: shape({ dock: text(80) }),
  says: ({ dock }, lang) => lang === "zh" ? `关闭 ${dock}` : `Close ${dock}`,
  example: { input: { dock: "north-3" } },
});

const personOnlySample = operation({
  id: "harbour.destroy-dock",
  feature: "harbour.destroy",
  does: "write",
  agent: "never",
  writes: [],
  name: { zh: "拆除码头", en: "Destroy dock" },
  what: { zh: "永久拆除码头。", en: "Permanently destroys a dock." },
  input: shape({ dock: text(80) }),
  says: ({ dock }) => `Destroy ${dock}`,
});

const syncState = collection({
  id: "harbour.sync-state",
  feature: "harbour.read",
  place: "device",
  key: { id: key("sync") },
  fields: { note: text(80) },
});

const silentSample = operation({
  id: "harbour.silent-sync",
  feature: "harbour.read",
  does: "write",
  silent: true,
  agent: "may",
  writes: [writes(syncState, { create: true })],
  name: { zh: "内部同步", en: "Internal sync" },
  what: { zh: "仅内部使用。", en: "Internal only." },
  input: shape({}),
});

const driverSendsSample = operation({
  id: "harbour.send-model",
  feature: "harbour.read",
  does: "write",
  agent: "asks",
  writes: [],
  name: { zh: "发送到模型", en: "Send to model" },
  what: { zh: "仅由驱动内部调用。", en: "Driver internal send." },
  input: shape({}),
  says: () => "send",
});

const teamOnlySample = operation({
  id: "harbour.team-roster",
  feature: "harbour.team",
  does: "read",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "成员名册", en: "Team roster" },
  what: { zh: "查看团队成员。", en: "Lists team colleagues." },
  input: shape({}),
});

const harbourContract = contract({
  id: "harbour",
  name: { zh: "港口", en: "Harbour" },
  what: { zh: "管理码头记录。", en: "Manages harbour records." },
  skill: { zh: "操作码头前请先读取日志。", en: "Always read the harbour log before changing a dock." },
  collections: [syncState],
  operations: { readSample, askSample, personOnlySample, silentSample, driverSendsSample, teamOnlySample },
  gives: [give(drivers, { id: "harbour.driver", feature: "harbour.read", data: { agent: "harbour-bot", sends: driverSendsSample } })],
});

test("tool.help and tool.skills serve active catalogue, old names, permissions, filtering, skills and pagination", { tags: ["tool.help", "tool.skills"] }, async () => {
  const skillsDir = join(import.meta.dirname, "../../../skills");
  const diskNames = [...new Set(readdirSync(skillsDir).filter(f => f.endsWith(".md")).map(f => f.replace(/\.zh-CN\.md$|\.md$/, "")))].sort();
  assert.deepEqual(Object.keys(bundledSkillTexts).sort(), diskNames);
  for (const name of diskNames) {
    assert.equal(bundledSkillTexts[name]!.en, readFileSync(join(skillsDir, `${name}.md`), "utf8"));
    assert.equal(bundledSkillTexts[name]!.zh, readFileSync(join(skillsDir, `${name}.zh-CN.md`), "utf8"));
  }

  const toolPart = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry], points: [drivers] });
  const customSkills = {
    ...bundledSkillTexts,
    "harbour-shift": {
      en: "---\nname: harbour-shift\ndescription: Run a harbour check\nneeds: [harbour]\n---\n<!-- note: harbour -->\n<!-- with: team -->\nCheck colleagues with `harbour.team-roster`.\n<!-- end -->\nFirst call `harbour.read-log`.",
      zh: "---\nname: harbour-shift\ndescription: 执行港口巡检\nneeds: [harbour]\n---\n<!-- note: harbour -->\n<!-- with: team -->\n用 `harbour.team-roster` 查看团队成员。\n<!-- end -->\n先调用 `harbour.read-log`。",
    },
  };

  const { world, device } = await start([
    toolPart,
    drive(host, () => ({})),
    drive(harbourContract, () => ({
      operations: {
        readSample: () => ({ line: "ok" }),
        askSample: () => {},
        personOnlySample: () => {},
        silentSample: () => {},
        driverSendsSample: () => {},
        teamOnlySample: () => {},
      },
      gives: { "harbour.driver": { terms: async () => ({ model: "m", thinking: null, account: "a", destination: "d", seal: "s" }), run: async () => null } },
    })),
  ]);
  await device.close();
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const s = baseSetup();
    return { ...s, services: [...(s.services ?? []), offer(skillTexts, customSkills)] };
  };
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("harbour").start());
  await world.finish(device.orbit.part("tool").start());

  try {
    const overview = await world.finish(device.orbit.me.call(getHelp, { language: "en" }));
    assert.ok(overview.out.text.length <= limits.help);
    assert.match(overview.out.text, /harbour/i);
    assert.match(overview.out.text, /harbour-shift/);
    assert.doesNotMatch(overview.out.text, /colleagues/i);

    const modView = await world.finish(device.orbit.me.call(getHelp, { about: "harbour", language: "en" }));
    assert.match(modView.out.text, /harbour\.read-log \[alone\]/);
    assert.match(modView.out.text, /harbour\.close-dock \[after a yes\]/);
    assert.doesNotMatch(modView.out.text, /harbour\.destroy-dock/);
    assert.doesNotMatch(modView.out.text, /harbour\.silent-sync/);
    assert.doesNotMatch(modView.out.text, /harbour\.send-model/);
    assert.doesNotMatch(modView.out.text, /harbour\.team-roster/);

    const byOldName = await world.finish(device.orbit.me.call(getHelp, { about: "Harbour.readLog", language: "en" }));
    assert.match(byOldName.out.text, /harbour\.read-log/);
    assert.match(byOldName.out.text, /north-3/);
    assert.equal(readSample.input.check(readSample.example!.input).ok, true);

    const byWordsZh = await world.finish(device.orbit.me.call(getHelp, { about: "港口日志", language: "zh" }));
    assert.match(byWordsZh.out.text, /harbour\.read-log/);
    assert.match(byWordsZh.out.text, /可直接调用/);

    const personOnly = await world.finish(device.orbit.me.call(getHelp, { about: "harbour.destroy-dock", language: "en" }));
    assert.match(personOnly.out.text, /only be done by the person/i);

    const skill = await world.finish(device.orbit.me.call(getHelp, { about: "harbour-shift", language: "en" }));
    assert.match(skill.out.text, /Always read the harbour log before changing a dock/);
    assert.match(skill.out.text, /harbour\.read-log/);
    assert.doesNotMatch(skill.out.text, /Check colleagues/);
    assert.ok(skill.out.text.length <= limits.help);
  } finally {
    await device.close();
  }
});

test("Catalogue.deviceKind filters when.device by environment form factor rather than device UUID", { tags: ["tool.help"] }, async () => {
  const computerOp = operation({
    id: "dock.desktop-only",
    feature: "dock.desktop",
    does: "read",
    agent: "may",
    when: { device: "computer" },
    name: { zh: "桌面操作", en: "Desktop op" },
    what: { zh: "仅在电脑上可用。", en: "Computer only." },
    input: shape({}),
  });
  const phoneOp = operation({
    id: "dock.phone-only",
    feature: "dock.phone",
    does: "read",
    agent: "may",
    when: { device: "phone" },
    name: { zh: "手机操作", en: "Phone op" },
    what: { zh: "仅在手机上可用。", en: "Phone only." },
    input: shape({}),
  });
  const desktopOnlyModule = contract({
    id: "dockdesk",
    when: { device: "computer" },
    name: { zh: "桌面码头", en: "Desktop dock" },
    what: { zh: "仅桌面模块。", en: "Desktop only module." },
    operations: { ping: operation({ id: "dockdesk.ping", feature: "dockdesk.ping", does: "read", agent: "may", name: { zh: "检查", en: "Ping" }, what: { zh: "检查。", en: "Ping." }, input: shape({}) }) },
  });
  const dockContract = contract({
    id: "dock",
    name: { zh: "码头", en: "Dock" },
    what: { zh: "跨设备测试。", en: "Cross device test." },
    operations: { computerOp, phoneOp },
  });
  const toolPart = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry], points: [drivers] });
  const runFor = async (form: "phone" | "computer") => {
    const { world, device } = await start([
      toolPart,
      drive(host, () => ({})),
      drive(desktopOnlyModule, () => ({ operations: { ping: () => {} } })),
      drive(dockContract, () => ({ operations: { computerOp: () => {}, phoneOp: () => {} } })),
    ]);
    await device.close();
    const baseSetup = device.setup.bind(device);
    device.setup = () => {
      const s = baseSetup();
      return { ...s, environment: { ...s.environment, device: form }, services: [...(s.services ?? []), offer(skillTexts, bundledSkillTexts)] };
    };
    await device.open();
    await world.finish(device.orbit.part("agent").start());
    await world.finish(device.orbit.part("dock").start());
    await world.finish(device.orbit.part("tool").start());
    try {
      const overview = (await world.finish(device.orbit.me.call(getHelp, { language: "en" }))).out.text;
      const dockHelp = (await world.finish(device.orbit.me.call(getHelp, { about: "dock", language: "en" }))).out.text;
      return { deviceId: device.orbit.store.device, overview, dockHelp };
    } finally {
      await device.close();
    }
  };
  const phoneView = await runFor("phone");
  assert.notEqual(phoneView.deviceId, "phone");
  assert.match(phoneView.dockHelp, /dock.phone-only/);
  assert.doesNotMatch(phoneView.dockHelp, /dock.desktop-only/);
  assert.doesNotMatch(phoneView.overview, /dockdesk/);
  const desktopView = await runFor("computer");
  assert.match(desktopView.dockHelp, /dock.desktop-only/);
  assert.doesNotMatch(desktopView.dockHelp, /dock.phone-only/);
  assert.match(desktopView.overview, /dockdesk/);
});
