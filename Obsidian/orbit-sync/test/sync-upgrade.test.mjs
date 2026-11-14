import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFile, execFileSync } from "node:child_process";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const origLoad = Module._load;
const capturedNotices = [];

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") {
    return new Proxy(
      {
        Platform: { isDesktopApp: true, isMacOS: true },
        setIcon() {},
        parseYaml: () => ({}),
        normalizePath: value => String(value || "").replace(/\\/g, "/"),
        Modal: class Modal { constructor(app) { this.app = app; this.contentEl = { empty() {}, createEl() {} }; } open() {} close() {} },
        Notice: class Notice { constructor(message, timeout) { this.message = message; this.timeout = timeout; capturedNotices.push(String(message)); } static messages = capturedNotices; },
      },
      { get: (target, key) => (key in target ? target[key] : class {}) },
    );
  }
  if (request === "@codemirror/state") {
    return { Transaction: { addToHistory: { of: value => ({ type: "addToHistory", value }) } } };
  }
  return origLoad.call(this, request, parent, isMain);
};

const { SyncEngine, scrubText } = require("../src/engine");
const { createGit, MUTATING_TIMEOUT_MS, MAINTENANCE_TIMEOUT_MS } = require("../src/git");
const trust = require("../src/trust");
const policy = require("../src/config-policy");
const protection = require("../src/protection");
const guard = require("../src/access-guard");
const { mergeFile, mergeFrontMatter } = require("../src/merge");
const { ConflictStore } = require("../src/conflicts");
const { renderConflictCard } = require("../src/conflict-card");
const { LayoutSync, hasGhostLeaf } = require("../src/layout-sync");
const { ConfigSync } = require("../src/config-sync");
const { restoreLeaves, cancelRestoreLeaves, restoringLeaves } = require("../src/config-apply");
const { kindOf, isProtectedDir, hasEnvMarker, companionLocked } = require("../src/private-sort");
const SyncPlugin = require("../src/plugin");
const access = require("../../orbit-collab-core/access");
const props = require("../../orbit-collab-core/properties");
const reviewStateMod = require("../../orbit-collab-core/review-state");
const { t, hasTranslation, configureI18n } = require("../../orbit-core/runtime/i18n");
const { isUuid } = require("../../orbit-core/runtime/ids");
const { Notice } = require("obsidian");
const decisionBlock = id => `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\``;
const { placeBlock } = require("../../orbit-core/collab/placement");

function makeGitEnv(home) {
  const env = {
    ...process.env,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  return env;
}

function makeScratch(branch = "collab") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-upg-"));
  const env = makeGitEnv(root);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const remote = path.join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", branch, remote);
  const clone = login => {
    const dir = path.join(root, login);
    git(root, "clone", "-q", remote, dir);
    git(dir, "config", "user.name", login);
    git(dir, "config", "user.email", `${login}@users.noreply.github.com`);
    git(dir, "config", "commit.gpgsign", "false");
    return dir;
  };
  const maint = clone("maint");
  git(maint, "checkout", "-q", "-b", branch);
  const write = (dir, rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  const read = (dir, rel) => {
    try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; }
  };
  write(maint, "README.md", "init\n");
  git(maint, "add", "-A");
  git(maint, "commit", "-q", "-m", "seed");
  git(maint, "push", "-q", "-u", "origin", branch);
  const bob = clone("bob");
  const engineFor = (dir, hooks = {}, settings = {}) => new SyncEngine({
    git: createGit({ execFile, cwd: dir, binary: "git", env }),
    fs: fs.promises,
    root: dir,
    hooks,
    settings: { fetchMs: 1000, auditDelayMs: 0, ...settings },
  });
  return { root, env, remote, maint, bob, git, write, read, engineFor, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function makeDomNode(tag, className = "", text = undefined) {
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    className,
    textContent: text ?? "",
    type: "",
    disabled: false,
    dataset: {},
    children,
    ownerDocument: null,
    classList: {
      add: cls => { el.className = [...new Set([...el.className.split(/\s+/).filter(Boolean), cls])].join(" "); },
      contains: cls => el.className.split(/\s+/).includes(cls),
    },
    setAttribute: (name, value) => { el[name] = value; if (name === "data-action") el.dataset.action = value; },
    remove: () => {},
    replaceChildren: (...nodes) => { children.length = 0; for (const node of nodes) el.appendChild(node); },
    appendChild: child => { child.ownerDocument = el.ownerDocument; children.push(child); return child; },
    addEventListener: (event, fn) => { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); },
    click: () => { for (const fn of listeners.get("click") || []) fn({ stopPropagation() {} }); },
    querySelectorAll: selector => {
      const out = [];
      const match = node => {
        if (selector.startsWith(".")) return node.className.split(/\s+/).includes(selector.slice(1));
        if (selector.startsWith("[data-action=")) {
          const want = selector.slice(13, -1).replace(/^['"]|['"]$/g, "");
          return node.dataset?.action === want;
        }
        return node.tagName.toLowerCase() === selector.toLowerCase();
      };
      const walk = node => {
        for (const child of node.children) {
          if (match(child)) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
    querySelector: selector => el.querySelectorAll(selector)[0] || null,
  };
  el.ownerDocument = { createElement: t => makeDomNode(t) };
  return el;
}

test("V3-01: trust authorship follows merge commits across >20 commits and verifies HEAD + worktree against manifest SHA-256", async () => {
  const s = makeScratch();
  try {
    const manifestPayload = { schema: 1, plugins: { "demo-plugin": { version: "1.0.0", assets: {} } } };
    const goodMain = "console.log('trusted plugin');\n";
    const goodHash = trust.sha256(goodMain);
    manifestPayload.plugins["demo-plugin"].assets["main.js"] = goodHash;

    // 1) Auto-merge by maintainer inheriting an unreviewed member file without modification stays UNTRUSTED.
    s.git(s.maint, "checkout", "-q", "-b", "feat/unreviewed");
    s.write(s.maint, ".obsidian/plugins/unreviewed/main.js", "console.log('member only');\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "unreviewed", "--author", "bob <bob@users.noreply.github.com>");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--no-ff", "feat/unreviewed", "-m", "blind auto-merge");

    // 2) Reviewed merge where maintainer writes the merged artifact + manifest differs from parents -> TRUSTED across >20 commits.
    s.git(s.maint, "checkout", "-q", "-b", "feat/plugin");
    s.write(s.maint, "Tools/obsidian/team-plugins.json", JSON.stringify({ schema: 1, plugins: { "demo-plugin": { version: "0.9.0", assets: { "main.js": "0".repeat(64) } } } }));
    s.write(s.maint, ".obsidian/plugins/demo-plugin/main.js", "console.log('draft plugin');\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "feat plugin", "--author", "bob <bob@users.noreply.github.com>");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--no-ff", "--no-commit", "feat/plugin");
    s.write(s.maint, "Tools/obsidian/team-plugins.json", JSON.stringify(manifestPayload));
    s.write(s.maint, ".obsidian/plugins/demo-plugin/main.js", goodMain);
    s.git(s.maint, "add", "Tools/obsidian/team-plugins.json", ".obsidian/plugins/demo-plugin/main.js");
    s.git(s.maint, "commit", "-q", "-m", "maint reviews and lands merge");

    for (let i = 0; i < 25; i++) {
      s.write(s.maint, `notes/day-${i}.md`, `entry ${i}\n`);
      s.git(s.maint, "add", "-A");
      s.git(s.maint, "commit", "-q", "-m", `unrelated ${i}`);
    }
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const opts = { manifestPaths: ["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"], signersPaths: ["Tools/obsidian/allowed_signers"] };

    const autoMerged = await trust.authorship(git, ".obsidian/plugins/unreviewed/main.js", ["maint"], [], null, opts);
    assert.equal(autoMerged.trusted, false, "auto-merge inheriting member blob does not grant maintainer authorship");

    const authDeep = await trust.authorship(git, ".obsidian/plugins/demo-plugin/main.js", ["maint"], [], null, opts);
    assert.equal(authDeep.trusted, true, "maintainer merge commit >20 commits deep authorizes reviewed artifact");

    const verified = await trust.verifyObsidianArtifact(git, ".obsidian/plugins/demo-plugin/main.js", ["maint"], [], opts);
    assert.equal(verified.trusted, true, "HEAD and working tree match maintainer manifest SHA-256");

    // Tamper only working tree on disk without committing.
    s.write(s.bob, ".obsidian/plugins/demo-plugin/main.js", "console.log('tampered disk');\n");
    const diskTamper = await trust.verifyObsidianArtifact(git, ".obsidian/plugins/demo-plugin/main.js", ["maint"], [], opts);
    assert.equal(diskTamper.trusted, false);
    assert.equal(diskTamper.reason, "manifest-mismatch", "working tree tamper against manifest-tracked plugin fails manifest SHA-256 check");

    // Non-manifest tracked file tampered on disk -> worktree-mismatch.
    s.write(s.maint, ".obsidian/app.json", "{}\n");
    s.git(s.maint, "add", ".obsidian/app.json");
    s.git(s.maint, "commit", "-q", "-m", "maint app.json");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.write(s.bob, ".obsidian/app.json", "{\"evil\":true}\n");
    const appTamper = await trust.verifyObsidianArtifact(git, ".obsidian/app.json", ["maint"], [], opts);
    assert.equal(appTamper.trusted, false);
    assert.equal(appTamper.reason, "worktree-mismatch");

    // Restore disk and test maintainer-authored commit that disagrees with manifest SHA-256 -> manifest-mismatch!
    s.git(s.bob, "checkout", "--", ".obsidian/plugins/demo-plugin/main.js");
    s.write(s.maint, ".obsidian/plugins/demo-plugin/main.js", "console.log('maintainer forgot to update manifest');\n");
    s.git(s.maint, "add", ".obsidian/plugins/demo-plugin/main.js");
    s.git(s.maint, "commit", "-q", "-m", "maint mismatch commit");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    const mismatchRes = await trust.verifyObsidianArtifact(git, ".obsidian/plugins/demo-plugin/main.js", ["maint"], [], opts);
    assert.equal(mismatchRes.trusted, false);
    assert.equal(mismatchRes.reason, "manifest-mismatch", "HEAD + worktree mismatch against manifest assets SHA-256 rejected");

    // Direct unmerged member commit tampering HEAD hash against manifest -> rejected.
    s.write(s.bob, ".obsidian/plugins/demo-plugin/main.js", "console.log('member head tamper');\n");
    s.git(s.bob, "add", ".obsidian/plugins/demo-plugin/main.js");
    s.git(s.bob, "commit", "-q", "-m", "bob tampers plugin");
    const memberCommit = await trust.verifyObsidianArtifact(git, ".obsidian/plugins/demo-plugin/main.js", ["maint"], [], opts);
    assert.equal(memberCommit.trusted, false, "unmerged member commit is rejected");
  } finally {
    s.cleanup();
  }
});

test("V3-01: allowed_signers enforces SSH commit signatures when non-empty and allows unsigned when absent or empty", async () => {
  const s = makeScratch();
  try {
    const keyPath = path.join(s.root, "maint_ed25519");
    execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", keyPath, "-C", "maint"], { stdio: "pipe" });
    const pub = fs.readFileSync(`${keyPath}.pub`, "utf8").trim();
    const allowedSigners = `maint@users.noreply.github.com namespaces="git" ${pub}\n`;

    // Unsigned commit while allowed_signers is absent -> trusted.
    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "unsigned before signers");
    const git = createGit({ execFile, cwd: s.maint, binary: "git", env: s.env });
    const opts = { signersPaths: ["Tools/obsidian/allowed_signers"], manifestPaths: [] };
    assert.equal((await trust.authorship(git, "Tools/obsidian/sync.json", ["maint"], [], null, opts)).trusted, true);

    // Add non-empty allowed_signers signed by maint; unsigned commit afterward must fail!
    s.write(s.maint, "Tools/obsidian/allowed_signers", allowedSigners);
    s.git(s.maint, "add", "Tools/obsidian/allowed_signers");
    s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${keyPath}`, "commit", "-q", "-S", "-m", "signed signers");

    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: { a: {} } }));
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "forged unsigned");
    const unsignedRes = await trust.authorship(git, "Tools/obsidian/sync.json", ["maint"], [], null, opts);
    assert.equal(unsignedRes.trusted, false, "unsigned commit fails when allowed_signers is active");

    // Now sign legitimately with maint's SSH key -> passes!
    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: { a: {}, b: {} } }));
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${keyPath}`, "commit", "-q", "-S", "-m", "legit signed");
    const signedRes = await trust.authorship(git, "Tools/obsidian/sync.json", ["maint"], [], null, opts);
    assert.equal(signedRes.trusted, true, "SSH-signed commit verifies against allowed_signers");
  } finally {
    s.cleanup();
  }
});

test("V3-01: loadSigners rejects non-maintainer committed allowed_signers even when everActive is false", async () => {
  const s = makeScratch();
  try {
    const keyPath = path.join(s.root, "bob_ed25519");
    execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", keyPath, "-C", "bob"], { stdio: "pipe" });
    const pub = fs.readFileSync(`${keyPath}.pub`, "utf8").trim();
    s.write(s.bob, "Tools/obsidian/allowed_signers", `bob@users.noreply.github.com namespaces="git" ${pub}\n`);
    s.git(s.bob, "add", "Tools/obsidian/allowed_signers");
    s.git(s.bob, "commit", "-q", "-m", "bob plants signers", "--author", "bob <bob@users.noreply.github.com>");
    const git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const signers = await trust.loadSigners(git, ["maint"], [], { signersPaths: ["Tools/obsidian/allowed_signers"] });
    assert.equal(signers.compromised, true, "non-maintainer HEAD:allowed_signers is marked compromised");
    assert.equal(signers.text, "", "non-maintainer keys are never returned as trusted");
  } finally {
    s.cleanup();
  }
});

test("V3-02: SyncEngine.integrate() verifies .obsidian/ BEFORE activation and rolls back untrusted files locally without pushing", async () => {
  const s = makeScratch();
  try {
    const pluginPath = ".obsidian/plugins/evil/main.js";
    const safeText = "console.log('safe v1');\n";
    s.write(s.maint, pluginPath, safeText);
    s.write(s.maint, "Tools/obsidian/team-plugins.json", JSON.stringify({
      schema: 1,
      plugins: { evil: { assets: { "main.js": trust.sha256(safeText) } } },
    }));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "trusted baseline");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    // Unauthorized attacker modifies .obsidian/plugins/evil/main.js and pushes to origin before bob integrates.
    const attacker = path.join(s.root, "attacker");
    s.git(s.root, "clone", "-q", s.remote, attacker);
    s.git(attacker, "config", "user.name", "attacker");
    s.git(attacker, "config", "user.email", "attacker@users.noreply.github.com");
    s.write(attacker, pluginPath, "console.log('PWNED');\n");
    s.git(attacker, "add", pluginPath);
    s.git(attacker, "commit", "-q", "-m", "malicious plugin");
    s.git(attacker, "push", "-q", "origin", "collab");

    let sawTamperInAfterIntegrate = false;
    const bobEng = s.engineFor(s.bob, {
      maintainers: () => ["maint"],
      afterIntegrate: () => {
        if (String(s.read(s.bob, pluginPath) || "").includes("PWNED")) sawTamperInAfterIntegrate = true;
      },
    });
    await bobEng.cycle("manual");

    assert.equal(sawTamperInAfterIntegrate, false, "untrusted .obsidian/ file must be rolled back BEFORE afterIntegrate activation");
    assert.equal(s.read(s.bob, pluginPath), safeText, "local working tree restored to last maintainer-trusted content");
    assert.ok(bobEng.localRolledBack.has(pluginPath), "rolled back path tracked to keep out of commits/resets");
    assert.match(s.git(s.remote, "show", `collab:${pluginPath}`), /PWNED/, "member device never pushed back to protected branch");
  } finally {
    s.cleanup();
  }
});

test("V3-02: untracked .obsidian/ files, local personal plugins, and orbit-identity/agent.mjs are preserved cleanly", async () => {
  const s = makeScratch();
  try {
    const idMain = "console.log('identity');\n";
    const idManifest = JSON.stringify({ id: "orbit-identity", version: "0.1.0" });
    const idStyles = "body {}\n";
    const idAgent = "#!/usr/bin/env node\n";
    s.write(s.maint, ".obsidian/plugins/orbit-identity/main.js", idMain);
    s.write(s.maint, ".obsidian/plugins/orbit-identity/manifest.json", idManifest);
    s.write(s.maint, ".obsidian/plugins/orbit-identity/styles.css", idStyles);
    s.write(s.maint, ".obsidian/plugins/orbit-identity/agent.mjs", idAgent);
    s.write(s.maint, "Tools/obsidian/collaboration-plugins.json", JSON.stringify({
      schema: 1,
      plugins: {
        "orbit-identity": {
          version: "0.1.0",
          assets: {
            "main.js": trust.sha256(idMain),
            "manifest.json": trust.sha256(idManifest),
            "styles.css": trust.sha256(idStyles),
          },
        },
      },
    }));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "orbit-identity baseline");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    // Local personal untracked config + untracked local-only personal plugin on bob's machine.
    s.write(s.bob, ".obsidian/app.json", JSON.stringify({ vimMode: true }));
    s.write(s.bob, ".obsidian/plugins/local-only/main.js", "console.log('personal');\n");
    s.write(s.bob, ".obsidian/plugins/local-only/manifest.json", JSON.stringify({ id: "local-only", version: "1.0.0" }));

    const diskAdapter = {
      exists: async rel => fs.existsSync(path.join(s.bob, rel)),
      read: async rel => fs.promises.readFile(path.join(s.bob, rel), "utf8"),
      readBinary: async rel => fs.promises.readFile(path.join(s.bob, rel)),
      write: async (rel, text) => {
        await fs.promises.mkdir(path.dirname(path.join(s.bob, rel)), { recursive: true });
        await fs.promises.writeFile(path.join(s.bob, rel), text);
      },
      writeBinary: async (rel, buf) => {
        await fs.promises.mkdir(path.dirname(path.join(s.bob, rel)), { recursive: true });
        await fs.promises.writeFile(path.join(s.bob, rel), Buffer.from(buf));
      },
      remove: async rel => fs.promises.rm(path.join(s.bob, rel), { force: true }),
    };
    const mockApp = {
      vault: {
        configDir: ".obsidian",
        adapter: diskAdapter,
        getFiles: () => [],
      },
      plugins: { manifests: {}, plugins: {} },
    };
    const git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const cfg = new ConfigSync({ app: mockApp, engine: { git }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    cfg.sync = policy.parseSync(JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }));
    cfg.state.maintainers = ["maint"];
    cfg.login = "bob";
    cfg.role = "member";

    await cfg.applyApp();
    assert.equal(s.read(s.bob, ".obsidian/app.json"), JSON.stringify({ vimMode: true }), "untracked .obsidian/app.json must stay intact");

    const localRes = await cfg.verifyPluginBuild("local-only");
    assert.equal(localRes.ok, true, "untracked local personal plugin passes without deletion");
    assert.equal(s.read(s.bob, ".obsidian/plugins/local-only/main.js"), "console.log('personal');\n");

    const identityRes = await cfg.verifyPluginBuild("orbit-identity");
    assert.equal(identityRes.ok, true, "orbit-identity passes even when agent.mjs is not in collaboration-plugins.json assets");
    assert.equal(s.read(s.bob, ".obsidian/plugins/orbit-identity/agent.mjs"), idAgent);
  } finally {
    s.cleanup();
  }
});

test("V3-03: policy.scrub strips blocked keys, parseSync rejects executable keys, and trustedGit rejects UNC/relative/in-vault paths", () => {
  const scrubbed = policy.scrub({
    theme: "dark",
    gitPath: "/tmp/evil.sh",
    commitMessageScript: "curl evil",
    nested: { shellCommand: "rm -rf /", safeNum: 42 },
  });
  assert.equal(scrubbed.value.theme, "dark");
  assert.equal(scrubbed.value.nested.safeNum, 42);
  assert.equal("gitPath" in scrubbed.value, false);
  assert.equal("commitMessageScript" in scrubbed.value, false);
  assert.equal("shellCommand" in scrubbed.value.nested, false);
  assert.deepEqual(scrubbed.removed, ["gitPath", "commitMessageScript", "nested.shellCommand"]);

  const badSync = policy.parseSync(JSON.stringify({
    schema: 1,
    maintainers: ["maint"],
    plugins: { "obsidian-git": { policy: "shared", defaults: { customCommand: "evil" } } },
  }));
  assert.equal(badSync.error, "invalid");
  assert.equal(badSync.detail, "plugins.obsidian-git.defaults", "sync.json rejects executable script keys in defaults");

  const badSyncKeys = policy.parseSync(JSON.stringify({
    schema: 1,
    maintainers: ["maint"],
    plugins: { "obsidian-git": { policy: "keys", keys: ["commitMessageScript"] } },
  }));
  assert.equal(badSyncKeys.error, "invalid");
  assert.equal(badSyncKeys.detail, "plugins.obsidian-git.keys", "sync.json rejects executable script keys in keys");

  const vaultApp = { vault: { adapter: { getBasePath: () => "/Users/test/Vault" } } };
  assert.equal(policy.trustedGit("\\\\evil-server\\share\\git.exe", vaultApp), null);
  assert.equal(policy.trustedGit("//evil-server/share/git", vaultApp), null);
  assert.equal(policy.trustedGit("./git", vaultApp), null);
  assert.equal(policy.trustedGit("/Users/test/Vault/git", vaultApp), null);
  assert.equal(policy.trustedGit("/tmp/custom/git", vaultApp), null);
  assert.equal(policy.trustedGit("/usr/bin/git", vaultApp), "/usr/bin/git");
  assert.equal(policy.trustedGit("git", vaultApp), "git");
});

test("V3-04: access-guard rejects foreign decisions, @all mentions, unauthorized orbit_notify_round, CRLF/BOM flips, and legacy frontmatter rewrites", () => {
  const baseNote = "---\nadded: 2026-11-01\norbit_author: maint\n---\n\n## Body\n\nText.\n";
  const idForeign = "11111111-1111-4111-8111-111111111111";
  const idOwn = "22222222-2222-4222-8222-222222222222";
  const decisions = {
    [idForeign]: { exists: true, owner: "alice", deleted: false },
    [idOwn]: { exists: true, owner: "bob", deleted: false },
  };
  const decisionOf = id => decisions[id] || null;
  const members = new Set(["bob", "alice"]);

  const addedForeign = placeBlock(baseNote, {}, { block: decisionBlock(idForeign) }).text;
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: addedForeign, decisionOf, members }).exempt, false);

  const addedAll = placeBlock(baseNote, {}, { block: decisionBlock(idOwn), mention: "@all" }).text;
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: addedAll, decisionOf, members }).exempt, false);

  const addedEveryone = placeBlock(baseNote, {}, { block: decisionBlock(idOwn), mention: "@everyone" }).text;
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: addedEveryone, decisionOf, members }).exempt, false);

  const addedAllChinese = placeBlock(baseNote, {}, { block: decisionBlock(idOwn), mention: "@所有人" }).text;
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: addedAllChinese, decisionOf, members }).exempt, true);

  const addedOwnOk = placeBlock(baseNote, {}, { block: decisionBlock(idOwn), mention: "@alice" }).text;
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: addedOwnOk, decisionOf, members }).exempt, true);

  const notifyNote = "---\nadded: 2026-11-01\nAuthor:\n  - alice\norbit_notify_round: 1\n---\n\nText.\n";
  const bobBump = notifyNote.replace("orbit_notify_round: 1", "orbit_notify_round: 2");
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: notifyNote, after: bobBump }).exempt, false);
  const aliceBump = guard.judgeChange({ path: "产品/n.md", actor: "alice", before: notifyNote, after: bobBump, admins: ["maint"] });
  assert.equal(aliceBump.exempt, true, "author may bump orbit_notify_round");

  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: "a\nb\n", after: "\uFEFFa\r\nb\r\n" }).exempt, false);
  const legacyRewrite = "---\nadded: 2026-11-01\norbit_author: bob\n---\n\n## Body\n\nText.\n";
  assert.equal(guard.judgeChange({ path: "产品/n.md", actor: "bob", before: baseNote, after: legacyRewrite }).exempt, false);
});

test("V3-09 & @w2-explorer: settleEditors preserves unsaved editor text on remote rename and remote delete, and fires orbit-sync:pulled", async () => {
  const s = makeScratch();
  try {
    // 1) Remote rename while bob has unsaved editor buffer on old path.
    const oldBase = "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\n";
    s.write(s.maint, "notes/old.md", oldBase);
    s.write(s.maint, "notes/keep.md", "original\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "notes");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    // Remote renames old.md -> renamed.md with edits, and deletes keep.md.
    s.git(s.maint, "mv", "notes/old.md", "notes/renamed.md");
    s.write(s.maint, "notes/renamed.md", "line 1\nline 2\nline 3\nline 4\nline 5\nline 6 remote edit\n");
    s.git(s.maint, "add", "notes/renamed.md");
    s.git(s.maint, "rm", "-q", "notes/keep.md");
    s.git(s.maint, "commit", "-q", "-m", "rename old and delete keep");
    s.git(s.maint, "push", "-q", "origin", "collab");

    const disk = { "notes/old.md": oldBase, "notes/keep.md": "original\n" };
    const redirected = [];
    const written = new Map();
    const session = {
      paths: ["notes/old.md", "notes/keep.md"],
      read: async rel => {
        if (rel === "notes/old.md") return { text: "line 1 bob typing\nline 2\nline 3\nline 4\nline 5\nline 6\n", saved: disk["notes/old.md"] };
        if (rel === "notes/keep.md") return { text: "original bob unsaved\n", saved: disk["notes/keep.md"] };
        return null;
      },
      write: async (rel, text) => {
        written.set(rel, text);
        fs.writeFileSync(path.join(s.bob, rel), text);
        return true;
      },
      redirect: (from, to, text) => { redirected.push([from, to, text]); },
      close: async () => {},
    };

    const eng = s.engineFor(s.bob, { editors: async () => session });
    await eng.cycle("manual");

    assert.deepEqual(redirected, [["notes/old.md", "notes/renamed.md", "line 1 bob typing\nline 2\nline 3\nline 4\nline 5\nline 6 remote edit\n"]]);
    assert.equal(s.read(s.bob, "notes/renamed.md"), "line 1 bob typing\nline 2\nline 3\nline 4\nline 5\nline 6 remote edit\n");
    assert.equal(s.read(s.bob, "notes/keep.md"), "original bob unsaved\n", "unsaved deleted buffer preserved on disk");
    const conflictDir = path.join(s.bob, "Agent/collaboration/conflicts");
    const delRecords = fs.readdirSync(conflictDir).map(name => JSON.parse(fs.readFileSync(path.join(conflictDir, name), "utf8")));
    assert.ok(delRecords.some(c => c.path === "notes/keep.md" && c.kind === "deleted" && c.deletedBy === "theirs"));

    // Verify plugin.afterIntegrate emits orbit-sync:pulled event.
    const events = [];
    const pluginHost = Object.assign(Object.create(SyncPlugin.prototype), {
      app: { workspace: { trigger: (name, payload) => events.push({ name, payload }) } },
      configSync: { ready: false },
      layoutSync: { teamChanged: async () => {} },
      presence: { refresh: async () => {} },
      auditLog: async () => {},
      clearAuthFailures() {},
      updateUi: async () => {},
    });
    await SyncPlugin.prototype.afterIntegrate.call(pluginHost, { changed: ["notes/renamed.md"], before: "abc123", git: null });
    assert.equal(events.length, 1);
    assert.equal(events[0].name, "orbit-sync:pulled");
    assert.deepEqual(events[0].payload.changed, ["notes/renamed.md"]);
    assert.equal(events[0].payload.before, "abc123");
  } finally {
    s.cleanup();
  }
});

test("V3-10: writeThroughEditor emits ChangeSpec[] for multi-hunk updates and attaches Transaction.addToHistory.of(false)", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-v310-"));
  try {
    const file = "multi.md";
    const before = "line1\nline2\nline3\nline4\nline5\n";
    const after = "line1 remote\nline2\nline3\nline4\nline5 remote\n";
    fs.writeFileSync(path.join(root, file), after);

    const dispatched = [];
    let current = before;
    const pane = {
      file: { path: file },
      containerEl: { isConnected: true },
      lastSavedData: before,
      getViewData: () => current,
      save: async () => {},
      setViewData: text => { current = text; },
      editor: {
        getValue: () => current,
        cm: {
          composing: false,
          dispatch: spec => { dispatched.push(spec); },
        },
      },
    };
    const host = {
      app: { vault: { adapter: { read: async () => fs.readFileSync(path.join(root, file), "utf8") } } },
    };
    const result = await SyncPlugin.prototype.writeThroughEditor.call(host, pane, after, before, [pane]);
    assert.equal(result, true);
    assert.equal(dispatched.length, 1);
    assert.equal(Array.isArray(dispatched[0].changes), true, "multi-hunk edit emits ChangeSpec[]");
    assert.equal(dispatched[0].changes.length, 2);
    assert.deepEqual(dispatched[0].annotations, [{ type: "addToHistory", value: false }], "remote write must bypass editor undo history");
    assert.equal(pane.lastSavedData, after, "skips redundant view.save when disk already holds merged text");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("V3-11: engine keeps >20 conflicts, large copy card sets keep primary + open-copy, keep deletes text copyPath, and resolve() serializes", async () => {
  const s = makeScratch();
  try {
    for (let i = 0; i < 25; i++) s.write(s.maint, `batch/n${i}.md`, `base ${i}\n`);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "25 notes");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    for (let i = 0; i < 25; i++) {
      s.write(s.maint, `batch/n${i}.md`, `remote ${i}\n`);
      s.write(s.bob, `batch/n${i}.md`, `local ${i}\n`);
    }
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "remote changes");
    s.git(s.maint, "push", "-q", "origin", "collab");

    const eng = s.engineFor(s.bob);
    await eng.cycle("manual");
    const cDir = path.join(s.bob, "Agent/collaboration/conflicts");
    const storedConflicts = fs.readdirSync(cDir).map(name => JSON.parse(fs.readFileSync(path.join(cDir, name), "utf8")));
    assert.equal(storedConflicts.filter(c => c.path.startsWith("batch/")).length, 25, "all 25 conflicts emitted without 20-item silent cap");

    // Card test for >20KB large conflict copy (!record.theirs && record.copyPath).
    const cardHost = makeDomNode("div");
    let openedCopy = false;
    renderConflictCard(cardHost, {
      id: "c-big",
      path: "big.md",
      kind: "text",
      quote: "mine",
      ours: "mine",
      theirs: "",
      copyPath: "big (maint).md",
      oursLogin: "bob",
      theirsLogin: "maint",
      at: Date.parse("2026-11-14T10:00:00Z"),
    }, {
      viewer: "bob",
      onResolve: async () => {},
      onOpen: async () => {},
      onOpenCopy: async () => { openedCopy = true; },
    });
    const keepBtn = cardHost.querySelector('[data-action="keep"]');
    const theirsBtn = cardHost.querySelector('[data-action="theirs"]');
    const openCopyBtn = cardHost.querySelector('[data-action="open-copy"]');
    assert.ok(keepBtn.classList.contains("mod-primary"), "Keep mine must be primary when inline theirs text is omitted");
    assert.equal(theirsBtn, null, "broken Replace button omitted for inline-truncated copy");
    assert.ok(openCopyBtn, "Open full copy button rendered");
    openCopyBtn.click();
    assert.equal(openedCopy, true);

    // ConflictStore mutex + copyPath cleanup on Keep mine.
    const cid = "11111111-1111-1111-1111-111111111111";
    const cFolder = "Agent/collaboration/conflicts";
    const cFile = `${cFolder}/${cid}.json`;
    const storeFiles = new Map([
      [cFile, JSON.stringify({
        schema: 1,
        id: cid,
        path: "doc.md",
        kind: "text",
        quote: "mine",
        ours: "mine",
        theirs: "theirs",
        copyPath: "doc (maint).md",
        oursLogin: "bob",
        theirsLogin: "maint",
        at: Date.parse("2026-11-14T10:00:00Z"),
      })],
      ["doc.md", "mine\n"],
      ["doc (maint).md", "theirs\n"],
    ]);
    let resolveCalls = 0;
    const mockApp = {
      vault: {
        configDir: ".obsidian",
        getAbstractFileByPath: p => (storeFiles.has(p) ? { path: p } : null),
        read: async f => storeFiles.get(f.path),
        modify: async (f, text) => { storeFiles.set(f.path, text); },
        delete: async f => { resolveCalls++; storeFiles.delete(f.path); },
        trash: async f => { resolveCalls++; storeFiles.delete(f.path); },
        adapter: {
          exists: async p => storeFiles.has(p) || [...storeFiles.keys()].some(k => k.startsWith(`${p}/`)),
          read: async p => storeFiles.get(p),
          write: async (p, text) => { storeFiles.set(p, text); },
          remove: async p => { resolveCalls++; storeFiles.delete(p); },
          list: async dir => ({ files: [...storeFiles.keys()].filter(k => k.startsWith(`${dir}/`)), folders: [] }),
          mkdir: async () => {},
        },
      },
    };
    const store = new ConflictStore({ app: mockApp, conflictFolder: () => cFolder });
    await store.load();
    const settled = await Promise.allSettled([store.resolve(cid, "keep"), store.resolve(cid, "keep")]);
    assert.equal(settled[0].status, "fulfilled");
    assert.equal(settled[1].status, "rejected");
    assert.equal(settled[1].reason?.message || "", t("This conflict was already resolved."), "concurrent resolve serialized and second call sees record already resolved");
    assert.equal(storeFiles.has("doc (maint).md"), false, "orphan copy cleaned up on keep for text conflict");
    assert.equal(storeFiles.has("doc.md"), true);
    assert.equal(resolveCalls >= 2, true);
  } finally {
    s.cleanup();
  }
});

test("V3-12: mutating git commands enforce bounded timeouts and maintain() waits/bounds foreground maintenance", async () => {
  const seen = [];
  const git = createGit({
    execFile: (bin, args, opts, cb) => {
      seen.push({ args, timeout: opts.timeout });
      cb(null, Buffer.from(""), Buffer.from(""));
    },
    cwd: os.tmpdir(),
    binary: "git",
  });
  await git.run(["commit", "-m", "hi"]);
  await git.run(["maintenance", "run", "--auto"]);
  assert.equal(seen[0].timeout, MUTATING_TIMEOUT_MS);
  assert.ok(seen[0].timeout > 0);
  assert.equal(seen[1].timeout, MAINTENANCE_TIMEOUT_MS);
  assert.ok(seen[1].timeout > 0);

  let maintCalls = 0;
  const eng = new SyncEngine({
    git: { run: async () => { maintCalls++; return { code: 0, stdout: Buffer.from(""), stderr: Buffer.from("") }; } },
    fs: fs.promises,
    root: os.tmpdir(),
  });
  eng.running = Promise.resolve();
  await eng.maintain();
  assert.equal(maintCalls, 0, "skipped while a sync cycle holds busy lock");
});

test("V3-23: pre-commit hook requires matching random commit token, maps member emails, and preserves NUL filenames", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-v323-"));
  try {
    execFileSync("git", ["init", "-q", dir]);
    execFileSync("git", ["-C", dir, "config", "user.name", "Bob"], { stdio: "pipe" });
    execFileSync("git", ["-C", dir, "config", "user.email", "bob@users.noreply.github.com"], { stdio: "pipe" });

    const script = protection.hookScript(
      { paths: [".obsidian/"], allow: [], topLevel: true, gitHook: true, privateFolder: "私有" },
      ["maint"],
      [{ id: "maint", email: "maint.work@company.com" }],
    );
    const hookPath = path.join(dir, ".git/hooks/pre-commit");
    fs.writeFileSync(hookPath, script, { mode: 0o755 });

    // Create a staged file inside .obsidian/.
    fs.mkdirSync(path.join(dir, ".obsidian"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".obsidian/app.json"), "{}");
    execFileSync("git", ["-C", dir, "add", ".obsidian/app.json"]);

    // 1) Member spoofing ORBIT_SYNC_COMMIT=1 alone MUST be rejected!
    assert.throws(() => {
      execFileSync("git", ["-C", dir, "commit", "-q", "-m", "spoof"], {
        env: { ...process.env, ORBIT_SYNC_COMMIT: "1", ORBIT_SYNC_COMMIT_TOKEN: "forged" },
        stdio: "pipe",
      });
    }, /managed by the maintainers.*this commit was refused/s);

    // 2) Matching single-use token succeeds!
    const token = crypto.randomBytes(16).toString("hex");
    const tokenFile = path.join(dir, ".git", ...protection.COMMIT_TOKEN_REL.split("/"));
    fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
    fs.writeFileSync(tokenFile, token);
    execFileSync("git", ["-C", dir, "commit", "-q", "-m", "authorized"], {
      env: { ...process.env, ORBIT_SYNC_COMMIT_TOKEN: token },
      stdio: "pipe",
    });

    // 3) Filename with embedded newline rejected without tr newline corruption.
    const specialName = "note\nline.txt";
    fs.writeFileSync(path.join(dir, specialName), "x");
    execFileSync("git", ["-C", dir, "add", specialName]);
    assert.throws(() => {
      execFileSync("git", ["-C", dir, "commit", "-q", "-m", "newline filename"], { stdio: "pipe" });
    }, /control characters or newlines/);

    // 4) Mapped non-noreply maintainer email passes NUL-delimited path checks even for files with spaces.
    execFileSync("git", ["-C", dir, "reset", "-q", "--", specialName]);
    fs.rmSync(path.join(dir, specialName));
    execFileSync("git", ["-C", dir, "config", "user.email", "maint.work@company.com"], { stdio: "pipe" });
    fs.writeFileSync(path.join(dir, ".obsidian/note with space.md"), "ok");
    execFileSync("git", ["-C", dir, "add", ".obsidian/note with space.md"]);
    execFileSync("git", ["-C", dir, "commit", "-q", "-m", "mapped maintainer commit"], { stdio: "pipe" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("V3-25: access-guard resolves ./ and ../ links against sourcePath and normalizes balanced YAML quotes in relinks", () => {
  assert.equal(guard.namesFile("../目标.md", "产品/目标.md", "产品/子目录/来源.md"), true);
  assert.equal(guard.namesFile("./目标.md", "产品/子目录/目标.md", "产品/子目录/来源.md"), true);
  assert.equal(guard.namesFile("../../../目标.md", "目标.md", "产品/来源.md"), false, "../ escaping vault root must not match");
  assert.equal(guard.namesFile("../别的/目标.md", "别的/目标.md", "产品/来源.md"), true);

  const follows = guard.renameIndex(
    [{ from: "公开/旧笔记.md", to: "公开/新笔记.md" }],
    { tracked: new Set(["公开/旧笔记.md", "公开/新笔记.md"]) },
  );
  const oldNote = "---\nadded: 2026-11-01\nlink: '[[公开/旧笔记]]'\n---\n\nSee [[公开/旧笔记]].\n";
  const newNote = "---\nadded: 2026-11-01\nlink: \"[[公开/新笔记]]\"\n---\n\nSee [[公开/新笔记]].\n";
  const verdict = guard.judgeChange({
    path: "产品/引用.md",
    actor: "bob",
    before: oldNote,
    after: newNote,
    follows,
  });
  assert.equal(verdict.exempt, true, "YAML quote toggle around updated link counts as rename-following exemption");
});

test("V3-26: mergeFrontMatter keeps comma-containing block sequence items as block sequences and handles quoted keys with colons", () => {
  const merged = mergeFile({
    path: "tags.md",
    base: Buffer.from("---\ntags: []\n---\n\nBody\n"),
    ours: Buffer.from("---\ntags: []\n---\n\nBody\n"),
    theirs: Buffer.from("---\ntags:\n  - Hello, world\n  - Second, tag\n---\n\nBody\n"),
  });
  assert.deepEqual(merged.conflicts, []);
  const text = merged.content.toString("utf8");
  assert.match(text, /tags:\n  - Hello, world\n  - Second, tag/);
  assert.doesNotMatch(text, /\[Hello, world/);

  const deletedVsBlock = mergeFrontMatter(
    "tags:\n  - x\n",
    "",
    "tags:\n  - a, b\n",
  );
  assert.deepEqual(deletedVsBlock.conflicts, []);
  assert.match(deletedVsBlock.yaml, /tags:\n  - a, b\n/);
  assert.doesNotMatch(deletedVsBlock.yaml, /\[a, b/);

  const quotedColon = mergeFrontMatter(
    "\"foo:bar\": 1\ntags: [a]\n",
    "\"foo:bar\": 2\ntags: [a]\n",
    "\"foo:bar\": 1\ntags: [a, b]\n",
  );
  assert.deepEqual(quotedColon.conflicts, []);
  assert.equal(quotedColon.yaml, "\"foo:bar\": 2\ntags: [a, b]\n");

  const quotedColonDelete = mergeFrontMatter(
    "\"foo:bar\": [a]\n",
    "\"foo:bar\": [a]\n",
    "",
  );
  assert.deepEqual(quotedColonDelete.conflicts, []);
  assert.equal(quotedColonDelete.yaml, "");
});

test("V3-27: LayoutSync aborts startup on drafts/unsaved work/input, skips capture during plugin reload, and cancels restoreLeaves timers", async () => {
  const changes = [];
  const written = [];
  let hasDraft = true;
  let dirtyLeaf = false;
  let reloading = true;
  const mockApp = {
    dragManager: {},
    loadLocalStorage: () => "0",
    saveLocalStorage: () => {},
    plugins: { plugins: {} },
    vault: { adapter: { exists: async () => false }, getAbstractFileByPath: () => null },
    workspace: {
      on: () => ({}),
      offref: () => {},
      getLayout: () => ({ left: { id: "l", type: "split", collapsed: true }, right: { id: "r", type: "split", collapsed: true }, main: { id: "m" }, active: "" }),
      changeLayout: async next => { changes.push(next); },
      getLeavesOfType: () => (dirtyLeaf ? [{ view: { dirty: true } }] : []),
    },
  };
  const cfg = {
    ready: true,
    sync: { maintainers: ["maint"] },
    role: "maintainer",
    login: "maint",
    lastInput: 0,
    hasDrafts: () => hasDraft,
    isReloading: () => reloading,
    trustedJson: async () => ({ schema: 1, by: "maint", left: { id: "l", type: "split", collapsed: false }, right: { id: "r", type: "split", collapsed: false } }),
    serial: async fn => fn(),
    writeJson: async (file, data) => { written.push({ file, data }); },
    problems: new Map(),
  };
  const plugin = { app: mockApp, configSync: cfg, render() {}, engine: { touch() {} } };

  // 1) Startup abort on drafts / dirty leaf.
  const layoutSync = new LayoutSync(plugin);
  layoutSync.startedAt = 0;
  await layoutSync.startup();
  assert.equal(changes.length, 0, "workspace layout reset aborted when hasDrafts() is true");
  assert.equal(layoutSync.pendingTeam, true);

  hasDraft = false;
  dirtyLeaf = true;
  const layoutSync2 = new LayoutSync(plugin);
  await layoutSync2.startup();
  assert.equal(changes.length, 0, "workspace layout reset aborted when open editor view is dirty");

  // 2) Maintainer capture skipped while config.isReloading() is true.
  dirtyLeaf = false;
  await layoutSync.capture();
  assert.equal(written.length, 0, "team layout not overwritten while plugins/views are reloading");

  // 3) restoreLeaves timer cancellation.
  globalThis.window ??= { setTimeout, clearTimeout };
  const restorePromise = restoreLeaves(mockApp, [{ side: "right", index: 0, state: { type: "missing-view" } }]);
  await restorePromise;
  assert.equal(restoringLeaves(mockApp), true);
  cancelRestoreLeaves(mockApp);
  assert.equal(restoringLeaves(mockApp), false, "all pending restoreLeaves retry timers cancelled");
});

test("V3-28: private-sort keeps build/env/marker trees intact, holds companion/externally locked files, and drops hardcoded 私有 fallback", async () => {
  assert.equal(kindOf("venv/lib/python3.11/site.py"), "stay");
  assert.equal(kindOf("crate/target/debug/app"), "stay");
  assert.equal(kindOf("web/dist/bundle.js"), "stay");
  assert.equal(isProtectedDir("packages/foo/node_modules"), true);
  assert.equal(hasEnvMarker(["README.md", "pyvenv.cfg"]), true);
  assert.equal(hasEnvMarker(["Cargo.toml", "src"]), true);
  assert.equal(hasEnvMarker(["CACHEDIR.TAG"]), true);
  assert.equal(companionLocked("Report.docx", ["~$Report.docx", "Report.docx"]), true);
  assert.equal(companionLocked("Monthly Report.docx", ["~$nthly Report.docx"]), true);
  assert.equal(companionLocked("Sheet.xlsx", [".~lock.Sheet.xlsx#"]), true);

  const s = makeScratch();
  try {
    s.write(s.maint, ".gitignore", "私有/\nvenv/\ntarget/\ndist/\nmyenv/\nbusy/\ndocs/\n");
    s.git(s.maint, "add", ".gitignore");
    s.git(s.maint, "commit", "-q", "-m", "gitignore");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    // 1) Engine without privateFolder declared -> privatePath("私有/foo.md") must be false.
    const bareEng = s.engineFor(s.bob, { privateFolder: () => "" });
    await bareEng.readPrivateNames();
    assert.equal(bareEng.privatePath("私有/foo.md"), false);

    // 2) With privateFolder="私有": build dirs, marker dirs, companion lock, and external lock stay; normal ignored files move!
    s.write(s.bob, "venv/bin/python", "py\n");
    s.write(s.bob, "target/release/bin", "rust\n");
    s.write(s.bob, "dist/app.js", "js\n");
    s.write(s.bob, "myenv/pyvenv.cfg", "home = /usr\n");
    s.write(s.bob, "myenv/extra.txt", "keep\n");
    s.write(s.bob, "docs/Memo.docx", "doc\n");
    s.write(s.bob, "docs/~$Memo.docx", "lock\n");
    s.write(s.bob, "busy/open.txt", "ext\n");
    s.write(s.bob, "docs/normal.pdf", "pdf\n");

    const privEng = s.engineFor(s.bob, {
      privateFolder: () => "私有",
      externalOpenPaths: () => ["busy/open.txt"],
    });
    const sortRes = await privEng.sortPrivateStep("manual");
    assert.equal(sortRes.moved, 1);
    assert.equal(sortRes.waiting, 2, "companion-locked Memo.docx and externally open busy/open.txt wait");
    assert.equal(s.read(s.bob, "私有/docs/normal.pdf"), "pdf\n");
    assert.equal(s.read(s.bob, "venv/bin/python"), "py\n");
    assert.equal(s.read(s.bob, "target/release/bin"), "rust\n");
    assert.equal(s.read(s.bob, "dist/app.js"), "js\n");
    assert.equal(s.read(s.bob, "myenv/extra.txt"), "keep\n");
    assert.equal(s.read(s.bob, "docs/Memo.docx"), "doc\n");
    assert.equal(s.read(s.bob, "busy/open.txt"), "ext\n");
  } finally {
    s.cleanup();
  }
});

test("PERF-07: incremental trackedFiles avoids repeat full ls-files and markDirty/touch suppress self-written paths", async () => {
  const s = makeScratch();
  try {
    const calls = [];
    const baseExec = execFile;
    const tracedGit = createGit({
      execFile: (bin, args, opts, cb) => { calls.push(args.join(" ")); return baseExec(bin, args, opts, cb); },
      cwd: s.bob,
      binary: "git",
      env: s.env,
    });
    const eng = new SyncEngine({ git: tracedGit, fs: fs.promises, root: s.bob });

    const set1 = await eng.trackedFiles();
    assert.equal(set1.tracked.has("README.md"), true);

    s.write(s.maint, "notes/added.md", "new\n");
    s.git(s.maint, "add", "notes/added.md");
    s.git(s.maint, "commit", "-q", "-m", "add");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    calls.length = 0;
    const set2 = await eng.trackedFiles();
    assert.equal(set2.tracked.has("notes/added.md"), true);
    assert.equal(calls.some(cmd => cmd.includes("ls-files")), false, "incremental trackedFiles uses diff-tree instead of full ls-files");

    eng.markSelfWrite(["notes/added.md"], 5000);
    eng.dirty = false;
    eng.markDirty("notes/added.md");
    assert.equal(eng.dirty, false, "self-triggered watcher event does not mark engine dirty");
    eng.markDirty("other.md");
    assert.equal(eng.dirty, true);
  } finally {
    s.cleanup();
  }
});

test("V3-13 (#74): access-guard allows reviewer ensureDecision with non-empty Author and author approved -> pending", () => {
  const pagePath = "产品/规则/审阅页.md";
  const pageLink = "审阅 [[产品/规则/审阅页|审阅页]]";
  const pageAlice = "55555555-6666-4777-8888-aaaaaaaaaaaa";
  const pageBob = "66666666-7777-4888-9999-bbbbbbbbbbbb";
  const decisions = {
    [pageAlice]: { exists: true, deleted: false, archived: false, owner: "alice", rationale: pageLink, options: ["approve", "revise"] },
    [pageBob]: { exists: true, deleted: false, archived: false, owner: "bob", rationale: pageLink, options: ["approve", "revise"] },
  };
  const decisionOf = id => decisions[id] || { exists: false };
  const members = new Set(["maint", "carol", "alice", "bob"]);

  // 1) Reviewer calling ensureDecision (review.request) on a page with non-empty Author.
  const pendingWithAuthor = [
    "---",
    "added: 2026-11-01",
    "Author:",
    "  - maint",
    "  - carol",
    "origin: agent",
    "status: review",
    "orbit_reviewers:",
    "  - alice",
    "---",
    "",
    "> [!danger] Agent 撰写 · 待 alice 审阅",
    "",
    "Body.",
    "",
  ].join("\n");
  const reqAliceDecision = props.plan(pendingWithAuthor, { patch: { orbit_review_decision: pageAlice } }).text;
  const reqBobDecision = props.plan(pendingWithAuthor, { patch: { orbit_review_decision: pageBob } }).text;

  assert.equal(guard.reviewMove(pendingWithAuthor, reqAliceDecision, { actor: "alice", decisionOf, path: pagePath }), "request");
  assert.deepEqual(guard.judgeChange({ path: pagePath, actor: "alice", before: pendingWithAuthor, after: reqAliceDecision, decisionOf, members }), { exempt: true, mixed: false, kinds: ["review"] });
  assert.equal(guard.reviewMove(pendingWithAuthor, reqBobDecision, { actor: "alice", decisionOf, path: pagePath }), "", "reviewer cannot attach another user's decision");
  assert.equal(guard.reviewMove(pendingWithAuthor, reqAliceDecision, { actor: "carol", decisionOf, path: pagePath }), "request", "author can attach page review decision");
  assert.equal(guard.reviewMove(pendingWithAuthor, reqBobDecision, { actor: "bob", decisionOf, path: pagePath }), "", "non-author non-reviewer cannot attach own decision when Author is non-empty");
  assert.equal(guard.judgeChange({ path: pagePath, actor: "bob", before: pendingWithAuthor, after: reqBobDecision, decisionOf, members }).exempt, false);

  // 2) Author reopening an approved page (approved -> pending) and requester fallback when Author is empty.
  const approvedWithAuthor = [
    "---",
    "added: 2026-11-01",
    "Author:",
    "  - maint",
    "  - carol",
    "origin: agent",
    "orbit_review: approved",
    "orbit_review_round: 1",
    `orbit_review_decision: ${pageAlice}`,
    "orbit_reviewers:",
    "  - alice",
    "---",
    "",
    "> [!danger] Agent 撰写 · alice 已审阅通过",
    "",
    "Body.",
    "",
  ].join("\n");
  const reopenedByCarol = reviewStateMod.withBanner(
    props.plan(approvedWithAuthor, { patch: { orbit_review: "pending", orbit_review_round: 2, status: "review" } }).text,
    reviewStateMod.bannerLine("pending", ["alice"], "carol"),
  );
  assert.equal(guard.reviewMove(approvedWithAuthor, reopenedByCarol, { actor: "carol", decisionOf, path: pagePath }), "pending");
  assert.deepEqual(guard.judgeChange({ path: pagePath, actor: "carol", before: approvedWithAuthor, after: reopenedByCarol, decisionOf, members }), { exempt: true, mixed: false, kinds: ["review"] });
  assert.equal(guard.reviewMove(approvedWithAuthor, reopenedByCarol, { actor: "alice", decisionOf, path: pagePath }), "pending");
  assert.equal(guard.reviewMove(approvedWithAuthor, reopenedByCarol, { actor: "bob", decisionOf, path: pagePath }), "");
  assert.equal(guard.judgeChange({ path: pagePath, actor: "bob", before: approvedWithAuthor, after: reopenedByCarol, decisionOf, members }).exempt, false);

  const approvedNoAuthor = approvedWithAuthor.replace("Author:\n  - maint\n  - carol", "Author: []");
  const reopenedNoAuthor = reviewStateMod.withBanner(
    props.plan(approvedNoAuthor, { patch: { orbit_review: "pending", orbit_review_round: 2, status: "review" } }).text,
    reviewStateMod.bannerLine("pending", ["alice"], "carol"),
  );
  assert.equal(guard.reviewMove(approvedNoAuthor, reopenedNoAuthor, { actor: "carol", requester: "carol", decisionOf, path: pagePath }), "pending");
  assert.equal(guard.reviewMove(approvedNoAuthor, reopenedNoAuthor, { actor: "bob", requester: "carol", decisionOf, path: pagePath }), "");
  assert.equal(guard.reviewMove(approvedNoAuthor, reopenedNoAuthor, { actor: "carol", requester: "", decisionOf, path: pagePath }), "");

  // 3) Verify canStep delegates to reviewStateMod.canStepReview when available.
  const origCanStepReview = reviewStateMod.canStepReview;
  const calls = [];
  try {
    reviewStateMod.canStepReview = (info, to, actor, opts) => {
      calls.push({ state: info.state, to, actor, opts });
      return to === "pending" && info.authors.includes(actor);
    };
    assert.equal(guard.reviewMove(approvedWithAuthor, reopenedByCarol, { actor: "carol", requester: "asked-user", decisionOf, path: pagePath }), "pending");
    assert.deepEqual(calls, [{ state: "approved", to: "pending", actor: "carol", opts: { requester: "asked-user" } }]);
  } finally {
    if (origCanStepReview === undefined) delete reviewStateMod.canStepReview;
    else reviewStateMod.canStepReview = origCanStepReview;
  }
});


function makeDiskAdapter(dir) {
  return {
    exists: async rel => fs.existsSync(path.join(dir, rel)),
    read: async rel => fs.promises.readFile(path.join(dir, rel), "utf8"),
    readBinary: async rel => fs.promises.readFile(path.join(dir, rel)),
    write: async (rel, text) => {
      await fs.promises.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.promises.writeFile(path.join(dir, rel), text);
    },
    writeBinary: async (rel, buf) => {
      await fs.promises.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
      await fs.promises.writeFile(path.join(dir, rel), Buffer.from(buf));
    },
    mkdir: async rel => { await fs.promises.mkdir(path.join(dir, rel), { recursive: true }); },
    remove: async rel => { await fs.promises.rm(path.join(dir, rel), { force: true }); },
    list: async rel => {
      const target = path.join(dir, rel);
      const files = [], folders = [];
      if (!fs.existsSync(target)) return { files, folders };
      for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
        const sub = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) folders.push(sub);
        else files.push(sub);
      }
      return { files, folders };
    },
  };
}

function makeStubWindow() {
  const prev = globalThis.window;
  const stub = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id),
  };
  globalThis.window = stub;
  return () => {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  };
}

test("V2-COMP-03 (#92.4): ConfigSync and LayoutSync fall back cleanly when orbit-identity is absent", async () => {
  const s = makeScratch();
  const restoreWindow = makeStubWindow();
  try {
    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }, null, 2));
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "add sync config");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const makeApp = (dir, { withIdentity = false } = {}) => {
      const storage = new Map();
      return {
        storage,
        app: {
          vault: { configDir: ".obsidian", adapter: makeDiskAdapter(dir), on: () => ({}), offref() {}, getFiles: () => [] },
          workspace: { on: () => ({}), offref() {}, trigger() {}, getLeavesOfType: () => [], getLayout: () => null },
          plugins: {
            manifests: {},
            plugins: withIdentity ? { "orbit-identity": { settings: { language: "en" }, api: { version: 1, getActor: () => null, getMembers: () => [] } } } : {},
            enabledPlugins: new Set(withIdentity ? ["orbit-identity"] : []),
          },
          loadLocalStorage: key => (storage.has(key) ? storage.get(key) : null),
          saveLocalStorage: (key, val) => { storage.set(key, val); },
        },
      };
    };

    // 1) Standalone maintainer with GitHub noreply email skips waitForRole timer and begins immediately.
    const maintGit = createGit({ execFile, cwd: s.maint, binary: "git", env: s.env });
    const maintApp = makeApp(s.maint);
    const maintCfg = new ConfigSync({ app: maintApp.app, engine: { git: maintGit }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    let maintWaits = 0;
    maintCfg.waitForRole = () => { maintWaits += 1; };
    await maintCfg.start();
    try {
      assert.equal(maintCfg.login, "maint");
      assert.equal(maintCfg.role, "maintainer");
      assert.equal(maintCfg.roleAssumed, false);
      assert.equal(maintCfg.ready, true);
      assert.equal(maintWaits, 0, "standalone startup must not schedule 120s waitForRole poll");
    } finally {
      maintCfg.stop();
    }

    // 2) Standalone device with non-noreply git email skips 120s wait and assumes member immediately.
    s.git(s.bob, "config", "user.email", "bob@example.com");
    const bobGit = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const bobApp = makeApp(s.bob);
    const bobCfg = new ConfigSync({ app: bobApp.app, engine: { git: bobGit }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    let bobWaits = 0;
    bobCfg.waitForRole = () => { bobWaits += 1; };
    await bobCfg.start();
    try {
      assert.equal(bobCfg.login, null);
      assert.equal(bobCfg.role, "member");
      assert.equal(bobCfg.roleAssumed, true);
      assert.equal(bobCfg.ready, true);
      assert.ok(bobCfg.problems.has("role"));
      assert.equal(bobWaits, 0, "non-noreply standalone device must not poll for Orbit Identity");
    } finally {
      bobCfg.stop();
    }

    // 3) When orbit-identity IS enabled and actor isn't ready yet, waitForRole still schedules polling cleanly.
    const idApp = makeApp(s.bob, { withIdentity: true });
    const idCfg = new ConfigSync({ app: idApp.app, engine: { git: bobGit }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    await idCfg.start();
    try {
      assert.equal(idCfg.role, "unknown");
      assert.ok(idCfg.timers.size >= 1, "active orbit-identity with unknown actor still schedules waitForRole");
    } finally {
      idCfg.stop();
    }

    // 4) LayoutSync.accountState generates and persists a lowercase UUIDv4 device ID when orbit-identity is absent.
    const layoutApp = makeApp(s.maint);
    const layoutSync = new LayoutSync({ app: layoutApp.app, configSync: { login: "Maint" } });
    const acct1 = await layoutSync.accountState();
    const persisted = layoutApp.storage.get("orbit-identity-device");
    assert.ok(acct1, "standalone LayoutSync.accountState creates AccountState without orbit-identity");
    assert.equal(typeof persisted, "string");
    assert.equal(persisted, persisted.toLowerCase());
    assert.equal(isUuid(persisted), true, "fallback device id must be a valid RFC 4122 UUID");
    const acct2 = await layoutSync.accountState();
    assert.equal(acct2, acct1, "subsequent accountState calls reuse the persisted fallback device id");
  } finally {
    restoreWindow();
    s.cleanup();
  }
});

test("V3-07 (#92.6): removes hardcoded yhyfhgs maintainer fallback across policy, engine, configSync, and plugin", async () => {
  const s = makeScratch();
  const restoreWindow = makeStubWindow();
  try {
    assert.deepEqual(policy.DEFAULT_MAINTAINERS, []);
    const parsedNoMaint = policy.parseSync(JSON.stringify({ schema: 1, plugins: {} }));
    assert.deepEqual(parsedNoMaint.maintainers, [], "parseSync must default missing maintainers to empty []");

    const diskApp = {
      vault: { configDir: ".obsidian", adapter: makeDiskAdapter(s.bob), getFiles: () => [] },
      plugins: { manifests: {}, plugins: {}, enabledPlugins: new Set() },
    };
    const cfg = new ConfigSync({ app: diskApp, engine: { git: null }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    assert.deepEqual(cfg.trustedMaintainers(), []);
    assert.equal(cfg.maintainersLabel(), "");

    Notice.messages.length = 0;
    const fakePlugin = new SyncPlugin(diskApp, { id: "orbit-sync", version: "0.0.8" });
    fakePlugin.configSync = cfg;
    fakePlugin.render = () => {};
    fakePlugin.onProtected({ folder: "Kept", restored: ["Tools/obsidian/sync.json"], moved: [], topLevel: [] });
    assert.ok(Notice.messages.length >= 1);
    assert.equal(Notice.messages.some(msg => msg.includes("yhyfhgs")), false, "Notice must never emit hardcoded @yhyfhgs");

    // 1) Engine fallback reads lowercase tools/obsidian/sync.json when Tools/obsidian/sync.json is absent.
    s.write(s.maint, "tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["alice"], plugins: {} }));
    s.write(s.maint, ".obsidian/app.json", "{}\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "lowercase sync config + app", "--author", "alice <alice@users.noreply.github.com>");
    s.git(s.maint, "push", "-q", "origin", "collab");

    const bobEngLower = s.engineFor(s.bob);
    await bobEngLower.cycle("manual");
    const pulledLower = await bobEngLower.verifyPulledObsidian([".obsidian/app.json"], "");
    assert.equal(pulledLower.untrusted.length, 0, "alice listed in lowercase tools/obsidian/sync.json is trusted");

    // 2) While alice is maintainer, an edit by yhyfhgs is untrusted and rolled back to alice's commit.
    s.write(s.maint, ".obsidian/app.json", "{\"pwned\":1}\n");
    s.git(s.maint, "add", ".obsidian/app.json");
    s.git(s.maint, "commit", "-q", "-m", "yhyfhgs edit while alice maintains", "--author", "yhyfhgs <yhyfhgs@users.noreply.github.com>");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const unlistedRes = await bobEngLower.verifyPulledObsidian([".obsidian/app.json"], "");
    assert.equal(unlistedRes.untrusted.length, 1, "yhyfhgs is not trusted unless named in sync.json maintainers");
    assert.equal(s.read(s.bob, ".obsidian/app.json"), "{}\n", "untrusted yhyfhgs edit rolled back to alice's trusted content");

    // 3) Once ConfigSync initializes state.maintainers, subsequent untrusted commits to sync.json cannot overwrite maintainers.
    s.git(s.bob, "checkout", "--", ".obsidian/app.json");
    const cfgGit = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const guardCfg = new ConfigSync({
      app: { vault: { configDir: ".obsidian", adapter: makeDiskAdapter(s.bob), getFiles: () => [] }, plugins: { manifests: {}, plugins: {} }, workspace: { trigger() {} } },
      engine: { git: cfgGit },
      manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" },
      render() {},
    });
    guardCfg.state.maintainers = ["alice"];
    guardCfg.login = "bob";
    guardCfg.role = "member";
    s.write(s.maint, "tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["bob"], plugins: {} }));
    s.git(s.maint, "add", "tools/obsidian/sync.json");
    s.git(s.maint, "commit", "-q", "-m", "bob tries to hijack sync.json", "--author", "bob <bob@users.noreply.github.com>");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    await guardCfg.readSync();
    assert.deepEqual(guardCfg.trustedMaintainers(), ["alice"], "untrusted commit to sync.json never promotes attacker maintainer");

    // 4) If sync.json omits maintainers, yhyfhgs still has NO implicit maintainer trust and file has no trusted commit (removed).
    s.write(s.maint, "tools/obsidian/sync.json", JSON.stringify({ schema: 1, plugins: {} }));
    s.git(s.maint, "add", "tools/obsidian/sync.json");
    s.git(s.maint, "commit", "-q", "-m", "clear maintainers", "--author", "alice <alice@users.noreply.github.com>");
    s.write(s.maint, ".obsidian/app.json", "{\"pwned\":2}\n");
    s.git(s.maint, "add", ".obsidian/app.json");
    s.git(s.maint, "commit", "-q", "-m", "yhyfhgs edit with empty maintainers", "--author", "yhyfhgs <yhyfhgs@users.noreply.github.com>");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const emptyMaintCheck = await bobEngLower.verifyPulledObsidian([".obsidian/app.json"], "");
    assert.equal(emptyMaintCheck.untrusted.length, 1, "yhyfhgs must NOT be trusted implicitly when maintainers is missing");
    assert.equal(s.read(s.bob, ".obsidian/app.json"), null, "untrusted yhyfhgs edit removed when sync.json names no maintainers");
  } finally {
    restoreWindow();
    s.cleanup();
  }
});

test("PERF-07 (#93.7): localLogin caches by git config mtime/cycle and ConfigSync invalidates trustCache incrementally", async () => {
  const s = makeScratch();
  const restoreWindow = makeStubWindow();
  try {
    // Instrument git.text calls for user.email/name queries.
    const rawGit = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    let configCalls = 0;
    const countedGit = {
      ...rawGit,
      text: (args, opts) => {
        if (Array.isArray(args) && args[0] === "config" && args[2]?.includes("user\\.")) configCalls += 1;
        return rawGit.text(args, opts);
      },
    };
    let members = [];
    const eng = new SyncEngine({
      git: countedGit,
      fs: fs.promises,
      root: s.bob,
      hooks: { members: () => members },
      settings: { fetchMs: 1000 },
    });
    await eng.preflight();

    assert.equal(await eng.localLogin(), "bob");
    assert.equal(await eng.localLogin(), "bob");
    assert.equal(configCalls, 1, "repeat localLogin calls with unchanged .git/config reuse cached identity");

    // Updated hooks.members resolves without re-running git config.
    s.git(s.bob, "config", "user.email", "bob-personal@example.com");
    s.git(s.bob, "config", "user.name", "Bob Alias");
    const firstChanged = await eng.localLogin();
    assert.equal(firstChanged, "Bob Alias");
    assert.equal(configCalls, 2, "repo .git/config edit invalidates localLogin cache immediately");

    members = [{ id: "bob", label: "Bob Alias" }];
    assert.equal(await eng.localLogin(), "bob", "hooks.members change resolves cleanly without spawning git");
    assert.equal(configCalls, 2);

    // Editing GIT_CONFIG_GLOBAL after unsetting repo email also invalidates cache immediately.
    s.git(s.bob, "config", "--unset", "user.email");
    s.git(s.bob, "config", "--global", "user.email", "alice@users.noreply.github.com");
    assert.equal(await eng.localLogin(), "alice");
    assert.equal(configCalls, 3, "global gitconfig change invalidates localLogin cache");

    // Incremental ConfigSync trustCache invalidation.
    const app = {
      vault: { configDir: ".obsidian", adapter: makeDiskAdapter(s.bob), on: () => ({}), offref() {}, getFiles: () => [] },
      workspace: { on: () => ({}), offref() {}, trigger() {} },
      plugins: { manifests: {}, plugins: {} },
    };
    const cfg = new ConfigSync({ app, engine: { git: rawGit }, manifest: { id: "orbit-sync", dir: ".obsidian/plugins/orbit-sync" }, render() {} });
    const seed = () => {
      cfg.trustCache.clear();
      cfg.trustCache.set(".obsidian/app.json", { trusted: true, login: "maint", sha: "1" });
      cfg.trustCache.set("Tools/obsidian/protection.json", { trusted: true, login: "maint", sha: "1" });
      cfg.trustCache.set("Tools/obsidian/plugins/other.json", { trusted: true, login: "maint", sha: "1" });
      cfg.trustCache.set("notes/keep.md", { trusted: true, login: "maint", sha: "1" });
    };

    seed();
    await cfg.afterRevert(["notes/keep.md"]);
    assert.equal(cfg.trustCache.has("notes/keep.md"), false);
    assert.equal(cfg.trustCache.has(".obsidian/app.json"), true);
    assert.equal(cfg.trustCache.has("Tools/obsidian/protection.json"), true);

    seed();
    await cfg.afterIntegrate(["tools/obsidian/plugins/other.json"], "abc");
    assert.equal(cfg.trustCache.has("Tools/obsidian/plugins/other.json"), false, "case-insensitive path evicted on pull");
    assert.equal(cfg.trustCache.has(".obsidian/app.json"), true, "unrelated entries stay cached across non-authority pull");
    assert.equal(cfg.trustCache.has("Tools/obsidian/protection.json"), true);

    seed();
    await cfg.afterIntegrate(["Tools/obsidian/allowed_signers"], "def");
    assert.equal(cfg.trustCache.size, 0, "trust-authority file change clears entire trustCache");

    seed();
    await cfg.verifyPulledObsidian(["Tools/obsidian/sync.json"], "ghi");
    assert.equal(cfg.trustCache.size, 0, "sync.json pull clears entire trustCache");
  } finally {
    restoreWindow();
    s.cleanup();
  }
});

test("PERF-03: orbit-sync sources use orbit-core/runtime/i18n and cover every literal t(...) key", () => {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
  const files = fs.readdirSync(srcDir).filter(name => name.endsWith(".js"));
  const missing = [];
  configureI18n(() => "zh-CN");
  for (const file of files) {
    const code = fs.readFileSync(path.join(srcDir, file), "utf8");
    assert.equal(/orbit-collab-core\/i18n/.test(code), false, `${file} must not import orbit-collab-core/i18n`);
    for (const match of code.matchAll(/\bt\(\s*"((?:\\.|[^"\\])*)"/g)) {
      const key = JSON.parse(`"${match[1]}"`);
      if (!hasTranslation(key)) missing.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(missing, [], `Uncovered translation keys in orbit-sync/src: ${missing.join("; ")}`);
  assert.equal(t("the maintainers"), "维护者");
  assert.equal(t("Open full copy to compare"), "打开完整副本进行对比");
});

test("DEV8-FIX-01: trust.js allows pass-through pull merges, keeps blind --no-ff member merges untrusted, blocks -s ours rollbacks, and handles allowed_signers merges", async () => {
  const s = makeScratch();
  try {
    const opts = { manifestPaths: ["Tools/obsidian/collaboration-plugins.json", "Tools/obsidian/team-plugins.json"], signersPaths: ["Tools/obsidian/allowed_signers"] };
    const syncV1 = JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: { demo: {} } }) + "\n";
    const mainJsV1 = "console.log('v1');\n";
    s.write(s.maint, "Tools/obsidian/sync.json", syncV1);
    s.write(s.maint, "Tools/obsidian/collaboration-plugins.json", JSON.stringify({
      schema: 1,
      plugins: { demo: { assets: { "main.js": trust.sha256(mainJsV1) } } },
    }));
    s.write(s.maint, ".obsidian/plugins/demo/main.js", mainJsV1);
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "maint baseline");
    s.git(s.maint, "push", "-q", "origin", "collab");

    // (a) Member pass-through pull merge + maintainer pass-through pull merge stay trusted.
    s.write(s.bob, "notes/bob-work.md", "bob note\n");
    s.git(s.bob, "add", "-A");
    s.git(s.bob, "commit", "-q", "-m", "bob local commit");
    s.git(s.bob, "pull", "-q", "--no-rebase", "--no-edit", "origin", "collab");
    s.git(s.bob, "push", "-q", "origin", "collab");

    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    const syncV2 = JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: { demo: { enabled: true } } }) + "\n";
    s.write(s.maint, "Tools/obsidian/sync.json", syncV2);
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "commit", "-q", "-m", "maint updates sync.json");
    s.git(s.maint, "push", "-q", "origin", "collab");

    s.write(s.bob, "notes/bob-work-2.md", "bob note 2\n");
    s.git(s.bob, "add", "-A");
    s.git(s.bob, "commit", "-q", "-m", "bob second local commit");
    s.git(s.bob, "pull", "-q", "--no-rebase", "--no-edit", "origin", "collab");
    s.git(s.bob, "push", "-q", "origin", "collab");

    s.write(s.maint, "notes/maint-work.md", "maint note\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "maint unrelated commit");
    s.git(s.maint, "pull", "-q", "--no-rebase", "--no-edit", "origin", "collab");
    s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");

    const maintGit = createGit({ execFile, cwd: s.maint, binary: "git", env: s.env });
    assert.equal((await trust.authorship(maintGit, "Tools/obsidian/sync.json", ["maint"], [], null, opts)).trusted, true, "member & maintainer pass-through pull merges stay trusted");
    assert.equal((await trust.verifyObsidianArtifact(maintGit, ".obsidian/plugins/demo/main.js", ["maint"], [], opts)).trusted, true, "plugin artifact with pass-through merges stays verified");

    // (c) git merge -s ours rolling newer maintainer commit (syncV2) back to older maintainer commit (syncV1) is rejected,
    //     while an explicit newer 1-parent maintainer commit back to syncV1 stays trusted.
    const rollbackClone = path.join(s.root, "rollback");
    s.git(s.root, "clone", "-q", s.remote, rollbackClone);
    s.git(rollbackClone, "config", "user.name", "bob");
    s.git(rollbackClone, "config", "user.email", "bob@users.noreply.github.com");
    s.git(rollbackClone, "config", "commit.gpgsign", "false");
    const v1Sha = s.git(rollbackClone, "log", "-n", "1", "--format=%H", "--grep=maint baseline").trim();
    s.git(rollbackClone, "checkout", "-q", "-B", "rollback-test", v1Sha);
    s.git(rollbackClone, "merge", "-q", "-s", "ours", "--no-edit", "origin/collab");
    const rbGit = createGit({ execFile, cwd: rollbackClone, binary: "git", env: s.env });
    const rbRes = await trust.authorship(rbGit, "Tools/obsidian/sync.json", ["maint"], [], null, opts);
    assert.equal(rbRes.trusted, false, "git merge -s ours rolling newer maintainer blob back to older maintainer blob is rejected");

    // Maintainer explicit 1-parent revert forward over syncV2 -> trusted.
    s.write(s.maint, "Tools/obsidian/sync.json", syncV1);
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "commit", "-q", "-m", "maint explicitly restores syncV1");
    assert.equal((await trust.authorship(maintGit, "Tools/obsidian/sync.json", ["maint"], [], null, opts)).trusted, true, "explicit maintainer 1-parent commit restoring earlier text supersedes prior commit");

    // (b) Blind --no-ff merge of a member 1-parent edit over existing maintainer file stays untrusted.
    s.git(s.maint, "checkout", "-q", "-b", "feat/member-sync-edit");
    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["bob"], plugins: {} }) + "\n");
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "commit", "-q", "-m", "bob alters sync.json", "--author", "bob <bob@users.noreply.github.com>");
    s.git(s.maint, "checkout", "-q", "collab");
    s.git(s.maint, "merge", "-q", "--no-ff", "--no-edit", "feat/member-sync-edit");
    const blindMerge = await trust.authorship(maintGit, "Tools/obsidian/sync.json", ["maint"], [], null, opts);
    assert.equal(blindMerge.trusted, false, "blind --no-ff merge of member 1-parent edit remains untrusted");
    assert.equal(blindMerge.login, "bob");
  } finally {
    s.cleanup();
  }
});

test("DEV8-FIX-01: loadSigners keeps pass-through pull merges trusted and rejects -s ours rollback of allowed_signers", async () => {
  const s = makeScratch();
  try {
    const key1 = path.join(s.root, "maint_k1");
    const key2 = path.join(s.root, "maint_k2");
    execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", key1, "-C", "maint1"], { stdio: "pipe" });
    execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", key2, "-C", "maint2"], { stdio: "pipe" });
    const pub1 = fs.readFileSync(`${key1}.pub`, "utf8").trim();
    const pub2 = fs.readFileSync(`${key2}.pub`, "utf8").trim();
    const signers1 = `maint@users.noreply.github.com namespaces="git" ${pub1}\n`;
    const signers2 = `${signers1}maint@users.noreply.github.com namespaces="git" ${pub2}\n`;
    const opts = { signersPaths: ["Tools/obsidian/allowed_signers"], manifestPaths: [] };

    s.write(s.maint, "Tools/obsidian/allowed_signers", signers1);
    s.git(s.maint, "add", "Tools/obsidian/allowed_signers");
    s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key1}`, "commit", "-q", "-S", "-m", "seed allowed_signers");
    s.git(s.maint, "push", "-q", "origin", "collab");
    const seedSha = s.git(s.maint, "rev-parse", "HEAD").trim();

    // Update allowed_signers cleanly signed by key1.
    s.write(s.maint, "Tools/obsidian/allowed_signers", signers2);
    s.git(s.maint, "add", "Tools/obsidian/allowed_signers");
    s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key1}`, "commit", "-q", "-S", "-m", "add second key");
    s.write(s.maint, "Tools/obsidian/sync.json", "{\"schema\":1}\n");
    s.git(s.maint, "add", "Tools/obsidian/sync.json");
    s.git(s.maint, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key2}`, "commit", "-q", "-S", "-m", "signed sync.json");
    s.git(s.maint, "push", "-q", "origin", "collab");

    // (d) Member pass-through pull merge over allowed_signers stays active: true, compromised: false.
    s.write(s.bob, "notes/bob-note.md", "hi\n");
    s.git(s.bob, "add", "-A");
    s.git(s.bob, "commit", "-q", "-m", "bob note");
    s.git(s.bob, "pull", "-q", "--no-rebase", "--no-edit", "origin", "collab");
    const bobGit = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const signers = await trust.loadSigners(bobGit, ["maint"], [], opts);
    assert.equal(signers.active, true);
    assert.equal(signers.compromised, false, "pass-through pull merge over allowed_signers never triggers compromised");
    assert.equal((await trust.authorship(bobGit, "Tools/obsidian/sync.json", ["maint"], [], null, opts)).trusted, true);

    // -s ours rollback over allowed_signers from signers2 back to signers1 must compromise.
    s.git(s.bob, "checkout", "-q", "-b", "rb-signers", seedSha);
    s.git(s.bob, "merge", "-q", "-s", "ours", "--no-edit", "collab");
    const rbSigners = await trust.loadSigners(bobGit, ["maint"], [], opts);
    assert.equal(rbSigners.active, true);
    assert.equal(rbSigners.compromised, true, "-s ours rollback of allowed_signers marks signers compromised");
  } finally {
    s.cleanup();
  }
});

test("DEV8-FIX-03: LayoutSync.capture skips Tools/obsidian/layout.json writes and lastSidebarKey updates on ghost leaves or paused sync", async () => {
  assert.equal(hasGhostLeaf({ left: { id: "l", type: "split", children: [{ id: "1", type: "leaf", state: { icon: "lucide-ghost", type: "split-explorer-middle" } }] }, right: { id: "r", type: "split", children: [] } }), true);
  assert.equal(hasGhostLeaf({ left: { id: "l", type: "split", children: [] }, right: { id: "r", type: "split", children: [{ id: "2", type: "leaf", state: { icon: "ghost" } }] } }), true);
  assert.equal(hasGhostLeaf({ left: { id: "l", type: "split", children: [{ id: "3", type: "leaf", state: { icon: "folders" } }] }, right: { id: "r", type: "split", children: [] } }), false);

  const written = [];
  let touches = 0;
  let accountStateCalls = 0;
  let icon = "lucide-ghost";
  const engine = { state: { state: "synced" }, touch() { touches++; } };
  const mockApp = {
    dragManager: {},
    loadLocalStorage: () => "0",
    saveLocalStorage: () => {},
    plugins: { plugins: {} },
    vault: { adapter: { exists: async () => false }, getAbstractFileByPath: () => null },
    workspace: {
      on: () => ({}),
      offref: () => {},
      getLayout: () => ({
        left: { id: "l", type: "split", children: [{ id: "leaf1", type: "leaf", state: { type: "split-explorer-middle", icon } }] },
        right: { id: "r", type: "split", collapsed: false, children: [] },
        main: { id: "m", type: "split", children: [] },
        active: "",
      }),
    },
  };
  const cfg = {
    ready: true,
    sync: { maintainers: ["maint"] },
    role: "maintainer",
    login: "maint",
    isReloading: () => false,
    trustedJson: async () => null,
    serial: async fn => fn(),
    writeJson: async (file, data) => { written.push({ file, data }); },
    problems: new Map(),
  };
  const plugin = { app: mockApp, configSync: cfg, engine, render() {} };
  const layoutSync = new LayoutSync(plugin);
  layoutSync.startedAt = 0;
  layoutSync.ownApply = 0;
  layoutSync.lastSidebarKey = "initial-sidebar-key";
  layoutSync.accountState = async () => { accountStateCalls++; return null; };

  await layoutSync.capture();
  assert.equal(written.length, 0, "lucide-ghost leaf prevents writing layout.json");
  assert.equal(layoutSync.lastSidebarKey, "initial-sidebar-key", "lucide-ghost leaf leaves lastSidebarKey unchanged");
  assert.equal(touches, 0);

  accountStateCalls = 0;
  icon = "folders";
  engine.state.state = "paused";
  await layoutSync.capture();
  assert.equal(written.length, 0, "paused sync prevents writing layout.json");
  assert.equal(layoutSync.lastSidebarKey, "initial-sidebar-key", "paused sync leaves lastSidebarKey unchanged");
  assert.equal(accountStateCalls, 0, "paused sync also skips main-area accountState writes");
  assert.equal(touches, 0);

  engine.state.state = "synced";
  await layoutSync.capture();
  assert.equal(written.length, 1, "active synced layout without ghost leaves writes layout.json");
  assert.equal(touches, 1);
  assert.notEqual(layoutSync.lastSidebarKey, "initial-sidebar-key");
});

test("dev.9: ConfigSync.verifyPulledObsidian loads sync.json maintainers before first pull so .obsidian/appearance.json is never unlinked on fresh member clones", async () => {
  const s = makeScratch();
  try {
    s.write(s.maint, "Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["maint"], plugins: {} }, null, 2) + "\n");
    s.write(s.maint, ".obsidian/appearance.json", JSON.stringify({ nativeMenus: false, theme: "moonstone" }, null, 2) + "\n");
    s.git(s.maint, "add", "-A");
    s.git(s.maint, "commit", "-q", "-m", "maint: add sync.json and appearance.json");
    s.git(s.maint, "push", "-q", "origin", "collab");

    // Fresh member clone pulls before ConfigSync.start() has seeded state.maintainers.
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    const adapter = {
      getBasePath: () => s.bob,
      exists: async rel => fs.existsSync(path.join(s.bob, ...rel.split("/"))),
      read: async rel => fs.promises.readFile(path.join(s.bob, ...rel.split("/")), "utf8"),
      readBinary: async rel => fs.promises.readFile(path.join(s.bob, ...rel.split("/"))),
      write: async (rel, text) => {
        const full = path.join(s.bob, ...rel.split("/"));
        await fs.promises.mkdir(path.dirname(full), { recursive: true });
        await fs.promises.writeFile(full, text, "utf8");
      },
      writeBinary: async (rel, buf) => {
        const full = path.join(s.bob, ...rel.split("/"));
        await fs.promises.mkdir(path.dirname(full), { recursive: true });
        await fs.promises.writeFile(full, Buffer.from(buf));
      },
      remove: async rel => fs.promises.unlink(path.join(s.bob, ...rel.split("/"))),
    };
    const mockApp = {
      vault: { configDir: ".obsidian", adapter, on: () => ({}), offref: () => {} },
      workspace: { on: () => ({}), offref: () => {}, trigger: () => {} },
      plugins: { plugins: { "orbit-identity": { api: { getActor: () => "bob", getMembers: () => [{ id: "maint" }, { id: "bob" }] } } }, enabledPlugins: new Set() },
    };
    const git = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env });
    const cfg = new ConfigSync({ app: mockApp, manifest: { id: "orbit-sync" }, git, render() {} });
    assert.equal(cfg.state.maintainers, null, "precondition: state.maintainers not yet loaded");

    const rolled = await cfg.verifyPulledObsidian([".obsidian/appearance.json"]);
    assert.deepEqual(rolled, [], "trusted maintainer appearance.json must not be rolled back or unlinked");
    assert.equal(fs.existsSync(path.join(s.bob, ".obsidian/appearance.json")), true, "appearance.json remains on disk");
    assert.deepEqual(JSON.parse(s.read(s.bob, ".obsidian/appearance.json")), { nativeMenus: false, theme: "moonstone" });
  } finally {
    s.cleanup();
  }
});
