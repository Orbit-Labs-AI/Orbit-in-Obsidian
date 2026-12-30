import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { emptyPackedGuide, packBytes, packGuide } from "../../../scripts/guide-pack.ts";
import { drivers } from "../../../src/contracts/agent.ts";
import { config } from "../../../src/contracts/config.ts";
import { propertyModule } from "../../../src/contracts/property.ts";
import { getHelp, isSideEffectFreeRead, limits, skillTexts, toolModule } from "../../../src/contracts/tool.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import { agentEntry, collection, contract, flag, give, key, offer, one, operation, shape, text, writes } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { bundledSkills } from "../../../src/platform/skills.ts";
import type { GuideBody, GuideMeta } from "../../../src/shared/guide/index.ts";
import { loadGuideBody, loadGuideMeta, setGuidePackForTest } from "../../../src/ui/guide-pack.ts";
import { serveSkill } from "../../../src/modules/tool/skills.ts";
import { drive, start, words } from "../../kernel/review/desk.ts";

const bundledSkillTexts = bundledSkills(packGuide(join(import.meta.dirname, "../../../../.."))).for();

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

const screenOpen = operation({
  id: "harbour.open-screen", feature: "harbour.read", does: "read", agent: "may", opens: "page",
  name: { zh: "打开港口面板", en: "Open the harbour panel" },
  what: { zh: "打开港口面板。", en: "Opens the harbour panel." },
  input: shape({}), output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
});

const clipCopy = operation({
  id: "harbour.copy-link", feature: "harbour.read", does: "read", agent: "may", uses: [clipboard],
  name: { zh: "复制链接", en: "Copy a link" },
  what: { zh: "把链接写入剪贴板。", en: "Writes a link to the clipboard." },
  input: shape({}), output: shape({ copied: flag() }),
});

const harbourContract = contract({
  id: "harbour",
  name: { zh: "港口", en: "Harbour" },
  what: { zh: "管理码头记录。", en: "Manages harbour records." },
  skill: { zh: "操作码头前请先读取日志。", en: "Always read the harbour log before changing a dock." },
  collections: [syncState],
  operations: { readSample, askSample, personOnlySample, silentSample, driverSendsSample, teamOnlySample, screenOpen, clipCopy },
  gives: [give(drivers, { id: "harbour.driver", feature: "harbour.read", data: { agent: "harbour-bot", sends: driverSendsSample } })],
});

test("the vault care skill submits the exact property preview and waits for approval in Orbit", { tags: ["tool.skills", "property.normalize-all"] }, () => {
  const skill = "look-after-vault";
  for (const language of ["en", "zh"] as const) {
    const served = serveSkill(skill, bundledSkillTexts[skill]![language], {
      language, workspace: "solo", isOn: id => id === "document" || id === propertyModule.id,
      noteOf: id => id === propertyModule.id ? propertyModule.skill?.[language] : undefined,
    });
    assert.ok(served);
    assert.doesNotMatch(served.text, /without asking|不必先问/);
    assert.match(served.text, language === "en"
      ? /property\.list-changes.*choice.*property\.tidy-all.*wait.*(?:confirm|approv).*Orbit/i
      : /property\.list-changes.*choice.*原样.*property\.tidy-all.*等.*Orbit.*确认/);
  }
});

test("tool.help diagnoses configuration problems before any explicitly requested setting change", { tags: ["tool.help", "config.complaints"] }, async t => {
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const { world, device, orbit, me } = await start([
    ...modules.filter(({ of }) => of === toolModule || of === config),
    drive(host, () => ({})),
  ]);
  t.after(() => device.close());
  await world.finish(orbit.part("agent").start());
  await world.finish(orbit.part("tool").start());
  const note = async (language: "zh" | "en") => (await world.finish(me.call(getHelp, { about: "config", language }))).out.text;
  assert.match(await note("en"), /diagnose.*where to find it.*explicitly asks.*config\.update.*other settings unchanged/i);
  assert.match(await note("zh"), /排查.*名称和位置.*明确要求.*config\.update.*其他设置保持原样/);
});

test("tool.help and tool.skills serve active catalogue, permissions, filtering, skills and pagination", { tags: ["tool.help", "tool.skills"] }, async () => {
  const skillsDir = join(import.meta.dirname, "../../../skills");
  const mitNames = ["json-canvas", "obsidian-bases", "obsidian-markdown"] as const;
  const diskNames = [...new Set(readdirSync(skillsDir).filter(f => f.endsWith(".md")).map(f => f.replace(/\.zh-CN\.md$|\.md$/, "")))].sort();
  assert.deepEqual(Object.keys(bundledSkillTexts).sort(), [...diskNames, ...mitNames].sort());
  for (const name of diskNames) {
    assert.equal(bundledSkillTexts[name]!.en, readFileSync(join(skillsDir, `${name}.md`), "utf8"));
    assert.equal(bundledSkillTexts[name]!.zh, readFileSync(join(skillsDir, `${name}.zh-CN.md`), "utf8"));
  }
  for (const name of mitNames) {
    const raw = readFileSync(join(skillsDir, "obsidian-skills", name, "SKILL.md"), "utf8");
    assert.equal(bundledSkillTexts[name]!.en, raw);
    assert.equal(bundledSkillTexts[name]!.zh, raw);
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
        screenOpen: () => ({ shown: "here" as const }),
        clipCopy: () => ({ copied: true }),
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
    assert.doesNotMatch(modView.out.text, /harbour\.open-screen/, "an opener the read tool refuses is not listed as callable");
    const notReadable = await world.finish(device.orbit.me.call(getHelp, { about: "harbour.open-screen", language: "en" }));
    assert.match(notReadable.out.text, /opens a page, note or setting/i);
    assert.doesNotMatch(notReadable.out.text, /\[alone\]/);
    const clipRead = await world.finish(device.orbit.me.call(getHelp, { about: "harbour.copy-link", language: "en" }));
    assert.match(clipRead.out.text, /side effect|clipboard/i);
    assert.doesNotMatch(clipRead.out.text, /opens a page, note or setting/i);

    const byCanonical = await world.finish(device.orbit.me.call(getHelp, { about: "harbour.read-log", language: "en" }));
    assert.match(byCanonical.out.text, /harbour\.read-log/);
    assert.doesNotMatch(byCanonical.out.text, /Harbour\.readLog|Replaces:/);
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

async function readAllParts(call: (part: number) => Promise<{ readonly out: { readonly text: string; readonly parts: number } }>): Promise<string[]> {
  const first = await call(1);
  const chunks = [first.out.text];
  for (let part = 2; part <= first.out.parts; part++) chunks.push((await call(part)).out.text);
  return chunks;
}

test("tool.help serves bundled MIT Obsidian format skills through bundledSkillTexts and pagination", { tags: ["tool.help", "tool.skills"] }, async () => {
  const toolPart = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const { world, device } = await start([toolPart, drive(host, () => ({}))]);
  await device.close();
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const s = baseSetup();
    return { ...s, services: [...(s.services ?? []), offer(skillTexts, bundledSkillTexts)] };
  };
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("tool").start());

  try {
    const overview = (await readAllParts(part => world.finish(device.orbit.me.call(getHelp, { language: "en", part })))).join("\n");
    for (const name of ["obsidian-markdown", "json-canvas", "obsidian-bases"] as const) {
      assert.ok(overview.includes(name), `overview lists ${name}`);
      const pair = bundledSkillTexts[name]!;
      assert.doesNotMatch(pair.en, /AGPL/i);
      const expected = serveSkill(name, pair.en, {
        isOn: () => true,
        noteOf: () => undefined,
        workspace: "solo",
        language: "en",
      })!.text;
      const pages = await readAllParts(part => world.finish(device.orbit.me.call(getHelp, { about: name, language: "en", part })));
      assert.ok(pages.every(page => page.length <= limits.help));
      assert.equal(pages.join("\n"), expected, `${name} full text served across parts`);
      const zhFirst = await world.finish(device.orbit.me.call(getHelp, { about: name, language: "zh" }));
      assert.equal(zhFirst.out.parts, pages.length);
      assert.equal(zhFirst.out.text, pages[0]);
    }
    const basesPages = await readAllParts(part => world.finish(device.orbit.me.call(getHelp, { about: "obsidian-bases", language: "en", part })));
    assert.ok(basesPages.length > 1, "long MIT skill is paginated");
  } finally {
    await device.close();
  }
});

const syntheticGuideMeta: GuideMeta = {
  groups: [
    { id: "begin", for: "everybody", en: "Begin", zh: "开始" },
    { id: "team", for: "team", en: "Team", zh: "团队" },
    { id: "lead", for: "maintainer", en: "Lead", zh: "维护" },
  ],
  top: { everybody: ["start"], team: [], maintainer: [] },
  pages: [
    {
      id: "start", group: "begin", en: "Start with Orbit", zh: "开始使用 Orbit",
      question: { en: "How do I begin?", zh: "如何开始？" },
      sections: [{ id: "first", en: "First steps", zh: "最初步骤", for: "everybody", from: [], owns: [] }],
    },
    {
      id: "team-space", group: "team", en: "Team space", zh: "团队空间",
      question: { en: "Team only", zh: "仅团队" }, sections: [],
    },
    {
      id: "lead-space", group: "lead", en: "Lead space", zh: "维护者空间",
      question: { en: "Maintainers only", zh: "仅维护者" }, sections: [],
    },
    {
      id: "draft", group: "begin", en: "Draft page", zh: "草稿页",
      question: { en: "Draft", zh: "草稿" }, sections: [],
    },
  ],
  plain: [],
  written: ["start", "team-space", "lead-space"],
};

const syntheticGuideBody: GuideBody = {
  pages: {
    start: {
      en: "# Start with Orbit\n\nEnglish | [简体中文](start.zh-CN.md)\n\nPUBLIC_GUIDE_BODY_EN\n\n## First steps\n\nSTEP_DETAIL_EN\n",
      zh: "# 开始使用 Orbit\n\n[English](start.md) | 简体中文\n\n指南正文中文标记\n\n## 最初步骤\n\n中文步骤细节\n",
    },
    "team-space": {
      en: "# Team space\n\nTEAM_ONLY_SECRET_BODY\n",
      zh: "# 团队空间\n\n团队专属私密标记\n",
    },
    "lead-space": {
      en: "# Lead space\n\nMAINTAINER_ONLY_SECRET_BODY\n",
      zh: "# 维护者空间\n\n维护者专属私密标记\n",
    },
    draft: { en: "DRAFT_SECRET_BODY" },
  },
  drawings: {},
};

test("tool.help lists and resolves guide/<page> in the active language without exposing hidden pages", { tags: ["tool.help"] }, async () => {
  const packed = { ...emptyPackedGuide(), meta: packBytes(JSON.stringify(syntheticGuideMeta)), body: packBytes(JSON.stringify(syntheticGuideBody)) };
  setGuidePackForTest(packed);
  await Promise.all([loadGuideMeta(), loadGuideBody()]);
  const toolPart = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const { world, device } = await start([toolPart, drive(host, () => ({}))]);
  await device.close();
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("tool").start());

  try {
    const overview = await world.finish(device.orbit.me.call(getHelp, { language: "en" }));
    assert.match(overview.out.text, /guide\//);

    const listEn = await world.finish(device.orbit.me.call(getHelp, { about: "guide/", language: "en" }));
    assert.match(listEn.out.text, /guide\/start/);
    assert.match(listEn.out.text, /Start with Orbit/);
    assert.doesNotMatch(listEn.out.text, /team-space|lead-space|draft/);

    const listZh = await world.finish(device.orbit.me.call(getHelp, { about: "guide", language: "zh" }));
    assert.match(listZh.out.text, /guide\/start/);
    assert.match(listZh.out.text, /开始使用 Orbit/);
    assert.doesNotMatch(listZh.out.text, /团队空间|维护者空间|草稿页/);

    const zhPage = await world.finish(device.orbit.me.call(getHelp, { about: "guide/start", language: "zh" }));
    assert.match(zhPage.out.text, /指南正文中文标记/);
    assert.doesNotMatch(zhPage.out.text, /PUBLIC_GUIDE_BODY_EN/);

    const enSection = await world.finish(device.orbit.me.call(getHelp, { about: "guide/start#first", language: "en" }));
    assert.match(enSection.out.text, /STEP_DETAIL_EN/);

    for (const unknown of ["guide/no-such-page", "guide/draft", "guide/team-space", "guide/lead-space"]) {
      const miss = await world.finish(device.orbit.me.call(getHelp, { about: unknown, language: "en" }));
      assert.match(miss.out.text, /No guide page/i, unknown);
      assert.doesNotMatch(miss.out.text, /Closest operations|TEAM_ONLY_SECRET_BODY|MAINTAINER_ONLY_SECRET_BODY|DRAFT_SECRET_BODY|团队专属私密标记|维护者专属私密标记/);
    }
    const missZh = await world.finish(device.orbit.me.call(getHelp, { about: "guide/不存在", language: "zh" }));
    assert.match(missZh.out.text, /没有找到指南页面/);

    setGuidePackForTest(emptyPackedGuide());
    await Promise.all([loadGuideMeta(), loadGuideBody()]);
    const noPack = await world.finish(device.orbit.me.call(getHelp, { about: "guide/start", language: "en" }));
    assert.match(noPack.out.text, /No guide page/i);
  } finally {
    await device.close();
    setGuidePackForTest(undefined);
  }
});

async function startTeamGuideKernel(role?: "maintainer") {
  const packed = { ...emptyPackedGuide(), meta: packBytes(JSON.stringify(syntheticGuideMeta)), body: packBytes(JSON.stringify(syntheticGuideBody)) };
  const toolPart = modules.find(({ of }) => of === toolModule)!;
  const host = contract({ id: "agent", name: words("test agent"), uses: [agentEntry] });
  const { world, device } = await start([toolPart, drive(host, () => ({}))], "ada");
  await device.close();
  const baseSetup = device.setup.bind(device);
  device.setup = () => {
    const s = baseSetup();
    return {
      ...s,
      person: "ada",
      workspace: { kind: "team" as const, name: "Team" },
      environment: { device: "computer" as const, ...(role ? { role } : {}) },
    };
  };
  setGuidePackForTest(packed);
  await Promise.all([loadGuideMeta(), loadGuideBody()]);
  await device.open();
  await world.finish(device.orbit.part("agent").start());
  await world.finish(device.orbit.part("tool").start());
  return { world, device };
}

test("tool.help guide/<page> serves maintainer pages to the local maintainer in a real team kernel, never a cross-actor", { tags: ["tool.help"] }, async () => {
  const { world, device } = await startTeamGuideKernel("maintainer");
  try {
    const maintainerList = await world.finish(device.orbit.me.call(getHelp, { about: "guide/", language: "en" }));
    assert.match(maintainerList.out.text, /guide\/start/);
    assert.match(maintainerList.out.text, /guide\/team-space/);
    assert.match(maintainerList.out.text, /guide\/lead-space/);

    const maintainerLead = await world.finish(device.orbit.me.call(getHelp, { about: "guide/lead-space", language: "en" }));
    assert.match(maintainerLead.out.text, /MAINTAINER_ONLY_SECRET_BODY/);
    const maintainerLeadZh = await world.finish(device.orbit.me.call(getHelp, { about: "guide/lead-space", language: "zh" }));
    assert.match(maintainerLeadZh.out.text, /维护者专属私密标记/);

    const other = device.orbit.as({ person: "lin" }, "window");
    const otherList = await world.finish(other.call(getHelp, { about: "guide/", language: "en" }));
    assert.match(otherList.out.text, /guide\/team-space/);
    assert.doesNotMatch(otherList.out.text, /guide\/lead-space/);
    const otherLead = await world.finish(other.call(getHelp, { about: "guide/lead-space", language: "en" }));
    assert.match(otherLead.out.text, /No guide page/i);
    assert.doesNotMatch(otherLead.out.text, /MAINTAINER_ONLY_SECRET_BODY/);
  } finally {
    await device.close();
    setGuidePackForTest(undefined);
  }
});

test("tool.help guide/<page> hides maintainer pages from a team member in a real team kernel", { tags: ["tool.help"] }, async () => {
  const { world, device } = await startTeamGuideKernel();
  try {
    const list = await world.finish(device.orbit.me.call(getHelp, { about: "guide/", language: "zh" }));
    assert.match(list.out.text, /guide\/team-space/);
    assert.doesNotMatch(list.out.text, /guide\/lead-space|维护者空间/);

    const teamPage = await world.finish(device.orbit.me.call(getHelp, { about: "guide/team-space", language: "zh" }));
    assert.match(teamPage.out.text, /团队专属私密标记/);
    const leadPage = await world.finish(device.orbit.me.call(getHelp, { about: "guide/lead-space", language: "zh" }));
    assert.match(leadPage.out.text, /没有找到指南页面/);
    assert.doesNotMatch(leadPage.out.text, /维护者专属私密标记|MAINTAINER_ONLY_SECRET_BODY/);
  } finally {
    await device.close();
    setGuidePackForTest(undefined);
  }
});

test("skills keep away from refused openers and every UI-opening read is marked or guarded", { tags: ["tool.help", "tool.skills"] }, () => {
  for (const id of ["answer-call", "look-after-vault"] as const) {
    const pair = bundledSkillTexts[id]!;
    assert.doesNotMatch(pair.en, /mention\.show-place|config\.open/);
    assert.doesNotMatch(pair.zh, /mention\.show-place|config\.open/);
  }
  const reads = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter(op => op.does === "read" && op.agent !== "never");
  const opensOf = (op: (typeof reads)[number]) => (op as { readonly opens?: "page" | "note" | "setting" }).opens;
  const marked = reads.filter(op => opensOf(op) !== undefined);
  assert.deepEqual(marked.map(op => op.id).sort(), [
    "comment.open", "comment.toggle-margin", "compose.open", "config.open", "embed.open-here", "embed.open-picker",
    "identity.open", "identity.open-members", "mention.open-convert", "mention.open-name", "mention.show-place",
    "property.open", "split.open-folder-picker", "split.open-history", "split.open-reason", "transfer.open",
  ]);
  for (const op of marked) {
    assert.ok(opensOf(op) === "page" || opensOf(op) === "note" || opensOf(op) === "setting", op.id);
    assert.equal(isSideEffectFreeRead(op), false, op.id);
  }
  const openers = reads.filter(op => opensOf(op) === undefined && /\.(open|show|toggle)([-.]|$)/.test(op.id))
    .filter(op => !/"offered"|"none"/.test(JSON.stringify(op.output.json)));
  assert.deepEqual(openers.map(op => op.id).sort(), ["mention.open", "system.open-guide"], "only guarded offer/no-op openers may stay unmarked");
  const guarded = ["src/modules/mention/note-box.ts", "src/modules/system/reader/index.ts"]
    .map(file => readFileSync(join(import.meta.dirname, "../../../", file), "utf8"));
  for (const source of guarded) assert.match(source, /by\.agent/, "an unmarked opener guards the agent and offers the person");
});

test("contract skills name no read that isSideEffectFreeRead refuses", { tags: ["tool.help"] }, () => {
  const refusedReads = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter(op => op.does === "read" && !isSideEffectFreeRead(op));
  assert.ok(refusedReads.some(op => op.id === "transfer.open"));
  assert.ok(refusedReads.some(op => op.id === "forge.copy-link"));
  for (const { of } of modules) {
    if (!of.skill) continue;
    const texts = typeof of.skill === "string" ? [of.skill] : [of.skill.en, of.skill.zh];
    for (const text of texts) for (const op of refusedReads) assert.ok(!text.includes(op.id), of.id + " skill names refused read " + op.id);
  }
});
