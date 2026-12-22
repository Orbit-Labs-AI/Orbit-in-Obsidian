"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const { disputeOf } = require("../../orbit-core/collab/task-dispute");

const FIELDS = Object.freeze({
  title: "Title", status: "Status", priority: "Priority", due: "Due date", assignees: "Assigned to", parentId: "Parent task", blockedBy: "Blocked by", related: "Related tasks",
  labels: "Labels", project: "Project", cycle: "Cycle", links: "Related documents", decisionId: "Linked decision", permission: "Permissions", editors: "Editors", owner: "Owner", archived: "Archived",
});
const PARTS = Object.freeze({ line: "Line in the note", description: "Description", comments: "Comments", beside: "Text beside the task", task: "Whole task", list: "Task list", passage: "" });
const EFFECTS = Object.freeze({
  task: "The two versions of this task could not be merged part by part: the one you choose stays whole, the other is dropped.",
  list: "Your choice applies to everything shown here: one version stays, the other is dropped.",
  passage: "Your choice replaces exactly what is shown here.",
});
const PART_EFFECT = "Only this part is left to choose; every other change to the task is already merged.";
const PERMISSIONS = Object.freeze({ team: "Team", participants: "Participants", owner: "Owner only" });
const WORDS = new Set(["status", "priority"]), REFERENCES = new Set(["parentId", "blockedBy", "related", "decisionId"]), PEOPLE = new Set(["assignees", "editors", "owner"]), PAGES = new Set(["links"]);
const TOO_LONG = "The other version is long; it was saved as a copy next to the note.", STRUCTURED = "A structured value differs; open the file to compare.";
const NOT_SHOWN = "The other version cannot be shown here, so it cannot be taken. The note stays as it is.", ALIKE = "Both versions read the same; they differ only in details that Orbit keeps for itself.";

const listed = values => values.join(language() === "en" ? ", " : "、");
const pageName = path => String(path).split("/").at(-1).replace(/\.md$/i, "");

function wordsOf(key, value, titleOf) {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) { const all = value.map(entry => wordsOf(key, entry, titleOf)); return all.includes(null) ? null : listed(all); }
  if (REFERENCES.has(key)) return titleOf(value) || null;
  if (WORDS.has(key)) return t(String(value));
  if (key === "permission") return t(PERMISSIONS[value] || String(value));
  if (PEOPLE.has(key)) return `@${value}`;
  if (PAGES.has(key)) return pageName(value);
  if (typeof value === "boolean") return t(value ? "Yes" : "No");
  return typeof value === "object" ? null : String(value);
}

function textOf(pieces, titleOf, named) {
  if (!pieces) return null;
  const all = pieces.map(({ text, field, value }) => {
    const words = text ?? wordsOf(field, value, titleOf);
    return text !== undefined || words === null || !named ? words : t("{field}: {value}", { field: t(FIELDS[field] || field), value: words || t("None") });
  });
  return all.includes(null) ? null : all.join("\n");
}

function besides(text, last) {
  const pieces = String(text || "").split(/[^\n]*<!-- orbit-[^\n]*/), near = (last ? pieces.at(-1) : pieces[0]).split("\n").filter(line => line.trim());
  return ((last ? near.at(-1) : near[0]) || "").replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?)/, "");
}

function plainValue(text) {
  try { const v = JSON.parse(text); return v === null ? "" : ["string", "number", "boolean"].includes(typeof v) ? String(v) : null; }
  catch { return String(text || ""); }
}

function sidesOf(rec, dispute, titleOf) {
  if (dispute) {
    const [kept, other] = dispute.sides.map((pieces, side) => (pieces?.length || !(side ? rec.theirs : rec.ours || rec.quote) ? textOf(pieces, titleOf, dispute.part !== "field") : null));
    return [kept ?? t("(cannot be shown here)"), other];
  }
  return rec.kind === "json" ? [rec.ours || rec.quote, rec.theirs].map(plainValue) : [rec.quote, rec.theirs];
}

function describeConflict(rec, { titleOf = () => "" } = {}) {
  const dispute = disputeOf(rec), part = dispute && (dispute.part === "field" ? FIELDS[dispute.keys[0]] || dispute.keys[0] : PARTS[dispute.part]);
  const told = {
    about: dispute ? [dispute.id && t("Task"), dispute.title, part && t(part)].filter(Boolean).join(" · ") : "", kept: null, other: null, before: "", after: "", note: "",
    effect: dispute ? t(EFFECTS[dispute.part] || PART_EFFECT) : "", choices: ["keep"], copy: false,
  };
  if (rec.copyPath && (!rec.theirs || (!rec.quote && rec.to > rec.from))) return { ...told, note: t(TOO_LONG), effect: "", copy: true };
  const [kept, other] = sidesOf(rec, dispute, titleOf), structured = rec.kind === "json" && (kept === null || other === null);
  if (dispute && other === null) return { ...told, note: t(NOT_SHOWN), effect: "" };
  const passage = rec.kind === "text" && !["passage", "list"].includes(dispute?.part);
  return {
    ...told, kept: structured ? null : kept, other: structured ? null : other,
    ...(passage && dispute?.part !== "beside" ? { before: besides(rec.prefix, true), after: besides(rec.suffix, false) } : {}),
    note: structured ? t(STRUCTURED) : dispute && kept === other ? t(ALIKE) : "",
    choices: ["keep", ...(rec.kind !== "json" || rec.pointer ? ["theirs"] : []), ...(passage && rec.theirs ? ["both"] : [])],
  };
}

module.exports = { describeConflict };
