import { comments, threads } from "../../../contracts/comment.ts";
import { identityChanged, identityReads, type IdentityForCore } from "../../../contracts/identity.ts";
import { maintainers, type Maintainers } from "../../../contracts/maintainers.ts";
import { tasks } from "../../../contracts/task.ts";
import type { Context, KernelErase } from "../../../kernel/index.ts";

const content = new Set([tasks.id, comments.id, threads.id]);

export function sharedErase(context: Context, kernel: KernelErase): void {
  let roster: Maintainers | undefined, identity: IdentityForCore | undefined;
  let stop: (() => void) | undefined;
  const changed = kernel.share({
    allows: of => content.has(of),
    maintains: person => roster?.maintains(person) ?? null,
    vouches: (key, device, person) => identity?.vouches(key, device, person) === true,
    isCurrent: () => identity?.isCurrent?.() !== false,
    wasVouched: (key, device, person) => identity?.wasVouched ? identity.wasVouched(key, device, person) === true : identity?.vouches(key, device, person) === true,
  }, context.signal);
  context.defer(context.items(maintainers, ([item]) => {
    stop?.();
    roster = item?.code;
    stop = roster?.watch(changed);
    changed();
  }));
  context.defer(() => stop?.());
  context.defer(context.items(identityReads, ([item]) => { identity = item?.code; changed(); }));
  context.hear(identityChanged, changed);
}
