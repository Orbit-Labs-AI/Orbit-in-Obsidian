import {
  eraseDependents,
  eraseLimits,
  eraseRefusals,
  eraseStatusChanged,
  erased,
  unreachableLimits,
  type EraseDependentData,
  type EraseDependentResolver,
  type EraseRecordTarget,
  type ErasedNotice,
  type EraseScope,
  type ReviewedTarget,
  type eraseNow,
  type previewErase,
} from "../../../contracts/erase.ts";
import { syncChanged } from "../../../contracts/sync.ts";
import {
  kernelErase,
  Refusal,
  type ActId,
  type By,
  type Context,
  type Item,
  type Of,
  type Reach,
  type Read,
  type Revision,
  type Speaker,
} from "../../../kernel/index.ts";
import { countLocalCopies, eraseLocalCopies } from "./copies.ts";
import { createEraseScheduler } from "./schedule.ts";
import { eraseStatusOperation } from "./status.ts";

export function createStoreErase(context: Context) {
  const kernel = context.use(kernelErase);
  let dependentItems: readonly Item<EraseDependentData, EraseDependentResolver>[] = [];
  const scrubbing = new Set<ActId>();

  context.defer(context.items(eraseDependents, items => { dependentItems = items; }));

  const scrub = async (act: ActId, targets: readonly EraseRecordTarget[], signal: AbortSignal) => {
    const result = await eraseLocalCopies(context, targets, signal);
    signal.throwIfAborted();
    await kernel.copiesScrubbed(act);
    return result;
  };

  const queueScrub = (act: ActId, targets: readonly EraseRecordTarget[], notice?: ErasedNotice) => {
    if (scrubbing.has(act)) return;
    scrubbing.add(act);
    context.work.once("erase-copies:" + act, "soon", async () => {
      try {
        await scrub(act, targets, context.signal);
        if (notice) context.emit(erased, notice);
        context.emit(eraseStatusChanged, null);
      } finally { scrubbing.delete(act); }
    });
  };

  const resumeScrubs = () => {
    for (const [act, targets] of kernel.pendingCopyScrubs()) queueScrub(act, targets);
  };

  const resolveAttachments = async (targets: readonly { readonly of: string; readonly key: string }[]): Promise<string[]> => {
    const attachments = new Set<string>();
    const byCollection = new Map<string, string[]>();
    for (const target of targets) {
      const keys = byCollection.get(target.of) ?? [];
      keys.push(target.key);
      byCollection.set(target.of, keys);
    }
    for (const item of dependentItems) {
      const keys = byCollection.get(item.data.of);
      if (!keys?.length) continue;
      const resolver = item.code ?? await item.load();
      if (!resolver.attachments) continue;
      for (const hash of await resolver.attachments(keys)) attachments.add(hash);
    }
    return [...attachments];
  };

  const expandTargets = async (initial: readonly { readonly of: string; readonly key: string }[], reviewed = false) => {
    const ordered: { readonly of: string; readonly key: string; readonly dependent: boolean }[] = [];
    const seen = new Set<string>();
    const queue: { readonly of: string; readonly key: string }[] = [];
    for (const target of initial) {
      const id = target.of + "/" + target.key;
      if (seen.has(id)) continue;
      seen.add(id);
      ordered.push({ of: target.of, key: target.key, dependent: false });
      queue.push(target);
    }
    while (queue.length) {
      const batch = queue.splice(0, queue.length);
      const byCollection = new Map<string, string[]>();
      for (const target of batch) {
        const keys = byCollection.get(target.of) ?? [];
        keys.push(target.key);
        byCollection.set(target.of, keys);
      }
      for (const item of dependentItems) {
        const keys = byCollection.get(item.data.of);
        if (!keys?.length) continue;
        const resolver = item.code ?? await item.load();
        const found = await resolver.dependents(keys);
        for (const dep of found) {
          const id = dep.of + "/" + dep.key;
          if (seen.has(id)) continue;
          if (reviewed) throw new Refusal("stale", eraseRefusals.stale);
          seen.add(id);
          if (ordered.length >= eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
          ordered.push({ of: dep.of, key: dep.key, dependent: true });
          queue.push(dep);
        }
      }
    }
    return ordered;
  };

  const executeErase = async (
    input: { readonly scope: EraseScope; readonly targets: readonly ReviewedTarget[]; readonly by: By },
    fromSpeaker: Speaker | undefined,
    signal: AbortSignal,
  ): Promise<Of<typeof eraseNow.output>> => {
    if (!input.targets.length) throw new Refusal("empty", eraseRefusals.empty);
    if (input.targets.length > eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
    if (input.scope !== "private") throw new Refusal("mixed-scope", eraseRefusals["mixed-scope"]);
    const revisions = new Map<string, Revision>();
    const eraseTargets: EraseRecordTarget[] = [];
    for (const target of input.targets) {
      const id = target.of + "/" + target.key;
      if (revisions.has(id)) throw new Refusal("stale", eraseRefusals.stale);
      revisions.set(id, target.revision as Revision);
      eraseTargets.push({ in: target.of, id: target.key });
    }
    const attachments = await resolveAttachments(input.targets);
    await expandTargets(input.targets, true);
    let local: ActId | undefined;
    try {
      const result = await kernel.erase({
        scope: input.scope,
        targets: eraseTargets,
        by: input.by,
        revisions,
        attachments,
        onCommitted: act => { local = act; scrubbing.add(act); },
      }, fromSpeaker, signal);
      const { scrubbedCopies, purgedVersions } = await scrub(result.act, eraseTargets, signal);
      const notice = {
        act: result.act,
        scope: input.scope,
        targets: eraseTargets,
        at: new Date(context.now()).toISOString(),
      };
      context.emit(erased, notice, fromSpeaker);
      context.emit(eraseStatusChanged, null, fromSpeaker);
      return {
        act: result.act,
        erased: eraseTargets.length,
        rewrittenFiles: result.rewrittenFiles,
        pendingRemovals: result.pendingRemovals,
        scrubbedCopies,
        purgedVersions,
        removedAttachments: result.removedAttachments,
      };
    } finally {
      if (local) scrubbing.delete(local);
    }
  };

  const previewOperation: Read<Of<typeof previewErase.input>, Of<typeof previewErase.output>, never> = async (input, eye) => {
    if (!input.targets.length) throw new Refusal("empty", eraseRefusals.empty);
    if (input.targets.length > eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
    const targets = await expandTargets(input.targets);
    const extraAttachments = await resolveAttachments(targets);
    const inspected = await kernel.inspect(
      targets.map(({ of, key }) => ({ of, key })),
      eye.by,
      eye.readPrivate(),
    );
    const scopes = new Set(inspected.map(item => item.scope));
    if (scopes.size > 1) throw new Refusal("mixed-scope", eraseRefusals["mixed-scope"]);
    const scope: EraseScope = inspected[0]!.scope;
    if (scope !== "private") throw new Refusal("not-allowed", eraseRefusals["not-allowed"]);
    const allAttachments = new Set<string>(extraAttachments);
    const items = inspected.map((item, i) => {
      for (const hash of item.attachments) allAttachments.add(hash);
      return {
        of: item.of,
        key: item.key,
        label: item.label.slice(0, eraseLimits.maxLabel),
        revision: item.revision,
        dependent: targets[i]!.dependent,
      };
    });
    const eraseTargets: EraseRecordTarget[] = items.map(item => ({ in: item.of, id: item.key }));
    const localCopies = await countLocalCopies(context, eraseTargets, context.signal);
    const env = kernel.environment();
    const limits = unreachableLimits({ ...env, scope });
    return {
      scope,
      items,
      attachments: allAttachments.size,
      localCopies,
      limits: [...limits],
    };
  };

  const eraseOperation: Reach<Of<typeof eraseNow.input>, Of<typeof eraseNow.output>, never> = {
    async run(input, turn) {
      if (turn.by.agent || turn.by.person !== context.me || turn.via !== "window") {
        throw new Refusal("person-only", eraseRefusals["not-allowed"]);
      }
      return executeErase({ scope: input.scope, targets: input.targets, by: turn.by }, turn, turn.signal);
    },
  };

  const scheduler = createEraseScheduler(context, kernel,
    (input, _caller, signal) => executeErase(input, undefined, signal),
    targets => expandTargets(targets, true),
  );

  kernel.onErased(notice => queueScrub(notice.act, notice.targets, notice), context.signal);

  kernel.onRewriteStatus(() => {
    context.emit(eraseStatusChanged, null);
  }, context.signal);

  context.hear(syncChanged, () => {
    resumeScrubs();
    if (!kernel.erasedTargets().size) return;
    context.work.once("erase-sync-retry", "soon", async () => {
      const res = await kernel.redactOwn(context.signal);
      if (res.rewrittenFiles || res.removedFiles) context.emit(eraseStatusChanged, null);
    });
  });

  return {
    alarms() { resumeScrubs(); scheduler.alarms(); },
    operations: {
      previewErase: previewOperation,
      eraseNow: eraseOperation,
      scheduleErase: scheduler.operations.scheduleErase,
      cancelErase: scheduler.operations.cancelErase,
      eraseStatus: eraseStatusOperation(context, kernel),
    },
  };
}
