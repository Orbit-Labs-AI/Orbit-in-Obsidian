"use strict";

const { t } = require("../orbit-core/runtime/i18n");
const { todayIso } = require("../orbit-core/runtime/dates");
const { memberError } = require("../orbit-core/runtime/error-text");
const { validLogin } = require("../orbit-core/runtime/login");
const { requestRefusal: refused } = require("../orbit-core/runtime/request-errors");
const { OPEN_NOTE_CHANGED, hasUnsavedText, plain, rewriteNote, saveOpenNote } = require("../orbit-core/storage/open-editor");
const { canonicalAuthors, documentOwner } = require("../orbit-core/collab/document-metadata");
const { readDocument, taskStoreOf } = require("../orbit-core/collab/document-store");
const { archivedPath, digest, protectedPath } = require("../orbit-core/collab/markdown");
const { assertCanEdit } = require("../orbit-core/collab/permissions");
const props = require("../orbit-core/collab/properties");
const { legacyReview, recolor, reviewState, reviewersOf } = require("../orbit-core/collab/review-state");
const { withSyncHold } = require("./sync-hold");

const has = (fm, k) => Object.prototype.hasOwnProperty.call(fm, k);
const hasOwner = fm => has(fm, "Owner") || has(fm, "orbit_owner");
const authorRevision = fm => JSON.stringify(["Author", "orbit_author", "author", "authors", "Owner", "orbit_owner"].map(k => [k, has(fm, k), fm[k]]));
const isDrawing = (p, fm) => /\.excalidraw\.md$/i.test(p || "") || (fm != null && has(fm, "excalidraw-plugin"));
const loginOf = v => (typeof v === "string" ? v.trim().replace(/^@/, "").toLowerCase() : "");
const foldPath = v => String(v ?? "").normalize("NFC").toLowerCase();
const accessBlocks = v => Boolean(v && !v.ok && (v.enforced || v.reason === "loading" || v.reason === "protected"));
const refusal = (p, r) => memberError(
  t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
    path: p, reason: t(props.REFUSALS[r] || props.REFUSALS.syntax),
  }),
);
const excludedFolderOf = (folders, p) => {
  const lo = foldPath(p);
  return (folders || []).some(f => {
    const s = foldPath(String(f).trim().replace(/^\/+|\/+$/g, ""));
    return Boolean(s) && (lo === s || lo.startsWith(`${s}/`));
  });
};

function finalCallout(text, result, final) {
  if (!final || result.refused) return result;
  const fm = props.parse(text).frontmatter;
  const info = legacyReview(fm) ? reviewState(fm) : null;
  if (!info) return result;
  const next = recolor(result.text, info.state, info.decisionId);
  return next === result.text ? result : { ...result, text: next, changed: next !== text, changes: [...result.changes, { key: null, what: "callout" }] };
}

class PagePeople {
  constructor({ app, ws, logger, actor, members, isAdmin, access, validatePath, allowed, sectionOf, locationOf, changed, disposed }) {
    Object.assign(this, { app, vault: app.vault, ws, logger, actor, members, isAdmin, access, validatePath, allowed, sectionOf, locationOf, changed, disposed, normalizing: false });
  }
  templatePath(p) {
    const folders = ["templates", "Agent/templates", ...(this.ws.scope?.excludedFolders || []).filter(f => /(?:^|\/)templates$/i.test(f))];
    try { folders.push(this.app.plugins?.plugins?.["templater-obsidian"]?.settings?.templates_folder); } catch {}
    try {
      const core = this.app.internalPlugins?.getPluginById?.("templates") || this.app.internalPlugins?.plugins?.templates;
      folders.push(core?.enabled === false ? "" : core?.instance?.options?.folder);
    } catch {}
    return excludedFolderOf(folders.filter(f => typeof f === "string"), p);
  }
  async rewrite(file, change) {
    const p = file.path, section = this.sectionOf(p), location = this.locationOf(p);
    let written = null;
    await rewriteNote(this.app, file, (text, saved) => {
      written = null;
      const read = props.parse(text);
      if (read.refused) throw refusal(p, read.refused);
      const patch = change(read.frontmatter, saved);
      if (patch === null) return text;
      const res = props.plan(text, { section, location, path: p, patch });
      if (res.refused) throw refusal(p, res.refused);
      written = res;
      return res.changed ? res.text : text;
    });
    return written;
  }
  async settleEditors(file) {
    if (await saveOpenNote(this.app, file) === "changed") throw refused(t(OPEN_NOTE_CHANGED), "CONFLICT");
  }
  assertNoteEdit({ file, path, actor }, fm) {
    if (this.disposed() || this.actor() !== actor || file.path !== path || this.vault.getAbstractFileByPath(path) !== file) {
      throw refused(t("This note was moved or replaced, or your account changed, before the change was saved. Nothing was changed; open the note and try again."), "CONFLICT");
    }
    this.validatePath(path);
    this.ws.assertWrite();
    const doc = readDocument(this.app, path, fm);
    this.access()?.assert?.("edit", path, { actor, doc });
    assertCanEdit(doc, actor);
  }
  async prepareNoteEdit(p, { read = false } = {}) {
    this.validatePath(p);
    const file = this.vault.getAbstractFileByPath(p);
    if (!file || file.extension !== "md") throw refused(t("The selected Markdown note no longer exists."), "NOT_FOUND");
    await this.access()?.ready?.();
    const actor = this.actor();
    if (!actor) throw refused(t("Refresh your own Git identity first."), "NOT_READY");
    this.ws.assertWrite();
    this.access()?.assert?.("edit", p, { actor });
    const edit = { file, path: p, actor };
    if (!read) return edit;
    await this.settleEditors(file);
    const parsed = props.parse(await this.vault.read(file));
    if (parsed.refused) throw refusal(p, parsed.refused);
    this.assertNoteEdit(edit, parsed.frontmatter);
    return Object.assign(edit, { fm: parsed.frontmatter });
  }
  async setAuthor(p, login) {
    if (!validLogin(login) || !this.members().some(m => m.id === login)) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
    return this.setAuthors(p, { add: [login] });
  }
  async setAuthors(p, { add = [], remove = [], set } = {}) {
    const list = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
    if (set !== undefined && !Array.isArray(set)) throw refused(t("Contributors must be a list of GitHub logins."), "INVALID_ARGUMENT");
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, actor, fm: fm0 } = edit;
    const before = canonicalAuthors(fm0), rev = authorRevision(fm0), owner = documentOwner(fm0);
    const members = new Set(this.members().map(m => m.id)), dropped = new Set(list(remove).map(loginOf));
    const wanted = (set !== undefined ? set : [...before, ...list(add)]).map(v => {
      const id = loginOf(v);
      if (!validLogin(id) || (id !== props.AGENT_ID && !before.includes(id) && !members.has(id))) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
      return id;
    });
    const authors = [...new Set(wanted)].filter(id => !dropped.has(id));
    if (has(fm0, "Author") && JSON.stringify(authors) === JSON.stringify(before)) return { path: p, authors };
    const check = fm => {
      this.assertNoteEdit(edit, fm);
      if (excludedFolderOf(this.ws.scope?.excludedFolders, p)) throw refused(t("This document is excluded by the shared scope."), "HIDDEN_PATH");
    };
    check(fm0);
    const intent = await this.ws.audit({ action: "author-change-intent", actor, path: p, before: { Author: before, Owner: owner }, after: { Author: authors, Owner: owner } });
    await this.rewrite(file, fm => {
      check(fm);
      if (authorRevision(fm) !== rev) throw refused(t("Author changed while choosing; review the property again."), "CONFLICT");
      return { Author: [...authors], ...(!hasOwner(fm) && owner ? { Owner: owner } : {}), updated: todayIso() };
    });
    await this.ws.audit({ action: "author-change-completed", actor, path: p, intent });
    this.changed(p);
    return { path: p, authors };
  }
  async setOwner(p, to) {
    const next = loginOf(to);
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, actor, fm } = edit;
    if (!validLogin(next) || next === props.AGENT_ID || !this.members().some(m => m.id === next)) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
    const owner = documentOwner(fm);
    const assertMayHandOver = cur => {
      if (!this.isAdmin(actor) && owner !== actor && !(!owner && canonicalAuthors(cur).includes(actor))) {
        throw refused(t("Only the page's owner or a maintainer can hand the page to another member."), "FORBIDDEN");
      }
    };
    assertMayHandOver(fm);
    if (owner === next) return { path: p, owner };
    const intent = await this.ws.audit({ action: "owner-change-intent", actor, path: p, before: { Owner: owner || "" }, after: { Owner: next } });
    if (owner) await taskStoreOf(this.app)?.ownerChanged(p, owner, next, { frontmatter: fm });
    await this.rewrite(file, cur => {
      this.assertNoteEdit(edit, cur);
      if (documentOwner(cur) !== owner) throw refused(t("The owner changed while choosing; review the property again."), "CONFLICT");
      assertMayHandOver(cur);
      return { Owner: next, updated: todayIso() };
    });
    await this.ws.audit({ action: "owner-change-completed", actor, path: p, intent });
    this.changed(p);
    return { path: p, owner: next };
  }
  async setReviewers(p, { add = [], remove = [], set } = {}) {
    if (set !== undefined && !Array.isArray(set)) throw refused(t("Name the reviewers as a list of GitHub logins; an empty list removes all of them."), "INVALID_ARGUMENT");
    const edit = await this.prepareNoteEdit(p, { read: true }), { file, fm: fm0 } = edit;
    const members = new Set(this.members().map(m => m.id)), dropped = new Set(remove.map(loginOf));
    const changed = fm => {
      const before = reviewersOf(fm), wanted = [...new Set((set ?? [...before, ...add]).map(loginOf))].filter(id => !dropped.has(id));
      if (wanted.some(id => !before.includes(id) && (id === props.AGENT_ID || !members.has(id)))) throw refused(t("Select a registered member."), "INVALID_ARGUMENT");
      return wanted;
    };
    let reviewers = changed(fm0);
    if (JSON.stringify(reviewersOf(fm0)) === JSON.stringify(reviewers) && has(fm0, "Reviewer")) return { path: p, reviewers };
    await this.rewrite(file, fm => {
      this.assertNoteEdit(edit, fm);
      reviewers = changed(fm);
      return { Reviewer: [...reviewers], ...(has(fm, "orbit_reviewers") ? { orbit_reviewers: reviewers.length ? [...reviewers] : undefined } : {}), updated: todayIso() };
    });
    this.changed(p);
    return { path: p, reviewers };
  }
  normalizable(p) {
    return typeof p === "string" && /\.md$/i.test(p) && this.allowed(p) && !archivedPath(p, this.app) && !protectedPath(p) && !this.templatePath(p) && !isDrawing(p);
  }
  planText(text, p, { final = false } = {}) {
    const none = { path: p, kind: null, changed: false, text, to: 0, insert: "", frontmatter: {}, changes: [], missing: [], kept: [] };
    if (this.disposed() || !this.normalizable(p)) return { ...none, refused: "scope" };
    const section = this.sectionOf(p);
    return section ? finalCallout(text, props.plan(text, { section, location: this.locationOf(p), path: p, final }), final) : { ...none, refused: "loading" };
  }
  async normalizeDocument(p, { final = false } = {}) {
    const edit = await this.prepareNoteEdit(p), { file } = edit;
    const skipped = { path: p, kind: null, changed: false, changes: [], details: [], kept: [], missing: [], skipped: "drawing" };
    if (isDrawing(p)) return skipped;
    const section = this.sectionOf(p);
    if (!section) throw refused(t("Orbit Split View is still loading. Try again in a moment."), "NOT_READY");
    await this.settleEditors(file);
    const opts = { section, location: this.locationOf(p), path: p, fill: true, final: final === true };
    const text = await this.vault.read(file);
    let result = finalCallout(text, props.plan(text, opts), opts.final);
    if (result.refused === "drawing") return skipped;
    if (result.refused) throw refusal(p, result.refused);
    if (result.changed) {
      this.assertNoteEdit(edit, props.parse(text).frontmatter);
      await rewriteNote(this.app, file, data => {
        result = finalCallout(data, props.plan(data, opts), opts.final);
        if (result.refused) throw refusal(p, result.refused);
        this.assertNoteEdit(edit, props.parse(data).frontmatter);
        return result.text;
      });
    }
    return { path: p, kind: result.kind, changed: result.changed, changes: [...new Set(result.changes.map(i => i.key).filter(Boolean))], details: result.changes, kept: result.kept, missing: result.missing };
  }
  async normalizeAll({ dryRun = true, folder = "", limit, expected = null, final = false } = {}) {
    if (typeof dryRun !== "boolean" || typeof final !== "boolean" || typeof folder !== "string" || (limit !== undefined && (!Number.isInteger(limit) || limit <= 0))) {
      throw refused(t("document.normalizeAll takes dryRun (true or false), final (true or false), folder (a vault folder) and limit (a positive whole number)."), "INVALID_ARGUMENT");
    }
    await this.access()?.ready?.();
    const actor = this.actor();
    if (!actor) throw refused(t("Refresh your own Git identity first."), "NOT_READY");
    if (!dryRun && !this.isAdmin(actor)) throw refused(t("Only a maintainer can normalize the properties of all documents."), "FORBIDDEN");
    if (this.normalizing) throw refused(t("Document properties are already being normalized. Please wait."), "CONFLICT");
    if (this.app.plugins?.enabledPlugins?.has?.("orbit-split-explorer") && this.sectionOf("") === null) throw refused(t("Orbit Split View is still loading. Try again in a moment."), "NOT_READY");
    const base = folder.replace(/^\/+|\/+$/g, ""), span = this.logger?.span?.("properties.normalize-all", { dryRun });
    const rows = [], totals = { files: 0, changed: 0, written: 0, refused: 0, missing: 0, kept: 0, skipped: 0 };
    const pass = async () => {
      let files = this.vault.getMarkdownFiles().filter(f => (!base || f.path.startsWith(`${base}/`)) && this.normalizable(f.path)).sort((a, b) => a.path.localeCompare(b.path));
      if (limit) files = files.slice(0, limit);
      totals.files = files.length;
      for (const [idx, file] of files.entries()) {
        if (idx && idx % 20 === 0) await new Promise(r => setTimeout(r, 0));
        if (this.disposed()) throw new Error(t("Orbit Identity is unavailable. Enable the plugin and try again."));
        const text = await this.vault.read(file), res = this.planText(text, file.path, { final });
        if (res.refused === "drawing" || res.refused === "scope") continue;
        if (res.refused === "loading") throw new Error(t("Orbit Split View is still loading. Try again in a moment."));
        const row = { path: file.path, kind: res.kind, changes: res.changes, missing: res.missing, kept: res.kept, refused: res.refused, hash: digest(text) };
        if (res.changed) totals.changed++;
        if (res.refused) totals.refused++;
        if (res.missing.length) totals.missing++;
        if (res.kept.length) totals.kept++;
        if (!dryRun && res.changed) {
          const skip = accessBlocks(this.access()?.can?.("edit", file.path, { actor }))
            ? "access" : expected && expected[file.path] !== row.hash ? "changed" : this.unsaved(file, text) ? "unsaved" : "";
          if (skip) { row.skipped = skip; totals.skipped++; }
          else {
            let written = false;
            await rewriteNote(this.app, file, data => {
              const ag = this.planText(data, file.path, { final });
              if (plain(data) !== plain(text) || ag.refused || !ag.changed) return data;
              written = true;
              return ag.text;
            }).catch(e => { if (e?.code !== "CONFLICT") throw e; });
            if (written) { row.written = true; totals.written++; } else { row.skipped = "changed"; totals.skipped++; }
          }
        }
        if (res.changed || res.refused || res.missing.length || res.kept.length) rows.push(row);
      }
      if (!dryRun && totals.written) await this.ws.audit({ action: "properties-normalized", actor, folder: base, files: totals.files, written: totals.written, final });
    };
    this.normalizing = true;
    try {
      if (dryRun) await pass();
      else {
        this.ws.assertWrite();
        await withSyncHold(this.app, { reason: "normalizing document properties" }, pass);
      }
      span?.end?.({ files: totals.files, changed: totals.changed, written: totals.written, refused: totals.refused });
      return { dryRun, final, folder: base, totals, rows };
    } catch (e) { this.logger?.error?.("properties.normalize-all-failed", e, { dryRun, files: totals.files, written: totals.written }); throw e; }
    finally { this.normalizing = false; }
  }
  unsaved(file, text) {
    return hasUnsavedText(this.app.workspace.getLeavesOfType?.("markdown") || [], file, text);
  }
}

module.exports = { PagePeople, accessBlocks, excludedFolderOf, hasOwner, isDrawing, loginOf, refusal };
