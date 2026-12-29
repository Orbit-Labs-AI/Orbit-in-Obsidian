export const TEAM_MEMBERS = Object.freeze([
  Object.freeze({
    login: "linwei",
    name: "林微",
    role: "maintainer",
    folder: "团队/成员与分工/林微 (@linwei)",
    weeklyFolder: "团队/进展汇报/周报/林微 (@linwei)",
    devices: Object.freeze([
      Object.freeze({ label: "linwei-mac", id: "11111111-1111-4111-8111-000000000001", short: "11111111" }),
      Object.freeze({ label: "linwei-win", id: "11111111-1111-4111-8111-000000000002", short: "11111112" }),
    ]),
    agent: Object.freeze({ id: "linwei-bot", name: "林微助手", harness: "Orbit Agent", model: "Synthetic-Pro" }),
  }),
  Object.freeze({
    login: "mayabrooks",
    name: "Maya Brooks",
    role: "member",
    folder: "团队/成员与分工/Maya Brooks (@mayabrooks)",
    weeklyFolder: "团队/进展汇报/周报/Maya Brooks (@mayabrooks)",
    devices: Object.freeze([
      Object.freeze({ label: "maya-laptop", id: "11111111-1111-4111-8111-000000000003", short: "11111113" }),
      Object.freeze({ label: "maya-mini", id: "11111111-1111-4111-8111-000000000004", short: "11111114" }),
    ]),
    agent: Object.freeze({ id: "maya-agent", name: "Maya Helper", harness: "Orbit Agent", model: "Synthetic-Fast" }),
  }),
  Object.freeze({
    login: "chenmo",
    name: "陈默",
    role: "member",
    folder: "团队/成员与分工/陈默 (@chenmo)",
    weeklyFolder: "团队/进展汇报/周报/陈默 (@chenmo)",
    devices: Object.freeze([
      Object.freeze({ label: "chenmo-book", id: "11111111-1111-4111-8111-000000000005", short: "11111115" }),
      Object.freeze({ label: "chenmo-desk", id: "11111111-1111-4111-8111-000000000006", short: "11111116" }),
    ]),
    agent: Object.freeze({ id: "chenmo-bot", name: "陈默助手", harness: "Orbit Agent", model: "Synthetic-Lite" }),
  }),
]);

export const PERSONAL_DEVICES = Object.freeze([
  Object.freeze({ label: "personal-mac", id: "22222222-2222-4222-8222-000000000001" }),
  Object.freeze({ label: "personal-pad", id: "22222222-2222-4222-8222-000000000002" }),
]);

export const BUILD_META = Object.freeze({
  "team-dev20": Object.freeze({ edition: "team", tag: "orbit-collab-v0.1.0-dev.20", version: "0.1.0", build: "0.1.0+2026.08.20-dev.20", seed: 20 }),
  "team-dev21": Object.freeze({ edition: "team", tag: "orbit-collab-v0.1.0-dev.21", version: "0.1.0", build: "0.1.0+2026.08.28-dev.21", seed: 21 }),
  "team-dev22": Object.freeze({ edition: "team", tag: "orbit-collab-v0.1.0-dev.22", version: "0.1.0", build: "0.1.0+2026.09.05-dev.22", seed: 22 }),
  "team-dev23": Object.freeze({ edition: "team", tag: "orbit-collab-v0.1.0-dev.23", version: "0.1.0", build: "0.1.0+2026.09.15-dev.23", seed: 23 }),
  "team-mixed-dev20-dev23": Object.freeze({ edition: "team", tag: "orbit-collab-v0.1.0-dev.20+dev.23", version: "0.1.0", build: "0.1.0+2026.09.15-dev.23", seed: 2023 }),
  "personal-0.0.11": Object.freeze({ edition: "personal", tag: "orbit-personal-v0.0.11", version: "0.0.11", build: "0.0.11+2026.09.01", seed: 11 }),
  "personal-0.0.12": Object.freeze({ edition: "personal", tag: "orbit-personal-v0.0.12", version: "0.0.12", build: "0.0.12+2026.09.15", seed: 12 }),
});

export function buildLargeSpecNote() {
  const parts = [
    "---",
    "Owner: linwei",
    "Author:",
    "  - linwei",
    "  - mayabrooks",
    "orbit_status: active",
    "---",
    "# 长文档规格与性能基准说明 🧭",
    "",
    "本文件是完全合成的测试长文档，用于验证 200 KB 以上 Markdown 文本、中文段落与表情符号在旧版读写器及迁移流程中的完整性。",
    "",
  ];
  const sectionTemplate = index => [
    `## 第 ${String(index).padStart(3, "0")} 节：合成同步场景与边界校验 🚀`,
    "",
    `在编号 S-${String(index).padStart(3, "0")} 的虚构协作回合中，林微、Maya Brooks 与陈默分别在两台设备上验证离线缓存、段落锚点与任务依赖图的稳定性。`,
    `Synthetic section ${index}: verifying deterministic storage compaction, causal event folding, UTF-8 multibyte boundaries (汉字、标点、🎯🔧📦), and attachment references.`,
    "",
    `- 核对第 ${index} 组合成检查项（无需真实仓库数据）`,
    `- 摘要标记：batch-${String(index).padStart(3, "0")} / checksum-seed-${(index * 7919) % 100000}`,
    "",
  ].join("\n");
  let index = 1;
  let body = parts.join("\n");
  while (Buffer.byteLength(body, "utf8") < 205 * 1024) {
    body += sectionTemplate(index);
    index += 1;
  }
  return body;
}

export function buildRosterNote() {
  return [
    "---",
    "Owner: linwei",
    "---",
    "# 团队成员名册",
    "",
    "| GitHub | 姓名 | 角色 |",
    "| --- | --- | --- |",
    ...TEAM_MEMBERS.map(m => "| `" + m.login + "` | " + m.name + " | " + m.role + " |"),
    "",
  ].join("\n");
}
