import { accessModule, attestPush, crossings, incomingApprovals, localRights, noteCrossings, oldPlaceWriter, places, pushAttestations, recordAccess, recordRules, sightRules, type Actor, type HeldBack, type RecordRule } from "../../contracts/access.ts";
import { beginTeam, maintainerRoster } from "../../contracts/guard-team.ts";
import { taskChangeWriter } from "../../contracts/activity.ts";
import { oldDecisionWriter } from "../../contracts/decision.ts";
import { oldReviewWriter } from "../../contracts/review.ts";
import { oldCountWriter } from "../../contracts/metrics.ts";
import { oldMessageWriter } from "../../contracts/message.ts";
import { digest, files, implement, personSettings, resolveConflict, settings, undo, updateSettings, type AnyCollection, type Asked, type By, type Change, type Context, type Guard, type Item, type Look, type May, type ModuleState, type Words } from "../../kernel/index.ts";
import { askToEditHere } from "./ask.ts";
import { accessBlock } from "./block.ts";
import { changesOf } from "./change.ts";
import { confirmHere } from "./confirm.ts";
import { watchLocks } from "./lock.ts";
import { effects } from "./effects.ts";
import { outgoing, remember } from "./going.ts";
import { oldPlaces } from "./old.ts";
import { placesOf } from "./places.ts";
import { readsOf } from "./read.ts";
import { sightOf } from "./sight.ts";
import { folderSentences } from "./sentences.ts";
import { accessDialog, openHere } from "./window.ts";

const yes: May = { yes: true };
const waiting: May = { yes: false, code: "not-ready", says: { en: "The rules for this change are not ready yet. Try again.", zh: "暂时无法检查这次修改，请稍后重试。" } };
const ambiguous: May = { yes: false, code: "no-rule", says: { en: "More than one rule applies to this record.", zh: "这条记录有多项修改规则，无法确定权限。" } };

function ownerRule(context: Context, owner: string, id: string): RecordRule["may"] {
  let item: Item<unknown, RecordRule["may"]> | undefined;
  return (change, by) => {
    if (!item) {
      const stop = context.items(recordRules, items => { item = items.find(one => one.module === owner && one.id === id); });
      stop();
    }
    return item?.code?.(change, by) ?? waiting;
  };
}

function guard(context: Context, touched: (asked: Asked) => May, isAttesting: () => boolean, listed: NonNullable<Actor["listed"]>): Guard {
  const rules = new Map<string, { owner: ModuleState; rule: RecordRule } | null>();
  const registered = new Set<AnyCollection>();
  const sight = sightOf(context, registered, listed);
  let issue = 0;
  const report = (error: unknown) => context.work.once("access.rule." + ++issue, "soon", () => { throw error; });
  const stop = context.modules(parts => {
    for (const owner of parts) for (const collection of owner.of.collections ?? []) registered.add(collection);
    for (const owner of parts) for (const gift of owner.of.gives ?? []) {
      if (gift.to === sightRules) sight.add(owner.of, gift.data as NonNullable<typeof sightRules.data>);
      if (gift.to !== recordRules) continue;
      const data = gift.data as NonNullable<typeof recordRules.data>;
      const rule = { ...data, may: data.may === "owner" ? ownerRule(context, owner.of.id, gift.id) : data.may };
      if (!owner.of.collections?.includes(rule.of)) {
        report(new Error(`${owner.of.id} cannot give a rule for ${rule.of.id}`));
        continue;
      }
      if (rules.has(rule.of.id)) {
        report(new Error(`Duplicate record rule for ${rule.of.id}`));
        rules.set(rule.of.id, null);
      } else rules.set(rule.of.id, { owner, rule });
    }
  });
  stop();

  function check(by: By, changes: readonly Change[], operation: Asked["operation"], beginning: boolean, visible?: Look): May {
    const restores = operation === undo || operation === resolveConflict;
    const proposes = !!by.agent && localRights(context, { person: by.person }).maintains;
    const actor: Actor = { ...by, ...localRights(context, by), listed, device: context.device, now: context.now(), restores, beginning, proposes, imports: "imports" in operation && !!operation.imports };
    let ask: ReturnType<typeof effects> | undefined;
    let notice: Words | undefined;
    for (const change of changes) {
      if (change.in === settings.id && !actor.solo) {
        const at = change.id.indexOf("@");
        if (at < 0) {
          const firstChoice = beginning && change.id === "guard" &&
            Object.keys(change.set).every(path => path === "values/guard.private-folder");
          if (!actor.maintains && !firstChoice && !(proposes && operation === updateSettings)) return { yes: false, code: "not-allowed", says: { en: "Only a maintainer can change team settings.", zh: "只有维护者可以修改团队设置。" } };
        } else {
          const module = change.id.slice(0, at), own = personSettings(module, false, actor.person);
          if (!restores && !change.made && context.keptSoloSettings && by.person === context.me && change.id === module + "@me"
            && Object.entries(change.set).every(([key, value]) => key.startsWith("values/") && value === null)) continue;
          if (!own || change.id !== own && change.id !== own + "/private") return {
            yes: false, code: "not-allowed", says: { en: "Only the person concerned can change personal settings.", zh: "只有本人可以修改个人设置。" },
          };
        }
        continue;
      }
      const entry = rules.get(change.in);
      if (entry === null) return ambiguous;
      if (!entry || entry.rule.of.place === "device") continue;
      const { owner, rule } = entry;
      if (change.old && rule.of === places && actor.maintains && !by.agent && !restores) continue;
      if (owner.state === "starting" || owner.state === "failed" || !context.isOn(owner.of)) return waiting;
      if (change.old && actor.maintains && !by.agent && [oldMessageWriter, oldCountWriter, oldReviewWriter, oldDecisionWriter, taskChangeWriter].some(writer =>
        rule.of === writer.of && operation === (actor.solo ? writer.solo : writer.team))) continue;
      ask ??= effects(context, changes, actor, visible);
      const answer = ask(rule, change);
      if (answer instanceof Promise) void answer.catch(report);
      if (answer?.yes === true) {
        if (answer.notice === undefined) continue;
        if (typeof answer.notice === "object" && answer.notice !== null && typeof answer.notice.en === "string" && typeof answer.notice.zh === "string") {
          notice ??= answer.notice;
          continue;
        }
      }
      if (answer?.yes === false && typeof answer.code === "string" && typeof answer.says?.en === "string" && typeof answer.says.zh === "string") return answer;
      report(new Error(`Invalid rule answer for ${change.in}`));
      return waiting;
    }
    return notice ? { yes: true, notice } : yes;
  }

  let checked: { changes: readonly Change[]; by: By; answer: May } | undefined;
  return {
    sees: sight.sees,
    reads: (of, looking) => sight.reads(of, looking ? [] : rules.get(of.id)?.rule.reads ?? []),
    may(asked, visible) {
      const { by, changes, past, operation } = asked;
      if (past) return yes;
      if (operation === noteCrossings && (asked.via !== "module" || by.agent))
        return { yes: false, code: "not-allowed", says: { zh: "仅由同步过程记录。", en: "Only sync records these changes." } };
      if (operation === attestPush && (!isAttesting() || by.agent))
        return { yes: false, code: "not-allowed", says: { zh: "仅由同步推送写入作者证明。", en: "Only sync push writes author attestations." } };
      if (changes && checked?.changes === changes && checked.by === by) return checked.answer;
      try {
        const first = touched(asked);
        if (!first.yes || !changes?.length) return first;
        const beginning = operation === beginTeam && asked.via === "window" && !by.agent && by.person === context.me &&
          changes.some(change => change.in === maintainerRoster.id && (change.made || typeof change.set.administrator === "string"));
        const answer = check(by, changes, operation, beginning, visible);
        const entry = { changes, by, answer };
        checked = entry;
        void Promise.resolve().then(() => { if (checked === entry) checked = undefined; });
        return answer;
      } catch (error) {
        report(error);
        return waiting;
      }
    },
  };
}

export default implement(accessModule, context => {
  const vault = context.has(files) ? context.use(files) : undefined, here = placesOf(context, vault), { may, refuses, operations } = changesOf(context, here, vault);
  const held = new Map<string, HeldBack>();
  let attesting = 0;
  const runAttest = async <T>(work: () => Promise<T>): Promise<T> => {
    attesting++;
    try { return await work(); }
    finally { attesting--; }
  };
  const traffic = outgoing(context, here, held, runAttest);
  watchLocks(context, here);
  return {
    guard: guard(context, asked => refuses(asked) ?? here.asked(asked), () => attesting > 0, wrote => here.identity()?.listed?.(wrote)),
    gives: {
      "access.block": accessBlock,
      "access.going": traffic.going,
      "access.incoming-approvals": (change, by) => {
        if (by.agent || change.is !== "create") return recordAccess(false);
        const target = typeof change.set.target === "string" ? change.set.target : typeof change.set.path === "string" ? change.set.path : "";
        return recordAccess(!!target && (by.maintains || here.sets(target, false, by).yes));
      },
      "access.old": oldPlaces,
      "access.places": may,
      "access.reads": here.reads,
      "access.path-rule": (by, action, path) => here.reads.may({ does: action === "restore" ? "create" : "delete", path }, by),
      "access.window": accessDialog(context, here, vault),
      "access.folders": folderSentences(here, vault),
    },
    operations: {
      ...operations, ...readsOf(context, here, vault),
      importTeamPlaces: oldPlaceWriter.take, importSoloPlaces: oldPlaceWriter.take,
      attestPush(tx, { base, files: list }) {
        const key = `attest:${digest(JSON.stringify([context.device, tx.now, base, list]))}` as const;
        if (!tx.get(pushAttestations, key)) tx.create(pushAttestations, { base, files: list }, { key });
      },
      approveIncoming(tx, { entries }) {
        for (const entry of entries) {
          const key = `approve:${digest(JSON.stringify([entry.commit, entry.path, entry.after]))}` as const;
          if (!tx.get(incomingApprovals, key)) tx.create(incomingApprovals, entry, { key });
        }
        tx.onSaved(() => traffic.notifyApproved());
      },
      noteCrossings: remember,
      listCrossings(_, eye) {
        return { rows: [...eye.all(crossings)].flatMap(({ crossing, path, person, at, rule, commit, $ }) =>
          at && here.scope(path, false) === "shared" ? [{ crossing, path, person, at, rule, commit, revision: $.revision }] : []).sort((a, b) => b.at.localeCompare(a.at)) };
      },
      clearCrossings(tx, { seen }) {
        for (const key of new Set(seen)) if (tx.get(crossings, key)) tx.delete(crossings, key);
      },
      askToEdit: askToEditHere(context, here, vault, held),
      confirmPeople: confirmHere(here),
      openAccess: openHere(context, here),
    },
  };
});
