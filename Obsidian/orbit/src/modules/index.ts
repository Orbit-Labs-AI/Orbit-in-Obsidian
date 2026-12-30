import { accessModule, recordAccess, recordRule } from "../contracts/access.ts";
import { activityModule, taskChanges } from "../contracts/activity.ts";
import { agentModule } from "../contracts/agent.ts";
import { anchorModule } from "../contracts/anchor.ts";
import { alphainoModule, chats, turns } from "../contracts/alphaino.ts";
import { authModule } from "../contracts/auth.ts";
import { boardModule, views } from "../contracts/board.ts";
import { calendarModule, readReminders } from "../contracts/calendar.ts";
import { cardModule } from "../contracts/card.ts";
import { citeModule } from "../contracts/cite.ts";
import { commentModule, comments, threads } from "../contracts/comment.ts";
import { componentModule } from "../contracts/component.ts";
import { config } from "../contracts/config.ts";
import { contextModule } from "../contracts/context.ts";
import { decisionModule, decisions, proposals } from "../contracts/decision.ts";
import { deliveryModule, letters } from "../contracts/delivery.ts";
import { detailModule } from "../contracts/detail.ts";
import { diagramModule } from "../contracts/diagram.ts";
import { composeModule, moves as blockMoves } from "../contracts/compose.ts";
import { docmodelModule } from "../contracts/docmodel.ts";
import { documentModule, registeredFiles } from "../contracts/document.ts";
import { propertyModule } from "../contracts/property.ts";
import { editorModule } from "../contracts/editor.ts";
import { embedModule } from "../contracts/embed.ts";
import { exportModule } from "../contracts/export.ts";
import { flowModule } from "../contracts/flow.ts";
import { flowGateModule } from "../contracts/flow-gate.ts";
import { publications } from "../contracts/forge-publish.ts";
import { forgeModule } from "../contracts/forge.ts";
import { gitModule, backupReceipts } from "../contracts/git.ts";
import { genuiModule } from "../contracts/genui.ts";
import { graphModule } from "../contracts/graph.ts";
import { guardModule } from "../contracts/guard.ts";
import { historyModule } from "../contracts/history.ts";
import { obsidianSyncModule } from "../contracts/obsidian-sync.ts";
import { devices, identityModule, known, memberFolders, people } from "../contracts/identity.ts";
import { inboxModule, marks } from "../contracts/inbox.ts";
import { layoutModule, startupConfig, tabHandoff, teamTemplate } from "../contracts/layout.ts";
import { lifecycleModule, moves, outcomes } from "../contracts/lifecycle.ts";
import { lintModule } from "../contracts/lint.ts";
import { logsModule } from "../contracts/logs.ts";
import { entries, forgotten, memoryModule, memoryRefusals } from "../contracts/memory.ts";
import { mentionLinks, mentionModule } from "../contracts/mention.ts";
import { acknowledgements, coSenderConfirms, messageModule, messages, replyWaits } from "../contracts/message.ts";
import { countKey, days, metricsModule } from "../contracts/metrics.ts";
import { modelModule } from "../contracts/model.ts";
import { notifyModule } from "../contracts/notify.ts";
import { projectModule, projects } from "../contracts/project.ts";
import { reviewModule, reviews, reviewTexts } from "../contracts/review.ts";
import { searchModule } from "../contracts/search.ts";
import { panes, places, splitModule, vaultRules } from "../contracts/split.ts";
import { storeModule } from "../contracts/store.ts";
import { syncModule, editing } from "../contracts/sync.ts";
import { systemModule } from "../contracts/system.ts";
import { taskModule, tasks } from "../contracts/task.ts";
import { toolModule } from "../contracts/tool.ts";
import { templateModule } from "../contracts/template.ts";
import { transferModule, orbitDevices } from "../contracts/transfer.ts";
import { uiModule } from "../contracts/ui.ts";
import type { Contract, Given, Module } from "../kernel/index.ts";
import { mayRevertOwnWrite } from "./access/effects.ts";
import { mayChangeChat, mayChangeTurn } from "./alphaino/chats.ts";
import { mayChangeView } from "./board/views.ts";
import { mayChangeReminders } from "./calendar/reminders.ts";
import { mayChangeProposal } from "./decision/proposal.ts";
import { mayChangeMark } from "./inbox/marks.ts";
import { mayChangeHandoff, mayChangeStartup, mayChangeTemplate } from "./layout/rights.ts";
import { mayChangeMove } from "./lifecycle/rights.ts";
import { mayChangeLink } from "./mention/convert/rights.ts";
import { mayChangeEntry } from "./memory/team.ts";
import { mayChangeAcknowledgement, mayChangeCoSenderConfirm, mayChangeMessage, mayChangeReplyWait } from "./message/rules.ts";
import { mayChangeProject } from "./project/rights.ts";
import { mayChangeReview, mayChangeReviewText } from "./review/rule.ts";
import { mayChangeEditing } from "./sync/presence.ts";
import { mayChangeReport } from "./transfer/devices.ts";
import { mayChangeTask } from "./task/rights.ts";

const guarded = (of: Contract, ...rules: Given[]): Contract => ({
  ...of, needs: [...of.needs ?? [], accessModule], gives: [...of.gives ?? [], ...rules],
});

const daysDenied = { yes: false, code: "not-allowed", says: { zh: "只有本人可以修改自己的每日统计。", en: "Only the author can change their own daily counts." } } as const;
const daysRule = recordRule(days, (change, by) => {
  if (by.agent) return daysDenied;
  if (change.is === "create") {
    const { day, from } = change.set;
    if (!day || !from) return daysDenied;
    return change.key === countKey(day, from, by.person, by.device, false) || change.key === countKey(day, from, by.person, by.device, true) ? { yes: true } : daysDenied;
  }
  const maker = change.before.$.made.by;
  return maker && !maker.agent && maker.person === by.person ? { yes: true } : daysDenied;
});

const forgottenRule = recordRule(forgotten, (change, by) => {
  const denied = { yes: false, code: "not-allowed", says: memoryRefusals.forgotten } as const;
  if (change.is === "create") return change.set.trace && change.set.lifted === false ? { yes: true } : denied;
  if (by.agent) return denied;
  if (change.is === "change") {
    if (change.field !== "lifted") return denied;
    if (!by.restores) return change.new === true ? { yes: true } : denied;
    return change.before.$.private || by.maintains || change.wrote("lifted")?.by?.person === by.person ? { yes: true } : denied;
  }
  return by.restores && (change.before.$.private || by.maintains || change.before.$.made.by?.person === by.person) ? { yes: true } : denied;
});

export const modules: readonly Module[] = [
  { of: accessModule, load: () => import("./access/index.ts") },
  { of: guarded(activityModule, recordRule(taskChanges, () => ({
    yes: false, code: "not-allowed", says: { zh: "只能通过迁移接管旧版任务动态。", en: "Only the migration can import earlier task activity." },
  }))), load: () => import("./activity/index.ts") },
  { of: agentModule, load: () => import("./agent/index.ts") },
  { of: anchorModule, load: () => import("./anchor/index.ts") },
  { of: guarded(alphainoModule, recordRule(chats, mayChangeChat), recordRule(turns, mayChangeTurn, [chats])), load: () => import("./alphaino/index.ts") },
  { of: authModule, load: () => import("./auth/index.ts") },
  { of: guarded(boardModule, recordRule(views, mayChangeView)), load: () => import("./board/index.ts") },
  { of: guarded(calendarModule, recordRule(readReminders, mayChangeReminders)), load: () => import("./calendar/index.ts") },
  { of: cardModule, load: () => import("./card/index.ts") },
  { of: citeModule, load: () => import("./cite/index.ts") },
  { of: guarded(commentModule, recordRule(comments, "owner", [threads]), recordRule(threads, "owner", [comments])), load: () => import("./comment/wire.ts") },
  { of: componentModule, load: () => import("./component/index.ts") },
  { of: config, load: () => import("./config/main.ts") },
  { of: contextModule, load: () => import("./context/index.ts") },
  { of: guarded(decisionModule, recordRule(decisions, "owner"), recordRule(proposals, mayChangeProposal)), load: () => import("./decision/index.ts") },
  { of: guarded(deliveryModule, recordRule(letters, (change, by) => recordAccess(change.is === "create" && !by.agent))), load: () => import("./delivery/index.ts") },
  { of: detailModule, load: () => import("./detail/index.ts") },
  { of: diagramModule, load: () => import("./diagram/index.ts") },
  { of: docmodelModule, load: () => import("./docmodel/index.ts") },
  { of: guarded(composeModule, recordRule(blockMoves, (_, by) => recordAccess(!by.restores))), load: () => import("./compose/index.ts") },
  { of: guarded(documentModule, recordRule(registeredFiles, mayRevertOwnWrite)), load: () => import("./document/index.ts") },
  { of: propertyModule, load: () => import("./property/index.ts") },
  { of: editorModule, load: () => import("./editor/index.ts") },
  { of: embedModule, load: () => import("./embed/index.ts") },
  { of: exportModule, load: () => import("./export/index.ts") },
  { of: flowModule, load: () => import("./flow/index.ts") },
  { of: flowGateModule, load: () => import("./flow-gate/index.ts") },
  { of: guarded(forgeModule, recordRule(publications, mayRevertOwnWrite)), load: () => import("./forge/index.ts") },
  { of: guarded(gitModule, recordRule(backupReceipts, change => recordAccess(change.is === "create"))), load: () => import("./git/index.ts") },
  { of: genuiModule, load: () => import("./genui/index.ts") },
  { of: graphModule, load: () => import("./graph/index.ts") },
  { of: guardModule, load: () => import("./guard/index.ts") },
  { of: historyModule, load: () => import("./history/index.ts") },
  { of: obsidianSyncModule, load: () => import("./obsidian-sync/index.ts") },
  { of: guarded(identityModule, recordRule(devices, "owner"), recordRule(people, "owner", [known]), recordRule(memberFolders, "owner", [memberFolders, people, known])), load: () => import("./identity/index.ts") },
  { of: guarded(inboxModule, recordRule(marks, mayChangeMark)), load: () => import("./inbox/index.ts") },
  { of: notifyModule, load: () => import("./notify/index.ts") },
  { of: guarded(layoutModule, recordRule(startupConfig, mayChangeStartup), recordRule(tabHandoff, mayChangeHandoff), recordRule(teamTemplate, mayChangeTemplate)), load: () => import("./layout/index.ts") },
  { of: guarded(lifecycleModule, recordRule(moves, mayChangeMove), recordRule(outcomes, mayRevertOwnWrite)), load: () => import("./lifecycle/index.ts") },
  { of: lintModule, load: () => import("./lint/index.ts") },
  { of: logsModule, load: () => import("./logs/index.ts") },
  { of: guarded(memoryModule, recordRule(entries, mayChangeEntry), forgottenRule), load: () => import("./memory/index.ts") },
  { of: guarded(mentionModule, recordRule(mentionLinks, mayChangeLink)), load: () => import("./mention/index.ts") },
  { of: guarded(messageModule, recordRule(messages, mayChangeMessage), recordRule(coSenderConfirms, mayChangeCoSenderConfirm, [messages]), recordRule(acknowledgements, mayChangeAcknowledgement, [messages]), recordRule(replyWaits, mayChangeReplyWait, [messages])), load: () => import("./message/index.ts") },
  { of: guarded(metricsModule, daysRule), load: () => import("./metrics/index.ts") },
  { of: modelModule, load: () => import("./model/index.ts") },
  { of: guarded(projectModule, recordRule(projects, mayChangeProject)), load: () => import("./project/index.ts") },
  { of: guarded(reviewModule, recordRule(reviews, mayChangeReview), recordRule(reviewTexts, mayChangeReviewText)), load: () => import("./review/index.ts") },
  { of: searchModule, load: () => import("./search/index.ts") },
  { of: guarded(splitModule, recordRule(panes, "owner"), recordRule(places, "owner"), recordRule(vaultRules, "owner")), load: () => import("./split/index.ts") },
  { of: storeModule, load: () => import("./store/index.ts") },
  { of: guarded(syncModule, recordRule(editing, mayChangeEditing)), load: () => import("./sync/index.ts") },
  { of: guarded(taskModule, recordRule(tasks, mayChangeTask)), load: () => import("./task/wire.ts") },
  { of: systemModule, load: () => import("./system/index.ts") },
  { of: toolModule, load: () => import("./tool/index.ts") },
  { of: templateModule, load: () => import("./template/index.ts") },
  { of: guarded(transferModule, recordRule(orbitDevices, mayChangeReport)), load: () => import("./transfer/index.ts") },
  { of: uiModule, load: () => import("./ui/index.ts") },
];

export type { ExportModule } from "./export/module.ts";
export function declaredCommands(): readonly string[] {
  const ids = new Set<string>();
  for (const { of } of modules) {
    for (const gift of of.gives ?? []) {
      if ("kind" in gift && gift.kind === "command") ids.add("orbit:" + gift.id);
    }
  }
  return [...ids];
}
export const loadTransfer = () => import("./transfer/dialog.ts");
export async function loadTransferReady() {
  const [{ loadTransferSupport, registeredReaders }, { createOldGuardSupport }] = await Promise.all([import("./transfer/ready.ts"), import("./guard/old-turn.ts")]);
  return { loadTransferSupport, readers: registeredReaders(modules), createOldGuardSupport };
}
export { inspectOrbitStore } from "./store/status.ts";
