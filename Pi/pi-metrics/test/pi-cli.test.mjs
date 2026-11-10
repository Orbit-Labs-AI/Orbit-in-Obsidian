import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { hostSkip, sdkPath } from "./host.mjs";

const exec = promisify(execFile);
const hasTmux = spawnSync("tmux", ["-V"], { stdio: "ignore" }).status === 0;
const tuiSkip = hostSkip || (!["darwin", "linux"].includes(process.platform) && "PTY checks require macOS or Linux")
  || (!hasTmux && "tmux not installed; terminal integration needs an isolated tmux server");
const source = fileURLToPath(new URL("..", import.meta.url));
const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
const records = path => {
  try {
    return readFileSync(path, "utf8").trim().split("\n").map(JSON.parse)
      .filter(e => e.type === "custom" && e.customType === "orbit.pi-metrics.v2");
  } catch (error) { if (error.code === "ENOENT") return []; throw error; }
};

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-metrics-cli-"));
  const requests = [], terminals = new Set();
  let server;
  t.after(async () => {
    for (const close of terminals) close();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  const home = join(root, "home"), agent = join(root, "agent"), workspace = join(root, "workspace");
  const snapshot = join(root, "stable package with spaces");
  for (const dir of [home, agent, workspace, snapshot]) mkdirSync(dir);
  for (const name of ["index.ts", "metrics.ts", "footer.ts", "agents.ts", "agent-bridge.ts", "translator.ts", "package.json"]) copyFileSync(join(source, name), join(snapshot, name));
  const license = existsSync(join(source, "LICENSE")) ? join(source, "LICENSE") : join(source, "../../LICENSE");
  copyFileSync(license, join(snapshot, "LICENSE"));
  let slow = false, pause = false;
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.flushHeaders();
    const chunk = (delta, finish_reason = null, usage) => {
      if (!res.destroyed) res.write(`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", model: "fixture",
        choices: usage ? [] : [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}),
      })}\n\n`);
    };
    await delay(500);
    chunk({ reasoning_content: "Fixture hidden thought." });
    await delay(200);
    for (let n = 0; n < (slow ? 80 : 12); n++) {
      if (res.destroyed) return;
      chunk({ content: "Fixture text. " });
      await delay(pause && n === 2 ? 2800 : 100);
    }
    chunk({}, "stop");
    chunk({}, null, { prompt_tokens: 1000, completion_tokens: 24, total_tokens: 1024, prompt_tokens_details: { cached_tokens: 600 }, completion_tokens_details: { reasoning_tokens: 16 } });
    if (!res.destroyed) res.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const packageRoot = dirname(dirname(realpathSync(sdkPath)));
  const { bin } = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
  const executable = typeof bin === "string" ? bin : bin?.pi;
  assert.equal(typeof executable, "string", "installed Pi declares its CLI entry point");
  const cliPath = resolve(packageRoot, executable); // Exercise the shipped bundle, not the SDK's unbundled CLI.
  // Deliberate allowlist: never inherit user credentials, proxy settings, extensions, or sessions.
  const env = {
    PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh", TERM: "xterm-256color", COLORTERM: "truecolor", LANG: "en_US.UTF-8",
    PI_CODING_AGENT_DIR: agent, PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"), PI_OFFLINE: "1",
  };
  const settingsPath = join(agent, "settings.json");
  writeFileSync(settingsPath, JSON.stringify({
    theme: "dark", quietStartup: true, hideThinkingBlock: true, enableInstallTelemetry: false, enableAnalytics: false,
    retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off", defaultProjectTrust: "never",
  }));
  writeFileSync(join(agent, "models.json"), JSON.stringify({ providers: { "metrics-fixture": {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-completions", apiKey: "synthetic-local-only",
    models: [{ id: "fixture", name: "Offline fixture", reasoning: true, input: ["text"],
      cost: { input: 1, output: 2, cacheRead: .5, cacheWrite: 1 }, contextWindow: 128000, maxTokens: 1024 }],
  } } }));
  const common = ["--offline", "--no-mcp", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-tools",
    "--provider", "metrics-fixture", "--model", "fixture"];
  const cli = (...args) => {
    const result = exec(process.execPath, [cliPath, ...args], { cwd: workspace, env, timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
    result.child.stdin.end(); // Non-TTY Pi reads stdin before processing its positional prompt.
    return result;
  };
  const statusPath = join(root, "status-fixture.ts");
  writeFileSync(statusPath, 'export default function(pi) { pi.on("session_start", (_event, ctx) => { ctx.ui.setStatus("fixture", "Other extension active"); ctx.ui.setStatus("lsp", "LSP: idle"); }); }');
  return { root, agent, workspace, snapshot, env, cliPath, cli, common, requests, terminals, settingsPath, statusPath,
    slow: value => { slow = value; }, pause: value => { pause = value; } };
}

function terminal(f, mode, sessionFile, noFooter = false, oneRun = false) {
  const socket = `pi-metrics-${process.pid}-${randomUUID().slice(0, 8)}`;
  const tmux = (...args) => execFileSync("tmux", ["-L", socket, "-f", "/dev/null", ...args], {
    cwd: f.workspace, env: f.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000,
  });
  const args = [...f.common, "--tui-mode", mode, "--session", sessionFile, "--use-theme", mode === "regular" ? "light" : "dark", "-e", f.statusPath];
  if (noFooter) args.push("--metrics-no-footer");
  // Test the documented one-run entry as well as installed package discovery.
  if (mode === "regular" || oneRun) args.push("--no-extensions", "-e", join(f.snapshot, "index.ts"));
  const launch = ["exec", "/usr/bin/env", "-i", ...Object.entries(f.env).map(([key, value]) => quote(`${key}=${value}`)),
    quote(process.execPath), quote(f.cliPath), ...args.map(quote)].join(" ");
  const close = () => {
    try { tmux("kill-server"); } catch { /* Already exited or shut down. */ }
    f.terminals.delete(close);
  };
  f.terminals.add(close);
  tmux("new-session", "-d", "-s", "fixture", "-x", "100", "-y", "32", launch);
  tmux("set-option", "-g", "status", "off");
  tmux("set-option", "-g", "remain-on-exit", "on");
  const screen = () => tmux("capture-pane", "-p", "-t", "fixture:0.0");
  async function wait(check, description, timeout = 12000) {
    const until = Date.now() + timeout;
    let view = "";
    do {
      view = screen();
      assert.doesNotMatch(view, /TypeError:|ReferenceError:|Unhandled|Extension error|Failed to load extension|This extension ctx is stale/);
      if (check(view)) return view;
      await delay(50);
    } while (Date.now() < until);
    assert.fail(`${description}\n${view}`);
  }
  const send = text => { tmux("send-keys", "-t", "fixture:0.0", "-l", text); tmux("send-keys", "-t", "fixture:0.0", "Enter"); };
  const hasFooter = (view, label = "TTFT") => view.split("\n").some(line => line.trimStart().startsWith(`◷ ${label}`));
  return { tmux, screen, wait, send, hasFooter, close,
    async summary(count, description) {
      // Accounting sections make the report taller than the normal footer-test viewport.
      // Inspect the complete report, then restore the original 32-row terminal checks.
      tmux("resize-window", "-t", "fixture:0", "-x", "100", "-y", "64");
      send("/metrics");
      const view = await wait(view => view.includes(`${count} recorded requests`) && view.includes("Translator reported usage"), description);
      assert.match(view, /Native usage · whole session/);
      assert.match(view, /Unavailable — no valid receipts/);
      assert.match(view, /no parent request/);
      tmux("resize-window", "-t", "fixture:0", "-x", "100", "-y", "32");
      await wait(view => view.includes("[▾ Collapse]"), "restore normal terminal viewport");
    },
    clickToggle(label) {
      const lines = screen().split("\n"), row = lines.findIndex(line => line.includes(label));
      assert.ok(row >= 0, `toggle ${label} is visible`);
      const column = lines[row].indexOf(label) + 2;
      tmux("send-keys", "-t", "fixture:0.0", "-l", `\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`);
    },
    async clickToggleAfterStartup(label) {
      // Right after startup the host can call invalidate() and render again. The footer ignores a click
      // that lands in between: its click area is empty for those few milliseconds (seen on Pi 1.5.1).
      // Click once; if the toggle still shows the same label a second later, click once more. Later
      // clicks use clickToggle, so a footer that ignores clicks at other times still fails.
      this.clickToggle(label);
      const until = Date.now() + 1000;
      while (Date.now() < until) {
        if (!screen().includes(label)) return;
        await delay(50);
      }
      this.clickToggle(label);
    },
    async exit() {
      tmux("send-keys", "-t", "fixture:0.0", "C-d");
      const until = Date.now() + 5000;
      while (Date.now() < until) {
        if (tmux("display-message", "-p", "-t", "fixture:0.0", "#{pane_dead}").trim() === "1") {
          const status = tmux("display-message", "-p", "-t", "fixture:0.0", "#{pane_dead_status}").trim();
          const signal = tmux("display-message", "-p", "-t", "fixture:0.0", "#{pane_dead_signal}").trim();
          assert.equal(status, "0", `Pi shutdown exited unsuccessfully\n${screen()}`);
          assert.ok(signal === "" || signal === "0", `Pi was terminated by signal ${signal}`);
          return;
        }
        await delay(50);
      }
      assert.fail(`Pi did not shut down cleanly\n${screen()}`);
    },
  };
}

for (const mode of ["fullscreen", "regular"]) test(`one-run ${mode} footer: collapsed performance without installation`, { skip: tuiSkip, timeout: 30000 }, async t => {
  const f = await fixture(t), sessionFile = join(f.root, "one-run.jsonl");
  const ui = terminal(f, mode, sessionFile, false, true);
  await ui.wait(ui.hasFooter, "one-run extension loaded");
  ui.send("Run the synthetic performance fixture.");
  await ui.wait(() => records(sessionFile).length === 1, "finalized performance");
  const rate = records(sessionFile)[0].data.run.effectiveTps.toFixed(1);
  if (mode === "fullscreen") ui.clickToggle("[▾ Collapse]");
  else ui.send("/metrics footer collapse");
  const collapsed = await ui.wait(view => view.split("\n").some(line => line.includes("[▸ Expand]") && line.includes(`TPS ${rate}`) && /TTFT \d+ms/.test(line)), "collapsed footer has both observed TTFT and effective TPS");
  assert.ok(collapsed.split("\n").some(line => line.includes("[▸ Expand]") && line.includes("Other extension active")));
  ui.tmux("resize-window", "-t", "fixture:0", "-x", "60", "-y", "32");
  await ui.wait(view => view.split("\n").some(line => line.includes("[▸]") && /TTFT \d+ms/.test(line) && line.includes(`TPS ${rate}`)), "narrow collapsed performance");
  assert.equal(f.requests.length, 1); assert.equal(records(sessionFile).length, 1);
  assert.equal(JSON.parse(readFileSync(f.settingsPath, "utf8")).packages, undefined, "no installation or package registration");
  await ui.exit();
});

test("real CLI: stable-copy install, manifest discovery, JSON output, session data and uninstall", { skip: hostSkip, timeout: 30000 }, async t => {
  const f = await fixture(t);
  await f.cli("install", f.snapshot);
  const settings = JSON.parse(readFileSync(f.settingsPath, "utf8"));
  const isSnapshot = p => realpathSync(resolve(f.agent, typeof p === "string" ? p : p.source)) === realpathSync(f.snapshot);
  assert.ok(settings.packages.some(isSnapshot), JSON.stringify(settings));
  assert.equal(settings.theme, "dark", "install preserves unrelated settings");
  const { stdout: help } = await f.cli("--help");
  assert.match(help, /metrics-no-footer/);
  const sessionFile = join(f.root, "cli-session.jsonl");
  const { stdout, stderr } = await f.cli(...f.common, "--mode", "json", "--session", sessionFile, "Run the synthetic fixture.");
  assert.doesNotMatch(stderr, /extension error|failed to load|TypeError/i);
  const events = stdout.trim().split("\n").map(JSON.parse);
  assert.ok(events.some(event => event.type === "agent_end"));
  assert.equal(records(sessionFile).length, 1);
  assert.equal(records(sessionFile)[0].data.usage.output, 24);
  await f.cli(...f.common, "--mode", "json", "--session", sessionFile, "Continue after the recorded request.");
  assert.equal(records(sessionFile).length, 2);
  assert.equal(f.requests.length, 2);
  for (const payload of f.requests.slice(1)) {
    assert.doesNotMatch(JSON.stringify(payload.messages), /orbit\.pi-metrics|ttftMs|estimatedOutputTokens|sessionTotals/,
      "saved measurements must not leak into a subsequent model request");
  }
  const saved = readFileSync(sessionFile, "utf8");
  await f.cli("remove", f.snapshot);
  assert.ok(!JSON.parse(readFileSync(f.settingsPath, "utf8")).packages.some(isSnapshot));
  assert.equal(readFileSync(sessionFile, "utf8"), saved, "uninstall must not modify historical metrics");
  const { stdout: removedHelp } = await f.cli("--help");
  assert.doesNotMatch(removedHelp, /metrics-no-footer/);
});

test("real CLI flag: recording without a footer and preserving the opt-out across reload", { skip: tuiSkip, timeout: 30000 }, async t => {
  const f = await fixture(t);
  await f.cli("install", f.snapshot);
  const sessionFile = join(f.root, "no-footer-session.jsonl");
  const ui = terminal(f, "fullscreen", sessionFile, true);
  await ui.wait(view => view.includes("Other extension active") && !ui.hasFooter(view), "native footer with the opt-out flag");
  ui.send("Record without changing the native footer.");
  await ui.wait(view => records(sessionFile).length === 1 && !ui.hasFooter(view), "record with footer disabled");
  ui.send("/metrics footer on");
  await ui.wait(ui.hasFooter, "explicit on overrides the startup opt-out for this runtime");
  ui.send("/reload");
  await ui.wait(view => view.includes("Other extension active") && !ui.hasFooter(view), "reload honors the startup flag again");
  assert.equal(records(sessionFile).length, 1);
  assert.equal(f.requests.length, 1);
  await ui.exit();
});

for (const mode of ["fullscreen", "regular"]) test(`real ${mode} terminal: streaming, resizing, toggles, source reload, abort and resume`, {
  skip: tuiSkip, timeout: 65000,
}, async t => {
  const f = await fixture(t);
  await f.cli("install", f.snapshot);
  const sessionFile = join(f.root, `${mode}-session.jsonl`);
  const ui = terminal(f, mode, sessionFile);
  const initial = await ui.wait(view => ui.hasFooter(view) && view.includes("COST") && view.includes("Other extension active"), "initial three-row footer with another extension's status");
  assert.doesNotMatch(initial, /LSP: idle/, "known idle state is hidden by default");
  if (mode === "fullscreen") await ui.clickToggleAfterStartup("[▾ Collapse]");
  else ui.send("/metrics footer collapse");
  await ui.wait(view => view.includes("[▸ Expand]") && !ui.hasFooter(view) && view.includes("Other extension active"), "one-row collapsed footer retains active status");
  if (mode === "fullscreen") ui.clickToggle("[▸ Expand]");
  else ui.tmux("send-keys", "-t", "fixture:0.0", "-l", "\x1bm");
  await ui.wait(view => view.includes("[▾ Collapse]") && ui.hasFooter(view), "mouse/keyboard expansion restores the footer");
  await ui.summary(0, "summary command without a model request");
  for (const exitKey of ["Escape", "Enter"]) {
    ui.send("/metrics details");
    await ui.wait(view => view.includes("Pi Metrics · details") && view.includes("LSP: idle (hidden when idle)"), "native details editor exposes even hidden statuses");
    ui.tmux("send-keys", "-t", "fixture:0.0", "-l", "SYNTHETIC_DISCARDED_DETAIL_EDIT");
    ui.tmux("send-keys", "-t", "fixture:0.0", exitKey);
    await ui.wait(view => !view.includes("Pi Metrics · details") && ui.hasFooter(view), "details dismissal returns editor focus");
  }
  assert.equal(f.requests.length, 0);
  assert.doesNotMatch(existsSync(sessionFile) ? readFileSync(sessionFile, "utf8") : "", /SYNTHETIC_DISCARDED_DETAIL_EDIT/, "submitting details never enters the session");
  ui.send("/metrics footer off");
  await ui.wait(view => !ui.hasFooter(view), "restore native footer");
  ui.send("/metrics footer on");
  await ui.wait(ui.hasFooter, "restore Metrics footer");

  ui.send("Stream the synthetic fixture.");
  const waiting = await ui.wait(view => /◷ TTFT.*…/.test(view), "waiting TTFT");
  assert.doesNotMatch(waiting, /⋯ OBS TPS/, "no live-rate placeholder during the initial wait");
  await ui.wait(view => /TPS ≈[\d.]+ tok\/s/.test(view), "live approximate TPS");
  ui.tmux("resize-window", "-t", "fixture:0", "-x", "60", "-y", "32");
  await ui.wait(view => ui.hasFooter(view) && view.includes("… +") && view.includes("Other extension"), "bounded footer at 60 columns uses explicit overflow instead of extra rows");
  await ui.wait(view => records(sessionFile).length === 1 && !view.includes("⋯ OBS TPS"), "finished usage-based rate");
  assert.equal(records(sessionFile)[0].data.usage.output, 24);
  assert.ok(records(sessionFile)[0].data.outputTps > 0);
  assert.equal(records(sessionFile)[0].data.reasoningTokens, 16);
  assert.ok(records(sessionFile)[0].data.charactersByKind.thinking > 0, "UI-hidden thinking still counts");
  assert.ok(records(sessionFile)[0].data.firstTextMs > records(sessionFile)[0].data.firstThinkingMs);
  assert.doesNotMatch(ui.screen(), /Fixture hidden thought\./);
  assert.match(ui.screen(), /EFF TPS/);
  ui.tmux("resize-window", "-t", "fixture:0", "-x", "100", "-y", "32");
  await ui.wait(view => /OUT 24/.test(view), "usage totals after resize");

  // Change only copied source: /reload must refresh the dependency graph, not just index.ts.
  const footerFile = join(f.snapshot, "footer.ts"), meterFile = join(f.snapshot, "metrics.ts");
  writeFileSync(footerFile, readFileSync(footerFile, "utf8").replace('chip("◷", "TTFT",', 'chip("◷", "FIRST",'));
  writeFileSync(meterFile, readFileSync(meterFile, "utf8").replace("REFRESH_MS = 250", "REFRESH_MS = 333"));
  ui.send("/reload");
  await ui.wait(view => ui.hasFooter(view, "FIRST"), "reloaded nested footer module");
  await ui.summary(1, "restored summary after reload");
  assert.equal(f.requests.length, 1, "commands and reload do not make completions");
  const firstRate = records(sessionFile)[0].data.run.effectiveTps.toFixed(1);
  f.pause(true);
  ui.send("Stream again after reload.");
  await ui.wait(view => view.includes(`EFF TPS ${firstRate} tok/s · last`) && !view.includes("⋯ OBS TPS"), "hold EFF TPS during the next initial wait");
  await ui.wait(view => view.includes(`EFF TPS ${firstRate} tok/s · last`) && view.includes("⋯ OBS TPS ≈"), "hold EFF TPS while content arrives");
  await ui.wait(view => records(sessionFile).length === 1 && !view.includes("⋯ OBS TPS"), "hide OBS TPS when the silent stream window reaches zero");
  assert.match(ui.screen(), new RegExp(`EFF TPS ${firstRate.replace(".", "\\.")} tok/s · last`));
  await ui.wait(view => view.includes("⋯ OBS TPS ≈"), "OBS TPS returns when continuous output resumes");
  await ui.wait(view => records(sessionFile).length === 2 && !view.includes("⋯ OBS TPS"), "record after reload");
  assert.equal(records(sessionFile).at(-1).data.sampleIntervalMs, 333, "nested meter source reloaded");
  const secondRate = records(sessionFile).at(-1).data.run.effectiveTps.toFixed(1);
  assert.ok(ui.screen().includes(`EFF TPS ${secondRate} tok/s`), "new estimate replaces the held rate");
  f.pause(false);

  f.slow(true);
  ui.send("Abort this synthetic stream.");
  await ui.wait(view => /⋯ OBS TPS ≈/.test(view), "stream to cancel");
  ui.tmux("send-keys", "-t", "fixture:0.0", "Escape");
  await ui.wait(view => records(sessionFile).length === 3 && view.includes("aborted"), "abort record and frozen footer");
  assert.equal(records(sessionFile).at(-1).data.stopReason, "aborted");
  assert.equal(records(sessionFile).at(-1).data.outputTps, null);
  assert.ok(ui.screen().includes(`EFF TPS ${secondRate} tok/s · last`), "an abort keeps the last estimate without claiming a current rate");
  await ui.exit();
  ui.close();

  const resumed = terminal(f, mode, sessionFile);
  await resumed.wait(view => resumed.hasFooter(view, "FIRST") && view.includes("aborted")
    && view.includes(`EFF TPS ${secondRate} tok/s · last`), "disk resume restores the last estimate without treating the aborted activity as eligible");
  await resumed.summary(3, "resumed summary");
  assert.equal(records(sessionFile).length, 3, "resume does not duplicate metrics");
  assert.equal(f.requests.length, 3, "no extra request on resume");
  await resumed.exit();
});
