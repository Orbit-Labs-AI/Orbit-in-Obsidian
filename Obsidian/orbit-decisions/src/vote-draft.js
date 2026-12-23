"use strict";

const { stable } = require("../../orbit-core/collab/core-constants");
const { hasConflicts, localDate, localTime, optionIds, revision, wording } = require("./vote-view");

const words = value => String(value ?? "").trim();
const writtenIn = ({ choices, otherText }) => (choices.includes("other") ? words(otherText) : "");
const MEANING = {
  options: rows => rows.map(({ id, label }) => ({ id: id || "", label: wording(label) })).filter(row => row.label),
  eligible: logins => [...logins].sort(),
  closesAt: ({ date, time }) => date && `${date} ${time}`,
  preset: () => "",
  answer: answer => [[...answer.choices].sort(), writtenIn(answer), !!answer.conflicted],
};
const same = (field, a, b) => { const of = MEANING[field] || words; return stable(of(a)) === stable(of(b)); };

const context = v => ({ rationale: v.rationale || "" });
const definition = v => ({
  title: v.title || "", options: (v.options || []).map(({ id, label }) => ({ id, label })), mode: v.mode === "multiple" ? "multiple" : "single",
  allowOther: v.allowOther !== false, eligible: v.eligible || [], quorum: String(v.quorum ?? 1),
  closesAt: { date: localDate(v.closesAt), time: localTime(v.closesAt) || "23:59" },
});
const READ = {
  context,
  definition,
  creation: v => ({ ...definition(v), ...context(v), priority: v.priority || "none", permission: v.permission || "team", taskId: v.taskId || "", preset: v.preset || "custom" }),
  ballot: own => ({ answer: { choices: own && !own.values.withdrawn ? [...own.values.choices || []] : [], otherText: own?.values.otherText || "", conflicted: hasConflicts(own) } }),
};

class Section {
  constructor(read, record) {
    const base = read(record);
    Object.assign(this, { read, base, typed: { ...base }, sent: [], newer: [], done: false });
  }

  get coming() { return Object.assign({}, this.base, ...this.sent.map(({ values }) => values)); }

  changed() {
    this.settle();
    const { base, typed, coming } = this;
    return Object.keys(base).filter(field => !same(field, typed[field], base[field]) || !same(field, typed[field], coming[field]));
  }

  get dirty() { return this.changed().length > 0; }
  get saving() { this.settle(); return this.sent.length > 0; }
  get unsaved() { return this.dirty; }

  press() {
    const { typed } = this, sent = { values: Object.fromEntries(this.changed().map(field => [field, typed[field]])), over: "" };
    this.sent.push(sent);
    return sent;
  }

  settle() {
    let landed = false;
    while (this.sent[0]?.over) {
      const sent = this.sent.shift();
      if (sent.over === "saved") { this.land(sent); landed = true; }
    }
    if (landed) this.done = !this.dirty;
  }

  land({ values }) { Object.assign(this.base, values); }

  meet(record) {
    this.settle();
    const now = this.read(record), shows = (field, { values }) => field in values && same(field, now[field], values[field]);
    for (let next; (next = this.sent[0]) && Object.keys(next.values).length && Object.keys(next.values).every(field => shows(field, next));) {
      next.over = "saved";
      this.settle();
    }
    const changed = this.changed();
    this.newer = Object.keys(this.base).filter(field => {
      if (same(field, now[field], this.base[field]) || this.sent.some(sent => shows(field, sent))) return false;
      if (changed.includes(field) && !same(field, now[field], this.typed[field])) return true;
      this.base[field] = now[field];
      if (!changed.includes(field)) this.typed[field] = now[field];
      return false;
    });
  }

  blocks({ values }) { return this.newer.some(field => field in values); }

  keepTyped(field, record) {
    this.base[field] = this.read(record)[field];
    this.newer = this.newer.filter(name => name !== field);
  }

  takeNewer(field, record) {
    this.keepTyped(field, record);
    this.typed[field] = this.base[field];
    for (const { values } of this.sent) delete values[field];
  }

  copy() { return Object.assign(Object.create(Object.getPrototypeOf(this)), this, { base: { ...this.base }, typed: { ...this.typed }, sent: [...this.sent] }); }
}

class Ballot extends Section {
  constructor(own) {
    super(READ.ballot, own);
    Object.assign(this, { revision: revision(own), seen: revision(own), asked: "", wording: "", resolve: false, noOther: false, wanted: false });
  }

  get choices() { return this.typed.answer.choices; }
  get otherText() { return this.typed.answer.otherText; }
  get settled() { this.settle(); return same("answer", this.typed.answer, this.coming.answer); }
  get unsaved() { return this.dirty || this.stranded; }
  get written() { return writtenIn(this.typed.answer); }
  get waits() { return this.choices.includes("other") && (!this.written || ![this.asked, writtenIn(this.base.answer)].includes(this.written)); }

  get stranded() { const text = words(this.otherText); return this.noOther && !!text && text !== writtenIn(this.base.answer); }

  answer(change) {
    if ("otherText" in change) this.wanted = true;
    else if (!this.noOther) this.wanted = change.choices.includes("other");
    this.typed.answer = { choices: this.choices, otherText: this.otherText, ...change };
  }
  restore() { const { answer } = this.base; this.typed.answer = writtenIn(answer) && !this.stranded ? answer : { ...answer, otherText: this.otherText }; }

  fit(vote) {
    const offered = optionIds(vote), reopened = this.stranded && this.wanted && offered.includes("other");
    this.noOther = !offered.includes("other");
    if (reopened) this.answer({ choices: [...(vote.mode === "multiple" ? this.choices.filter(id => id !== "other") : []), "other"] });
    const left = this.choices.filter(id => offered.includes(id) || (id === "other" && this.written));
    if (left.length === this.choices.length || !this.dirty || this.saving) return false;
    if (left.length) this.answer({ choices: left }); else this.restore();
    return true;
  }

  press(answer = this.typed.answer) {
    const sent = { values: { answer: { choices: [...answer.choices], otherText: answer.choices.includes("other") ? answer.otherText : "" } }, wording: this.wording, resolve: this.resolve, over: "" };
    this.asked = writtenIn(answer);
    this.sent.push(sent);
    return sent;
  }

  land(sent) {
    super.land(sent);
    Object.assign(this, { revision: sent.revision, seen: sent.revision, resolve: false });
  }

  accept(own) { Object.assign(this, { base: this.read(own), revision: revision(own), seen: revision(own) }); }

  meet(own) {
    this.settle();
    const now = revision(own), { answer } = this.read(own), [next] = this.sent;
    if (now === this.revision) return "";
    if (next) {
      if (same("answer", answer, next.values.answer)) { Object.assign(next, { over: "saved", revision: now }); this.settle(); }
      return "";
    }
    const lost = this.dirty && !same("answer", this.typed.answer, answer), told = this.seen === now;
    if (lost && this.written) { Object.assign(this, { seen: now, resolve: false }); return told ? "" : "kept"; }
    this.accept(own);
    this.resolve = false;
    if (!same("answer", this.typed.answer, answer)) this.restore();
    return lost ? "replaced" : "";
  }

  copy() { return Object.assign(super.copy(), { resolve: false }); }
}

class VoteDraft {
  constructor(id, actor) { Object.assign(this, { id, actor, creation: null, context: null, definition: null, ballot: null, reopening: null, repair: null }); }

  begin(name, record) { return (this[name] ||= name === "ballot" ? new Ballot(record) : new Section(READ[name], record)); }

  meet(values) {
    for (const name of ["context", "definition"]) {
      const section = this[name];
      section?.meet(values);
      if (section?.done && !section.dirty) this[name] = null;
      if (section) section.done = false;
    }
  }

  get unsaved() {
    const { picks, chosen } = this.repair || {};
    return !!(["creation", "context", "definition", "ballot"].some(name => this[name]?.unsaved) || this.reopening?.chosen || Object.keys({ ...picks, ...chosen }).length);
  }

  static unsavedOf(drafts) {
    const unsaved = [...drafts || []].filter(draft => draft.unsaved);
    return unsaved.length ? unsaved : null;
  }

  copy() {
    const { creation, context, definition, ballot, reopening, repair } = this, kept = section => (section?.unsaved ? section.copy() : null);
    return Object.assign(new VoteDraft(this.id, this.actor), {
      creation: kept(creation), context: kept(context), definition: kept(definition), ballot: kept(ballot),
      reopening: reopening && { ...reopening },
      repair: repair && { ...repair, picks: { ...repair.picks }, chosen: { ...repair.chosen } },
    });
  }
}

module.exports = { VoteDraft };
