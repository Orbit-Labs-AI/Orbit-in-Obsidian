"use strict";

const { catalogText, t } = require("../orbit-core/runtime/i18n");

const SAME_ID = "Two tasks carry the same ID, often after a task was copied.";
const BY_STAGE = Object.freeze({ reconcile: "The note disagrees with the task records about a task.", "duplicate-id": SAME_ID });
const BY_MESSAGE = Object.freeze([
  [/^E[A-Z0-9]+: /, "The note could not be read from the disk of this device."],
  [/^Frontmatter |^Unresolved alias|frontmatter key|at line \d+, column \d+/, "The properties at the top of the note cannot be read."],
  [/metadata delimiter|\bJSON\b/, "A task's hidden data line is damaged, usually because a link was written into the middle of it."],
  [/task region/, "The markers that enclose the task list are missing or out of order."],
  [/status headings/, "A status heading of the task list was changed, removed or moved."],
  [/^Duplicate task|primary anchors/, SAME_ID],
  [/1 MiB/, "The note is larger than 1 MiB."],
  [/during scanning/, "The note was moved or replaced while Orbit read it."],
  [/64 KiB/, "One task or paragraph of the note is larger than 64 KiB."],
  [/Git conflict markers/, "The note still holds the conflict markers of a Git merge."],
  [/^Invalid personal task |^Personal task has /, "A task's hidden data line holds a value that Orbit cannot use."],
  [/delimiter|Overlapping|overlaps|crosses a status heading|checkbox anchor|comments were edited/, "The marks that Orbit keeps around a task are damaged: one is missing, doubled or in the wrong place."],
  [/orbit_|due date|document permission/, "A property of the note holds a value that Orbit cannot use."],
]);

function setAsideReason({ stage = "", message = "", line = null }) {
  const plain = BY_STAGE[stage] || (stage !== "converted-twice" && BY_MESSAGE.find(([pattern]) => pattern.test(message))?.[1]);
  const reason = plain ? t(plain) : catalogText(message) || t("Orbit could not read this note: {error}", { error: message || t("Unknown error.") });
  return Number.isInteger(line) ? t("Line {line}: {reason}", { line, reason }) : reason;
}

module.exports = { setAsideReason };
