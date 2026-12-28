import { getLanguage, Notice, Plugin } from "obsidian";
import type { Module, Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { ObsidianPagesController } from "./platform/pages/obsidian.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";

export default class OrbitPlugin extends Plugin {
  readonly modules: readonly Module[] = [];
  readonly setup: Setup = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  pages: ObsidianPagesController | undefined;
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: ObsidianPagesController | undefined;
  #pagesLifetime: AbortController | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const tell = (words: Name) => { new Notice(words[language], 10000); };
    const missing = lacks();
    if (missing) return tell(missing);
    const [{ start }, { createHostServices, mergeSetup }, { createObsidianPages }, { pages: pagesToken }, { clock }, { offer }] = await Promise.all([
      import("./platform/host/start.ts"),
      import("./platform/services/obsidian.ts"),
      import("./platform/pages/obsidian.ts"),
      import("./platform/pages/contract.ts"),
      import("./platform/host/clock.ts"),
      import("./kernel/index.ts"),
    ]);
    if (this.#closing) return;
    const services = await createHostServices({
      app: this.app,
      ...(this.setup.person !== undefined ? { person: this.setup.person } : {}),
    });
    if (this.#closing) {
      await services.dispose();
      return;
    }
    const pagesLifetime = new AbortController();
    const pagesCtrl = createObsidianPages({
      app: this.app,
      clock: clock(window, document, pagesLifetime.signal),
      emit: (sig, change) => { services.bridge.emit(sig, change); },
      origins: services.files.origins,
      registerEditorExtension: ext => this.registerEditorExtension(ext),
      signal: pagesLifetime.signal,
    });
    this.#services = services;
    this.#pages = pagesCtrl;
    this.#pagesLifetime = pagesLifetime;
    const baseSetup = mergeSetup(this.setup, services);
    const setupWithPages: Setup = {
      ...baseSetup,
      services: [offer(pagesToken, pagesCtrl.service), ...(baseSetup.services ?? [])],
    };
    this.#window = start(this.app, [...services.modules, ...this.modules], setupWithPages, tell);
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    try {
      const running = await this.#window.ready;
      if (this.#closing) return;
      await services.attach(running.orbit);
      if (!this.#closing) {
        this.services = services;
        this.pages = pagesCtrl;
        this.running = running;
      }
    } catch (error) {
      if (this.#closing) return;
      await this.close();
      tell(failed);
      throw error;
    }
  }

  close(): Promise<void> {
    this.running = undefined;
    this.services = undefined;
    this.pages = undefined;
    return this.#closing ??= (async () => {
      try {
        await this.#services?.leaving.trigger();
      } catch {}
      try {
        await this.#window?.close();
      } finally {
        this.#pagesLifetime?.abort();
        this.#pages?.dispose();
        this.#pages = undefined;
        this.#pagesLifetime = undefined;
        await this.#services?.dispose();
        this.#services = undefined;
      }
    })();
  }

  override onunload() { return this.close(); }
}
