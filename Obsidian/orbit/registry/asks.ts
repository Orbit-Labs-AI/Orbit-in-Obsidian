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
  { kind: "operation", id: "activity.note-changes", gate: "never", zone: "talk", rule: "internal", why: "Keeps on this device which notes have changed; only the module itself calls it." },
  { kind: "operation", id: "agent.answer-ask-back", gate: "never", zone: "agent", rule: "only-person-knows", why: "Only the person on this device can answer a clarifying question posed by a paused run." },
  { kind: "operation", id: "agent.apply-proposal", gate: "never", zone: "agent", rule: "rights", why: "Applies proposed changes that the agent could not execute directly, under the recipient's own rights and Undo." },
  { kind: "operation", id: "agent.ask-back", gate: "never", zone: "agent", rule: "internal", why: "Only the active run may record its own waiting clarifying question on this device." },
  { kind: "operation", id: "agent.cancel-ask-back", gate: "never", zone: "agent", rule: "internal", why: "Only Orbit may cancel an unanswered clarifying question when its run ends." },
  { kind: "operation", id: "agent.confirm-answer", gate: "never", zone: "agent", rule: "only-person-knows", why: "Only the person who checked the note can settle an uncertain post-crash write or removal." },
  { kind: "operation", id: "agent.connect-program", gate: "never", zone: "agent", rule: "rights", why: "Lets an installed program receive questions under its owner's own sign-in; asked once and remembered until the notice changes." },
  { kind: "operation", id: "agent.create-request", gate: "never", zone: "agent", rule: "rights", why: "Send binds the displayed terms to a real press before a request can leave." },
  { kind: "operation", id: "agent.dismiss-proposal", gate: "never", zone: "agent", rule: "rights", why: "Only the recipient may dismiss a proposed change returned by an agent." },
  { kind: "operation", id: "agent.drop-answer", gate: "asks", zone: "agent", rule: "irreversible", why: "Device kept-answer deletion has no Undo receipt and permanently discards unwritten answer text." },
  { kind: "operation", id: "agent.keep-answer", gate: "never", zone: "agent", rule: "internal", why: "Only the answer writer may save the text it is currently recording on this device." },
  { kind: "operation", id: "agent.move-request", gate: "never", zone: "agent", rule: "internal", why: "Only the running request may record its own progress on this device." },
  { kind: "operation", id: "agent.place-answer", gate: "never", zone: "agent", rule: "private-to-shared", why: "Places a kept answer that drew on private records or targets a changed passage only after the person decides." },
  { kind: "operation", id: "agent.purge-answers", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently removes local answers that refer to an erased record." },
  { kind: "operation", id: "agent.purge-requests", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently removes local requests that refer to an erased record." },
  { kind: "operation", id: "agent.record-proposal", gate: "never", zone: "agent", rule: "internal", why: "Only Orbit may record a proposed change when an active run cannot apply it directly." },
  { kind: "operation", id: "agent.resume-request", gate: "never", zone: "agent", rule: "rights", why: "Resuming an interrupted request may cost another model call and requires the owner's explicit confirmation." },
  { kind: "operation", id: "agent.scan-programs", gate: "never", zone: "agent", rule: "rights", why: "Starts installed programs to ask their version, and no process may start on a computer without a real press." },
  { kind: "operation", id: "agent.settle-request", gate: "never", zone: "agent", rule: "internal", why: "Only the answer writer may mark a request answered after it verifies the write." },
  { kind: "operation", id: "agent.undo-proposal", gate: "never", zone: "agent", rule: "rights", why: "Reversing applied changes of a proposal requires the person's explicit click." },
  { kind: "operation", id: "alphaino.undo-run", gate: "asks", zone: "agent", rule: "rights", why: "Taking back or restoring all changes of an answer can affect work done by another run." },
  { kind: "operation", id: "agent.start-request", gate: "asks", zone: "agent", rule: "rights", why: "Starts without a press only what the person agreed to beforehand, checked against that agreement; an agent that calls it is refused." },
  { kind: "operation", id: "anchor.import-passages", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "anchor.import-passages-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "anchor.remove", gate: "never", zone: "work", rule: "rights", why: "Deletes a shared passage record during undo of the act that created it; agents cannot delete passage records directly." },
  { kind: "operation", id: "auth.create-account", gate: "never", zone: "talk", rule: "only-person-knows", why: "Connects a billing account with an API key entered by the person in the window." },
  { kind: "operation", id: "auth.delete-account", gate: "never", zone: "talk", rule: "irreversible", why: "Permanently deletes the API key from the system keychain." },
  { kind: "operation", id: "auth.update-account", gate: "never", zone: "talk", rule: "irreversible", why: "Replacing a key permanently overwrites the active key in the system keychain." },
  { kind: "operation", id: "board.import-views", gate: "never", zone: "work", rule: "rights", why: "Only a maintainer can import saved board views with their original authors into the team workspace." },
  { kind: "operation", id: "board.import-views-solo", gate: "never", zone: "work", rule: "rights", why: "Only the vault owner can import saved board views with their original authors into a personal vault." },
  { kind: "operation", id: "card.copy-link", gate: "never", zone: "content", rule: "only-person-knows", why: "Only the person decides when to replace the clipboard with this link." },
  { kind: "operation", id: "card.load", gate: "never", zone: "content", rule: "only-person-knows", why: "Only a press can request a preview on a device with automatic loading off." },
  { kind: "operation", id: "card.open-menu", gate: "never", zone: "content", rule: "only-person-knows", why: "Opens the menu at the person's current selection; agents call the individual actions instead." },
  { kind: "operation", id: "card.set-cache", gate: "never", zone: "content", rule: "internal", why: "Only the card module stores a fetched answer and its retry state on the device." },
  { kind: "operation", id: "card.set-online", gate: "asks", zone: "content", rule: "private-to-shared", why: "Going online may send site addresses from private notes to external services." },
  { kind: "operation", id: "card.take-over", gate: "asks", zone: "content", rule: "rights", why: "Reading the previous card cache uses the protected takeover service on this device." },
  { kind: "operation", id: "calendar.announce", gate: "never", zone: "work", rule: "internal", why: "Records the day of the notification on this device so no agent can consume it before delivery." },
  { kind: "operation", id: "cite.check-references", gate: "never", zone: "content", rule: "outside-link", why: "Sends identifiers and URLs to external registers/hosts to verify status; person-only." },
  { kind: "operation", id: "cite.check-zotero", gate: "never", zone: "content", rule: "outside-link", why: "Connects to the local Zotero HTTP port on this computer; person-only." },
  { kind: "operation", id: "cite.copy-reference", gate: "never", zone: "content", rule: "irreversible", why: "Copying replaces the system clipboard, whose previous contents cannot be restored." },
  { kind: "operation", id: "cite.delete-reference", gate: "asks", zone: "content", rule: "irreversible", why: "Deletes a stored reference record (even if cited in notes); asks person." },
  { kind: "operation", id: "cite.export-references", gate: "asks", zone: "content", rule: "irreversible", why: "Writes a .bib or CSL JSON file into the vault and may replace an existing file; asks person." },
  { kind: "operation", id: "cite.list-candidates", gate: "never", zone: "content", rule: "outside-link", why: "Queries external registers and local Zotero with identifiers or titles; person-only." },
  { kind: "operation", id: "cite.merge-references", gate: "asks", zone: "content", rule: "only-person-knows", why: "Deciding whether two references are the same work requires human judgment; asks person." },
  { kind: "operation", id: "cite.update-reference", gate: "asks", zone: "content", rule: "only-person-knows", why: "Editing metadata marks the reference unconfirmed and outdates note entries; asks person." },
  { kind: "operation", id: "comment.import-comments", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-comments-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-threads", gate: "never", zone: "talk", rule: "rights", why: "Imports team records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "comment.import-threads-solo", gate: "never", zone: "talk", rule: "rights", why: "Imports personal records with historical authorship; only a person may run the takeover writer." },
  { kind: "operation", id: "component.drop-draft", gate: "never", zone: "content", rule: "internal", why: "Drops a half-filled form draft on this device; only the component module calls it." },
  { kind: "operation", id: "component.keep-draft", gate: "never", zone: "content", rule: "internal", why: "Keeps a half-filled form draft on this device; only the component module calls it." },
  { kind: "operation", id: "compose.set-work", gate: "never", zone: "content", rule: "internal", why: "Keeps on this device how far a move between notes has come, so that it can go on after a crash." },
  { kind: "operation", id: "decision.conclude", gate: "never", zone: "work", rule: "final-acts", why: "Concludes a decision; one press by a person with Undo." },
  { kind: "operation", id: "decision.discard-draft", gate: "asks", zone: "work", rule: "irreversible", why: "Discards an unsaved decision draft on this device; permanently purged after 10 seconds." },
  { kind: "operation", id: "decision.import-decisions", gate: "never", zone: "work", rule: "rights", why: "Only a maintainer can import past decisions and ballots without granting a new vote into the team workspace." },
  { kind: "operation", id: "decision.import-decisions-solo", gate: "never", zone: "work", rule: "rights", why: "Only the vault owner can import past decisions and ballots without granting a new vote into a personal vault." },
  { kind: "operation", id: "decision.import-drafts", gate: "never", zone: "work", rule: "internal", why: "Imports legacy dev.23 and Personal decision drafts from device storage for the signed-in account." },
  { kind: "operation", id: "decision.keep-draft", gate: "never", zone: "work", rule: "internal", why: "Keeps unsaved decision words on this device for the current account; only the module calls it." },
  { kind: "operation", id: "decision.purge-draft", gate: "never", zone: "work", rule: "internal", why: "Permanently deletes a discarded decision draft after its 10-second Undo window; only the module calls it." },
  { kind: "operation", id: "decision.restore-draft", gate: "never", zone: "work", rule: "only-person-knows", why: "Restores a discarded decision draft within 10 seconds only for the account that wrote it." },
  { kind: "operation", id: "decision.keep-placements", gate: "never", zone: "work", rule: "internal", why: "Records only the decision positions found in a changed note on this device." },
  { kind: "operation", id: "decision.object", gate: "never", zone: "work", rule: "final-acts", why: "Raises or withdraws a personal objection to a vote outcome." },
  { kind: "operation", id: "decision.reopen", gate: "never", zone: "work", rule: "final-acts", why: "Reopens a concluded decision; opening a final act again stays with a person." },
  { kind: "operation", id: "decision.vote", gate: "never", zone: "work", rule: "final-acts", why: "Casts or changes the person’s own vote." },
  { kind: "operation", id: "decision.withdraw-vote", gate: "never", zone: "work", rule: "final-acts", why: "Takes back the person’s own vote." },
  { kind: "operation", id: "delivery.allow", gate: "never", zone: "agent", rule: "rights", why: "Only the owner may let a trusted device wake this agent once or for later requests, or withdraw that permission." },
  { kind: "operation", id: "delivery.send", gate: "never", zone: "agent", rule: "rights", why: "A signed remote request binds the person's press to the displayed agent, trusted device and payer." },
  { kind: "operation", id: "delivery.stop", gate: "never", zone: "agent", rule: "irreversible", why: "The sender cannot undo a signed withdrawal on the other device or reuse the original request." },
  { kind: "operation", id: "docmodel.drop-intent", gate: "never", zone: "content", rule: "internal", why: "Clears a completed patch receipt on this device." },
  { kind: "operation", id: "document.import-files", gate: "never", zone: "core", rule: "rights", why: "Only a maintainer can import file history under earlier authors in a team workspace." },
  { kind: "operation", id: "document.import-files-solo", gate: "never", zone: "core", rule: "rights", why: "Only the vault owner can import file history under earlier authors in a personal vault." },
  { kind: "operation", id: "editor.age-drafts", gate: "never", zone: "content", rule: "irreversible", why: "Permanently deletes 90-day-old closed device drafts without an Undo receipt." },
  { kind: "operation", id: "docmodel.set-intent", gate: "never", zone: "content", rule: "internal", why: "Keeps a recovery receipt on this device while a patch is being written." },
  { kind: "operation", id: "editor.delete-draft", gate: "asks", zone: "content", rule: "irreversible", why: "Device draft deletion has no Undo receipt and permanently erases unsent words." },
  { kind: "operation", id: "flow.change", gate: "never", zone: "work", rule: "rights", why: "A step of flow.turn-on: agrees to the changed words of an automation, in the same press." },
  { kind: "operation", id: "flow.forget-run", gate: "never", zone: "work", rule: "internal", why: "Removes an old run from the record of this device; called only by the module itself." },
  { kind: "operation", id: "flow.record-run", gate: "never", zone: "work", rule: "internal", why: "Records on this device what started an automation; called only by the module itself." },
  { kind: "operation", id: "flow.turn-on", gate: "never", zone: "work", rule: "rights", why: "Lets the agent act by itself from now on, with the words, model, account and destination shown; agreed once." },
  { kind: "operation", id: "forge.import-publications", gate: "never", zone: "work", rule: "rights", why: "Only a maintainer can import earlier publication references without approving a new publication into the team workspace." },
  { kind: "operation", id: "forge.import-publications-solo", gate: "never", zone: "work", rule: "rights", why: "Only the vault owner can import earlier publication references without approving a new publication into a personal vault." },
  { kind: "operation", id: "git.backup-now", gate: "asks", zone: "core", rule: "irreversible", why: "Publishes eligible vault files to the approved backup repository." },
  { kind: "operation", id: "git.clear-lock", gate: "never", zone: "core", rule: "irreversible", why: "Removes a reviewed Git lock outside the Orbit store." },
  { kind: "operation", id: "git.confirm-backup", gate: "never", zone: "core", rule: "irreversible", why: "Only a person approves first publication to this destination; data sent outside the vault cannot be recalled." },
  { kind: "operation", id: "git.restore-timers", gate: "never", zone: "core", rule: "rights", why: "Hands automatic Git publication back to another plugin." },
  { kind: "operation", id: "git.update-ignore", gate: "never", zone: "core", rule: "rights", why: "Changes which files the shared repository excludes from publication." },
  { kind: "operation", id: "config.share-obsidian", gate: "asks", zone: "core", rule: "rights", why: "Only a maintainer may apply shared Obsidian preferences to team devices." },
  { kind: "operation", id: "export.copy-markdown", gate: "never", zone: "content", rule: "irreversible", why: "Copying replaces the system clipboard, whose previous contents cannot be restored." },
  { kind: "operation", id: "forge.change-account", gate: "never", zone: "work", rule: "only-person-knows", why: "The person chooses the device account and replaces or removes its private access token." },
  { kind: "operation", id: "forge.create-comment", gate: "never", zone: "work", rule: "irreversible", why: "Posts a comment outside the vault in the person’s name." },
  { kind: "operation", id: "forge.create-issue", gate: "never", zone: "work", rule: "irreversible", why: "Publishes a new issue to GitHub in the person’s name." },
  { kind: "operation", id: "forge.disconnect", gate: "never", zone: "work", rule: "only-person-knows", why: "Only the person may disconnect their GitHub account and clear its access token." },
  { kind: "operation", id: "forge.merge-pull", gate: "never", zone: "work", rule: "irreversible", why: "Merges outside the vault into a shared GitHub branch." },
  { kind: "operation", id: "forge.publish-note", gate: "never", zone: "work", rule: "irreversible", why: "Sends a reviewed note and files to a GitHub repository." },
  { kind: "operation", id: "forge.react", gate: "never", zone: "work", rule: "irreversible", why: "Sends a public reaction and may notify people outside the team." },
  { kind: "operation", id: "forge.record-publication", gate: "asks", zone: "work", rule: "private-to-shared", why: "An agent may expose private note metadata in the shared publication record." },
  { kind: "operation", id: "forge.resolve-thread", gate: "asks", zone: "work", rule: "irreversible", why: "Notifies people outside the vault about a change to a GitHub review thread." },
  { kind: "operation", id: "forge.remember-check", gate: "never", zone: "work", rule: "internal", why: "Keeps review requests, pull request updates and the last check on this device. Only the Forge module calls it." },
  { kind: "operation", id: "forge.review-pull", gate: "never", zone: "work", rule: "irreversible", why: "Posts a review and verdict to GitHub as the person." },
  { kind: "operation", id: "forge.update-item", gate: "asks", zone: "work", rule: "irreversible", why: "Sends a GitHub state change, assignment, label or review request to external collaborators." },
  { kind: "operation", id: "guard.approve-build", gate: "never", zone: "core", rule: "rights", why: "Approves executable plugin files for other team devices." },
  { kind: "operation", id: "guard.deletions", gate: "never", zone: "core", rule: "irreversible", why: "Confirms or restores a mass-deletion batch before shared propagation." },
  { kind: "operation", id: "guard.forget-held-config", gate: "never", zone: "core", rule: "internal", why: "Removes this device’s resolved holds only after verification or replacement." },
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
  { kind: "operation", id: "identity.import-earlier-names", gate: "never", zone: "talk", rule: "rights", why: "Only a maintainer can import unverified historical bylines without linking or trusting any device in a team workspace." },
  { kind: "operation", id: "identity.import-earlier-names-solo", gate: "never", zone: "talk", rule: "rights", why: "The old writer generates a person-only counterpart. Personal vaults do not register this team byline reader." },
  { kind: "operation", id: "identity.join", gate: "never", zone: "talk", rule: "rights", why: "Only a person may choose the identity they use to join a team." },
  { kind: "operation", id: "identity.remove-device", gate: "never", zone: "talk", rule: "irreversible", why: "Permanently revokes a device signing key across trusted devices." },
  { kind: "operation", id: "identity.renew-device", gate: "never", zone: "talk", rule: "irreversible", why: "Replaces this device signing key and resets device trust." },
  { kind: "operation", id: "identity.take-folder", gate: "never", zone: "talk", rule: "rights", why: "Only a person may claim an existing folder as their own." },
  { kind: "operation", id: "identity.trust-device", gate: "never", zone: "talk", rule: "rights", why: "Grants another device trust to wake local agents and sign authorship." },
  { kind: "operation", id: "identity.update-agent", gate: "never", zone: "talk", rule: "rights", why: "Enables remote waking of an agent on this device." },
  { kind: "operation", id: "inbox.take-over", gate: "never", zone: "talk", rule: "rights", why: "One-time device takeover importing dev.23 inbox marks for the person; only a person may run the takeover writer." },
  { kind: "operation", id: "lifecycle.archive", gate: "asks", zone: "core", rule: "only-person-knows", why: "Archives vault files with linked tasks, decisions, comments, and exclusive attachments; an agent asks the person to confirm what goes along." },
  { kind: "operation", id: "lifecycle.delete", gate: "asks", zone: "core", rule: "irreversible", why: "Deletes vault files (to trash or permanently under Obsidian’s trash setting) together with linked records and exclusive attachments." },
  { kind: "operation", id: "lifecycle.import-moves", gate: "never", zone: "core", rule: "rights", why: "Only a maintainer can import earlier archive paths without moving any file in a team workspace." },
  { kind: "operation", id: "lifecycle.import-moves-solo", gate: "never", zone: "core", rule: "rights", why: "Only the vault owner can import earlier archive paths without moving any file in a personal vault." },
  { kind: "operation", id: "lifecycle.import-outcomes", gate: "never", zone: "core", rule: "rights", why: "Only a maintainer can import historical file operation receipts without replaying their actions in a team workspace." },
  { kind: "operation", id: "lifecycle.import-outcomes-solo", gate: "never", zone: "core", rule: "rights", why: "Only the vault owner can import historical file operation receipts without replaying their actions in a personal vault." },
  { kind: "operation", id: "lifecycle.restore", gate: "asks", zone: "core", rule: "only-person-knows", why: "Restores archived or deleted vault files and their former linked records; an agent asks the person which items should come back." },
  { kind: "operation", id: "lifecycle.settle", gate: "asks", zone: "core", rule: "only-person-knows", why: "Archives, deletes, keeps, or reattaches records whose note is missing; only the person knows how to settle orphaned items." },
  { kind: "operation", id: "lint.set-aside", gate: "never", zone: "content", rule: "internal", why: "Keeps on this device which lint findings are silenced; only the person's press or module toggles it." },
  { kind: "operation", id: "memory.end-copy", gate: "asks", zone: "agent", rule: "private-to-shared", why: "Second step of sharing and taking back; takes an entry away only once its other copy is written." },
  { kind: "operation", id: "memory.forget", gate: "asks", zone: "agent", rule: "irreversible", why: "An hour later the words are erased for good, so an agent needs the person’s yes; the person himself forgets with one press and Undo." },
  { kind: "operation", id: "memory.lend", gate: "never", zone: "agent", rule: "private-to-shared", why: "Lets an answer that others read use a private memory; only the person says so, for each entry." },
  { kind: "operation", id: "memory.share", gate: "never", zone: "agent", rule: "private-to-shared", why: "Writes a private memory where everybody can read it, in the words the person has seen." },
  { kind: "operation", id: "memory.unshare", gate: "never", zone: "agent", rule: "rights", why: "Takes a shared memory away from everybody; only its author decides that." },
  { kind: "operation", id: "logs.clear-incidents", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently deletes this device's log of errors and refusals; it has no Undo receipt." },
  { kind: "operation", id: "logs.clear-runs", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently deletes this device's traces of agent runs; they have no Undo receipt." },
  { kind: "operation", id: "logs.record-incident", gate: "never", zone: "agent", rule: "internal", why: "Keeps errors and refusals in this device's bounded log." },
  { kind: "operation", id: "logs.scrub-incidents", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently removes local incidents that refer to an erased record." },
  { kind: "operation", id: "logs.scrub-runs", gate: "never", zone: "agent", rule: "irreversible", why: "Permanently removes local run traces that refer to an erased record." },
  { kind: "operation", id: "logs.record-run", gate: "never", zone: "agent", rule: "internal", why: "Keeps the trace of an agent run in this device's bounded log." },
  { kind: "operation", id: "mention.ask", gate: "asks", zone: "talk", rule: "rights", why: "Sends note words and context to a chosen agent; waking another person's agent needs their yes." },
  { kind: "operation", id: "mention.convert", gate: "asks", zone: "talk", rule: "private-to-shared", why: "An agent turns a mention into a shared task or links it, so the person confirms first." },
  { kind: "operation", id: "mention.delete-sending", gate: "never", zone: "talk", rule: "irreversible", why: "Discards unsent requests on this device without an Undo receipt." },
  { kind: "operation", id: "mention.resend", gate: "asks", zone: "talk", rule: "irreversible", why: "Posts a whole-note comment that notifies the named people in the team; it cannot be taken back." },
  { kind: "operation", id: "mention.unlink", gate: "asks", zone: "talk", rule: "private-to-shared", why: "An agent removes a mention's link to its task in the team, so the person confirms first." },
  { kind: "operation", id: "message.create-from-orbit", gate: "asks", zone: "talk", rule: "rights", why: "Posting under the workspace’s identity is reserved to Orbit. An agent may send only under its own name." },
  { kind: "operation", id: "message.got-it", gate: "never", zone: "talk", rule: "rights", why: "Telling a sender that you have taken note is a personal confirmation; an agent never sends Got it on its person’s behalf." },
  { kind: "operation", id: "message.set-draft", gate: "never", zone: "talk", rule: "internal", why: "The compose dialog alone saves unsent recipients and titles to this device." },
  { kind: "operation", id: "model.check-server", gate: "never", zone: "agent", rule: "rights", why: "Only the owner can press to request the model list from the configured server, using its key if required." },
  { kind: "operation", id: "model.choose-account", gate: "never", zone: "agent", rule: "money", why: "Chooses which billing account pays; no other account steps in silently." },
  { kind: "operation", id: "model.create-consent", gate: "never", zone: "agent", rule: "money", why: "Authorizes sending vault text to a paid provider under published terms, remembered until terms change." },
  { kind: "operation", id: "model.create-server", gate: "never", zone: "agent", rule: "internal", why: "Adds a model server on this device; only the person's own window calls it." },
  { kind: "operation", id: "model.delete-server", gate: "never", zone: "agent", rule: "internal", why: "Removes a model server from this device; only the person's own window calls it." },
  { kind: "operation", id: "model.manage-local", gate: "never", zone: "agent", rule: "only-person-knows", why: "Only the person on this device can accept the model licence and disk use or choose to remove the local model." },
  { kind: "operation", id: "model.record-server-check", gate: "never", zone: "agent", rule: "internal", why: "Only the model module saves the result of a server check on this device." },
  { kind: "operation", id: "model.update-server", gate: "never", zone: "agent", rule: "internal", why: "Changes a model server on this device; only the person's own window calls it." },
  { kind: "operation", id: "notify.confirm-test", gate: "never", zone: "talk", rule: "only-person-knows", why: "Only the person at the screen can say whether the test banner appeared; the system doesn’t tell." },
  { kind: "operation", id: "notify.keep-told", gate: "never", zone: "talk", rule: "internal", why: "Keeps on this device what has been told, so nothing is told twice; only the module itself calls it." },
  { kind: "operation", id: "notify.open-system-settings", gate: "never", zone: "talk", rule: "rights", why: "Leads to the page of the system where only the person can allow Obsidian to send banners." },
  { kind: "operation", id: "notify.send-test", gate: "never", zone: "talk", rule: "rights", why: "Asks the system for the permission to send banners, which needs a press by the person." },
  { kind: "operation", id: "notify.withdraw-told", gate: "never", zone: "talk", rule: "internal", why: "Takes back on this device what the system refused to show; only the module itself calls it." },
  { kind: "operation", id: "obsidian-sync.enable-conflict-copies", gate: "never", zone: "core", rule: "only-person-knows", why: "The person chooses whether Obsidian Sync keeps a separate copy instead of merging conflicting edits." },
  { kind: "operation", id: "obsidian-sync.enable-other-types", gate: "never", zone: "core", rule: "irreversible", why: "Turns on uploading non-Markdown vault files to Obsidian Sync remote storage." },
  { kind: "operation", id: "ops.agree", gate: "never", zone: "core", rule: "rights", why: "Kernel approval primitive for allowed gated plans; an agent never approves its own ask." },
  { kind: "operation", id: "ops.resolve-conflict", gate: "asks", zone: "core", rule: "only-person-knows", why: "Chooses between competing concurrent versions when automatic merge cannot reconcile them." },
  { kind: "operation", id: "project.connect", gate: "asks", zone: "work", rule: "rights", why: "Changing a project repository, branch, or target controls where published notes leave the vault." },
  { kind: "operation", id: "project.import-projects", gate: "never", zone: "work", rule: "rights", why: "Legacy team takeover writer carrying historical authors and oldRights; kernel requires agent never." },
  { kind: "operation", id: "project.import-projects-solo", gate: "never", zone: "work", rule: "rights", why: "Legacy personal-vault takeover writer carrying historical records; kernel requires agent never." },
  { kind: "operation", id: "property.hand-over", gate: "asks", zone: "content", rule: "rights", why: "Grants the recipient ownership and the right to hand the note on." },
  { kind: "operation", id: "review.approve", gate: "never", zone: "work", rule: "final-acts", why: "Approves a note version; one press by a person." },
  { kind: "operation", id: "review.keep-seen", gate: "never", zone: "work", rule: "internal", why: "Remembers the note version shown in the review window on this device." },
  { kind: "operation", id: "search.forget", gate: "never", zone: "agent", rule: "irreversible", why: "One press permanently erases recent searches from this device without an Undo record." },
  { kind: "operation", id: "search.remember", gate: "never", zone: "agent", rule: "internal", why: "Records the person's search on this device only after the person opened a result, never on an agent's request." },
  { kind: "operation", id: "review.reopen", gate: "never", zone: "work", rule: "final-acts", why: "Reopens an approved review; opening a final act again stays with a person." },
  { kind: "operation", id: "review.send-back", gate: "never", zone: "work", rule: "final-acts", why: "Sends a note version back with a reason; done only by a person." },
  { kind: "operation", id: "store.cancel-erase", gate: "asks", zone: "core", rule: "only-person-knows", why: "Cancels a scheduled permanent erasure before the undo window expires; only the person knows whether to abort it." },
  { kind: "operation", id: "store.erase", gate: "never", zone: "core", rule: "irreversible", why: "Permanently removes words from logs, images, attachments and local copies without undo; requires a direct press by the person." },
  { kind: "operation", id: "store.schedule-erase", gate: "never", zone: "core", rule: "irreversible", why: "Queues permanent erasure after an undo grace window; requires a direct press by the person." },
  { kind: "operation", id: "store.stop-waiting", gate: "asks", zone: "core", rule: "irreversible", why: "Permanently stops waiting for missing changes on all devices when only the person knows a device is lost." },
  { kind: "operation", id: "sync.choose", gate: "asks", zone: "core", rule: "only-person-knows", why: "Chooses whether to send this file or accept the other version." },
  { kind: "operation", id: "sync.choose-device", gate: "asks", zone: "core", rule: "only-person-knows", why: "Only the person can decide whether to enable Git after a damaged device setting." },
  { kind: "operation", id: "sync.end-hold", gate: "never", zone: "core", rule: "internal", why: "Releases or marks an interrupted batch on this device only after checking the hold revision." },
  { kind: "operation", id: "sync.follow-again", gate: "asks", zone: "core", rule: "only-person-knows", why: "Only the branch owner can decide to save local commits separately and move the working branch to the shared tip." },
  { kind: "operation", id: "sync.import-conflicts", gate: "never", zone: "core", rule: "rights", why: "The takeover imports team conflict evidence with its original authors." },
  { kind: "operation", id: "sync.import-conflicts-solo", gate: "never", zone: "core", rule: "rights", why: "The takeover imports personal conflict evidence with its original authors." },
  { kind: "operation", id: "sync.keep-conflict-receipt", gate: "never", zone: "core", rule: "internal", why: "Records where a reviewed file save stopped on this device so retrying cannot apply it twice." },
  { kind: "operation", id: "sync.keep-branch", gate: "asks", zone: "core", rule: "only-person-knows", why: "Only the branch owner can decide to stay on a divergent checkout and dismiss its warning." },
  { kind: "operation", id: "sync.record-choice", gate: "never", zone: "core", rule: "internal", why: "Records the exact damaged settings version preserved on this device after a confirmed choice." },
  { kind: "operation", id: "sync.record-hold", gate: "never", zone: "core", rule: "internal", why: "Records a batch locally before the first change so a restart cannot expose a partial update." },
  { kind: "operation", id: "sync.resolve-conflict", gate: "asks", zone: "core", rule: "only-person-knows", why: "Decides which edits to keep when the versions cannot be joined automatically." },
  { kind: "operation", id: "task.finish", gate: "never", zone: "work", rule: "final-acts", why: "Accepts finished work; one press by a person." },
  { kind: "operation", id: "task.import-tasks", gate: "never", zone: "work", rule: "rights", why: "Legacy team takeover writer carrying historical authors and oldRights; kernel requires agent never." },
  { kind: "operation", id: "task.import-tasks-solo", gate: "never", zone: "work", rule: "rights", why: "Legacy personal-vault takeover writer carrying historical records; kernel requires agent never." },
  { kind: "operation", id: "task.set-acceptor", gate: "never", zone: "work", rule: "rights", why: "Transfers final-act acceptance authority on a task to another member." },
  { kind: "operation", id: "task.set-permission", gate: "asks", zone: "work", rule: "rights", why: "Widens who may edit a task." },
  { kind: "operation", id: "task.take-line", gate: "never", zone: "work", rule: "only-person-knows", why: "Only the person who checked the changed checklist line can confirm applying an untick or new title to the task." },
  { kind: "operation", id: "template.keep-run", gate: "never", zone: "content", rule: "internal", why: "Keeps on this device how far a template run got, for recovery and undo; only the module itself calls it." },
  { kind: "operation", id: "template.undo", gate: "asks", zone: "content", rule: "only-person-knows", why: "Moves a note created from a template to the trash and reverses its tasks; an agent asks the person first." },
  { kind: "operation", id: "tool.allow-steps", gate: "asks", zone: "agent", rule: "rights", why: "Only a person can authorize the selected changes in this plan." },
  { kind: "operation", id: "tool.choose-steps", gate: "never", zone: "agent", rule: "rights", why: "Only the person can change which steps a pending approval would cover." },
  { kind: "operation", id: "tool.create-access", gate: "never", zone: "agent", rule: "rights", why: "Grants a program access to this vault on behalf of the person." },
  { kind: "operation", id: "tool.create-approval", gate: "never", zone: "agent", rule: "rights", why: "Sets when an agent may act without asking this person again." },
  { kind: "operation", id: "tool.decline-steps", gate: "never", zone: "agent", rule: "rights", why: "Only the person can decline the changes waiting for their decision." },
  { kind: "operation", id: "tool.delete-access", gate: "never", zone: "agent", rule: "irreversible", why: "Revokes a program key and ends its active requests; the key cannot be restored." },
  { kind: "operation", id: "tool.delete-approval", gate: "never", zone: "agent", rule: "rights", why: "Removing an ask-first preference can widen what an agent may do without asking." },
  { kind: "operation", id: "tool.forget-plan", gate: "never", zone: "agent", rule: "internal", why: "Prunes finished change records beyond the device retention limit." },
  { kind: "operation", id: "tool.keep-plan", gate: "never", zone: "agent", rule: "internal", why: "Records progress on this device before and after each change." },
  { kind: "operation", id: "tool.mark-access", gate: "never", zone: "agent", rule: "internal", why: "Records the last time a connected program used this device." },
  { kind: "operation", id: "tool.save-skill", gate: "never", zone: "agent", rule: "only-person-knows", why: "The person chooses where to save the instructions for an outside program." },
  { kind: "operation", id: "tool.undo-steps", gate: "asks", zone: "agent", rule: "rights", why: "Taking back or restoring a whole answer can change work done by another agent run." },
  { kind: "operation", id: "tool.view-access", gate: "never", zone: "agent", rule: "rights", why: "Reveals the connection key that grants a program access to the vault." },
  { kind: "operation", id: "transfer.keep-both", gate: "never", zone: "core", rule: "only-person-knows", why: "Resolves an ambiguous legacy duplicate-ID collision by importing the second record under a new ID." },
  { kind: "operation", id: "transfer.remember-drafts", gate: "never", zone: "core", rule: "internal", why: "Writes local import receipts to prevent a deleted draft from reappearing." },
  { kind: "operation", id: "transfer.retry", gate: "never", zone: "core", rule: "only-person-knows", why: "Only the signed-in person may import unsent drafts from the old account on this device." },
  { kind: "operation", id: "transfer.save-remarks", gate: "never", zone: "core", rule: "internal", why: "Keeps unreadable records and their locations on the importing device for review." },
  { kind: "operation", id: "transfer.save-run", gate: "never", zone: "core", rule: "internal", why: "Stores local import counts and completion state so an interrupted import can resume." },
  { kind: "operation", id: "transfer.start", gate: "never", zone: "core", rule: "irreversible", why: "One-time vault takeover importing legacy records and historical authors into the shared store." },
  { kind: "confirm", id: "src/modules/alphaino/page/use.ts#usesOf.withPrivateCheck", zone: "agent", rule: "private-to-shared", why: "Ask once before placing an answer based on private sources where teammates could read it. Never ask in a solo workspace or for a private destination." },
  { kind: "confirm", id: "src/modules/component/block.ts#mountBlock.yesTo.layer", zone: "content", rule: "rights", why: "Confirms a consequential note-block action (leaving the vault or waking another person's agent) before executing." },
  { kind: "confirm", id: "src/modules/detail/screen.ts#Screen.asked", zone: "work", rule: "irreversible", why: "Closing an unsaved draft when the device cannot store it permanently discards unwritten words." },
  { kind: "confirm", id: "src/modules/guard/team-ui.ts#handOver", zone: "core", rule: "rights", why: "Confirms who will be super administrator and who will retain maintainer access." },
  { kind: "confirm", id: "src/modules/guard/team-ui.ts#signers.action", zone: "core", rule: "rights", why: "Changes which maintainer signatures this device trusts by accepting a commit, pinning a key or clearing the pin." },
  { kind: "confirm", id: "src/modules/identity/view.ts#IdentityPage.removing", zone: "talk", rule: "irreversible", why: "Confirms once before permanently revoking a device signing key." },
  { kind: "confirm", id: "src/modules/identity/view.ts#IdentityPage.startingAnew", zone: "talk", rule: "irreversible", why: "Confirms once before replacing this device signing key and resetting trust." },
  { kind: "confirm", id: "src/modules/memory/page/actions.ts#memoryActions.forget", zone: "agent", rule: "irreversible", why: "The person reviews which memories, dependent summaries and hidden details will be removed before confirming." },
  { kind: "confirm", id: "src/modules/memory/page/actions.ts#memoryActions.move", zone: "agent", rule: "private-to-shared", why: "The author reviews the text and sources the team will see before sharing, or confirms taking the shared entry back." },
  { kind: "confirm", id: "src/modules/memory/page/actions.ts#memoryActions.tools", zone: "agent", rule: "private-to-shared", why: "The owner reviews the private sentence before allowing the agent to use it in answers others can read." },
  { kind: "confirm", id: "src/modules/mention/question.ts#askPerson.layer", zone: "talk", rule: "rights", why: "Asks once before waking somebody else's agent for the first time, then remembers." },
  { kind: "confirm", id: "src/modules/store/erase/dialog.ts#openEraseConfirm", zone: "core", rule: "irreversible", why: "The person confirms which records and copies will be erased without undo." },
] as const satisfies readonly StaysAsk[];

export const goes = [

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
