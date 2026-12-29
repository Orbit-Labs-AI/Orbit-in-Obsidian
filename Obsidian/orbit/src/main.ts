import { getLanguage, Notice, Plugin } from "obsidian";
import { enableObsidianSyncOtherTypes, openObsidianSyncSettings, type ObsidianSyncReport } from "./contracts/obsidian-sync.ts";
import { settingsTab, startsWithOrbit } from "./contracts/config.ts";
import { layoutHost } from "./contracts/layout.ts";
import { storeInspection } from "./contracts/store.ts";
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
  #clearWarning: (() => void) | undefined;

  #watchSync(shell: Shell, services: HostServicesRuntime, language: "zh" | "en") {
    const warning = shell.host.pageWarning;
    if (!warning) return;
    let told = false, notice: Notice | undefined;
    const clear = () => { notice?.hide(); notice = undefined; warning.value = null; };
    const update = (report: ObsidianSyncReport) => {
      if (!report.otherTypesOff && notice) { notice.hide(); notice = undefined; }
      if (report.phase !== "failed" && report.phase !== "paused") return clear();
      const action = report.canEnableOtherTypes ? enableObsidianSyncOtherTypes : report.canOpenSettings ? openObsidianSyncSettings : null;
      if (report.otherTypesOff && !told) {
        told = true;
        notice = new Notice(report.summary[language], 10_000);
      }
      const shown = warning.peek();
      if (shown?.text[1] === report.summary.en && shown.action?.label[1] === action?.name.en) return;
      warning.value = {
        text: [report.summary.zh, report.summary.en],
        ...action && { action: {
          label: [action.name.zh, action.name.en],
          onPress: ({ event }) => {
            const press = shell.pressed(event);
            if (press && this.running) return this.running.orbit.me.call(action, {}, { press });
          },
        } },
      };
    };
    const stop = services.obsidianSync.watch(update);
    const active = this.app.workspace.on("active-leaf-change", () => services.obsidianSync.refreshOnline());
    this.#clearWarning = () => { this.app.workspace.offref(active); stop(); clear(); };
    update(services.obsidianSync.inspect());
  }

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
    ]).then(async ([{ start }, { modules, inspectOrbitStore }, { createHostServices, mergeSetup }, { createObsidianPages }, { Shell }, { createEditorServices }, { createObsidianSettingsTab }, { createObsidianLayoutHost }, { noteLayer }, { createObsidianDiagramAdapter }]) => {
      if (this.#closing) return;
      this.registerEditorExtension(noteLayer);
      const shell = this.shell = this.addChild(new Shell(this, modules, language));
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
      this.#watchSync(shell, services, language);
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
      const allModules = [...services.modules, pages.module, ...modules];
      const legacyPaths: readonly string[] = ["Collaboration", "Agent/collaboration", "Orbit/data", "Orbit/store.json"];
      const storeService = offer(storeInspection, inspectOrbitStore(
        () => this.#home,
        allModules,
        async () => {
          const checks = await Promise.all(legacyPaths.map(async p => (await this.app.vault.adapter.exists(p)) ? p : null));
          return checks.filter((p): p is string => p !== null);
        },
      ));
      return { start, modules: allModules, setup: { ...setup, services: [pages.entry, offer(diagramHost, diagrams.host), ...editor.entries, ...setup.services ?? [], shell.service, offer(settingsTab, { for: () => tab }), offer(layoutHost, layout), storeService], refused: shell.refused }, services, pages, shell, editor, diagrams };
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
        this.#window = start(this.app, modules, setup, tell, { language, desktop: services.desktop, sync: services.obsidianSync, restart, get carrier() { return services.surroundings.service.carrier; } });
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
    this.#clearWarning?.();
    this.#clearWarning = undefined;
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
