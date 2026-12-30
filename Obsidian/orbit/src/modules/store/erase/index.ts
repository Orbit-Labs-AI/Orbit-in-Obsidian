import {
  eraseDependents,
  eraseLimits,
  eraseNow,
  eraseRefusals,
  eraseStatusChanged,
  erased,
  unreachableLimits,
  type EraseDependentData,
  type EraseDependentResolver,
  type EraseOwnStaying,
  type EraseRecordTarget,
  type ErasedNotice,
  type EraseScope,
  type EraseStayingDetail,
  type EraseStayingKind,
  type EraseStayingNotice,
  type EraseStayingReason,
  type ReviewedTarget,
  type TargetRef,
  type openErase,
  type previewErase,
} from "../../../contracts/erase.ts";
import { syncChanged } from "../../../contracts/sync.ts";
import {
  kernelErase,
  Refusal,
  type ActId,
  type AnyCollection,
  type By,
  type Context,
  type Eye,
  type Item,
  type Of,
  type Reach,
  type Read,
  type Revision,
  type Speaker,
} from "../../../kernel/index.ts";
import { screens, type From } from "../../../ui/index.ts";
import { countLocalCopies, eraseLocalCopies } from "./copies.ts";
import { openEraseConfirm, reviewedErase } from "./dialog.ts";
import { createEraseScheduler } from "./schedule.ts";
import { sharedErase } from "./shared.ts";
import { eraseStatusOperation } from "./status.ts";

export function createStoreErase(context: Context) {
  const kernel = context.use(kernelErase);
  sharedErase(context, kernel);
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

  const keysForResolver = (
    item: Item<EraseDependentData, EraseDependentResolver>,
    batch: readonly TargetRef[],
    byCollection: ReadonlyMap<string, readonly string[]>,
  ): readonly string[] => item.data.of === "*" ? batch.map(t => t.key) : (byCollection.get(item.data.of) ?? []);

  const groupByCollection = (targets: readonly TargetRef[]): Map<string, string[]> => {
    const byCollection = new Map<string, string[]>();
    for (const target of targets) {
      const keys = byCollection.get(target.of) ?? [];
      keys.push(target.key);
      byCollection.set(target.of, keys);
    }
    return byCollection;
  };

  const resolveAttachments = async (targets: readonly TargetRef[]): Promise<string[]> => {
    const attachments = new Set<string>();
    const byCollection = groupByCollection(targets);
    for (const item of dependentItems) {
      const keys = keysForResolver(item, targets, byCollection);
      if (!keys.length) continue;
      const resolver = item.code ?? await item.load();
      if (!resolver.attachments) continue;
      for (const hash of await resolver.attachments(keys)) attachments.add(hash);
    }
    return [...attachments];
  };

  const discoverDependents = async (initial: readonly TargetRef[]): Promise<{
    readonly primary: readonly TargetRef[];
    readonly dependents: readonly TargetRef[];
  }> => {
    const primary: TargetRef[] = [];
    const dependents: TargetRef[] = [];
    const seen = new Set<string>();
    const queue: TargetRef[] = [];
    for (const target of initial) {
      const id = target.of + "/" + target.key;
      if (seen.has(id)) continue;
      seen.add(id);
      primary.push({ of: target.of, key: target.key });
      queue.push({ of: target.of, key: target.key });
    }
    while (queue.length) {
      const batch = queue.splice(0, queue.length);
      const byCollection = groupByCollection(batch);
      for (const item of dependentItems) {
        const keys = keysForResolver(item, batch, byCollection);
        if (!keys.length) continue;
        const resolver = item.code ?? await item.load();
        const found = await resolver.dependents(keys);
        for (const dep of found) {
          const id = dep.of + "/" + dep.key;
          if (seen.has(id)) continue;
          seen.add(id);
          const ref = { of: dep.of, key: dep.key };
          dependents.push(ref);
          queue.push(ref);
        }
      }
    }
    return { primary, dependents };
  };

  const describeStaying = async (targets: readonly TargetRef[]): Promise<Map<string, EraseStayingDetail>> => {
    const details = new Map<string, EraseStayingDetail>();
    if (!targets.length) return details;
    for (const item of dependentItems) {
      const matched = item.data.of === "*" ? targets : targets.filter(t => t.of === item.data.of);
      if (!matched.length) continue;
      const resolver = item.code ?? await item.load();
      if (!resolver.describeStaying) continue;
      for (const detail of await resolver.describeStaying(matched)) {
        details.set(detail.of + "/" + detail.key, detail);
      }
    }
    return details;
  };

  const collectOwnStaying = async (targets: readonly TargetRef[], erasing: ReadonlySet<string>, allowPrivate: boolean): Promise<readonly EraseOwnStaying[]> => {
    const out: EraseOwnStaying[] = [];
    const byCollection = groupByCollection(targets);
    for (const item of dependentItems) {
      const keys = keysForResolver(item, targets, byCollection);
      if (!keys.length) continue;
      const resolver = item.code ?? await item.load();
      if (!resolver.staying) continue;
      for (const entry of await resolver.staying(keys, erasing, allowPrivate)) {
        if (entry.count > 0) out.push(entry);
      }
    }
    return out;
  };

  const inspectOne = async (target: TargetRef, by: By, allowPrivate: boolean) => {
    try {
      const [inspected] = await kernel.inspect([target], by, allowPrivate);
      return inspected ? { ok: true as const, item: inspected } : { ok: false as const };
    } catch (error) {
      if (error instanceof Refusal && error.code === "not-allowed") return { ok: false as const };
      throw error;
    }
  };

  const verifyReviewedDependents = async (
    targets: readonly TargetRef[],
    scope: EraseScope,
    by: By,
    allowPrivate: boolean,
    reviewedStaying?: readonly TargetRef[],
  ): Promise<void> => {
    const { dependents } = await discoverDependents(targets);
    const unreviewed = dependents.filter(dep => !kernel.isErased(dep.of, dep.key));
    if (!unreviewed.length) return;
    const erasableUnreviewed: TargetRef[] = [];
    const stayingUnreviewed: TargetRef[] = [];
    for (const dep of unreviewed) {
      const checked = await inspectOne(dep, by, allowPrivate);
      if (checked.ok && checked.item.scope === scope) erasableUnreviewed.push(dep);
      else stayingUnreviewed.push(dep);
    }
    const details = await describeStaying(stayingUnreviewed);
    const keptContainers = new Set<string>();
    for (const detail of details.values()) {
      for (const keep of detail.keep ?? []) keptContainers.add(keep.of + "/" + keep.key);
    }
    for (const dep of erasableUnreviewed) {
      if (!keptContainers.has(dep.of + "/" + dep.key)) {
        throw new Refusal("stale", eraseRefusals.stale);
      }
    }
    if (reviewedStaying !== undefined) {
      const allowedStaying = new Set(reviewedStaying.map(t => t.of + "/" + t.key));
      for (const dep of unreviewed) {
        if (!allowedStaying.has(dep.of + "/" + dep.key)) {
          throw new Refusal("stale", eraseRefusals.stale);
        }
      }
    }
  };

  const executeErase = async (
    input: { readonly scope: EraseScope; readonly targets: readonly ReviewedTarget[]; readonly staying?: readonly TargetRef[] | undefined; readonly by: By },
    fromSpeaker: Speaker | undefined,
    signal: AbortSignal,
  ): Promise<Of<typeof eraseNow.output>> => {
    if (!input.targets.length) throw new Refusal("empty", eraseRefusals.empty);
    if (input.targets.length > eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
    const revisions = new Map<string, Revision>();
    const eraseTargets: EraseRecordTarget[] = [];
    for (const target of input.targets) {
      const id = target.of + "/" + target.key;
      if (revisions.has(id)) throw new Refusal("stale", eraseRefusals.stale);
      revisions.set(id, target.revision as Revision);
      eraseTargets.push({ in: target.of, id: target.key });
    }
    const attachments = input.scope === "private" ? await resolveAttachments(input.targets) : [];
    await verifyReviewedDependents(input.targets, input.scope, input.by, true, input.staying);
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

  const previewTargets = async (input: Of<typeof previewErase.input>, eye: Eye): Promise<Of<typeof previewErase.output>> => {
    if (!input.targets.length) throw new Refusal("empty", eraseRefusals.empty);
    if (input.targets.length > eraseLimits.maxTargets) throw new Refusal("too-many", eraseRefusals["too-many"]);
    const allowPrivate = eye.readPrivate();
    const { primary, dependents } = await discoverDependents(input.targets);
    const primaryInspected = await kernel.inspect(primary, eye.by, allowPrivate);
    const primaryScopes = new Set(primaryInspected.map(item => item.scope));
    if (primaryScopes.size > 1) throw new Refusal("mixed-scope", eraseRefusals["mixed-scope"]);
    const scope: EraseScope = primaryInspected[0]!.scope;

    const erasableDeps = new Map<string, (typeof primaryInspected)[number]>();
    const stayingRaw: { readonly of: string; readonly key: string; readonly why: Exclude<EraseStayingReason, "own"> }[] = [];
    for (const dep of dependents) {
      if (kernel.isErased(dep.of, dep.key)) continue;
      const checked = await inspectOne(dep, eye.by, allowPrivate);
      if (!checked.ok) {
        if (!allowPrivate) {
          const probe = await inspectOne(dep, { person: context.me }, true);
          if (probe.ok && probe.item.scope === "private") continue;
        }
        stayingRaw.push({ of: dep.of, key: dep.key, why: "rights" });
      } else if (checked.item.scope !== scope) {
        stayingRaw.push({ of: dep.of, key: dep.key, why: "scope" });
      } else {
        erasableDeps.set(dep.of + "/" + dep.key, checked.item);
      }
    }

    const stayingDetails = await describeStaying(stayingRaw);
    const keptContainers: TargetRef[] = [];
    const keptIds = new Set<string>();
    for (const detail of stayingDetails.values()) {
      for (const keep of detail.keep ?? []) {
        const keepId = keep.of + "/" + keep.key;
        if (erasableDeps.delete(keepId) && !keptIds.has(keepId)) {
          keptIds.add(keepId);
          keptContainers.push({ of: keep.of, key: keep.key });
        }
      }
    }

    if (primaryInspected.length + erasableDeps.size > eraseLimits.maxTargets) {
      throw new Refusal("too-many", eraseRefusals["too-many"]);
    }

    const allInspected = [
      ...primaryInspected.map(item => ({ item, dependent: false })),
      ...[...erasableDeps.values()].map(item => ({ item, dependent: true })),
    ];
    const targetRefs = allInspected.map(({ item }) => ({ of: item.of, key: item.key }));
    const extraAttachments = await resolveAttachments(targetRefs);
    const allAttachments = new Set<string>(extraAttachments);
    const items = allInspected.map(({ item, dependent }) => {
      for (const hash of item.attachments) allAttachments.add(hash);
      return {
        of: item.of,
        key: item.key,
        label: item.label.slice(0, eraseLimits.maxLabel),
        revision: item.revision,
        dependent,
      };
    });

    const erasingIds = new Set(items.map(item => item.of + "/" + item.key));
    const stayingGroups = new Map<string, { kind: EraseStayingKind; why: EraseStayingReason; count: number; by: Set<string> }>();
    const addStaying = (kind: EraseStayingKind, why: EraseStayingReason, count: number, by?: string) => {
      const groupKey = kind + "|" + why;
      let group = stayingGroups.get(groupKey);
      if (!group) stayingGroups.set(groupKey, group = { kind, why, count: 0, by: new Set() });
      group.count += count;
      if (by) group.by.add(by);
    };
    for (const entry of stayingRaw) {
      const detail = stayingDetails.get(entry.of + "/" + entry.key);
      if (detail?.skipCount) continue;
      addStaying(detail?.kind ?? "items", entry.why, 1, detail?.by);
    }
    for (const own of await collectOwnStaying(targetRefs, erasingIds, allowPrivate)) {
      addStaying(own.kind, "own", own.count);
    }
    const staying: EraseStayingNotice[] = [...stayingGroups.values()].map(group => ({
      kind: group.kind,
      why: group.why,
      count: group.count,
      ...(group.by.size > 0 ? { by: [...group.by].sort().slice(0, 50) } : {}),
    }));
    const stayingTargets: TargetRef[] = [];
    const seenStaying = new Set<string>();
    for (const ref of [...stayingRaw, ...keptContainers]) {
      const id = ref.of + "/" + ref.key;
      if (seenStaying.has(id)) continue;
      seenStaying.add(id);
      stayingTargets.push({ of: ref.of, key: ref.key });
    }

    const eraseTargets: EraseRecordTarget[] = items.map(item => ({ in: item.of, id: item.key }));
    const localCopies = await countLocalCopies(context, eraseTargets, context.signal);
    const env = await kernel.environment(scope);
    const limits = unreachableLimits({ ...env, scope });
    return {
      scope,
      items,
      attachments: allAttachments.size,
      localCopies,
      limits: [...limits],
      ...(staying.length ? { staying } : {}),
      stayingTargets,
    };
  };

  const previewOperation: Read<Of<typeof previewErase.input>, Of<typeof previewErase.output>, never> = (input, eye) => previewTargets(input, eye);

  const eraseOperation: Reach<Of<typeof eraseNow.input>, Of<typeof eraseNow.output>, never> = {
    async run(input, turn) {
      if (turn.by.agent || turn.by.person !== context.me || turn.via !== "window") {
        throw new Refusal("person-only", eraseRefusals["not-allowed"]);
      }
      return executeErase({ scope: input.scope, targets: input.targets, staying: input.staying, by: turn.by }, turn, turn.signal);
    },
  };

  const collections = new Map<string, AnyCollection>();
  context.defer(context.modules(all => {
    collections.clear();
    for (const part of all) for (const of of part.of.collections ?? []) {
      if (of.place === "device") continue;
      for (const field of Object.values(of.key ?? {})) if (field.prefix) collections.set(field.prefix, of);
    }
  }));

  const openEraseOperation: Read<Of<typeof openErase.input>, Of<typeof openErase.output>, never> = async (input, eye) => {
    if (eye.by.agent) throw new Refusal("person-only", eraseRefusals["not-allowed"]);
    const at = input.item.indexOf(":");
    const of = at > 0 ? collections.get(input.item.slice(0, at)) : undefined;
    if (!of) throw new Refusal("not-allowed", eraseRefusals["not-allowed"]);
    const preview = await previewTargets({ targets: [{ of: of.id, key: input.item }] }, eye);
    if (!context.has(screens)) return { shown: "offered" as const };
    const ui = context.use(screens);
    const stay = ui.stay(context.signal);
    const ground = ui.here, win = ground.win.peek();
    const from: From = { at: win.document.body, ground, life: ground.view, event: new win.Event("press") };
    openEraseConfirm(from, preview, {
      onConfirm: async nextFrom => {
        const press = ui.pressed(nextFrom.event);
        await stay.call(eraseNow, reviewedErase(preview), press ? { press } : {});
      },
    });
    return { shown: "here" as const };
  };

  const scheduler = createEraseScheduler(context, kernel,
    (input, _caller, signal) => executeErase(input, undefined, signal),
    targets => verifyReviewedDependents(targets, "private", { person: context.me }, true),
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
      openErase: openEraseOperation,
      eraseNow: eraseOperation,
      scheduleErase: scheduler.operations.scheduleErase,
      cancelErase: scheduler.operations.cancelErase,
      eraseStatus: eraseStatusOperation(context, kernel),
    },
  };
}
