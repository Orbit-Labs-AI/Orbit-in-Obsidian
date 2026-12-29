export const ASK_RULES = [
  "final-acts",
  "irreversible",
  "money",
  "rights",
  "private-to-shared",
  "outside-link",
  "only-person-knows",
  "internal",
] as const;

export type AskRule = (typeof ASK_RULES)[number];

export const ASK_ZONES = [
  "core",
  "work",
  "talk",
  "ui",
  "agent",
  "content",
  "quality",
] as const;

export type AskZone = (typeof ASK_ZONES)[number];
export type AskKind = "operation" | "confirm";
export type OperationGate = "never" | "asks" | "shown";

export type StaysAsk =
  | {
      readonly kind: "operation";
      readonly id: string;
      readonly gate: OperationGate;
      readonly zone: AskZone;
      readonly rule: AskRule;
      readonly why: string;
    }
  | {
      readonly kind: "confirm";
      readonly id: string;
      readonly zone: AskZone;
      readonly rule: AskRule;
      readonly why: string;
    };

export type GoesAsk =
  | {
      readonly kind: "operation";
      readonly id: string;
      readonly gate: OperationGate;
      readonly zone: AskZone;
      readonly instead: string;
    }
  | {
      readonly kind: "confirm";
      readonly id: string;
      readonly zone: AskZone;
      readonly instead: string;
    };

export interface AskList {
  readonly stays: readonly StaysAsk[];
  readonly goes: readonly GoesAsk[];
}

export const stays = [
  { kind: "operation", id: "agent.confirm-answer", gate: "never", zone: "agent", rule: "only-person-knows", why: "Only the person who checked the note can settle an uncertain post-crash write or removal." },
  { kind: "operation", id: "agent.create-request", gate: "never", zone: "agent", rule: "rights", why: "Send binds the displayed terms to a real press before a request can leave." },
  { kind: "operation", id: "agent.drop-answer", gate: "asks", zone: "agent", rule: "irreversible", why: "Device kept-answer deletion has no Undo receipt and permanently discards unwritten answer text." },
  { kind: "operation", id: "agent.place-answer", gate: "never", zone: "agent", rule: "private-to-shared", why: "Places a kept answer that drew on private records or targets a changed passage only after the person decides." },
  { kind: "operation", id: "anchor.import-passages", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "anchor.import-passages-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "auth.create-account", gate: "never", zone: "talk", rule: "only-person-knows", why: "Connects a billing account with an API key entered by the person in the window." },
  { kind: "operation", id: "auth.delete-account", gate: "never", zone: "talk", rule: "irreversible", why: "Permanently deletes the API key from the system keychain." },
  { kind: "operation", id: "auth.update-account", gate: "never", zone: "talk", rule: "irreversible", why: "Replacing a key permanently overwrites the active key in the system keychain." },
  { kind: "operation", id: "comment.import-comments", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-comments-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-threads", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-threads-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "decision.conclude", gate: "never", zone: "work", rule: "final-acts", why: "Concludes a decision; one press by a person with Undo." },
  { kind: "operation", id: "decision.reopen", gate: "never", zone: "work", rule: "final-acts", why: "Reopens a concluded decision; opening a final act again stays with a person." },
  { kind: "operation", id: "decision.vote", gate: "never", zone: "work", rule: "final-acts", why: "Casts or changes the person’s own vote." },
  { kind: "operation", id: "decision.withdraw-vote", gate: "never", zone: "work", rule: "final-acts", why: "Takes back the person’s own vote." },
  { kind: "operation", id: "docmodel.drop-intent", gate: "never", zone: "content", rule: "internal", why: "Clears a completed patch receipt on this device." },
  { kind: "operation", id: "editor.age-drafts", gate: "never", zone: "content", rule: "irreversible", why: "Permanently deletes 90-day-old closed device drafts without an Undo receipt." },
  { kind: "operation", id: "docmodel.set-intent", gate: "never", zone: "content", rule: "internal", why: "Keeps a recovery receipt on this device while a patch is being written." },
  { kind: "operation", id: "editor.delete-draft", gate: "asks", zone: "content", rule: "irreversible", why: "Device draft deletion has no Undo receipt and permanently erases unsent words." },
  { kind: "operation", id: "guard.approve-build", gate: "never", zone: "core", rule: "rights", why: "Approves executable plugin files for other team devices." },
  { kind: "operation", id: "guard.deletions", gate: "never", zone: "core", rule: "irreversible", why: "Confirms or restores a mass-deletion batch before shared propagation." },
  { kind: "operation", id: "guard.hand-over-maintainers", gate: "never", zone: "core", rule: "rights", why: "Changes who can administer the team." },
  { kind: "operation", id: "guard.import-approved-builds", gate: "never", zone: "core", rule: "rights", why: "Only a person can import approved plugin builds into the team workspace." },
  { kind: "operation", id: "guard.import-approved-builds-solo", gate: "never", zone: "core", rule: "rights", why: "Only a person can import approved plugin builds into a personal vault." },
  { kind: "operation", id: "guard.import-maintainers", gate: "never", zone: "core", rule: "rights", why: "Only a person can import the maintainer roster into the team workspace." },
  { kind: "operation", id: "guard.import-maintainers-solo", gate: "never", zone: "core", rule: "rights", why: "Only a person can import the maintainer roster into a personal vault." },
  { kind: "operation", id: "guard.import-protected", gate: "never", zone: "core", rule: "rights", why: "Only a person can import protected paths and exceptions into the team workspace." },
  { kind: "operation", id: "guard.import-protected-solo", gate: "never", zone: "core", rule: "rights", why: "Only a person can import protected paths and exceptions into a personal vault." },
  { kind: "operation", id: "guard.import-signer-pin", gate: "never", zone: "core", rule: "rights", why: "Only a person can import the device’s pinned signing keys into the team workspace." },
  { kind: "operation", id: "guard.import-signer-pin-solo", gate: "never", zone: "core", rule: "rights", why: "Only a person can import the device’s pinned signing keys into a personal vault." },
  { kind: "operation", id: "guard.import-signers", gate: "never", zone: "core", rule: "rights", why: "Only a person can import trusted signing keys into the team workspace." },
  { kind: "operation", id: "guard.import-signers-solo", gate: "never", zone: "core", rule: "rights", why: "Only a person can import trusted signing keys into a personal vault." },
  { kind: "operation", id: "guard.list-versions", gate: "never", zone: "core", rule: "rights", why: "Lists paths from local backups that may now belong to private notes." },
  { kind: "operation", id: "guard.pin-signers", gate: "never", zone: "core", rule: "rights", why: "Changes which signing keys this device trusts for team changes." },
  { kind: "operation", id: "guard.remember-git", gate: "never", zone: "core", rule: "internal", why: "Saves a verified signer choice or completed private move on this device, never supplied by a caller." },
  { kind: "operation", id: "guard.restore-version", gate: "never", zone: "core", rule: "rights", why: "Restores raw local copies outside the normal checks for private notes and protected files." },
  { kind: "operation", id: "guard.show-version", gate: "never", zone: "core", rule: "rights", why: "Reads raw backup contents outside the access checks for private notes." },
  { kind: "operation", id: "guard.update-protection", gate: "never", zone: "core", rule: "rights", why: "Changes the team’s protected paths and exceptions." },
  { kind: "operation", id: "history.keep-look", gate: "never", zone: "core", rule: "internal", why: "Remembers the versions the person has seen on this device." },
  { kind: "operation", id: "history.restore", gate: "asks", zone: "core", rule: "only-person-knows", why: "Replaces the current note or a passage with an earlier version the person chooses." },
  { kind: "operation", id: "identity.confirm-device", gate: "never", zone: "talk", rule: "rights", why: "Clears a security pause after the person confirms the device is theirs." },
  { kind: "operation", id: "identity.remove-device", gate: "never", zone: "talk", rule: "irreversible", why: "Permanently revokes a device signing key across trusted devices." },
  { kind: "operation", id: "identity.renew-device", gate: "never", zone: "talk", rule: "irreversible", why: "Replaces this device signing key and resets device trust." },
  { kind: "operation", id: "identity.trust-device", gate: "never", zone: "talk", rule: "rights", why: "Grants another device trust to wake local agents and sign authorship." },
  { kind: "operation", id: "identity.update-agent", gate: "never", zone: "talk", rule: "rights", why: "Enables remote waking of an agent on this device." },
  { kind: "operation", id: "model.choose-account", gate: "never", zone: "agent", rule: "money", why: "Chooses which billing account pays; no other account steps in silently." },
  { kind: "operation", id: "model.create-consent", gate: "never", zone: "agent", rule: "money", why: "Authorizes sending vault text to a paid provider under published terms, remembered until terms change." },
  { kind: "operation", id: "obsidian-sync.enable-other-types", gate: "never", zone: "core", rule: "irreversible", why: "Turns on uploading non-Markdown vault files to Obsidian Sync remote storage." },
  { kind: "operation", id: "ops.agree", gate: "never", zone: "core", rule: "rights", why: "Kernel approval primitive for allowed gated plans; an agent never approves its own ask." },
  { kind: "operation", id: "ops.resolve-conflict", gate: "asks", zone: "core", rule: "only-person-knows", why: "Chooses between competing concurrent versions when automatic merge cannot reconcile them." },
  { kind: "operation", id: "project.import-projects", gate: "never", zone: "work", rule: "rights", why: "Legacy team takeover writer carrying historical authors and oldRights; kernel requires agent never." },
  { kind: "operation", id: "project.import-projects-solo", gate: "never", zone: "work", rule: "rights", why: "Legacy personal-vault takeover writer carrying historical records; kernel requires agent never." },
  { kind: "operation", id: "review.approve", gate: "never", zone: "work", rule: "final-acts", why: "Approves a note version; one press by a person." },
  { kind: "operation", id: "review.keep-seen", gate: "never", zone: "work", rule: "internal", why: "Remembers the note version shown in the review window on this device." },
  { kind: "operation", id: "review.reopen", gate: "never", zone: "work", rule: "final-acts", why: "Reopens an approved review; opening a final act again stays with a person." },
  { kind: "operation", id: "review.send-back", gate: "never", zone: "work", rule: "final-acts", why: "Sends a note version back with a reason; done only by a person." },
  { kind: "operation", id: "store.stop-waiting", gate: "asks", zone: "core", rule: "irreversible", why: "Permanently stops waiting for missing changes on all devices when only the person knows a device is lost." },
  { kind: "operation", id: "sync.choose", gate: "asks", zone: "core", rule: "only-person-knows", why: "Chooses whether to send this file or accept the other version." },
  { kind: "operation", id: "sync.resolve-conflict", gate: "asks", zone: "core", rule: "only-person-knows", why: "Decides which edits to keep when the versions cannot be joined automatically." },
  { kind: "operation", id: "task.finish", gate: "never", zone: "work", rule: "final-acts", why: "Accepts finished work; one press by a person." },
  { kind: "operation", id: "task.import-tasks", gate: "never", zone: "work", rule: "rights", why: "Legacy team takeover writer carrying historical authors and oldRights; kernel requires agent never." },
  { kind: "operation", id: "task.import-tasks-solo", gate: "never", zone: "work", rule: "rights", why: "Legacy personal-vault takeover writer carrying historical records; kernel requires agent never." },
  { kind: "operation", id: "task.reopen", gate: "asks", zone: "work", rule: "final-acts", why: "Reopens accepted finished work; opening a final act again stays with a person with Undo and no question." },
  { kind: "operation", id: "task.set-acceptor", gate: "never", zone: "work", rule: "rights", why: "Transfers final-act acceptance authority on a task to another member." },
  { kind: "operation", id: "task.set-permission", gate: "asks", zone: "work", rule: "rights", why: "Widens who may edit a task." },
  { kind: "operation", id: "transfer.handback", gate: "never", zone: "core", rule: "irreversible", why: "Disables Orbit, restores the legacy plugin list outside the undoable store, and reloads Obsidian." },
  { kind: "operation", id: "transfer.keep-both", gate: "never", zone: "core", rule: "only-person-knows", why: "Resolves an ambiguous legacy duplicate-ID collision by importing the second record under a new ID." },
  { kind: "operation", id: "transfer.start", gate: "never", zone: "core", rule: "irreversible", why: "One-time vault takeover importing legacy records and historical authors into the shared store." },
  { kind: "confirm", id: "src/modules/detail/screen.ts#Screen.asked", zone: "work", rule: "irreversible", why: "Closing an unsaved draft when the device cannot store it permanently discards unwritten words." },
  { kind: "confirm", id: "src/modules/identity/view.ts#IdentityPage.removing", zone: "talk", rule: "irreversible", why: "Confirms once before permanently revoking a device signing key." },
  { kind: "confirm", id: "src/modules/identity/view.ts#IdentityPage.startingAnew", zone: "talk", rule: "irreversible", why: "Confirms once before replacing this device signing key and resetting trust." },
  { kind: "confirm", id: "src/modules/mention/question.ts#askPerson.layer", zone: "talk", rule: "rights", why: "Asks once before waking somebody else's agent for the first time, then remembers." },
] as const satisfies readonly StaysAsk[];

export const goes = [
  { kind: "operation", id: "board.copy-link", gate: "never", zone: "work", instead: "Change to agent may; copying a link is not on the person-only list." },
  { kind: "operation", id: "board.delete-own-view", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "board.delete-view", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "board.move-card", gate: "never", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "board.update-view", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "decision.archive", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "decision.delete", gate: "asks", zone: "work", instead: "Change to agent may with Undo; moves to trash." },
  { kind: "operation", id: "decision.restore", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "decision.apply", gate: "never", zone: "work", instead: "Allow agents with Undo, retaining the decision’s access rules." },
  { kind: "operation", id: "decision.correct", gate: "never", zone: "work", instead: "Allow agents with Undo, retaining the decision’s access rules." },
  { kind: "operation", id: "decision.object", gate: "never", zone: "work", instead: "Allow agents with Undo, retaining the decision’s access rules." },
  { kind: "operation", id: "decision.reword", gate: "never", zone: "work", instead: "Allow agents with Undo, retaining the decision’s access rules." },
  { kind: "operation", id: "decision.start", gate: "asks", zone: "work", instead: "Allow agents with Undo, retaining the decision’s access rules." },
  { kind: "operation", id: "detail.copy-link", gate: "never", zone: "work", instead: "Change to agent may; copying a link is not on the person-only list." },
  { kind: "operation", id: "metrics.update-days", gate: "asks", zone: "work", instead: "Change to agent may; routine numeric counts." },
  { kind: "operation", id: "project.archive", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "project.connect", gate: "asks", zone: "work", instead: "Change to agent may with Undo; metadata only, does not publish." },
  { kind: "operation", id: "project.delete", gate: "asks", zone: "work", instead: "Change to agent may with Undo; trashable for 30 days." },
  { kind: "operation", id: "project.restore", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "project.set-people", gate: "asks", zone: "work", instead: "Change to agent may with Undo; grants no rights." },
  { kind: "operation", id: "review.give-back", gate: "never", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "review.update", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "review.withdraw", gate: "never", zone: "work", instead: "Change to agent may with Undo; cancels a pending review request." },
  { kind: "operation", id: "task.archive", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "task.cancel", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "task.delete", gate: "asks", zone: "work", instead: "Change to agent may with Undo; moves to trash." },
  { kind: "operation", id: "task.restore", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "task.set-repeat", gate: "asks", zone: "work", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "task.skip", gate: "asks", zone: "work", instead: "Allow agents to skip one occurrence with Undo." },
  { kind: "confirm", id: "src/modules/board/view/views.ts#viewsMenu", zone: "work", instead: "Delete view at once with Toast and Undo." },
  { kind: "confirm", id: "src/modules/review/line.ts#attachReviewLine.drawLine.pressOf", zone: "work", instead: "Show the effect on requested changes next to Approve, without a second press." },

  { kind: "operation", id: "identity.link-records", gate: "never", zone: "talk", instead: "Change to agent may with Undo; name attribution gives no right." },
  { kind: "operation", id: "identity.unlink-records", gate: "never", zone: "talk", instead: "Change to agent may with Undo; reversible and grants no right." },
  { kind: "operation", id: "identity.update", gate: "never", zone: "talk", instead: "Change to agent may with Undo; reversible rename." },

  { kind: "operation", id: "layout.apply-team-layout", gate: "asks", zone: "ui", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "layout.delete-team-layout", gate: "asks", zone: "ui", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "layout.open-device-tabs", gate: "asks", zone: "ui", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "layout.publish-team-layout", gate: "asks", zone: "ui", instead: "Change to agent may with Undo; stays inside team vault." },
  { kind: "operation", id: "layout.reset-sidebar-defaults", gate: "asks", zone: "ui", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "layout.restore-previous-sidebars", gate: "asks", zone: "ui", instead: "Change to agent may; this is the Undo action." },
  { kind: "operation", id: "layout.set-startup-views", gate: "asks", zone: "ui", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "ui.set-look", gate: "asks", zone: "ui", instead: "Change to agent may with Undo; reversible theme switch preserving user files." },
  { kind: "confirm", id: "src/modules/layout/offers.ts#drawLayoutOffers.offerDrawn.remove", zone: "ui", instead: "Delete layout offer at once with Toast and Undo." },

  { kind: "operation", id: "agent.keep-answer", gate: "asks", zone: "agent", instead: "Change to agent may or keep internal; Orbit bookkeeping." },
  { kind: "operation", id: "agent.move-request", gate: "asks", zone: "agent", instead: "Change to agent may or keep internal; run progress bookkeeping." },
  { kind: "operation", id: "agent.settle-request", gate: "asks", zone: "agent", instead: "Change to agent may or keep internal; Orbit bookkeeping." },
  { kind: "operation", id: "agent.stop-request", gate: "asks", zone: "agent", instead: "Change to agent may; stops an in-flight request without losing work." },
  { kind: "operation", id: "agent.view-answer", gate: "asks", zone: "agent", instead: "Change to agent may; read operation." },
  { kind: "operation", id: "alphaino.clear-next", gate: "asks", zone: "agent", instead: "Change to agent may; internal post-send cleanup on this device." },
  { kind: "operation", id: "alphaino.create-question", gate: "asks", zone: "agent", instead: "Change to agent may with Undo; writes chat words only and wakes no agent." },
  { kind: "operation", id: "alphaino.delete-chat", gate: "asks", zone: "agent", instead: "Change to agent may with Undo; hides chat and stays restorable." },
  { kind: "operation", id: "alphaino.keep-reading", gate: "asks", zone: "agent", instead: "Change to agent may or keep internal; Orbit source-recording bookkeeping." },
  { kind: "operation", id: "alphaino.restore-chat", gate: "asks", zone: "agent", instead: "Change to agent may with Undo." },
  { kind: "operation", id: "alphaino.send-question", gate: "asks", zone: "agent", instead: "Change to agent may for the authorized run; model.create-consent and budget limits gate once, never per call." },
  { kind: "operation", id: "alphaino.set-next", gate: "asks", zone: "agent", instead: "Change to agent may with Undo; reversible device attachment and model draft." },
  { kind: "operation", id: "alphaino.update-chat", gate: "asks", zone: "agent", instead: "Change to agent may with Undo; reversible title or model change." },

  { kind: "operation", id: "editor.focus-panel", gate: "never", zone: "content", instead: "Keep keyboard focus inside the window instead of exposing it as a public operation." },
] as const satisfies readonly GoesAsk[];

export function countByZone(rows: readonly { readonly zone: AskZone }[]): Record<AskZone, number> {
  const counts: Record<AskZone, number> = {
    core: 0,
    work: 0,
    talk: 0,
    ui: 0,
    agent: 0,
    content: 0,
    quality: 0,
  };
  for (const row of rows) counts[row.zone]++;
  return counts;
}

export const staysByZone: Readonly<Record<AskZone, number>> = countByZone(stays);
export const goesByZone: Readonly<Record<AskZone, number>> = countByZone(goes);
