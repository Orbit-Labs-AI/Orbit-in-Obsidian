"use strict";

const { documentPolicy } = require("./document-metadata");
const textOf = value => (typeof value === "string" ? value : "");
const broken = cache => !cache?.frontmatter && cache?.sections?.some(section => section.type === "yaml");

function factsOf(frontmatter, known = true) {
  const { values, assignees } = documentPolicy(frontmatter || {});
  return {
    known, owner: values.owner, permission: values.permission, editors: values.editors, priority: values.priority, assignees,
    decisionId: textOf(frontmatter?.orbit_decision), documentId: textOf(frontmatter?.orbit_document_id),
  };
}

function factsAt(app, path, frontmatter, pages) {
  if (frontmatter) return factsOf(frontmatter);
  let cache = null, file;
  try {
    file = app.vault.getAbstractFileByPath(path);
    cache = app.metadataCache?.getFileCache?.(file);
  } catch {}
  if (pages && broken(cache)) return pages.recover(path, file);
  const facts = factsOf(cache?.frontmatter, Boolean(cache));
  if (cache) pages?.remember(path, facts);
  return facts;
}

function pageFacts(app, changed) {
  const last = new Map(), checks = new Map();
  function remember(path, facts) {
    checks.delete(path);
    if (facts.owner || facts.permission !== "team") last.set(path, facts);
    else last.delete(path);
  }
  function forget(path) { checks.delete(path); last.delete(path); }
  function take(path, text) {
    const policy = require("./note-policy").notePolicy(text);
    const facts = policy?.owner != null ? { ...factsOf(), ...policy } : null;
    if (facts) remember(path, facts);
    checks.set(path, { facts, permission: policy?.permission });
  }
  function observe(file, text, cache) {
    const path = file?.path;
    if (!path || !cache) return;
    if (broken(cache)) {
      if (typeof text === "string") take(path, text);
      else checks.delete(path);
      changed(path);
    } else if (last.has(path) || checks.has(path)) {
      const repaired = checks.has(path);
      remember(path, factsOf(cache.frontmatter));
      if (repaired) changed(path);
    }
  }
  function recover(path, file) {
    if (!checks.has(path) && file && typeof app.vault.read === "function") {
      const check = {};
      checks.set(path, check);
      void app.vault.read(file).then(text => {
        if (checks.get(path) !== check) return;
        take(path, text);
        changed(path);
      }, () => { if (checks.get(path) === check) checks.delete(path); });
    }
    const check = checks.get(path);
    if (check?.facts) return check.facts;
    const prior = last.get(path) || factsOf();
    const restricted = check?.permission && check.permission !== "team";
    return { ...prior, known: false, damaged: true, permission: restricted ? "owner" : prior.permission };
  }
  return {
    remember, recover, observe, forget,
    invalidate: path => checks.delete(path),
    dispose() { last.clear(); checks.clear(); },
  };
}

module.exports = { factsOf, factsAt, pageFacts };
