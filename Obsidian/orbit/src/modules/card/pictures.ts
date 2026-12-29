import type { Web } from "../../contracts/services.ts";
import { Refusal, type Gesture } from "../../kernel/index.ts";
import { state, type Live, type State } from "../../ui/component.ts";
import type { CardPicture } from "./parts.ts";

const LIMIT = 50 * 1024 * 1024;

export class Pictures {
  readonly #views = new Map<string, State<CardPicture>>();
  readonly #saved = new Map<string, { src: string; size: number }>();
  readonly #running = new Map<string, Promise<boolean>>();
  readonly #stop = new AbortController();
  #bytes = 0;

  view(url: string): Live<CardPicture> {
    const saved = this.#saved.get(url);
    if (saved) {
      this.#saved.delete(url);
      this.#saved.set(url, saved);
    }
    return this.#view(url);
  }

  #view(url: string): State<CardPicture> {
    let view = this.#views.get(url);
    if (!view) {
      view = state<CardPicture>({ is: "press" });
      this.#views.set(url, view);
    }
    return view;
  }

  load(url: string, web: Web, press?: Gesture): Promise<boolean> {
    if (this.#stop.signal.aborted || !web.online || (web.needsPress && !press)) return Promise.resolve(false);
    if (this.view(url).peek().is === "shown") return Promise.resolve(true);
    const active = this.#running.get(url);
    if (active) return active;
    const pending = this.#fetch(url, web, press).finally(() => this.#running.delete(url));
    this.#running.set(url, pending);
    return pending;
  }

  async #fetch(url: string, web: Web, press?: Gesture): Promise<boolean> {
    const view = this.#view(url);
    view.value = { is: "loading" };
    try {
      const response = await web.fetch({ kind: "picture", url, most: 8 * 1024 * 1024, press }, this.#stop.signal);
      if (this.#stop.signal.aborted) return false;
      const type = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? "";
      if (response.status !== 200 || !/^image\/(?:png|jpeg|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(type)) {
        view.value = { is: "failed" };
        return false;
      }
      const blob = new Blob([response.body.slice()], { type });
      const src = URL.createObjectURL(blob);
      this.#saved.set(url, { src, size: blob.size });
      this.#bytes += blob.size;
      view.value = { is: "shown", src };
      for (const [key, old] of this.#saved) {
        if (this.#bytes <= LIMIT) break;
        this.#bytes -= old.size;
        URL.revokeObjectURL(old.src);
        this.#saved.delete(key);
        this.#view(key).value = { is: "press" };
      }
      return true;
    } catch (error) {
      view.value = { is: error instanceof Refusal && error.code === "person-only" ? "press" : "failed" };
      return false;
    }
  }

  dispose(): void {
    this.#stop.abort();
    for (const { src } of this.#saved.values()) URL.revokeObjectURL(src);
    this.#saved.clear();
    this.#views.clear();
    this.#bytes = 0;
  }
}
