import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { emptyPackedGuide, packBytes } from "../../../scripts/guide-pack.ts";
import { drivers } from "../../../src/contracts/agent.ts";
import { getHelp, limits, skillTexts, toolModule } from "../../../src/contracts/tool.ts";
import { agentEntry, collection, contract, give, key, offer, operation, shape, text, writes, type Context, type Eye } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { bundledSkillTexts } from "../../../src/platform/skills.ts";
import type { GuideBody, GuideMeta } from "../../../src/shared/guide/index.ts";
import { loadGuideBody, loadGuideMeta, setGuidePackForTest } from "../../../src/ui/guide-pack.ts";
import type { Catalogue } from "../../../src/modules/tool/catalogue.ts";
import { createHelpHandler } from "../../../src/modules/tool/help.ts";
import { serveSkill } from "../../../src/modules/tool/skills.ts";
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
  } finally {
    await device.close();
    setGuidePackForTest(undefined);
  }

  const stubCatalogue = {} as unknown as Catalogue;
  const stubEye = { by: { person: "owner" } } as unknown as Eye;
  const stubContext = (kind: "solo" | "team", maintainer: boolean) => ({
    workspace: { kind },
    has: () => false,
    say: (pair: { zh: string; en: string }) => pair.en,
    own: { may: () => ({ yes: kind === "team" && maintainer }) },
  }) as unknown as Context;

  try {
    setGuidePackForTest(packed);
    const teamMember = createHelpHandler(stubContext("team", false), stubCatalogue);
    const teamList = await teamMember({ about: "guide/", language: "en" }, stubEye);
    assert.match(teamList.text, /guide\/team-space/);
    assert.doesNotMatch(teamList.text, /guide\/lead-space/);
    const teamPage = await teamMember({ about: "guide/team-space", language: "en" }, stubEye);
    assert.match(teamPage.text, /TEAM_ONLY_SECRET_BODY/);
    const leadAsMember = await teamMember({ about: "guide/lead-space", language: "en" }, stubEye);
    assert.match(leadAsMember.text, /No guide page/i);
    assert.doesNotMatch(leadAsMember.text, /MAINTAINER_ONLY_SECRET_BODY/);

    const maintainer = createHelpHandler(stubContext("team", true), stubCatalogue);
    const leadAsMaintainer = await maintainer({ about: "guide/lead-space", language: "zh" }, stubEye);
    assert.match(leadAsMaintainer.text, /维护者专属私密标记/);

    setGuidePackForTest(emptyPackedGuide());
    const soloEmpty = createHelpHandler(stubContext("solo", false), stubCatalogue);
    const noPack = await soloEmpty({ about: "guide/start", language: "en" }, stubEye);
    assert.match(noPack.text, /No guide page/i);
  } finally {
    setGuidePackForTest(undefined);
  }
});
