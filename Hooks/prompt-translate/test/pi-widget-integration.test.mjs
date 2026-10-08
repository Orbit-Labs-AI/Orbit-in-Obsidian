import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { applyPlan, buildPlan } from "../scripts/install.mjs";

let sdkPath = process.env.PI_SDK_PATH;
if (!sdkPath) {
  try {
    const root = join(homedir(), ".pi/agent/install");
    const version = readFileSync(join(root, "current-version"), "utf8").trim();
    sdkPath = join(root, "releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/index.js");
  } catch { /* Unit tests remain runnable without Pi. */ }
}

test("real Pi TUI: installed below-editor toggles respond to raw mouse events without stealing the draft", {
  skip: !sdkPath && "Pi SDK not installed; set PI_SDK_PATH to run TUI integration",
  timeout: 30000,
}, async (t) => {
  const sdkUrl = pathToFileURL(sdkPath);
  const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import(sdkUrl.href);
  const { Container, Text, TuiAltScreen, stripTerminalSequences, visibleWidth } = await import(new URL("../../pi-tui/dist/index.js", sdkUrl).href);
  const { createChatViewport } = await import(new URL("./modes/interactive/chat-viewport.js", sdkUrl).href);
  const dir = mkdtempSync(join(tmpdir(), "translation-tui-integration-"));
  const previousConfig = process.env.AGENT_TRANSLATE_CONFIG;
  const previousDisable = process.env.AGENT_TRANSLATE_DISABLE;
  process.env.AGENT_TRANSLATE_CONFIG = join(dir, "translate.json");
  delete process.env.AGENT_TRANSLATE_DISABLE;
  writeFileSync(process.env.AGENT_TRANSLATE_CONFIG, "{}");
  const terminal = {
    columns: 100, rows: 24, kittyProtocolActive: true,
    start(onInput, onResize) { this.input = onInput; this.resize = onResize; },
    stop() {}, write() {}, hideCursor() {}, showCursor() {}, moveBy() {},
    clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {},
  };
  const tui = new TuiAltScreen(terminal, false, undefined, { copyOnSelect: false });
  const below = new Container();
  const document = new Text("Fixture transcript\n".repeat(100), 0, 0);
  const editor = new Text("Composer draft: 保留这个草稿", 0, 1);
  const typed = [];
  editor.handleInput = (text) => typed.push(text);
  const viewport = createChatViewport({
    document, editor, widgetsBelow: below, pendingMessages: new Container(), status: new Container(), footer: new Text("Fixture footer", 0, 0),
  });
  tui.setLayoutRoot(viewport.root);
  tui.setFocus(editor);
  const theme = {
    fg: (_color, text) => `\x1b[32m${text}\x1b[39m`,
    bg: (_color, text) => `\x1b[48;5;235m${text}\x1b[49m`,
  };
  let widget, session;
  const errors = [], notices = [];
  const uiContext = {
    theme,
    notify: (...args) => notices.push(args),
    setStatus() {},
    setWidget(key, factory, options) {
      assert.equal(key, "translation-controls");
      widget?.dispose();
      below.clear();
      widget = undefined;
      if (factory) {
        assert.equal(options.placement, "belowEditor");
        widget = factory(tui, theme);
        below.addChild(widget);
      }
      tui.requestRender();
    },
    setEditorText: () => assert.fail("No editor replacement"),
  };
  const screen = () => {
    tui.renderNow();
    return tui.getScreenLines().map(stripTerminalSequences);
  };
  const locate = (label) => {
    const lines = screen();
    const y = lines.findIndex((line) => line.includes(label));
    assert.ok(y >= 0, `${label} is visible:\n${lines.join("\n")}`);
    return { x: visibleWidth(lines[y].slice(0, lines[y].indexOf(label))), y };
  };
  const mouse = (point, release = false, button = 0) => terminal.input(`\x1b[<${button};${point.x + 1};${point.y + 1}${release ? "m" : "M"}`);
  const click = (label) => {
    const point = locate(label);
    const before = session.sessionManager.getEntries().length;
    mouse(point);
    tui.renderNow();
    assert.equal(session.sessionManager.getEntries().length, before, "Mouse-down does not toggle");
    mouse(point, true);
    assert.equal(tui.getFocusedComponent(), editor);
    return screen();
  };
  try {
    // Copy only public source, never personal config/history. Start with a
    // legacy controller cached by static ESM imports, then upgrade in-process.
    const source = fileURLToPath(new URL("..", import.meta.url));
    const sourceRoot = join(dir, "hook checkout");
    for (const directory of ["pi", "shared"]) {
      mkdirSync(join(sourceRoot, directory), { recursive: true });
      for (const file of readdirSync(join(source, directory))) {
        if (/\.(?:mjs|ts)$/.test(file)) copyFileSync(join(source, directory, file), join(sourceRoot, directory, file));
      }
    }
    for (const file of ["control.mjs", "config.example.json", "package.json"]) copyFileSync(join(source, file), join(sourceRoot, file));
    const entryPath = join(sourceRoot, "pi/index.ts");
    const controlsPath = join(sourceRoot, "pi/controls.mjs");
    const currentEntry = readFileSync(entryPath, "utf8");
    const currentControls = readFileSync(controlsPath, "utf8");
    writeFileSync(entryPath, currentEntry.replace(/const (\{[^\n]+\}) = require\(("[^\n"]+")\);/g, "import $1 from $2;"));
    writeFileSync(controlsPath, `
      import { loadConfig } from "../shared/core.mjs";
      export function createControls(pi) {
        pi.registerCommand("legacy-translation-probe", { description: "Legacy controller", handler: async () => {} });
        return { getConfig: () => loadConfig() };
      }
    `);
    const agentDir = join(dir, "pi agent");
    applyPlan(buildPlan(["pi"], {
      home: dir, piDir: agentDir, env: { AGENT_TRANSLATE_CONFIG: process.env.AGENT_TRANSLATE_CONFIG }, sourceRoot,
    }));
    const installed = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8"));
    const settings = SettingsManager.inMemory({ ...installed, retry: { enabled: false }, compaction: { enabled: false } });
    const loader = new DefaultResourceLoader({
      cwd: dir, agentDir, settingsManager: settings, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    });
    const runtime = await ModelRuntime.create({
      authPath: join(dir, "auth.json"), modelsPath: null, modelsStorePath: join(dir, "models-store.json"),
      allowModelNetwork: false, refreshOnCreate: false,
    });
    runtime.registerProvider("widget-test", {
      baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "local-test-only",
      models: [{ id: "test", name: "No-call fixture", reasoning: false, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }],
    });
    const manager = SessionManager.create(dir, join(dir, "sessions"));
    // Seed a finalized fixture turn so Pi persists later custom entries normally.
    manager.appendMessage({ role: "user", content: "Fixture input", timestamp: Date.now() });
    const rootId = manager.appendMessage({
      role: "assistant", content: [{ type: "text", text: "Fixture answer" }], api: "openai-completions", provider: "widget-test", model: "test",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop", timestamp: Date.now(),
    });
    const open = async (sessionManager) => {
      session?.dispose();
      await loader.reload();
      assert.deepEqual(loader.getExtensions().errors, []);
      assert.equal(loader.getExtensions().extensions.length, 1);
      ({ session } = await createAgentSession({
        cwd: dir, agentDir, modelRuntime: runtime, model: runtime.getModel("widget-test", "test"),
        noTools: "all", resourceLoader: loader, sessionManager, settingsManager: settings,
      }));
      // Any unintended completion fails locally, without contacting a provider.
      runtime.streamSimple = () => assert.fail("Toggles must not make model calls");
      await session.bindExtensions({ mode: "tui", uiContext, onError: (error) => errors.push(error) });
    };
    await open(manager);
    tui.start();
    const messages = structuredClone(session.messages);

    await t.test("live upgrade replaces a natively cached legacy controller without restarting Pi", async () => {
      assert.equal(widget, undefined);
      assert.ok(loader.getExtensions().extensions[0].commands.has("legacy-translation-probe"));
      writeFileSync(controlsPath, currentControls);
      writeFileSync(entryPath, currentEntry);
      await session.reload();
      assert.ok(widget, "Reload must replace the cached legacy .mjs controller and mount the new bar");
      assert.match(screen().join("\n"), /Input EN: ON .*Language: OFF.*Output ZH: OFF/);
      assert.equal(loader.getExtensions().extensions[0].commands.has("legacy-translation-probe"), false);
      assert.deepEqual(errors, []);
    });

    await t.test("real chat dock routes press/release to the bar, once, and preserves editor focus", () => {
      assert.ok(locate("Input EN").y > locate("Composer draft").y);
      assert.ok(locate("Input EN").y < locate("Fixture footer").y);
      const before = manager.getEntries().length;
      assert.match(click("Language").join("\n"), /Language: ON /);
      assert.equal(manager.getEntries().length, before + 1);
      assert.equal(manager.getLeafEntry().data.appendLanguageInstruction, true);
      assert.match(click("Output ZH").join("\n"), /Output ZH: ON /);
      terminal.input("continue typing");
      assert.deepEqual(typed, ["continue typing"]);
      assert.deepEqual(session.messages, messages, "Mode entries never enter model context");
      assert.equal(notices.length, 0);
    });

    await t.test("commands and shortcuts update the same mounted widget", async () => {
      const mounted = widget;
      await session.prompt("/translate-language off");
      assert.match(screen().join("\n"), /Language: OFF/);
      const shortcut = loader.getExtensions().extensions[0].shortcuts.get("ctrl+alt+l");
      await shortcut.handler(session.extensionRunner.createContext());
      assert.match(screen().join("\n"), /Language: ON /);
      assert.equal(widget, mounted);
      assert.deepEqual(session.messages, messages);
    });

    await t.test("real layout clips/wraps safely and routes clicks after resizing and scrolling", () => {
      terminal.columns = 27;
      terminal.resize();
      assert.ok(screen().every((line) => visibleWidth(line) <= 27));
      assert.ok(locate("Output ZH").y > locate("Input EN").y);
      assert.match(click("Output ZH").join("\n"), /Output ZH: OFF/);
      const y = locate("Output ZH").y;
      tui.scrollToTop();
      assert.equal(locate("Output ZH").y, y, "The dock stays fixed while the transcript scrolls");
      assert.match(click("Output ZH").join("\n"), /Output ZH: ON /);
      const before = manager.getEntries().length;
      const point = locate("Language");
      mouse(point);
      mouse({ x: point.x + 1, y: point.y }, false, 32);
      mouse(point, true);
      assert.equal(manager.getEntries().length, before, "Dragging does not toggle");
      terminal.columns = 100;
      terminal.resize();
      screen();
    });

    await t.test("tree navigation, reload and disk resume restore the correct button states", async () => {
      const leaf = manager.getLeafId();
      await session.navigateTree(rootId, { summarize: false });
      assert.match(screen().join("\n"), /Language: OFF.*Output ZH: OFF/);
      await session.navigateTree(leaf, { summarize: false });
      assert.match(screen().join("\n"), /Language: ON .*Output ZH: ON /);
      const previous = widget;
      await session.reload();
      assert.notEqual(widget, previous);
      assert.deepEqual(previous.render(100), []);
      assert.match(screen().join("\n"), /Language: ON .*Output ZH: ON /);
      const file = manager.getSessionFile();
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "resume" });
      assert.equal(widget, undefined);
      await open(SessionManager.open(file));
      assert.match(screen().join("\n"), /Language: ON .*Output ZH: ON /);
      assert.match(click("Language").join("\n"), /Language: OFF/);
      assert.deepEqual(session.messages, messages);
      const entries = readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
      assert.ok(entries.some((entry) => entry.type === "custom" && entry.customType === "translation-mode"));
      assert.ok(!JSON.stringify(entries.filter((entry) => entry.type === "message")).includes("translation-mode"));
    });
    await t.test("subsequent source edits refresh the entire local graph, including shared config defaults", async () => {
      const widgetPath = join(sourceRoot, "pi/widget.mjs");
      const corePath = join(sourceRoot, "shared/core.mjs");
      writeFileSync(widgetPath, readFileSync(widgetPath, "utf8").replace("click to toggle", "updated widget"));
      writeFileSync(controlsPath, currentControls.replace('button: "Output ZH"', 'button: "Output CN"'));
      writeFileSync(corePath, readFileSync(corePath, "utf8").replace("enabled: true,", "enabled: false,"));
      await session.reload();
      const lines = screen().join("\n");
      assert.match(lines, /updated widget/, "The widget implementation is fresh");
      assert.match(lines, /Output CN/, "The controller implementation is fresh");
      assert.match(lines, /Input EN: OFF/, "Nested shared/core.mjs defaults are fresh too");
      assert.match(click("Output CN").join("\n"), /Output CN: OFF/);
      assert.deepEqual(session.messages, messages);
    });
    assert.deepEqual(errors, []);
  } finally {
    await session?.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session?.dispose();
    tui.stop();
    if (previousConfig === undefined) delete process.env.AGENT_TRANSLATE_CONFIG; else process.env.AGENT_TRANSLATE_CONFIG = previousConfig;
    if (previousDisable === undefined) delete process.env.AGENT_TRANSLATE_DISABLE; else process.env.AGENT_TRANSLATE_DISABLE = previousDisable;
    rmSync(dir, { recursive: true, force: true });
  }
});
