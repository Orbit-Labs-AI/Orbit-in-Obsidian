/** A piece of Markdown that is shown, as `editor.fields` gives it. */
export interface Piece { update(text: string): Promise<void>; unload(): void }

/** Draws an answer that grows: blocks that are complete stay as they are, only what has changed is drawn again. */
export class GrowingText {
  readonly #box: HTMLElement;
  readonly #show: (parent: HTMLElement, text: string) => Piece;
  readonly #grown: () => void;
  readonly #pieces: { text: string; readonly piece: Piece }[] = [];
  #isOver = false;
  constructor(box: HTMLElement, show: (parent: HTMLElement, text: string) => Piece, grown: () => void) { this.#box = box; this.#show = show; this.#grown = grown; }

  draw(blocks: readonly string[]) {
    if (this.#isOver) return;
    blocks.forEach((text, i) => {
      const old = this.#pieces[i];
      if (!old) this.#pieces.push({ text, piece: this.#show(this.#box, text) });
      else if (old.text !== text) { old.text = text; void old.piece.update(text).then(this.#grown); }
    });
    for (const { piece } of this.#pieces.splice(blocks.length)) piece.unload();
    this.#grown();
  }
  end() {
    this.#isOver = true;
    for (const { piece } of this.#pieces.splice(0)) piece.unload();
  }
}
