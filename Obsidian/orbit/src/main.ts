import { getLanguage, Notice, Plugin } from "obsidian";
import type { Module, Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import { failed } from "./platform/host/messages.ts";

export default class OrbitPlugin extends Plugin {
  readonly modules: readonly Module[] = [];
  readonly setup: Setup = {};
  running: Running | undefined;
  #window: ReturnType<typeof start> | undefined;
  #closing: Promise<void> | undefined;

  override async onload() {
    const language = getLanguage().startsWith("zh") ? "zh" : "en";
    const tell = (words: Name) => { new Notice(words[language], 10000); };
    const missing = lacks();
    if (missing) return tell(missing);
    const { start } = await import("./platform/host/start.ts");
    if (this.#closing) return;
    this.#window = start(this.app, this.modules, this.setup, tell);
    this.registerEvent(this.app.workspace.on("quit", tasks => tasks.add(() => this.close())));
    try {
      const running = await this.#window.ready;
      if (!this.#closing) this.running = running;
    } catch (error) {
      if (this.#closing) return;
      await this.close();
      tell(failed);
      throw error;
    }
  }

  close(): Promise<void> {
    this.running = undefined;
    return this.#closing ??= this.#window?.close() ?? Promise.resolve();
  }

  override onunload() { return this.close(); }
}
