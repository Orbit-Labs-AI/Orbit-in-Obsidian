import { getLanguage, Notice, Platform, Plugin, requireApiVersion } from "obsidian";
import { beginBuild } from "./platform/services/system-build.ts";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { layoutHost } from "./contracts/layout.ts";
import { checkDiagrams, diagramFitWidth, diagramFullSizeButton, diagramHost, diagramOrbitTheme } from "./contracts/diagram.ts";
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
import type { ObsidianDiagramRuntime } from "./platform/diagram-adapter.ts";

export default class OrbitPlugin extends Plugin {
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
  #diagrams: ObsidianDiagramRuntime | undefined;
  #diagramStop: (() => void) | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const shown = new Set<string>();
    const tell = (words: Name) => {
      if (shown.has(words.en)) return;
      shown.add(words.en);
      if (this.shell) this.shell.say([words.zh, words.en]);
      else new Notice(words[language], 10000);
    };
    const missing = lacks();
    if (missing) return tell(missing);
    const updateProblem = { zh: "无法核实程序文件。如果 Orbit 启动不了，请用官方安装程序恢复。", en: "Could not verify the plugin files. If Orbit cannot start, use the official installer." };
    let boot: ReturnType<typeof beginBuild> | undefined;
    try { boot = beginBuild(this.app, this.manifest.version, requireApiVersion, !Platform.isMobile, this.#opening.signal); }
    catch { tell(updateProblem); }
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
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
      import("./platform/diagram-adapter.ts"),
    ]).then(async ([{ start }, { modules }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { noteLayer }, { createObsidianDiagramAdapter }]) => {
      if (this.#closing) return;
      this.registerEditorExtension(noteLayer);
      const shell = this.shell = this.addChild(new Shell(this, modules, language));
      if (boot) {
        const build = boot;
        const recovery = await build.recovery().catch(() => { tell(updateProblem); return "unavailable"; });
        if (recovery === "unavailable") return;
        if (recovery !== "start") {
          const resume = async () => {
            if (!await build.restart()) tell({ zh: "上个版本已恢复。保存工作后重启 Obsidian 即可使用。", en: "Previous build restored. Save your work and restart Obsidian to use it." });
          };
          if (recovery === "restored") await resume();
          else (await import("./ui/index.ts")).toast(shell.here, {
            key: "system.rollback", lasting: true,
            text: ["新版 Orbit 已有两次未能启动。要恢复上次可用的版本吗？", "Orbit failed to start twice. Restore the last working version?"],
            action: { label: ["恢复", "Restore"], onPress: async () => { await build.restore(); await resume(); } },
          });
          return;
        }
      }
      const services = await createHostServices({
        app: this.app,
        signal: this.#opening.signal,
        registerEditorExtension: extension => this.registerEditorExtension(extension),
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
        registerEditorExtension: extension => this.registerEditorExtension(extension),
      });
      this.#services = services;
      this.#pages = pages;
      const tab = createObsidianSettingsTab(this.app, this, { device: {
        form: services.desktop ? "computer" : "phone",
        get carrier() { return services.surroundings.service.carrier; },
      } });
      this.register(() => tab.dispose());
      const layout = createObsidianLayoutHost(this, this.app, { desktop: services.desktop });
      this.register(() => layout.dispose());
      const setup = mergeSetup(this.setup, services), editor = this.#editor = createEditorServices(this.app, {
        registerEditorExtension: extension => this.registerEditorExtension(extension),
        report: (where, error) => {
          void this.#window?.ready.then(({ orbit }) => orbit.report(where, error), () => tell(failed));
        },
      });
      const diagrams = this.#diagrams = createObsidianDiagramAdapter({
        app: this.app,
        getLanguage: () => services.surroundings.service.language,
        clipboard: services.clipboard,
      });
      diagrams.start();
      return { start, modules: [...services.modules, pages.module, ...modules], setup: { ...setup, services: [...boot ? [boot.entry] : [], pages.entry, offer(diagramHost, diagrams.host), ...editor.entries, ...setup.services ?? [], shell.service, offer(settingsTab, { for: () => tab }), offer(layoutHost, layout)], refused: shell.refused }, services, pages, shell, editor, diagrams };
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
        const { start, modules, setup, services, pages, shell, editor, diagrams } = runtime;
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
          this.running = running;
          this.#diagramStop?.();
          const syncDiagrams = () => diagrams.host.applySettings({
            orbitTheme: running.orbit.me.setting(diagramOrbitTheme),
            fitWidth: running.orbit.me.setting(diagramFitWidth),
            fullSizeButton: running.orbit.me.setting(diagramFullSizeButton),
          });
          syncDiagrams();
          this.#diagramStop = running.orbit.me.settings([diagramOrbitTheme, diagramFitWidth, diagramFullSizeButton], syncDiagrams);
          await (this.exportModule ? this.exportModule.follow(running.orbit) : this.#offerExport(running.orbit)).catch(error => { console.error(error); tell(exportFailed); });
        }
      }).catch(async error => {
        if (this.#closing || this.ready !== opening) return;
        console.error(error);
        if (this.shell) this.shell.detach([failed.zh, failed.en]);
        tell(failed);
        await this.close();
      });
      void opening.then(() => {
        if (!this.#closing && this.ready === opening && this.running?.orbit) return boot?.attached(true);
      }).catch(() => tell(updateProblem));
    };
    restart();
  }

  async #offerExport(orbit: Running["orbit"]) {
    const [{ loadExport }, { createObsidianExportAdapter }, { createObsidianWordAdapter }] = await Promise.all([
      import("./modules/index.ts"), import("./platform/export-adapter.ts"), import("./platform/word-adapter.ts"),
    ]);
    const { ExportModule } = await loadExport();
    if (this.#closing) return;
    this.exportModule = new ExportModule(createObsidianExportAdapter(this), createObsidianWordAdapter(this));
    await this.exportModule.follow(orbit);
    await this.exportModule?.start();
  }

  get exportPdf() { return this.exportModule?.pdf; }

  async checkDiagrams(target: string) {
    if (this.running) return (await this.running.orbit.me.call(checkDiagrams, { target })).out;
    if (this.#diagrams) return this.#diagrams.host.check(target);
    throw new Error("Diagrams has not started.");
  }

  async runExport(input: ExportRunInput): Promise<ExportRunOutput> {
    if (!this.exportModule) throw new Error("Export has not started.");
    return this.exportModule.run(input);
  }

  override onExternalSettingsChange() { void this.exportModule?.onExternalSettingsChange(); }

  close(): Promise<void> {
    this.running = undefined;
    this.#diagramStop?.();
    this.#diagramStop = undefined;
    this.#diagrams?.dispose();
    this.#diagrams = undefined;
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
