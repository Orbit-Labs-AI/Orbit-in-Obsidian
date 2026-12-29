import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, cpSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isPortOpen } from "./app.ts";
import { Host, onInterrupt } from "../../../orbit-collab-core/e2e/host.mjs";

const vault = "/storage/emulated/0/Documents/OrbitSynthetic";
const serial = "emulator-5564";
const server = "5039";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Android walk needs " + name);
  return value;
}

async function until<T>(label: string, check: () => T | Promise<T>, ms = 30000) {
  const end = Date.now() + ms;
  do {
    const value = await check();
    if (value) return value;
    await delay(250);
  } while (Date.now() < end);
  throw new Error("Timed out waiting for " + label);
}

export class AndroidSession {
  readonly failureLimit = 10;
  readonly #root = required("ORBIT_ANDROID_ROOT");
  readonly #sdk = join(this.#root, "sdk");
  readonly #dir = join(required("ORBIT_E2E_TMP"), "android");
  readonly #shots = required("ORBIT_APP_PICTURES");
  readonly #env = {
    ...process.env, HOME: this.#dir, TMPDIR: this.#dir,
    ANDROID_HOME: this.#sdk, ANDROID_SDK_ROOT: this.#sdk, ANDROID_AVD_HOME: join(this.#root, "avd"),
    ANDROID_USER_HOME: this.#dir, ANDROID_EMULATOR_HOME: this.#dir, ANDROID_ADB_SERVER_PORT: server,
  };
  readonly host = new Host({ name: "Android", home: this.#dir, userdata: this.#dir, vault, port: 0, log: join(this.#dir, "emulator.log") });
  #emulator?: ChildProcess;
  #off?: () => void;
  #server = false;
  #pid = "";
  #port = "";

  #adb(...args: string[]) {
    return execFileSync(join(this.#sdk, "platform-tools", "adb"), ["-P", server, ...args], {
      env: this.#env, encoding: "utf8", timeout: 30000, maxBuffer: 4 << 20,
    }).trim();
  }

  #device(...args: string[]) { return this.#adb("-s", serial, ...args); }
  shell(command: string) { return this.#device("shell", command); }
  picture(name: string) {
    const png = execFileSync(join(this.#sdk, "platform-tools", "adb"), ["-P", server, "-s", serial, "exec-out", "screencap", "-p"], {
      env: this.#env, timeout: 12000, maxBuffer: 12 << 20,
    });
    writeFileSync(join(this.#shots, name + ".png"), png);
  }

  async launch() {
    mkdirSync(this.#dir);
    const local = join(this.#dir, "OrbitSynthetic");
    cpSync(required("ORBIT_APP_BUILD"), join(local, ".obsidian/plugins/orbit"), { recursive: true });
    writeFileSync(join(local, "Forms.md"), "# Forms\n");
    writeFileSync(join(local, ".obsidian/app.json"), "{}");
    writeFileSync(join(local, ".obsidian/core-plugins.json"), '["file-explorer","global-search","switcher","command-palette","page-preview"]');
    writeFileSync(join(local, ".obsidian/community-plugins.json"), '["orbit"]');
    for (const port of [5039, 5564, 5565]) assert.ok(!await isPortOpen(port), "Android host port in use: " + port);
    this.#off = onInterrupt(() => {
      this.#emulator?.kill("SIGKILL");
      if (this.#server) this.#adb("kill-server");
      process.exit(1);
    });
    this.#adb("start-server");
    this.#server = true;
    assert.ok(!this.#adb("devices").includes(serial), "emulator already in use");
    const log = openSync(this.host.device.log, "w");
    try {
      this.#emulator = spawn(join(this.#sdk, "emulator/emulator"), [
        "-avd", "orbit-api35", "-port", "5564", "-read-only", "-no-window", "-no-audio", "-no-boot-anim",
        "-no-snapshot", "-no-metrics", "-gpu", "swiftshader_indirect", "-memory", "2560", "-cores", "4",
      ], { env: this.#env, stdio: ["ignore", log, log] });
      await new Promise<void>((resolve, reject) => { this.#emulator!.once("spawn", resolve).once("error", reject); });
    } finally { closeSync(log); }
    await until("Android boot", () => {
      if (this.#emulator?.exitCode !== null) throw new Error("Emulator exited before boot");
      return this.#adb("devices").includes(serial + "\tdevice") && this.shell("getprop sys.boot_completed") === "1";
    }, 90000);
    assert.match(this.#device("emu", "avd", "name"), /^orbit-api35\s/);
    this.#device("root");
    this.#device("wait-for-device");
    assert.match(this.shell("id"), /uid=0/);
    this.shell("cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural");
    this.shell("settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0; input keyevent 82");
    this.#device("install", "-r", "-g", join(this.#root, "apk/Obsidian-1.16.2.apk"));
    assert.equal(this.shell("pm clear md.obsidian"), "Success");
    this.shell("appops set --uid md.obsidian MANAGE_EXTERNAL_STORAGE allow");
    this.shell("rm -rf " + vault + " && mkdir -p /storage/emulated/0/Documents");
    this.#device("push", local, "/storage/emulated/0/Documents/");
    try { await this.#open(); }
    catch (error) {
      this.picture("launch");
      throw error;
    }
  }

  async pages() {
    const response = await fetch("http://127.0.0.1:" + this.#port + "/json/list", { signal: AbortSignal.timeout(3000) });
    const targets = await response.json() as { url: string; type: string; webSocketDebuggerUrl: string }[];
    return targets.filter(t => t.type === "page");
  }

  async target(sidebar = false) {
    return until("Obsidian WebView", async () => (await this.pages()).find(t =>
      sidebar ? t.url.startsWith("about:blank#sidebar-right") : t.url === "http://localhost/"));
  }

  ui() {
    return this.shell("uiautomator dump /sdcard/orbit.xml >/dev/null && cat /sdcard/orbit.xml");
  }

  tap(xml: string, control: string) {
    const bounds = xml.split(control)[1]?.split("/>")[0]?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!bounds) return false;
    const [, l, t, r, b] = bounds;
    this.shell("input tap " + Math.round((Number(l) + Number(r)) / 2) + " " + Math.round((Number(t) + Number(b)) / 2));
    return true;
  }

  async #open() {
    this.shell("am start -W -S -n md.obsidian/.MainActivity");
    this.#pid = await until("Obsidian PID", () => this.shell("pidof md.obsidian || true"));
    assert.match(this.#pid, /^\d+$/);
    const socket = "webview_devtools_remote_" + this.#pid;
    await until("WebView socket", () => this.shell("cat /proc/net/unix").includes("@" + socket));
    this.#port = this.#device("forward", "tcp:0", "localabstract:" + socket);
    const host = this.host;
    await delay(2000);
    await host.attach(await this.target(), { native: true });
    await host.waitFor(() => document.readyState === "complete" && !!document.body.innerText && !!(window as any).Capacitor?.Plugins?.Preferences);
    await delay(800);
    if (host.cdp!.closed) await host.attach(await this.target(), { native: true });
    const opened = await host.eval(async path => {
      const plugins = (window as any).Capacitor.Plugins;
      await plugins.Filesystem.stat({ directory: null, path: path + "/Forms.md" });
      if ((window as any).app || localStorage.getItem("mobile-selected-vault") === path) return true;
      for (const [key, value] of [["mobile-external-vaults", JSON.stringify([path])], ["mobile-selected-vault", path]] as const) {
        localStorage.setItem(key, value);
        await plugins.Preferences.set({ key, value });
      }
      setTimeout(() => location.reload(), 50);
      return false;
    }, vault);
    if (!opened) {
      await delay(3000);
      host.cdp!.close();
      const selection = this.ui();
      if (selection.includes("OrbitSynthetic") && this.tap(selection, 'text="Open vault"')) {
        console.log("Opened OrbitSynthetic from the Android vault picker");
        await delay(2000);
      }
      await host.attach(await this.target(), { native: true });
    }
    console.log("Android vault", await host.eval(() => [location.href, document.body.innerText.slice(0, 120), localStorage.getItem("mobile-selected-vault")]));
    await host.waitFor(() => (window as any).app?.workspace?.layoutReady, [], { label: "synthetic vault layout" });
    if (this.tap(this.ui(), 'text="Trust author and enable plugins"')) {
      await host.eval(() => (window as any).app.setting?.close());
      this.tap(this.ui(), 'content-desc="Close"');
    }
    await host.waitFor(() => !!(window as any).app?.plugins?.plugins?.orbit?.running, [], { label: "Orbit enabled" });
  }

  async restart(wipe: boolean) {
    if (!wipe) this.shell("input keyevent KEYCODE_HOME");
    this.shell("kill -9 " + this.#pid);
    this.host.cdp?.close();
    this.#device("forward", "--remove", "tcp:" + this.#port);
    await until("Obsidian stopped", () => !this.shell("pidof md.obsidian || true"));
    if (wipe) this.shell("cd /data/data/md.obsidian/app_webview/Default && test -d IndexedDB && rm -rf IndexedDB 'Local Storage' 'Session Storage' Cache && test ! -e IndexedDB");
    await this.#open();
  }

  async close() {
    this.host.cdp?.close();
    const child = this.#emulator;
    try {
      if (child?.pid && child.exitCode === null && !child.signalCode) {
        child.kill("SIGTERM");
        const force = setTimeout(() => child.kill("SIGKILL"), 8000);
        try { await until("emulator shutdown", () => child.exitCode !== null || child.signalCode, 12000); }
        finally { clearTimeout(force); }
      }
    } finally {
      this.#off?.();
      if (this.#server) this.#adb("kill-server");
      rmSync(this.#dir, { recursive: true, force: true });
    }
    return { dirGone: true, allPidsGone: true };
  }
}
