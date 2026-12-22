"use strict";

const { stable } = require("../../orbit-core/collab/core-constants");
const { hasConflicts, localDate, localTime } = require("./vote-view");

const words = value => String(value ?? "").trim();
const MEANING = {
  options: rows => rows.map(({ id, label }) => ({ id: id || "", label: words(label) })).filter(row => row.label),
  eligible: logins => [...logins].sort(),
  closesAt: ({ date, time }) => date && `${date} ${time}`,
};
const same = (field, a, b) => { const of = MEANING[field] || words; return stable(of(a)) === stable(of(b)); };

const READ = {
  context: v => ({ rationale: v.rationale || "" }),
  definition: v => ({
    title: v.title || "", options: (v.options || []).map(({ id, label }) => ({ id, label })), mode: v.mode === "multiple" ? "multiple" : "single",
    allowOther: v.allowOther !== false, eligible: v.eligible || [], quorum: String(v.quorum ?? 1),
    closesAt: { date: localDate(v.closesAt), time: localTime(v.closesAt) || "23:59" },
  }),
};

class Section {
  constructor(read, values) {
    this.read = read;
    this.base = read(values);
    this.typed = { ...this.base };
    this.sent = null;
    this.newer = [];
    this.done = false;
  }

  touched(field) { return !same(field, this.typed[field], this.base[field]); }
  get dirty() { return Object.keys(this.base).some(field => this.touched(field)); }

  meet(values) {
    const now = this.read(values);
    let landed = false;
    this.newer = Object.keys(this.base).filter(field => {
      if (same(field, now[field], this.base[field])) return false;
      const own = !!this.sent && same(field, now[field], this.sent[field]);
      if (!this.touched(field)) this.typed[field] = now[field];
      else if (!own && !same(field, now[field], this.typed[field])) return true;
      this.base[field] = now[field];
      landed ||= own;
      return false;
    });
    this.done = landed && !this.dirty;
    return this.newer.length === 0;
  }

  keepTyped(field, values) {
    this.base[field] = this.read(values)[field];
    this.newer = this.newer.filter(name => name !== field);
  }

  takeNewer(field, values) {
    this.keepTyped(field, values);
    this.typed[field] = this.base[field];
  }

  send() { this.sent = { ...this.typed }; }
  copy() { return Object.assign(Object.create(Section.prototype), this, { base: { ...this.base }, typed: { ...this.typed } }); }
}

class VoteDraft {
  constructor(id, actor) { Object.assign(this, { id, actor, context: null, definition: null, ballot: null, reopening: null, repair: null }); }

  begin(name, values) { return (this[name] ||= new Section(READ[name], values)); }

  meet(values) {
    for (const name of Object.keys(READ)) {
      this[name]?.meet(values);
      if (this[name]?.done) this[name] = null;
    }
  }

  get unsaved() {
    const { picks, chosen } = this.repair || {};
    return !!(this.context?.dirty || this.definition?.dirty || this.ballot?.dirty || this.reopening?.chosen || Object.keys({ ...picks, ...chosen }).length);
  }

  static unsavedOf(drafts) {
    const unsaved = [...drafts || []].filter(draft => draft.unsaved);
    return unsaved.length ? unsaved : null;
  }

  copy() {
    const { context, definition, ballot, reopening, repair } = this;
    return Object.assign(new VoteDraft(this.id, this.actor), {
      context: context?.dirty ? context.copy() : null,
      definition: definition?.dirty ? definition.copy() : null,
      ballot: ballot?.dirty ? { ...ballot, choices: new Set(ballot.choices), resolve: false, saving: null } : null,
      reopening: reopening && { ...reopening },
      repair: repair && { ...repair, picks: { ...repair.picks }, chosen: { ...repair.chosen } },
    });
  }
}

function answered(ballot, saved) {
  if (hasConflicts(saved)) return false;
  const chosen = [...ballot.choices];
  if (!saved || saved.values.withdrawn) return !chosen.length;
  const { choices, otherText = "" } = saved.values;
  return chosen.length === choices.length && chosen.every(id => choices.includes(id)) && otherText === (ballot.choices.has("other") ? ballot.otherText : "");
}

module.exports = { VoteDraft, answered };
