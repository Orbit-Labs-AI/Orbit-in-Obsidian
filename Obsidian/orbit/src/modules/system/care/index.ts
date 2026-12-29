import { careContract, cleanupDialog, cleanupRefusals, deviceIndexes, type IndexRebuild } from "../../../contracts/system-care.ts";
import { diagnostic } from "../../../contracts/system.ts";
import { Refusal, type Context, type Implementation, type Speaker } from "../../../kernel/index.ts";

const { stale, failed } = cleanupRefusals;
const lifetime = 120_000;

export function careHandlers(context: Context, _caller: Speaker): Implementation<{ id: "system" } & typeof careContract> {
  const plans = new Map<string, { owner: string; at: number; rebuild: IndexRebuild["rebuild"] }>();
  const forget = (id: string) => { plans.delete(id); };
  context.defer(() => plans.clear());
  return {
    operations: {
      async inspectCleanup(_, eye) {
        const { rebuild, ...summary } = await context.use(deviceIndexes).inspect(eye.signal);
        eye.signal.throwIfAborted();
        if (!eye.by.agent) {
          if (plans.size >= 8) forget(plans.keys().next().value!);
          plans.set(summary.preview, { owner: eye.by.person, at: context.now(), rebuild });
        }
        return summary;
      },
      cleanDevice: {
        async run({ preview }, turn) {
          const plan = plans.get(preview);
          forget(preview);
          const now = context.now();
          try {
            if (!plan || plan.owner !== turn.by.person || now < plan.at || now - plan.at >= lifetime) throw new Refusal("stale", stale);
            const read = await plan.rebuild(turn.signal);
            context.emit(diagnostic, { step: "system.clean", level: "info" }, turn);
            return { read };
          } catch (error) {
            const changed = error instanceof Refusal && error.code === "stale";
            if (!turn.signal.aborted) context.emit(diagnostic, { step: "system.clean", level: changed ? "refused" : "error" }, turn);
            throw changed ? new Refusal("stale", stale) : new Refusal("failed", failed);
          }
        },
      },
    },
    gives: {
      "system.care": (_, show) => show(context.has(deviceIndexes) ? [{
        kind: "item", id: "system.show-cleanup", icon: cleanupDialog.icon, name: cleanupDialog.name,
        acts: [{ opens: cleanupDialog, name: { zh: "预览", en: "Review" } }],
      }] : []),
      "system.review-cleanup": async (screen, stay) => {
        (await import("./screen.ts")).reviewCleanup(screen, stay, forget);
      },
    },
  };
}
