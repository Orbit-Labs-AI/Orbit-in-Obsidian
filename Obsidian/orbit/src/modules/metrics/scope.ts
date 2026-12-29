import { archivedPath, fileRegister, noteScope, pagePrivacy } from "../../contracts/document.ts";
import { transferGuard } from "../../contracts/guard.ts";
import { shareWriting } from "../../contracts/metrics.ts";
import type { Context, Look } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { classifyTarget } from "../../shared/privacy.ts";

export const titleOf = (path: string) => path.split("/").at(-1)!.replace(/\.md$/i, "");

export function writingPolicy(context: Context) {
  const guard = watchPoint(context, transferGuard);
  return {
    guard,
    get sharing() {
      return context.workspace.kind !== "team" || (guard.now?.privacyReady === true && context.setting(shareWriting));
    },
  };
}

export type WritingPolicy = ReturnType<typeof writingPolicy>;

export class Scope {
  readonly #context: Context;
  readonly #register;
  readonly #policy: WritingPolicy;
  readonly #scope;
  revision = 0;

  constructor(context: Context, policy: WritingPolicy, changed: () => void) {
    this.#context = context;
    this.#register = watchPoint(context, fileRegister);
    this.#policy = policy;
    let stop: (() => void) | undefined;
    this.#scope = watchPoint(context, noteScope, scope => {
      stop?.();
      stop = scope?.watch(() => { this.revision++; changed(); });
    });
    context.defer(() => stop?.());
  }

  get ready() {
    return Promise.all([this.#register.ready, this.#policy.guard.ready, this.#scope.ready]);
  }

  get sharing() {
    return this.#policy.sharing;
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
    if (pagePrivacy(workspace, path, this.#policy.guard.now) !== "shared") return true;
    const register = this.#register.now, key = register?.keyOf(path, eye);
    return !!key && classifyTarget(workspace, register, key, undefined, eye) !== "shared";
  }
}
