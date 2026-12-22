"use strict";

const { signsIn, writerOf } = require("../../orbit-core/collab/document-records");
const { LAYOUTS, storePath } = require("../../orbit-core/collab/store-layout");
const { OID_RE, catBlobs, isObj } = require("./git");

const RECORD_MAX = 16 * 1048576;

function changesIn(versions) {
  return versions.filter(({ before }) => before.length).map(({ sha, maintainers, before }) => {
    const roles = [...new Set([...maintainers, ...before.flat()])].map(login => {
      const sides = before.map(list => list.includes(login));
      return [login, sides.every(Boolean) ? true : sides.some(Boolean) ? null : false];
    });
    return { commit: sha, roles: Object.fromEntries(roles.filter(([login, role]) => role !== true || !maintainers.includes(login))) };
  }).filter(({ roles }) => Object.keys(roles).length);
}

const isChange = value => isObj(value) && OID_RE.test(value.commit || "") && isObj(value.roles) && Object.values(value.roles).every(role => role === null || typeof role === "boolean");
const changesFrom = value => (Array.isArray(value) && value.every(isChange) ? value : null);

async function linesUpTo(git, changes) {
  const folders = LAYOUTS.map(layout => storePath(layout, "tasksDb")), lines = new Map();
  const trees = await Promise.all(changes.map(({ commit }) => git.fields(["ls-tree", "-r", "-z", commit, "--", ...folders], { ok: [0] })));
  const files = trees.flatMap((entries, at) => entries.flatMap(entry => {
    const [, blob, path] = /^\d+ blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry) || [], login = path ? writerOf(path) : "";
    return Object.hasOwn(changes[at].roles, login) ? [{ blob, login, role: changes[at].roles[login] }] : [];
  }));
  const texts = await catBlobs(git, files.map(({ blob }) => blob), { maxBytes: RECORD_MAX });
  for (const { blob, login, role } of files) {
    if (!texts.has(blob)) throw new Error("The records of an earlier maintainer could not be read.");
    if (!lines.has(login)) lines.set(login, new Map());
    const known = lines.get(login);
    for (const sign of signsIn(texts.get(blob).toString("utf8"))) if (!known.has(sign)) known.set(sign, role);
  }
  return lines;
}

class MaintainerTerms {
  constructor({ git, maintainers, changed = () => {}, failed = () => {} }) {
    Object.assign(this, { git, maintainers, changed, failed, changes: null, key: "null", lines: new Map(), reading: null, isRead: false });
  }
  async follow(changes) {
    const key = JSON.stringify(changes ?? null);
    if (key === this.key) return this.reading;
    Object.assign(this, { key, changes, isRead: false });
    const settle = lines => { if (this.key === key) { Object.assign(this, { lines, reading: null, isRead: true }); this.changed(); } };
    if (!changes?.length) return settle(new Map());
    return (this.reading = linesUpTo(this.git(), changes).then(settle, error => { if (this.key === key) { Object.assign(this, { key: "", reading: null }); this.failed(error); } }));
  }
  wrote(login, sign) {
    const role = this.lines.get(login)?.get(sign), hasChanged = this.changes?.some(({ roles }) => Object.hasOwn(roles, login));
    if (typeof role === "boolean") return role;
    if (this.maintainers().includes(login)) return hasChanged && !this.isRead ? null : true;
    return this.changes && !hasChanged ? false : null;
  }
}

module.exports = { MaintainerTerms, changesFrom, changesIn };
