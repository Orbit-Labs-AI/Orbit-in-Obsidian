"use strict";

const { t } = require("../../../../orbit-core/runtime/i18n");
const { dialog, disclosure } = require("../../../../orbit-core/ui/structures");
const { switchControl } = require("../../../../orbit-core/ui/ui-kit");
const { banner } = require("../../../../orbit-core/ui/controls");
const { REFUSALS, tagKey } = require("./property-plan");

const SHOWN_NOTES = 200;

function changeText({ changes, refused, kept }) {
  const gone = changes.filter(change => change.what === "tag").map(change => change.tag), names = (what, list = changes) => list.filter(change => change.what === what).map(change => change.field);
  return [
    ...changes.filter(change => change.what === "renamed").map(({ from, to }) => `${from} → ${to}`),
    ...(gone.length ? [t("without the tags {tags}", { tags: gone.join(", ") })] : []),
    ...(names("removed").length ? [t("without {fields}", { fields: names("removed").join(", ") })] : []),
    ...(names("filled").length ? [t("{field} added", { field: names("filled").join(", ") })] : []),
    ...(names("format").length ? [t("{fields} in its usual form", { fields: names("format").join(", ") })] : []),
    ...(changes.some(change => change.what === "order") ? [t("in the usual order")] : []),
    ...(kept.length ? [t("{fields} left as it is: the value is not clear", { fields: kept.join(", ") })] : []),
    ...(refused ? [t("left as it is: {reason}", { reason: t(REFUSALS[refused] || refused) })] : []),
  ].join(" · ");
}

class PropertyDialog {
  constructor(plugin) {
    Object.assign(this, { plugin, service: plugin.propertyService, survey: null, tags: new Set(), fields: new Set() });
    this.handle = dialog(plugin.app, {
      title: t("Normalize all document properties"),
      hero: t("Notes that have properties all use the same ones: added, updated, Agent and Types. Only what stands between the two lines of dashes changes, never the text below."),
      className: "orbit-personal-dialog orbit-personal-properties",
      cancel: t("Close"),
      primary: { label: t("Apply"), run: () => this.apply() },
      onOpen: handle => { plugin.dialogs.add(handle); this.look(); },
      onClose: handle => plugin.dialogs.delete(handle),
    });
  }
  open() { this.handle.open(); return this; }
  look() {
    this.handle.primary.disabled = true;
    this.handle.load(() => this.service.survey(), { label: t("Looking through the notes…"), render: (box, survey) => this.show(box, survey) });
  }
  options() { return { tags: this.tags, fields: this.fields }; }
  rows() {
    return this.service.plans(this.survey, this.options()).filter(row => row.plan.changed || row.refused || row.kept.length).map(({ path, plan, refused, kept }) => ({ path, changes: plan.changes, refused, kept }));
  }

  show(box, survey) {
    Object.assign(this, { box, survey, tags: new Set(survey.tags.filter(use => use.redundant).map(use => tagKey(use.tag))), fields: new Set() });
    box.replaceChildren();
    this.sum = box.createEl("p", { cls: "orbit-ui-meta orbit-personal-properties-sum", attr: { role: "status" } });
    this.choices(box, t("Tags"), survey.tags.map(use => ({
      name: use.tag, chosen: this.tags, key: tagKey(use.tag),
      note: [t("{count} note(s)", { count: use.notes }), use.redundant ? t("the title, a folder or another property says the same") : ""],
    })), t("A tag that is switched on is removed from every note."));
    this.choices(box, t("Other properties"), survey.fields.map(use => ({
      name: use.field, chosen: this.fields, key: use.field, note: [t("{count} note(s)", { count: use.notes }), use.examples.join(", ")],
    })), t("They are yours, so they stay unless you switch them on to remove them."));
    this.list = disclosure(box, { title: t("Notes that change"), className: "orbit-personal-properties-notes", onToggle: open => { if (open) this.listNotes(this.list.body, this.rows()); } });
    this.count();
  }
  choices(box, title, items, help) {
    if (!items.length) return;
    const section = box.createEl("section", { cls: "orbit-ui-modal-section" });
    section.createEl("h3", { cls: "orbit-ui-modal-section-title", text: title });
    section.createDiv({ cls: "orbit-ui-field-help", text: help });
    for (const { name, key, note, chosen } of items) {
      const row = section.createDiv({ cls: "orbit-personal-property" }), text = row.createDiv({ cls: "orbit-personal-property-text" });
      text.createDiv({ cls: "orbit-personal-property-name", text: name });
      text.createDiv({ cls: "orbit-ui-meta", text: note.filter(Boolean).join(" · ") });
      switchControl(row, { value: chosen.has(key), label: t("Remove {name}", { name }), onChange: on => { chosen[on ? "add" : "delete"](key); this.count(); } }).dataset.name = name;
    }
  }
  count() {
    const changed = this.rows().filter(row => row.changes.length).length;
    this.sum.setText(changed ? t("{changed} of {count} notes with properties change.", { changed, count: this.survey.rows.length }) : t("The properties of every note are in order."));
    this.handle.primary.disabled = !changed;
    if (this.list.open) this.listNotes(this.list.body, this.rows());
  }
  listNotes(box, rows) {
    box.replaceChildren();
    for (const row of rows.slice(0, SHOWN_NOTES)) {
      const item = box.createDiv({ cls: "orbit-personal-property" }), text = item.createDiv({ cls: "orbit-personal-property-text" });
      text.createDiv({ cls: "orbit-personal-property-name", text: row.path });
      text.createDiv({ cls: "orbit-ui-meta", text: changeText(row) });
    }
    if (rows.length > SHOWN_NOTES) box.createDiv({ cls: "orbit-ui-meta", text: t("and {count} more", { count: rows.length - SHOWN_NOTES }) });
  }

  async apply() {
    const known = new Map(this.survey.tags.map(use => [tagKey(use.tag), use.tag]));
    const report = await this.service.normalizeAll({ dryRun: false, removeTags: [...this.tags].map(key => known.get(key)), removeFields: [...this.fields] });
    this.done(report);
    return false;
  }
  done(report) {
    const skipped = report.rows.filter(row => row.skipped).map(row => row.path), undo = { label: t("Undo"), action: "undo", onClick: () => { void this.undo(); } };
    this.handle.primary.disabled = true;
    this.box.replaceChildren();
    banner(this.box, { tone: skipped.length ? "warning" : "success", live: true, text: t("{count} note(s) changed.", { count: report.written }), actions: report.written ? [undo] : [],
      fix: skipped.length ? t("Left as they were, because they changed meanwhile or their files are in use: {files}", { files: skipped.join(", ") }) : "" });
    this.listNotes(this.box.createDiv({ cls: "orbit-personal-properties-notes" }), report.rows.filter(row => row.written));
  }
  async undo() {
    try {
      const { restored, skipped } = await this.service.undo();
      this.show(this.box, await this.service.survey());
      this.box.prepend(banner(this.box, { tone: skipped.length ? "warning" : "success", live: true, text: t("{count} note(s) have their former properties again.", { count: restored }),
        fix: skipped.length ? t("Left as they are, because their properties changed since or their files are in use: {files}", { files: skipped.join(", ") }) : "" }).el);
    } catch (error) { this.plugin.notifyError(error); }
  }
}

module.exports = { PropertyDialog, changeText };
