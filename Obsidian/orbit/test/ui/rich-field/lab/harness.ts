import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

export const LAB_DIR = import.meta.dirname;
export const TEST_DIR = path.dirname(LAB_DIR);
export const ORBIT_DIR = path.resolve(TEST_DIR, "../../..");
export const REPO_DIR = path.resolve(ORBIT_DIR, "../..");
const E2E_DIR = path.join(REPO_DIR, "Obsidian/orbit-collab-core/e2e");
const UI_STYLES = path.join(ORBIT_DIR, "src/ui/styles.css");
const LAB_EXTRA_CSS = "\n.orbit-lab-body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 8px; min-height: 0; overflow: hidden auto; }\n";
async function readLayeredStyles(file: string): Promise<string> {
  const text = await readFile(file, "utf8");
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(/@import "(.+?)";/g)) {
    parts.push(text.slice(last, match.index));
    parts.push(await readLayeredStyles(path.join(path.dirname(file), match[1]!)));
    last = (match.index ?? 0) + match[0].length;
  }
  parts.push(text.slice(last));
  return parts.join("");
}

function defaultScratch(): string {
  if (process.env.ORBIT_APP_BUILD) return os.tmpdir();
  if (process.env["FIELD_SCRATCH"]) return process.env["FIELD_SCRATCH"];
  const round = path.join(os.homedir(), ".cache/orbit-test");
  if (existsSync(round)) return path.join(round, "tmp/rich-field-check");
  return path.join(os.tmpdir(), "orbit-rich-field-check");
}

export const SCRATCH = defaultScratch();
const MAC = process.platform === "darwin";
const MOD = MAC ? 4 : 2;

export const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

export interface BundledPlugin {
  readonly "main.js": string;
  readonly "styles.css": string;
  readonly "manifest.json": string;
}

export async function bundlePlugins(includeAdversary = false): Promise<Record<string, BundledPlugin>> {
  const entries: readonly (readonly [id: string, entry: string, css: string | null])[] = [
    ["orbit-field-lab", "plugin.ts", UI_STYLES],
    ["nosy", "nosy.ts", null],
    ...(includeAdversary ? ([["adversary", "adversary.ts", null]] as const) : []),
  ];
  const made: Record<string, BundledPlugin> = {};
  for (const [id, entry, css] of entries) {
    const { outputFiles } = await build({
      entryPoints: [path.join(LAB_DIR, entry)],
      bundle: true,
      write: false,
      format: "cjs",
      target: "es2022",
      logLevel: "error",
      external: ["obsidian", "@codemirror/*", "@lezer/*"],
      footer: { js: "module.exports = module.exports.default;" },
    });
    const first = outputFiles[0];
    if (!first) throw new Error(`No output produced for ${id}`);
    made[id] = {
      "main.js": first.text,
      "styles.css": css ? (await readLayeredStyles(css)) + LAB_EXTRA_CSS : "",
      "manifest.json": JSON.stringify({
        id,
        name: id,
        version: "0.0.1",
        minAppVersion: "1.15.0",
        description: "lab",
        author: "lab",
        isDesktopOnly: false,
      }),
    };
  }
  return made;
}

export async function installPlugins(vault: string, made: Record<string, BundledPlugin>): Promise<void> {
  for (const [id, files] of Object.entries(made)) {
    const folder = path.join(vault, ".obsidian/plugins", id);
    await mkdir(folder, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      await writeFile(path.join(folder, name), text);
    }
  }
}

const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNkYPhfz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC";

export const NOTE = "项目/协作测试/并发编辑.md";
export const OTHERS = "项目/协作测试/别人的笔记.md";

const NOTES: Record<string, string> = {
  [OTHERS]: [
    "---",
    "Author:",
    "  - bob",
    "Owner: bob",
    "added: 2026-12-01",
    "updated: 2026-12-01",
    "---",
    "# 别人的笔记",
    "",
    "## 第一节",
    "",
    "这一段没有块编号。",
    "",
    "## Second part",
    "",
    "Another paragraph without an id.",
    "",
    "一个脚注[^1]。",
    "",
    "[^1]: 笔记自己的脚注。",
    "",
  ].join("\n"),
  "项目/协作测试/图片.md": "![[near.png]]\n\n#sample\n",
};

interface E2EDevice {
  readonly name: string;
  readonly vault: string;
  readonly userdata: string;
}

interface E2EEnv {
  readonly root: string;
  readonly build: string;
  readonly plugins: readonly string[];
  readonly devices: readonly E2EDevice[];
}

interface E2EHost {
  readonly cdp: {
    send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
    close(): void;
  };
  launch(): Promise<void>;
  openVault(): Promise<void>;
  enablePlugins(plugins: readonly string[]): Promise<{ missing: string[]; errors: Record<string, unknown> }>;
  eval<T>(fn: (...args: never[]) => T | Promise<T>, ...args: unknown[]): Promise<T>;
  quit(): Promise<{ gone: boolean; how?: string; error?: string }>;
}

interface EnvModule {
  buildPlugins(dest: string): Promise<void>;
  createEnv(opts: { devices: Array<{ name: string; login: string }> }): Promise<E2EEnv>;
  destroyEnv(root: string): Promise<void>;
}

interface HostModule {
  Host: new (device: E2EDevice, opts: { shots: string; log: (msg: string) => void }) => E2EHost;
  profilePids(userdata: string): Promise<number[]>;
}

export interface StartOptions {
  readonly port: number;
  readonly team?: boolean;
  readonly adversary?: boolean;
  readonly core?: readonly string[];
  readonly app?: Record<string, unknown>;
  readonly asar?: string;
  readonly shotsDir?: string;
  readonly say?: (msg: string) => void;
}

export interface KeyOptions {
  readonly code?: string;
  readonly vk?: number;
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly ctrl?: boolean;
  readonly text?: string;
  readonly wait?: number;
  readonly composing?: boolean;
}

export interface ClickOptions {
  readonly button?: "left" | "right" | "middle";
  readonly modifiers?: number;
  readonly wait?: number;
}

export interface Reporter {
  check(label: string, ok: unknown, seen?: unknown): void;
  note(key: string, value: unknown): void;
}

export class LabHost {
  readonly host: E2EHost;
  readonly device: E2EDevice;
  readonly env: E2EEnv;
  readonly #clean: () => Promise<void>;
  readonly shotsDir: string;
  version = "";

  constructor(host: E2EHost, device: E2EDevice, env: E2EEnv, clean: () => Promise<void>, shotsDir: string) {
    this.host = host;
    this.device = device;
    this.env = env;
    this.#clean = clean;
    this.shotsDir = shotsDir;
  }

  eval<T>(fn: (...args: any[]) => T | Promise<T>, ...args: unknown[]): Promise<T> {
    return this.host.eval(fn as (...args: never[]) => T | Promise<T>, ...args);
  }

  async crash(): Promise<number> {
    const { profilePids } = (await import(pathToFileURL(path.join(E2E_DIR, "host.mjs")).href)) as HostModule;
    const pids = await profilePids(this.device.userdata);
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        continue;
      }
    }
    this.host.cdp?.close();
    for (let i = 0; i < 60 && (await profilePids(this.device.userdata)).length; i++) {
      await sleep(100);
    }
    return pids.length;
  }

  async again(plugins: readonly string[]): Promise<void> {
    await this.host.launch();
    await this.host.openVault();
    await this.host.enablePlugins(plugins);
    await this.size(1280, 860);
  }

  async stop(): Promise<{ gone: boolean; how?: string; error?: string }> {
    const report = await this.host.quit().catch((error: Error) => ({ gone: false, error: error.message }));
    if (report.gone) await this.#clean().catch(() => {});
    return report;
  }

  async size(width: number, height: number, scale = 1, mobile = false): Promise<void> {
    await this.host.cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: scale,
      mobile,
    });
    await sleep(120);
  }

  key(type: string, event: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.host.cdp.send("Input.dispatchKeyEvent", { type, ...event });
  }

  async press(key: string, options: KeyOptions = {}): Promise<void> {
    const {
      code = key,
      vk = 0,
      mod = false,
      shift = false,
      alt = false,
      ctrl = false,
      text = "",
      wait = 90,
      composing = false,
    } = options;
    const modifiers = (mod ? MOD : 0) | (shift ? 8 : 0) | (alt ? 1 : 0) | (ctrl ? 2 : 0);
    const event = { key, code, windowsVirtualKeyCode: composing ? 229 : vk, modifiers };
    await this.key(
      text && !composing ? "keyDown" : "rawKeyDown",
      text && !composing ? { ...event, text, unmodifiedText: text } : event,
    );
    await this.key("keyUp", event);
    await sleep(wait);
  }

  enter(options: KeyOptions = {}): Promise<void> {
    return this.press("Enter", {
      vk: 13,
      ...(options.mod || options.composing ? {} : { text: "\r" }),
      ...options,
    });
  }

  escape(options: KeyOptions = {}): Promise<void> {
    return this.press("Escape", { vk: 27, ...options });
  }

  tab(options: KeyOptions = {}): Promise<void> {
    return this.press("Tab", { vk: 9, ...options });
  }

  letter(char: string, options: KeyOptions = {}): Promise<void> {
    return this.press(char, {
      code: `Key${char.toUpperCase()}`,
      vk: char.toUpperCase().charCodeAt(0),
      ...options,
    });
  }

  async type(text: string, wait = 12): Promise<void> {
    for (const char of text) {
      if (char === "\n") {
        await this.enter({ wait });
        continue;
      }
      await this.key("keyDown", { key: char, text: char, unmodifiedText: char });
      await this.key("keyUp", { key: char });
      if (wait) await sleep(wait);
    }
  }

  compose(text: string): Promise<Record<string, unknown>> {
    return this.host.cdp.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  }

  commit(text: string): Promise<Record<string, unknown>> {
    return this.host.cdp.send("Input.insertText", { text });
  }

  suggestions(limit = 6): Promise<string[] | null> {
    return this.eval((max: number) => {
      const open = [...document.querySelectorAll(".suggestion-container")].find(el => el.getClientRects().length);
      return open
        ? [...open.querySelectorAll(".suggestion-item")].slice(0, max).map(el => (el.textContent ?? "").slice(0, 60))
        : null;
    }, limit);
  }

  async click(selector: string, options: ClickOptions = {}): Promise<void> {
    const at = await this.eval((sel: string) => {
      const el = [...document.querySelectorAll(sel)].filter(node => node.getClientRects().length).at(-1);
      if (!el) return null;
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, selector);
    if (!at) throw new Error(`Nothing to click: ${selector}`);
    return this.clickAt(at, options);
  }

  async clickAt(at: { readonly x: number; readonly y: number }, options: ClickOptions = {}): Promise<void> {
    const { button = "left", modifiers = 0, wait = 120 } = options;
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"] as const) {
      await this.host.cdp.send("Input.dispatchMouseEvent", {
        type,
        x: at.x,
        y: at.y,
        button: type === "mouseMoved" ? "none" : button,
        clickCount: type === "mouseMoved" ? 0 : 1,
        modifiers,
      });
    }
    await sleep(wait);
  }

  async files(): Promise<Record<string, string>> {
    const found: Record<string, string> = {};
    const base = this.device.vault;
    const walk = async (folder: string): Promise<void> => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name);
        const rel = path.relative(base, file);
        if (rel === ".git" || rel === ".obsidian") continue;
        if (entry.isDirectory()) await walk(file);
        else {
          const digest = createHash("sha256").update(await readFile(file)).digest("hex").slice(0, 16);
          found[rel] = `${digest} ${(await stat(file)).mtimeMs}`;
        }
      }
    };
    await walk(base);
    return found;
  }

  async picture(name: string): Promise<string> {
    const res = await this.host.cdp.send("Page.captureScreenshot", { format: "png" });
    const data = String(res["data"] ?? "");
    const file = path.isAbsolute(name) ? name : path.join(this.shotsDir, `${name}.png`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(data, "base64"));
    return file;
  }
}

export async function pastePicture(lab: LabHost): Promise<string[]> {
  return lab.eval(async () => {
    const w = globalThis as unknown as { app: { vault: { getFiles(): Array<{ path: string }> } } };
    const known = new Set(w.app.vault.getFiles().map(file => file.path));
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const bytes = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    const data = new DataTransfer();
    if (bytes) data.items.add(new File([bytes], "shot.png", { type: "image/png" }));
    document.activeElement?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
    for (let i = 0; i < 40; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      const made = w.app.vault.getFiles().filter(file => !known.has(file.path));
      if (made.length) return made.map(file => file.path);
    }
    return [];
  });
}

export const differences = (before: Record<string, string>, after: Record<string, string>): string[] =>
  Object.keys({ ...before, ...after }).filter(rel => before[rel] !== after[rel]).sort();

export const machine = (): string => {
  try {
    return execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], { encoding: "utf8" }).trim();
  } catch {
    return process.platform;
  }
};

export async function startLab(options: StartOptions): Promise<LabHost> {
  const {
    port,
    team = false,
    adversary = false,
    core = ["slash-command"],
    app = {},
    asar = "",
    shotsDir = path.join(SCRATCH, "shots"),
    say = () => {},
  } = options;
  process.env["ORBIT_E2E_PORT_BASE"] = String(port);
  process.env["ORBIT_E2E_TMP"] = path.join(SCRATCH, `env-${port}`);
  if (asar) process.env["ORBIT_E2E_OBSIDIAN_ASAR"] = asar;
  await mkdir(process.env["ORBIT_E2E_TMP"], { recursive: true });
  await mkdir(shotsDir, { recursive: true });

  const envModule = (await import(pathToFileURL(path.join(E2E_DIR, "env.mjs")).href)) as EnvModule;
  const { Host } = (await import(pathToFileURL(path.join(E2E_DIR, "host.mjs")).href)) as HostModule;
  const teamBuild = path.join(SCRATCH, "team-build");
  if (team) {
    if (!existsSync(path.join(teamBuild, "orbit-identity/main.js"))) {
      await envModule.buildPlugins(teamBuild);
    }
    process.env["ORBIT_E2E_BUILD"] = teamBuild;
  }
  const env = await envModule.createEnv({ devices: [{ name: "maint", login: "maint" }] });
  if (team) {
    await cp(teamBuild, env.build, { recursive: true });
  }
  const first = env.devices[0];
  if (!first) throw new Error("No e2e device created");
  const device = process.env.ORBIT_APP_BUILD
    ? { ...first, port: await (await import("../../../e2e/app.ts")).allocateLoopbackPort() }
    : first;
  const made = await bundlePlugins(adversary);
  await installPlugins(device.vault, made);

  const plugins = [...(team ? env.plugins : []), ...Object.keys(made)];
  const config = path.join(device.vault, ".obsidian");
  await writeFile(path.join(config, "community-plugins.json"), JSON.stringify(plugins));
  await writeFile(
    path.join(config, "core-plugins.json"),
    JSON.stringify(
      Object.fromEntries(
        [
          "file-explorer",
          "global-search",
          "switcher",
          "command-palette",
          "page-preview",
          "canvas",
          "bases",
          "properties",
          "outline",
          "word-count",
          "templates",
          "bookmarks",
          ...core,
        ].map(id => [id, true]),
      ),
    ),
  );
  await writeFile(
    path.join(config, "app.json"),
    JSON.stringify({
      promptDelete: false,
      nativeMenus: false,
      attachmentFolderPath: "./附件",
      spellcheck: true,
      ...app,
    }),
  );
  for (const [rel, text] of Object.entries(NOTES)) {
    await mkdir(path.dirname(path.join(device.vault, rel)), { recursive: true });
    await writeFile(path.join(device.vault, rel), text);
  }
  await writeFile(path.join(device.vault, "项目/协作测试/near.png"), Buffer.from(PICTURE, "base64"));

  const host = new Host(device, { shots: shotsDir, log: say });
  const lab = new LabHost(host, device, env, () => envModule.destroyEnv(env.root), shotsDir);
  try {
    await host.launch();
    await host.openVault();
    const state = await host.enablePlugins(plugins);
    if (state.missing.length) {
      throw new Error(`Plugins missing: ${state.missing.join(", ")} ${JSON.stringify(state.errors)}`);
    }
    await host.eval(() => {
      const w = globalThis as unknown as { app: { setting?: { close?(): void } } };
      w.app.setting?.close?.();
      for (const button of document.querySelectorAll<HTMLElement>(".modal-close-button, .modal-header-button")) {
        button.click();
      }
      return true;
    });
    lab.version = await host.eval(() => {
      const w = globalThis as unknown as {
        require(name: string): { ipcRenderer: { sendSync(ch: string): string } };
      };
      return w.require("electron").ipcRenderer.sendSync("version");
    });
    return lab;
  } catch (error) {
    await lab.stop();
    throw error;
  }
}
