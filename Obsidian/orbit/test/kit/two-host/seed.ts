import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const checkout = resolve(import.meta.dirname, "../../../../..");
export const DEV23_COMMIT = "2d147f669";
export const ORBIT_PLUGIN_FILES = Object.freeze(["manifest.json", "main.js", "styles.css"] as const);

export const DEV23_PLUGINS: Readonly<Record<string, string>> = Object.freeze({
  "orbit-identity": "orbit-identity",
  "orbit-board": "orbit-board",
  "orbit-decisions": "orbit-decisions",
  "orbit-comments": "orbit-comments",
  "orbit-notify": "orbit-notify",
  "orbit-sync": "orbit-sync",
  "orbit-projects": "orbit-projects",
  "orbit-tweet-card": "tweet-card",
  "orbit-split-explorer": "split-explorer",
  "orbit-diagrams": "diagrams",
});

const files = Object.entries(DEV23_PLUGINS).flatMap(([id, source]) =>
  ["main.js", "manifest.json", "styles.css"].map(name => ({ id, name, blob: `${DEV23_COMMIT}:Obsidian/${source}/${name}` }))
);

async function builtPlugins(target: string) {
  await Promise.all(
    files.map(async ({ id, name, blob }) => {
      const { stdout } = await run("git", ["-C", checkout, "cat-file", "blob", blob], { encoding: "buffer", maxBuffer: 64 * 2 ** 20 });
      await mkdir(join(target, id), { recursive: true });
      await writeFile(join(target, id, name), stdout);
    })
  );
}

async function objects(repository: string, names: string[]): Promise<string> {
  return (await run("git", ["-C", repository, "rev-parse", ...names])).stdout;
}

export type PeerBuild = { folder: string; digest: string };

export async function buildDigest(folder: string) {
  const entries = await readdir(folder, { withFileTypes: true });
  if (!(await lstat(folder)).isDirectory() || entries.length !== ORBIT_PLUGIN_FILES.length || entries.some(item => !item.isFile())) {
    throw Error("Expected just three regular plugin files");
  }
  const hash = createHash("sha256");
  for (const file of ORBIT_PLUGIN_FILES.toSorted()) {
    hash.update(createHash("sha256").update(await readFile(join(folder, file))).digest());
  }
  return hash.digest("hex");
}

export async function stagePeerBuild(source: string, target: string): Promise<PeerBuild> {
  const digest = await buildDigest(source);
  for (const file of ORBIT_PLUGIN_FILES) await copyFile(join(source, file), join(target, file));
  return { folder: basename(target), digest };
}

export async function peerBuildPath(root: string, build: PeerBuild) {
  const folder = resolve(root, build.folder);
  if (dirname(folder) !== resolve(root) || await buildDigest(folder) !== build.digest) {
    throw Error("Peer plugin bytes differ from the supplied package");
  }
  return folder;
}

export async function validateOrbitPackage(
  packageDir: string
): Promise<{ ok: true; dir: string; version: string } | { ok: false; reason: string }> {
  const dir = resolve(packageDir);
  for (const name of ORBIT_PLUGIN_FILES) {
    const file = join(dir, name);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size === 0) {
        return { ok: false, reason: `orbit package is incomplete: ${name} is missing or empty in ${dir}` };
      }
    } catch {
      return { ok: false, reason: `orbit package is missing ${name} in ${dir} (pass --package <dir> with manifest.json, main.js, styles.css)` };
    }
  }
  try {
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8")) as { id?: unknown; version?: unknown };
    if (manifest.id !== "orbit") {
      return { ok: false, reason: `orbit package manifest.json has id=${JSON.stringify(manifest.id)}, expected "orbit"` };
    }
    if (typeof manifest.version !== "string" || !manifest.version.trim()) {
      return { ok: false, reason: `orbit package manifest.json is missing a version in ${dir}` };
    }
    return { ok: true, dir, version: manifest.version };
  } catch (error) {
    return { ok: false, reason: `orbit package manifest.json could not be parsed in ${dir}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

async function embedOrbitPackage(folder: string, remote: string, packageDir: string): Promise<string> {
  const { git, noreply } = await import("../../../../orbit-collab-core/e2e/env.mjs");
  const work = await mkdtemp(join(folder, "dev23-orbit-"));
  const home = join(work, "home");
  const vault = join(work, "vault");
  await mkdir(home, { recursive: true });
  await writeFile(join(home, ".gitconfig"), "");
  try {
    await git(work, ["clone", "-q", "--branch", "collab", remote, vault], home);
    const target = join(vault, ".obsidian", "plugins", "orbit");
    await mkdir(target, { recursive: true });
    for (const name of ORBIT_PLUGIN_FILES) await cp(join(packageDir, name), join(target, name));
    const ignorePath = join(vault, ".gitignore");
    const lines = (await readFile(ignorePath, "utf8")).split(/\r?\n/);
    if (!lines.includes("!.obsidian/plugins/orbit/")) {
      const at = lines.findIndex(line => line === ".obsidian/plugins/*/*");
      lines.splice(at >= 0 ? at : lines.length, 0, "!.obsidian/plugins/orbit/");
      await writeFile(ignorePath, lines.join("\n"));
    }
    await git(vault, ["config", "user.name", "maint"], home);
    await git(vault, ["config", "user.email", noreply("maint")], home);
    await git(vault, ["config", "commit.gpgsign", "false"], home);
    await git(vault, ["config", "core.autocrlf", "false"], home);
    await git(vault, ["add", "-A"], home);
    await git(vault, ["commit", "-q", "-m", "chore: install the Orbit package beside the dev.23 plugins"], home);
    await git(vault, ["push", "-q", "origin", "collab"], home);
    return (await git(remote, ["rev-parse", "collab^{tree}"], home)).trim();
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

export async function makeSeed(folder: string, orbitPackageDir?: string): Promise<{ repository: string; tree: string }> {
  const build = join(folder, "dev23");
  await builtPlugins(build);
  process.env.ORBIT_E2E_BUILD = build;
  const { createEnv, git } = await import("../../../../orbit-collab-core/e2e/env.mjs");
  const { remote } = await createEnv({ devices: [], fixture: "teamhub", tmp: folder });
  const seeded = await objects(remote, files.map(({ id, name }) => `collab:.obsidian/plugins/${id}/${name}`));
  if (seeded !== (await objects(checkout, files.map(({ blob }) => blob)))) throw new Error(`the seed does not hold the plugins of ${DEV23_COMMIT}`);
  let tree = (await git(remote, ["rev-parse", "collab^{tree}"], folder)).trim();
  if (orbitPackageDir) {
    const checked = await validateOrbitPackage(orbitPackageDir);
    if (!checked.ok) throw new Error(checked.reason);
    tree = await embedOrbitPackage(folder, remote, checked.dir);
  }
  return { repository: remote, tree };
}

function orbitTeamhubFiles(syncJson: Record<string, unknown>, maintainer: string): Record<string, string> {
  const fm = (lines: string[], body: string) => `---\n${lines.join("\n")}\n---\n\n${body}`;
  const dated = ["added: 2026-11-01", "updated: 2026-11-01"];
  const agentPage = (tag: string) => [
    ...dated, "Author: []", "Agent:", "  - e2e:synthetic", "origin: agent", "status: review",
    "orbit_reviewers:", "  - bob", "tags:", `  - ${tag}`,
  ];
  return {
    "README.md": "# Orbit E2E vault (TeamHub shape)\n\nA synthetic vault for the end-to-end harness. Nothing here is real team data.\n",
    "AGENTS.md": "# Agent entry (synthetic)\n\nStart here.\n",
    ".gitattributes": "* text=auto eol=lf\n",
    ".split-explorer": [
      "# Orbit Split View: Agent rules (synthetic, as in TeamHub)",
      "AGENTS.md", "/README.md", "/Guides", "/Memory", "/Templates", "/Tools", "/Attachments", "/Collaboration", "/Archive",
      "record: 迭代记录*/", "audit: *调研/", "",
    ].join("\n"),
    ".agents/skills/demo/SKILL.md": "# Demo skill\n\nA hidden folder.\n",
    "Guides/README.md": fm(dated, "# Guides index\n\nSynthetic rules.\n"),
    "Memory/README.md": fm(dated, "# Memory index\n\nSynthetic memory.\n"),
    "Memory/Members/bob.md": fm(dated, "# bob\n\nMember memory (synthetic).\n"),
    "Tools/README.md": fm(dated, "# Tools index\n\nSynthetic tools.\n"),
    "Attachments/README.md": fm(dated, "# Attachments\n\nSynthetic.\n"),
    "Tools/obsidian/sync.json": JSON.stringify(syncJson, null, 2) + "\n",
    "Tools/obsidian/protection.json": JSON.stringify({
      schema: 1,
      paths: ["AGENTS.md", "README.md", ".agents/", ".gitignore", ".gitattributes", ".split-explorer", "Guides/", "Memory/", "Templates/", "Tools/"],
      allow: ["Memory/Members/{login}.md", "Memory/Members/{login}/"],
      topLevel: true,
      gitHook: true,
      privateFolder: "私有",
    }, null, 2) + "\n",
    "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2, from: "Agent/collaboration", movedBy: maintainer, movedAt: "2026-10-29T01:07:13.700Z" }, null, 2) + "\n",
    "Collaboration/README.md": fm([...dated, "workspace: agent"], "# Collaboration records\n\nGenerated by the Orbit plugins (synthetic).\n"),
    "Collaboration/team/scope.json": JSON.stringify({
      version: 1, rosterSource: "", watchedFolders: [""],
      excludedFolders: ["Guides", "Memory", "Templates", "Tools", "Attachments", "Collaboration/records", "Collaboration/log", "Collaboration/state", "Collaboration/reports"],
      maxFiles: 5000, maxFileBytes: 1048576,
    }, null, 2) + "\n",
    "Collaboration/team/team.json": JSON.stringify({ schema: 1, tieBreaker: maintainer, decisionFormat: 1, changedBy: maintainer, changedAt: "2026-10-22T06:01:36.000Z" }, null, 2) + "\n",
    "Collaboration/records/releases/.gitkeep": "",
    "公司/会议记录/2026-11-01-周会.md": fm([...dated, "Author:", "  - maint"], "## 议题\n\n- 进度同步\n- 下周计划\n"),
    "团队/分工.md": fm([...dated, "Author:", "  - maint"], "- @maint：维护者\n- @bob：成员\n"),
    "知识与指南/使用说明.md": fm([...dated, "Author:", "  - maint"], "给成员的使用说明（合成内容）。\n\n## 第一步\n\n打开分栏。\n"),
    "产品与研发/示例项目/项目说明.md": fm([...dated, "Author:", "  - maint", "orbit_owner: maint"], "## 背景\n\n这是一个用于端到端测试的示例项目。\n\n## 目标\n\n- 验证同步\n- 验证通知\n"),
    "产品与研发/示例项目/设计/接口设计.md": fm([...dated, "Author:", "  - bob"], "## 接口\n\n第一版接口说明。\n"),
    "产品与研发/示例项目/迭代记录/2026-11-01-Feature 1.md": fm(agentPage("orbit/log"), "> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 变更\n\n- 第一轮迭代记录。\n"),
    "产品与研发/示例项目/迭代记录/2026-10-20-ADR 存储格式.md": fm([...dated, "Author: []", "tags:", "  - orbit/log/adr"], "## 决定\n\n采用每任务一个文件。\n"),
    "产品与研发/示例项目/Agent 调研/2026-11-02-竞品调研.md": fm(agentPage("orbit/agent"), "> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 结论\n\n合成的调研结论。\n"),
    "产品与研发/协作测试/并发编辑.md": fm([...dated, "Author:", "  - maint", "  - bob"], "## 第一段\n\n春天的早晨，团队在讨论第一段的内容。\n\n## 第二段\n\n第二段描述了项目的进度和下一步计划。\n"),
    "市场与增长/推广计划.md": fm([...dated, "Author:", "  - bob"], "## 渠道\n\n- 社区\n- 公众号\n"),
    "Archive/项目/旧项目/记录.md": "# 旧记录\n\n已归档的内容。\n",
    ".obsidian/app.json": JSON.stringify({ readableLineLength: true, promptDelete: false, nativeMenus: false, alwaysUpdateLinks: true, newFileLocation: "current", trashOption: "local" }, null, 2) + "\n",
    ".obsidian/community-plugins.json": JSON.stringify(["orbit"], null, 2) + "\n",
    ".gitignore": [
      "# Mirrors TeamHub: Obsidian team configuration is shared, device files stay local.",
      ".obsidian/*",
      "!.obsidian/app.json",
      "!.obsidian/appearance.json",
      "!.obsidian/community-plugins.json",
      "!.obsidian/core-plugins.json",
      "!.obsidian/types.json",
      "!.obsidian/plugins/",
      ".obsidian/plugins/*",
      "!.obsidian/plugins/orbit/",
      ".obsidian/plugins/*/*",
      "!.obsidian/plugins/*/main.js",
      "!.obsidian/plugins/*/manifest.json",
      "!.obsidian/plugins/*/styles.css",
      ".trash/",
      ".DS_Store",
      "Thumbs.db",
      "私有/",
      "",
    ].join("\n"),
  };
}

export async function makeOrbitSeed(
  folder: string,
  packageDir: string
): Promise<{ repository: string; tree: string; version: string }> {
  const checked = await validateOrbitPackage(packageDir);
  if (!checked.ok) throw new Error(checked.reason);
  const { git, noreply } = await import("../../../../orbit-collab-core/e2e/env.mjs");
  const MAINTAINER = "maint";
  const syncJson = {
    schema: 1,
    maintainers: [],
    plugins: {
      "orbit-identity": { policy: "shared" },
      "orbit-board": { policy: "shared" },
      "orbit-decisions": { policy: "shared" },
      "orbit-comments": { policy: "shared" },
      "orbit-notify": { policy: "shared", local: ["schema", "actors"] },
      "orbit-split-explorer": { policy: "shared", local: ["author", "history"] },
      "orbit-diagrams": { policy: "shared" },
      "orbit-tweet-card": { policy: "shared", local: ["cache", "settings.cacheSize", "settings.refreshHours"] },
      "orbit-projects": { policy: "shared", local: ["source", "openIn", "lastProject"] },
      "orbit-sync": { policy: "local" },
    },
    startup: [{ view: "orbit-notify-inbox", place: "right" }],
  };
  const work = await mkdtemp(join(folder, "orbit-seed-"));
  const home = join(work, "home");
  const checkoutDir = join(work, "vault");
  const remote = join(folder, "orbit-remote.git");
  await mkdir(home, { recursive: true });
  await mkdir(checkoutDir, { recursive: true });
  await writeFile(join(home, ".gitconfig"), "");
  await git(folder, ["init", "-q", "--bare", "-b", "collab", remote], home);
  const vaultFiles = orbitTeamhubFiles(syncJson, MAINTAINER);
  for (const [rel, content] of Object.entries(vaultFiles)) {
    const dest = join(checkoutDir, ...rel.split("/"));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
  }
  const targetPluginDir = join(checkoutDir, ".obsidian", "plugins", "orbit");
  await mkdir(targetPluginDir, { recursive: true });
  for (const name of ORBIT_PLUGIN_FILES) {
    await cp(join(checked.dir, name), join(targetPluginDir, name));
  }
  await git(checkoutDir, ["init", "-q", "-b", "collab"], home);
  await git(checkoutDir, ["config", "user.name", MAINTAINER], home);
  await git(checkoutDir, ["config", "user.email", noreply(MAINTAINER)], home);
  await git(checkoutDir, ["config", "commit.gpgsign", "false"], home);
  await git(checkoutDir, ["config", "core.autocrlf", "false"], home);
  await git(checkoutDir, ["add", "-A"], home);
  await git(checkoutDir, ["commit", "-q", "-m", `chore: synthetic teamhub fixture with orbit ${checked.version}`], home);
  await git(checkoutDir, ["remote", "add", "origin", remote], home);
  await git(checkoutDir, ["push", "-q", "-u", "origin", "collab"], home);

  const expectedHashes = await Promise.all(
    ORBIT_PLUGIN_FILES.map(async name => (await run("git", ["hash-object", join(checked.dir, name)])).stdout.trim())
  );
  const seededHashes = (
    await objects(remote, ORBIT_PLUGIN_FILES.map(name => `collab:.obsidian/plugins/orbit/${name}`))
  ).trim().split("\n");
  if (JSON.stringify(seededHashes) !== JSON.stringify(expectedHashes)) {
    throw new Error(`the Orbit seed does not match package files from ${checked.dir}`);
  }
  const tree = (await git(remote, ["rev-parse", "collab^{tree}"], home)).trim();
  await rm(work, { recursive: true, force: true });
  return { repository: remote, tree, version: checked.version };
}
