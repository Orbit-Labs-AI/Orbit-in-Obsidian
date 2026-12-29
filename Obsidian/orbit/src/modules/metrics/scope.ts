import { archivedPath, fileRegister, noteScope, pagePrivacy, type FileRegister, type NoteScope } from "../../contracts/document.ts";
import { transferGuard, type Guard } from "../../contracts/guard.ts";
import { shareWriting } from "../../contracts/metrics.ts";
import type { Context, Look } from "../../kernel/index.ts";
import { classifyTarget } from "../../shared/privacy.ts";

export const titleOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/i, "");

export class Scope {
  readonly #context: Context;
  #register: FileRegister | undefined;
  #guard: Guard | undefined;
  #scope: NoteScope | undefined;
  #stop: (() => void) | undefined;
  revision = 0;

  constructor(context: Context, changed: () => void) {
    this.#context = context;
    context.defer(context.items(fileRegister, items => { this.#register = items[0]?.code; }));
    context.defer(context.items(transferGuard, items => { this.#guard = items[0]?.code; }));
    context.defer(context.items(noteScope, items => {
      const scope = items[0]?.code;
      if (scope === this.#scope) return;
      this.#stop?.();
      this.#scope = scope;
      this.#stop = scope?.watch(() => { this.revision++; changed(); });
    }));
    context.defer(() => this.#stop?.());
  }

  get sharing() {
    return this.#context.workspace.kind !== "team" || this.#context.setting(shareWriting);
  }

  kind(path: string, bytes = 0) {
    if (!path || /(?:^|[\\/])\.|^Orbit(?:-Ob)?[\\/]|(?:^|[\\/])(?:个人看板\.md|orbit-member-folder\.json)$|\.excalidraw\.md$/i.test(path)) return;
    if (this.#scope ? this.#scope.why(path) : archivedPath(path)) return;
    if (!/\.md$/i.test(path)) return "attachment";
    if (bytes <= 1_048_576) return "note";
  }

  apart(path: string, eye: Look = this.#context) {
    if (!this.sharing) return true;
    const workspace = this.#context.workspace;
    const register = this.#register, key = register?.keyOf(path, eye);
    if (key && classifyTarget(workspace, register, key, undefined, eye) !== "shared") return true;
    const guard = this.#guard ?? (register && { privacy: (name: string) => register.privacy(name, eye) });
    return pagePrivacy(workspace, path, guard) !== "shared";
  }
}
