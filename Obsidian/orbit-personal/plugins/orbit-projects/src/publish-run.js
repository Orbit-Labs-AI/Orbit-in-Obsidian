"use strict";
const { createHash } = require("node:crypto");
const { place, within } = require("../../../core/store-layout");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { saveOpenNote } = require("../../../../orbit-core/storage/open-editor");
const { hiddenPath, renamedPath } = require("../../../../orbit-core/storage/vault-paths");
const { pathKey, repoKey, readPublications, savePublication } = require("./bindings");
const { preparePublishPayload } = require("./publish");

const LOCAL_KEY = "orbit-projects-publications", DELETED_KEPT = 200;
const PRIVATE_FOLDER = /^(?:private|私有|私人)$/i;
const textHash = ({ title, body }) => createHash("sha256").update(JSON.stringify([title, body])).digest("hex");
const samePath = (a, b) => a.normalize("NFC") === b.normalize("NFC");

function staysInVault(path, project) {
  const parts = path.split("/"), isInside = project.folder && pathKey(path).startsWith(`${pathKey(project.folder)}/`);
  return within(path, place("root")) || hiddenPath(path) || parts.slice(isInside ? project.folder.split("/").length : 0, -1).some(folder => PRIVATE_FOLDER.test(folder));
}

function deviceNotes(app) {
  const read = () => {
    let stored = null;
    try { stored = app.loadLocalStorage(LOCAL_KEY); } catch {}
    return { sent: Array.isArray(stored?.sent) ? stored.sent : [], deleted: Array.isArray(stored?.deleted) ? stored.deleted : [] };
  };
  const write = ({ sent, deleted }) => { try { app.saveLocalStorage(LOCAL_KEY, { sent, deleted: deleted.slice(-DELETED_KEPT) }); } catch {} };
  const others = (sent, { path, repo }) => sent.filter(entry => !(entry.path === path && entry.repo === repo));
  return {
    sent: note => read().sent.find(entry => entry.path === note.path && entry.repo === note.repo) || null,
    keep(entry) { const notes = read(); write({ ...notes, sent: [...others(notes.sent, entry), entry] }); },
    forget(note) { const notes = read(); write({ ...notes, sent: others(notes.sent, note) }); },
    isDeleted: record => read().deleted.some(entry => entry.id === record.id && entry.path === record.path),
    isBack(record) { const notes = read(); write({ ...notes, deleted: notes.deleted.filter(entry => entry.id !== record.id) }); },
    noteDeleted(path, records) {
      const notes = read(), gone = records.filter(record => within(record.path, path)).map(({ id, path: at }) => ({ id, path: at }));
      const sent = notes.sent.filter(entry => !within(entry.path, path));
      if (gone.length || sent.length !== notes.sent.length) write({ sent, deleted: [...notes.deleted.filter(entry => !gone.some(({ id }) => id === entry.id)), ...gone] });
    },
    noteMoved(from, to) {
      const notes = read(), sent = notes.sent.map(entry => ({ ...entry, path: renamedPath(entry.path, to, from) || entry.path }));
      if (sent.some((entry, i) => entry.path !== notes.sent[i].path)) write({ ...notes, sent });
    },
  };
}

async function publishNote(plugin, file) {
  const { app, github } = plugin, { path } = file, project = plugin.projectOf(path);
  if (!project) throw requestRefusal(t("No project bound for this folder."), "NOT_FOUND");
  if (staysInVault(path, project)) throw requestRefusal(t("This note is in a private folder or in one of Orbit's own, so it stays in this vault."), "HIDDEN_PATH");
  if (await saveOpenNote(app, file) === "changed") throw requestRefusal(t("This note changed a moment ago. Try again in a moment."), "CONFLICT");
  const payload = preparePublishPayload(await app.vault.read(file), file.basename), hash = textHash(payload);
  const { repo } = project, note = { path, repo }, local = deviceNotes(app), sent = local.sent(note);
  const { records, unreadable } = await readPublications(app.vault);
  let former = records.find(r => r.number && samePath(r.path, path) && repoKey(r.repo) === repoKey(repo)) || null;
  if (!former && !sent?.number && unreadable.length) {
    throw requestRefusal(t("{path} cannot be read, so it is not certain whether this note was published before. Repair or delete that file, then publish again.", { path: unreadable[0] }), "NOT_READY");
  }
  if (former && local.isDeleted(former)) {
    const answer = await plugin.askSameNote(former);
    if (!answer) return null;
    if (answer === "new") former = null;
  }
  return plugin.withLogin(async token => {
    let number = sent?.number || former?.number || 0;
    if (!number && sent) number = (await github.newestIssues(repo, { token })).find(issue => textHash({ title: issue.title, body: issue.body || "" }) === sent.hash)?.number || 0;
    local.keep({ ...note, hash, number });
    const send = to => github.publishIssue(repo, { ...payload, number: to }, { token });
    let answer;
    try { answer = await send(number).catch(error => { if (number && error?.status === 410) return send(0); throw error; }); }
    catch (error) {
      if (!number && error?.status < 500) local.forget(note);
      throw error;
    }
    number = answer.data.number;
    local.keep({ ...note, hash, number });
    let record;
    try { record = await savePublication(app.vault, { id: former?.id, path: file.path, repo, number, url: answer.data.html_url, title: payload.title }); }
    catch (cause) {
      throw requestRefusal(t("The note is published as {ref}, but the record of it could not be saved. Publish the note again to save the record.", { ref: `${repo}#${number}` }), "FAILED", { cause });
    }
    local.forget(note);
    local.isBack(record);
    return { record, stayed: payload.stripped.embeds + payload.stripped.queries };
  }, { fresh: true, required: true });
}

module.exports = { deviceNotes, publishNote };
