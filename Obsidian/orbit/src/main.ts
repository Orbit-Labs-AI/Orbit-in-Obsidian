import { getLanguage, Notice, Plugin } from "obsidian";
import type { Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";
import type { PagesRuntime } from "./platform/pages/obsidian.ts";
import type { HostServicesRuntime } from "./platform/services/obsidian.ts";

export default class OrbitPlugin extends Plugin {
  readonly setup: Setup = {};
  running: Running | undefined;
  services: HostServicesRuntime | undefined;
  pages: PagesRuntime | undefined;
  ready: Promise<void> | undefined;
  readonly #opening = new AbortController();
  #window: ReturnType<typeof start> | undefined;
  #services: HostServicesRuntime | undefined;
  #pages: PagesRuntime | undefined;
  #home: Running | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const shown = new Set<string>();
    const tell = (words: Name) => {
      if (!shown.has(words.en)) new Notice(words[language], 10000);
      shown.add(words.en);
    };
    const missing = lacks();
    if (missing) return tell(missing);
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    const loaded = Promise.all([
      import("./platform/host/start.ts"),
      import("./modules/index.ts"),
      import("./platform/services/obsidian.ts"),
      import("./platform/pages/obsidian.ts"),
    ]).then(async ([{ start }, { modules }, { createHostServices, mergeSetup }, { createObsidianPages }]) => {
      if (this.#closing) return;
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
      const setup = mergeSetup(this.setup, services);
      return { start, modules: [...services.modules, pages.module, ...modules], setup: { ...setup, services: [pages.entry, ...setup.services ?? []] }, services, pages };
    });
    const restart = () => {
      const previous = this.#window;
      this.running = undefined;
      this.services = undefined;
      this.pages = undefined;
      const opening = this.ready = loaded.then(async runtime => {
        if (!runtime || this.#closing || this.ready !== opening) return;
        if (previous) {
          await runtime.services.leaving.trigger();
          await previous.close();
        }
        if (this.#closing || this.ready !== opening) return;
        const { start, modules, setup, services, pages } = runtime;
        this.#window = start(this.app, modules, setup, tell, { language, desktop: services.desktop, restart });
        const running = this.#home = await this.#window.ready;
        if (this.#closing || this.ready !== opening) return;
        await services.attach(running.orbit);
        if (!this.#closing && this.ready === opening) {
          this.services = services;
          this.pages = pages;
          this.running = running;
        }
      }).catch(async () => {
        if (this.#closing || this.ready !== opening) return;
        tell(failed);
        await this.close();
      });
    };
    restart();
  }

  close(): Promise<void> {
    this.running = undefined;
    this.services = undefined;
    this.pages = undefined;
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
            await this.#services?.dispose();
            this.#services = undefined;
          }
        }
      }
    })();
  }

  override onunload() { return this.close(); }
}
