import { archivedPath, fileRegister, noteScope, pagePrivacy } from "../../contracts/document.ts";
import { transferGuard } from "../../contracts/guard.ts";
import { shareWriting } from "../../contracts/metrics.ts";
import type { Context, Look } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { classifyTarget } from "../../shared/privacy.ts";

export const titleOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/i, "");

export class Scope {
  readonly #context: Context;
  readonly #register;
  readonly #guard;
  readonly #scope;
  revision = 0;

  constructor(context: Context, changed: () => void) {
    this.#context = context;
    this.#register = watchPoint(context, fileRegister);
    this.#guard = watchPoint(context, transferGuard);
    let stop: (() => void) | undefined;
    this.#scope = watchPoint(context, noteScope, scope => {
      stop?.();
      stop = scope?.watch(() => { this.revision++; changed(); });
    });
    context.defer(() => stop?.());
  }

  get ready() {
    return Promise.all([this.#register.ready, this.#guard.ready, this.#scope.ready]);
  }

  get sharing() {
    return this.#context.workspace.kind !== "team" || this.#context.setting(shareWriting);
  }

  kind(path: string, bytes = 0) {
    if (!path || /(?:^|[\\/])\.|^Orbit(?:-Ob)?[\\/]|(?:^|[\\/])(?:个人看板\.md|orbit-member-folder\.json)$|\.excalidraw\.md$/i.test(path)) return;
    if (this.#scope.now ? this.#scope.now.why(path) : archivedPath(path)) return;
    if (!/\.md$/i.test(path)) return "attachment";
    if (bytes <= 1_048_576) return "note";
  }

  apart(path: string, eye: Look = this.#context) {
    if (!this.sharing) return true;
    const workspace = this.#context.workspace;
    const register = this.#register.now, key = register?.keyOf(path, eye);
    if (key && classifyTarget(workspace, register, key, undefined, eye) !== "shared") return true;
    const guard = this.#guard.now ?? (register && { privacy: (name: string) => register.privacy(name, eye) });
    return pagePrivacy(workspace, path, guard) !== "shared";
  }
}
