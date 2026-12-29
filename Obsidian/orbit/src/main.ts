import { getLanguage, Notice, Platform, Plugin, type App } from "obsidian";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { transferHost, type TransferSupport } from "./contracts/transfer.ts";
import { transferDevice } from "./platform/services/transfer.ts";
import { layoutHost } from "./contracts/layout.ts";
import type { FieldsService } from "./contracts/editor.ts";
import { offer, type Name, type Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { exportFailed, failed } from "./platform/host/messages.ts";
import type { PagesRuntime } from "./platform/pages/obsidian.ts";
import type { ExportModule, ExportRunInput, ExportRunOutput } from "./modules/index.ts";
import type { OfferedEditorServices } from "./ui/editor-fields.ts";
import type { Shell } from "./ui/shell/shell.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";

class Registrations extends Plugin {}

export default class OrbitPlugin extends Plugin {
  readonly transferSupport: TransferSupport = {};
  readonly setup: Omit<Setup, "workspace"> = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  pages: PagesRuntime | undefined;
  fields: FieldsService | undefined;
  ready: Promise<void> | undefined;
  shell: Shell | undefined;
  exportModule: ExportModule | undefined;
  readonly #opening = new AbortController();
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: PagesRuntime | undefined;
  #home: Running | undefined;
  #editor: OfferedEditorServices | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    this.ready = this.#open().catch(error => {
      console.error(error);
      new Notice(failed[getLanguage().startsWith("zh") ? "zh" : "en"], 10000);
    });
  }

  async #open() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const life = new AbortController();
    this.register(() => life.abort());
    const phone = () => {
      const mobile = (this.app as App & { isMobile?: boolean }).isMobile;
      return typeof mobile === "boolean" ? mobile : Boolean(Platform.isMobile);
    };
    const shown = new Set<string>();
    let fallbackNotice = (words: Name, duration = 10_000) => {
      if (life.signal.aborted) return;
      const notice = new Notice(words[language], duration);
      life.signal.addEventListener("abort", () => { notice.hide?.(); }, { once: true });
    };
    let showNotice: (words: Name, options?: { key?: string; lasting?: boolean; action?: { label: Name; onPress: () => void } }) => void = words => fallbackNotice(words);
    const tell = (words: Name, action?: { label: Name; onPress: () => void }) => {
      if (shown.has(words.en)) return;
      shown.add(words.en);
      if (this.shell) this.shell.say([words.zh, words.en], action && { label: [action.label.zh, action.label.en], onPress: action.onPress });
      else showNotice(words, { key: words.en, ...(action && { action }) });
    };
    const missing = lacks();
    if (missing) return tell(missing);
    const [{ declaredCommands, loadTransfer, loadTransferReady }, { obsidianHost }, { state, toast }] = await Promise.all([
      import("./modules/index.ts"), import("./ui/obsidian.ts"), import("./ui/index.ts"),
    ]);
    const { Switch, openSwitch } = await loadTransfer();
    if (life.signal.aborted || this.#closing) return;
    let prepared: Promise<void> | undefined;
    const prepare = () => prepared ??= loadTransferReady().then(async ({ loadTransferSupport }) => {
      const loaded = await loadTransferSupport({ details: device.details });
      const target = this.transferSupport as Record<string, unknown>;
      for (const [key, value] of Object.entries(loaded)) {
        if (target[key] === undefined && value !== undefined) target[key] = value;
      }
    }).catch(error => {
      prepared = undefined;
      throw error;
    });
    const device = transferDevice(this.app, life.signal, this.transferSupport, prepare);
    const gate = new Switch(device);
    let sleeping = false, owner: Registrations | undefined, line: HTMLElement | undefined;
    let dialog: ReturnType<typeof obsidianHost> | undefined;
    const uiHost = () => this.shell?.host ?? (dialog ??= obsidianHost(this.app, {
      language: state(language), leaving: life.signal, report: error => console.error(error),
      clock: { now: () => Date.now(), after: (ms, run) => { const id = window.setTimeout(run, ms); return () => window.clearTimeout(id); } },
    }));
    showNotice = (words, options = {}) => {
      if (life.signal.aborted) return;
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        fallbackNotice(words, options.lasting ? 0 : 12_000);
        return;
      }
      const show = () => {
        if (life.signal.aborted) return;
        toast(uiHost().home, {
          key: options.key ?? words.en,
          text: [words.zh, words.en],
          tone: "warn",
          ...(options.lasting && { lasting: true }),
          ...(options.action && { action: { label: [options.action.label.zh, options.action.label.en], onPress: options.action.onPress } }),
        });
      };
      this.app.workspace.onLayoutReady(show);
    };
    const open = () => openSwitch(uiHost(), gate, sleeping, device.details, declaredCommands);
    const status = (words: Name) => {
      if (life.signal.aborted) return;
      if (!line) {
        line = this.addStatusBarItem();
        line.dataset.orbitTransfer = "";
        line.setAttribute("role", "button");
        line.tabIndex = 0;
        line.onclick = open;
        line.onkeydown = e => { if (e.key === "Enter" || e.key === " ") open(); };
      }
      line.setText(words[language]);
    };
    const pause = async (why: "start" | "live" | "list") => {
      if (sleeping || life.signal.aborted) return this.#closing;
      sleeping = true;
      const wasAwake = Boolean(owner);
      if (owner) {
        const closing = this.close();
        this.removeChild(owner);
        this.shell = undefined;
        await closing;
      }
      if (life.signal.aborted) return;
      if (why === "list") {
        status({ zh: "新版 Orbit 已暂停，重新加载后生效", en: "Orbit is asleep. Reload Obsidian" });
        showNotice(
          {
            zh: "收到旧版插件列表，新版 Orbit 已暂停。在重新加载 Obsidian 前，新旧版本都不会运行。",
            en: "Orbit stopped because an old plugin list arrived. Neither version is running until Obsidian reloads.",
          },
          {
            key: "transfer:arrived",
            lasting: true,
            action: { label: { zh: "重新加载 Obsidian", en: "Reload Obsidian" }, onPress: () => device.reload() },
          },
        );
        return;
      }
      const asleep = { zh: "新版 Orbit 已暂停，查看切换方式", en: "Orbit is asleep. Review the switch" };
      status(asleep);
      if (phone() || wasAwake) {
        showNotice(asleep, {
          key: "transfer:asleep",
          lasting: phone(),
          action: { label: { zh: "查看", en: "Review" }, onPress: open },
        });
      }
    };
    device.watch(id => gate.owns(id), () => pause("live"), () => {
      if (!sleeping) void gate.sleep(true).then(stop => { if (stop) return pause("list"); }).catch(console.error);
    });
    if (await gate.sleep()) return pause("start");
    if (sleeping || life.signal.aborted || this.#closing) return;
    const earlier = gate.installed().length > 0;
    if (sleeping || life.signal.aborted || this.#closing) return;
    const active = owner = this.addChild(new Registrations(this.app, this.manifest));
    active.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    const loaded = Promise.all([
      import("./platform/host/start.ts"),
      import("./modules/index.ts"),
      import("./platform/services/obsidian.ts"),
      import("./platform/pages/obsidian.ts"),
      import("./ui/shell/shell.ts"),
      import("./ui/editor-fields.ts"),
      import("./platform/services/settings-tab.ts"),
      import("./platform/services/layout-host.ts"),
      import("./ui/note-layer/index.ts"),
    ]).then(async ([{ start }, { modules }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { noteLayer }]) => {
      if (this.#closing) return;
      active.registerEditorExtension(noteLayer);
      const shell = this.shell = active.addChild(new Shell(active, modules, language));
      const services = await createHostServices({
        app: this.app,
        signal: this.#opening.signal,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        ...(this.setup.person !== undefined ? { person: this.setup.person } : {}),
      });
      if (this.#closing) {
        await services.dispose();
        return;
      }
      const pages = createObsidianPages({
        app: this.app,
        emit: (sig, change) => { services.bridge.emit(sig, change); },
        origins: services.files.origins,
        storage: () => this.#home?.host.local,
        registerEditorExtension: extension => active.registerEditorExtension(extension),
      });
      this.#services = services;
      this.#pages = pages;
      const tab = createObsidianSettingsTab(this.app, active, { device: {
        form: services.desktop ? "computer" : "phone",
        get carrier() { return services.surroundings.service.carrier; },
      } });
      active.register(() => tab.dispose());
      const layout = createObsidianLayoutHost(active, this.app, { desktop: services.desktop });
      active.register(() => layout.dispose());
      const setup = mergeSetup(this.setup, services), editor = this.#editor = createEditorServices(this.app, {
        registerEditorExtension: extension => active.registerEditorExtension(extension),
        report: (where, error) => {
          void this.#window?.ready.then(({ orbit }) => orbit.report(where, error), () => tell(failed));
        },
      });
      return { start, modules: [...services.modules, pages.module, ...modules], setup: { ...setup, services: [offer(transferHost, { open, inspect: () => gate.inspect() }), pages.entry, ...editor.entries, ...setup.services ?? [], shell.service, offer(settingsTab, { for: () => tab }), offer(layoutHost, layout)], refused: shell.refused }, services, pages, shell, editor };
    });
    const restart = () => {
      const previous = this.#window;
      this.running = undefined;
      this.services = undefined;
      this.pages = undefined;
      this.fields = undefined;
      this.shell?.detach();
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        const { start, modules, setup, services, pages, shell, editor } = runtime;
        this.#window = start(this.app, modules, setup, tell, { language, desktop: services.desktop, restart, get carrier() { return services.surroundings.service.carrier; } });
        const running = this.#home = await this.#window.ready;
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (!this.#closing && this.ready === opening) {
          shell.attach(running.orbit);
          running.orbit.me.items(startsWithOrbit, () => {});
          this.services = services;
          this.pages = pages;
          this.fields = editor.fields;
          await running.orbit.still();
          await (this.exportModule ? this.exportModule.follow(running.orbit) : this.#offerExport(running.orbit, active)).catch(error => { console.error(error); tell(exportFailed); });
          if (sleeping || life.signal.aborted || this.#closing || this.ready !== opening) return;
          if (earlier) {
            try { await gate.awake(); }
            catch (error) {
              console.error(error);
              tell({ zh: "未能读取旧版设置或添加快捷键，旧文件未改动。", en: "Could not read old settings or add shortcuts. Old files were not changed." });
            }
            if (sleeping || life.signal.aborted || this.#closing || this.ready !== opening) return;
            if (await gate.sleep(true)) return pause("list");
          }
          this.running = running;
          if (earlier && !this.transferSupport.carrierRunning?.()) {
            status({ zh: "新版同步未运行，查看详情", en: "Orbit sync is not running. Review" });
            tell(
              { zh: "新版同步未运行。", en: "Orbit sync is not running." },
              { label: { zh: "查看详情", en: "Review" }, onPress: open },
            );
          }
        }
      }).catch(async error => {
        if (this.#closing || this.ready !== opening) return;
        console.error(error);
        if (this.shell) this.shell.detach([failed.zh, failed.en]);
        tell(failed);
        await this.close();
      });
    };
    restart();
    await this.ready;
  }

  async #offerExport(orbit: Running["orbit"], active: Plugin) {
    const [{ loadExport }, { createObsidianExportAdapter }, { createObsidianWordAdapter }] = await Promise.all([
      import("./modules/index.ts"), import("./platform/export-adapter.ts"), import("./platform/word-adapter.ts"),
    ]);
    const { ExportModule } = await loadExport();
    if (this.#closing) return;
    this.exportModule = new ExportModule(createObsidianExportAdapter(active), createObsidianWordAdapter(active));
    await this.exportModule.follow(orbit);
    await this.exportModule?.start();
  }

  get exportPdf() { return this.exportModule?.pdf; }

  async runExport(input: ExportRunInput): Promise<ExportRunOutput> {
    if (!this.exportModule) throw new Error("Export has not started.");
    return this.exportModule.run(input);
  }

  override onExternalSettingsChange() { void this.exportModule?.onExternalSettingsChange(); }

  close(): Promise<void> {
    this.running = undefined;
    this.exportModule?.stop();
    this.exportModule = undefined;
    this.services = undefined;
    this.pages = undefined;
    this.fields = undefined;
    return this.#closing ??= (async () => {
      if (!this.#services) this.#opening.abort();
      try {
        await this.#services?.leaving.trigger();
      } finally {
        try { await this.#pages?.close(); }
        finally {
          this.#pages = undefined;
          this.#home = undefined;
          try { await this.#window?.close(); }
          finally {
            this.#editor?.dispose();
            this.#editor = undefined;
            await this.#services?.dispose();
            this.#services = undefined;
          }
        }
      }
    })();
  }

  override onunload() { return this.close(); }
}
