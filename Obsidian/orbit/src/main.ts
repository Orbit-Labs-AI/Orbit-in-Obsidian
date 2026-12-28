import { getLanguage, Notice, Plugin } from "obsidian";
import type { Name, Setup } from "./kernel/index.ts";
import { lacks } from "./platform/host/clock.ts";
import type { Running, start } from "./platform/host/start.ts";
import type { FieldsService } from "./contracts/editor.ts";
import { failed } from "./platform/host/messages.ts";
import { createEditorServices } from "./ui/editor-fields.ts";

export default class OrbitPlugin extends Plugin {
  readonly setup: Setup = {};
  running: Running | undefined;
  fields: FieldsService | undefined;
  ready: Promise<void> | undefined;
  #window: ReturnType<typeof start> | undefined;
  #disposeEditor: (() => void) | undefined;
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
    const loaded = Promise.all([import("./platform/host/start.ts"), import("./modules/index.ts")]);
    const restart = () => {
      const previous = this.#window;
      this.#disposeEditor?.();
      this.#disposeEditor = undefined;
      this.running = undefined;
      this.fields = undefined;
      const opening = this.ready = loaded.then(async ([{ start }, { modules }]) => {
        await previous?.close();
        if (this.#closing) return;
        const editorServices = createEditorServices(this.app);
        this.#disposeEditor = editorServices.dispose;
        const setup: Setup = {
          ...this.setup,
          services: [...editorServices.entries, ...(this.setup.services ?? [])],
        };
        this.#window = start(this.app, modules, setup, tell, { language, restart });
        const running = await this.#window.ready;
        if (!this.#closing && this.ready === opening) {
          this.running = running;
          this.fields = editorServices.fields;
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
    this.fields = undefined;
    this.#disposeEditor?.();
    this.#disposeEditor = undefined;
    return this.#closing ??= this.#window?.close() ?? Promise.resolve();
  }

  override onunload() { return this.close(); }
}
