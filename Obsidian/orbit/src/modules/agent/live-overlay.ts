import type { GrowingAnswer, GrowingAnswers } from "../../contracts/docmodel.ts";
import type { Speaker } from "../../kernel/index.ts";

export interface OverlayAnchor {
  readonly file: string;
  readonly at: string;
  readonly since?: string | undefined;
  readonly where: "after" | "end";
}

export interface OverlayDeps {
  readonly signal: AbortSignal;
  readonly nextKey: () => string;
  readonly growing: () => Promise<GrowingAnswers | undefined>;
  readonly anchor: () => Promise<OverlayAnchor | null>;
  readonly canShow: () => Promise<boolean>;
  readonly canEdit: (caller: Speaker, anchor: OverlayAnchor) => boolean;
  readonly openCaller: () => Speaker | null;
  readonly onActive: (active: boolean) => void;
}

export class NoteOverlay {
  readonly #deps: OverlayDeps;
  #closed = false;
  #refused = false;
  #active: GrowingAnswer | null = null;
  #pushed = "";
  #latest = "";
  #pending: Promise<void> | null = null;
  #needsReopen = false;
  #shown = false;

  constructor(deps: OverlayDeps) {
    this.#deps = deps;
  }

  update(whole: string): void {
    if (this.#closed || this.#refused || this.#deps.signal.aborted) return;
    this.#latest = whole;
    if (!whole.trim()) {
      if (this.#active) this.#clearActive();
      return;
    }
    if (this.#active) {
      if (this.#active.state !== "open") {
        this.dropLost();
        return;
      }
      if (whole === this.#pushed) return;
      if (whole.startsWith(this.#pushed)) {
        const delta = whole.slice(this.#pushed.length);
        this.#pushed = whole;
        this.#active.push(delta);
        return;
      }
      this.#needsReopen = true;
      if (!this.#pending) this.#startOpen();
      return;
    }
    if (!this.#pending) this.#startOpen();
  }

  checkPrivacy(): void {
    if (this.#closed || this.#refused || (!this.#active && !this.#pending)) return;
    void this.#deps.canShow().then(allowed => {
      if (!allowed && !this.#closed) {
        this.#refused = true;
        this.#needsReopen = false;
        this.#clearActive();
      }
    }, () => {
      if (!this.#closed) {
        this.#refused = true;
        this.#needsReopen = false;
        this.#clearActive();
      }
    });
  }

  drop(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#needsReopen = false;
    this.#clearActive();
  }

  dropLost(): void {
    const active = this.#active;
    if (!active || active.state === "open") return;
    this.#refused = true;
    this.#clearActive();
  }

  #setActive(active: boolean): void {
    if (this.#shown === active) return;
    this.#shown = active;
    this.#deps.onActive(active);
  }

  #clearActive(): void {
    const active = this.#active;
    this.#active = null;
    this.#pushed = "";
    active?.drop();
    this.#setActive(false);
  }

  #startOpen(): void {
    this.#pending = this.#open().finally(() => {
      this.#pending = null;
      if (this.#closed || this.#deps.signal.aborted) {
        this.#clearActive();
        return;
      }
      if (this.#needsReopen && !this.#refused && this.#latest.trim()) {
        this.#needsReopen = false;
        this.#startOpen();
      }
    });
  }

  async #open(): Promise<void> {
    if (this.#closed || this.#refused || this.#deps.signal.aborted) return;
    let service: GrowingAnswers | undefined;
    let anchor: OverlayAnchor | null;
    try {
      if (!await this.#deps.canShow()) {
        this.#clearActive();
        this.#refused = true;
        return;
      }
      service = await this.#deps.growing();
      if (!service) {
        this.#clearActive();
        this.#refused = true;
        return;
      }
      anchor = await this.#deps.anchor();
    } catch {
      this.#clearActive();
      this.#refused = true;
      return;
    }
    if (!anchor) {
      this.#clearActive();
      this.#refused = true;
      return;
    }
    if (this.#closed || this.#refused || this.#deps.signal.aborted) return;
    const caller = this.#deps.openCaller();
    if (!caller) {
      this.drop();
      return;
    }
    if (!this.#deps.canEdit(caller, anchor)) {
      this.#clearActive();
      this.#refused = true;
      return;
    }
    this.#needsReopen = false;
    let begun: Awaited<ReturnType<GrowingAnswers["begin"]>>;
    try {
      begun = await service.begin(
        {
          file: anchor.file,
          at: anchor.at,
          ...(anchor.since !== undefined && { since: anchor.since }),
          where: anchor.where,
          key: this.#deps.nextKey(),
        },
        caller,
      );
    } catch {
      this.#clearActive();
      this.#refused = true;
      return;
    }
    if ("refused" in begun) {
      this.#clearActive();
      this.#refused = true;
      return;
    }
    if (this.#closed || this.#refused || this.#deps.signal.aborted) {
      begun.drop();
      this.#clearActive();
      return;
    }
    if (!this.#latest.trim()) {
      begun.drop();
      this.#clearActive();
      return;
    }
    if (begun.state === "dropped" || begun.state === "written") {
      begun.drop();
      this.#clearActive();
      this.#refused = true;
      return;
    }
    const previous = this.#active;
    const text = this.#latest;
    this.#needsReopen = false;
    this.#active = begun;
    this.#pushed = text;
    begun.push(text);
    previous?.drop();
    this.#setActive(true);
  }
}
