import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import {
  asciiJson,
  buildEvalCode,
  isAbsolutePathLine,
  normalizeFailureReason,
  pluginIdForOperation,
  runAgentBridge,
  STAGING_SAFETY_WARNING,
} from "../node/agent.mjs";

describe("orbit-core agent bridge (V3-18)", () => {
  it("recognizes POSIX, Windows drive, and Windows UNC absolute paths", () => {
    assert.equal(isAbsolutePathLine("/Users/alice/Vault"), true);
    assert.equal(isAbsolutePathLine("C:\\Users\\Alice\\Vault"), true);
    assert.equal(isAbsolutePathLine("\\\\fileserver\\team\\Vault"), true);
    assert.equal(isAbsolutePathLine("relative/vault"), false);
    assert.equal(isAbsolutePathLine(""), false);
  });

  it("routes Collab, Personal, and auto operations accurately", () => {
    assert.equal(pluginIdForOperation("decision.vote", "collab"), "orbit-decisions");
    assert.equal(pluginIdForOperation("decision.vote", "personal"), "orbit-personal");
    assert.equal(pluginIdForOperation("notify.list", "personal"), "orbit-notify");
    assert.equal(pluginIdForOperation("projects.list", "personal"), "orbit-projects");
    assert.equal(pluginIdForOperation("sync.status", "collab"), "orbit-sync");
    assert.equal(pluginIdForOperation("identity.get", "auto"), "orbit-identity");
    assert.equal(pluginIdForOperation("cards.refresh", "auto"), "orbit-tweet-card");
    assert.equal(pluginIdForOperation("cards.switch", "personal"), "orbit-tweet-card");
    assert.match(buildEvalCode({ operation: "cards.resize", mode: "auto", copyPath: "/tmp/r.json", resultPath: "/tmp/o.json", sha256: "00" }), /const id = "orbit-tweet-card";/);
  });

  it("builds pure-ASCII async eval code handling null rejections safely", () => {
    const code = buildEvalCode({
      operation: "task.list",
      mode: "auto",
      copyPath: "C:\\Temp\\Orbit 中文\\request.json",
      resultPath: "C:\\Temp\\Orbit 中文\\result.json",
      sha256: "deadbeef",
    });
    assert.match(code, /^[\x20-\x7e]+$/);
    assert.ok(code.includes("fs.promises.readFile"));
    assert.ok(code.includes("fs.promises.writeFile"));
    assert.ok(code.includes("String(error ?? \"Unknown error\")"));
  });

  it("rejects null JSON request and defers staging cleanup with safety warning on timeout", async () => {
    await assert.rejects(
      () => runAgentBridge({
        argv: ["--vault", "Demo", "--path", "/tmp/demo", "--input", "/tmp/req.json"],
        readFileFn: async () => Buffer.from("null", "utf8"),
      }),
      /A JSON operation is required/,
    );

    const deferred = [];
    const removed = [];
    await assert.rejects(
      () => runAgentBridge({
        argv: ["--vault", "Demo", "--path", "/tmp/demo", "--input", "/tmp/req.json"],
        waitMs: 5,
        pollMs: 1,
        failureGraceMs: 5,
        readFileFn: async file => {
          if (String(file).endsWith("req.json")) return Buffer.from('{"operation":"task.create"}', "utf8");
          throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        },
        realpathFn: async target => path.resolve(target),
        mkdtempFn: async () => "/tmp/orbit-agent-stage-test",
        writeFileFn: async () => {},
        rmFn: async target => { removed.push(target); },
        deferCleanup: async dir => { deferred.push(dir); },
        sleep: async () => {},
        execFile: async (_cmd, args) => {
          if (args[1] === "vault") return { stdout: "/tmp/demo\n" };
          throw Object.assign(new Error("timed out"), { killed: true });
        },
      }),
      err => {
        assert.ok(err.message.includes(STAGING_SAFETY_WARNING));
        assert.equal(err.code, "TRANSPORT_ERROR");
        assert.equal(err.detail, "ETIMEDOUT");
        return true;
      },
    );
    assert.deepEqual(deferred, ["/tmp/orbit-agent-stage-test"]);
    assert.deepEqual(removed, []);

    const results = new Map();
    await assert.rejects(
      () => runAgentBridge({
        argv: ["--vault", "Demo", "--path", "/tmp/demo", "--input", "/tmp/req.json"],
        readFileFn: async file => {
          if (String(file).endsWith("req.json")) return Buffer.from('{"operation":"decision.end","id":"x"}', "utf8");
          if (results.has(String(file))) return results.get(String(file));
          throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        },
        realpathFn: async target => path.resolve(target),
        mkdtempFn: async () => "/tmp/orbit-agent-stage-code",
        writeFileFn: async () => {},
        rmFn: async () => {},
        sleep: async () => {},
        execFile: async (_cmd, args) => {
          if (args[1] === "vault") return { stdout: "/tmp/demo\n" };
          results.set(path.join("/tmp/orbit-agent-stage-code", "result.json"), JSON.stringify({ ok: false, error: "Only the decision owner can end the vote.", code: "not-owner" }));
          return { stdout: "" };
        },
      }),
      err => err.code === "FORBIDDEN" && err.detail === "not-owner" && /decision owner/.test(err.message),
    );
    await assert.rejects(
      () => runAgentBridge({ argv: ["--vault", "Demo", "--path", "/tmp/demo", "--input", "/tmp/req.json"], readFileFn: async () => Buffer.from("{oops", "utf8") }),
      err => err.code === "INVALID_ARGUMENT" && /not JSON/.test(err.message),
    );
    assert.equal(normalizeFailureReason(new Error("boom")), "boom");
    assert.equal(asciiJson("中文"), "\"\\u4e2d\\u6587\"");
  });
});

describe("orbit-core agent bridge entry point", () => {
  it("runs as the main module when Node reaches it through a symlinked folder", async () => {
    const { mkdtemp, symlink, rm, realpath } = await import("node:fs/promises");
    const { spawnSync } = await import("node:child_process");
    const os = await import("node:os");
    const { fileURLToPath } = await import("node:url");
    const nodeFolder = path.dirname(fileURLToPath(import.meta.url)).replace(/test$/, "node");
    const holder = await mkdtemp(path.join(await realpath(os.tmpdir()), "orbit-agent-link-"));
    try {
      const linked = path.join(holder, "linked");
      await symlink(nodeFolder, linked, "dir");
      const run = spawnSync(process.execPath, [path.join(linked, "agent.mjs"), "--help"], { encoding: "utf8" });
      assert.equal(run.status, 0);
      assert.match(run.stdout, /^Usage: node agent\.mjs/);
      const { isMainModule } = await import("../node/agent.mjs");
      assert.equal(isMainModule(import.meta.url, path.join(linked, "agent.mjs")), false);
      assert.equal(isMainModule(new URL("../node/agent.mjs", import.meta.url).href, path.join(linked, "agent.mjs")), true);
      assert.equal(isMainModule(import.meta.url, ""), false);
    } finally { await rm(holder, { recursive: true, force: true }); }
  });
});
