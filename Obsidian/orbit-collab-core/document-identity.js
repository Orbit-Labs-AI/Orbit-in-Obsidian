"use strict";

const { stableId } = require("./markdown");
const { documentIdOf } = require("./document-lifecycle");
const { documentOwner } = require("./document-metadata");
const { isUuid } = require("../orbit-core/runtime/ids");
const { login, migrate, normalizeValues, parse } = require("../orbit-core/collab/properties");

const CANVAS = /\.canvas$/i, CONTENT_ID = /^.{14}4000-a/;
const ORBIT_MARKER = /<!-- orbit-(?:container-)?id:[0-9a-f-]+ -->|\^orbit-[0-9a-f-]+(?=[ \t]*$)/g;
const LINKS = /(!?\[\[)([^\]|#^\n]+)|(\]\([ \t]*)(<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)/g;

const plainText = raw => String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const ofContent = text => stableId(text).replace(/-4.{3}-/, "-4000-");
const contentId = text => ofContent(`orbit-page\0${plainText(text)}`);
const bytesId = sha256 => ofContent(`orbit-file\0${sha256}`);
const isContentId = id => CONTENT_ID.test(id);
const folderId = path => stableId(`orbit-folder\0${path.normalize("NFC")}`);
const isFolderEntry = ({ path, documentId }) => Boolean(documentId) && documentId === folderId(path);
const idIn = ({ own, mark, blank } = {}) => (blank ? "" : own || (isUuid(mark) ? mark : ""));
const isNamed = ({ own, mark } = {}, documentId) => Boolean(documentId) && [own, mark].includes(documentId);
const decoded = url => { try { return decodeURIComponent(url); } catch { return url; } };

function withoutMovedLinks(text, path, placeOf) {
  if (!placeOf) return text;
  return text.replace(LINKS, (raw, open, wiki, lead, url) => {
    const [target, ...rest] = (wiki ?? decoded(url.replace(/^<|>$/g, ""))).split("#"), place = placeOf(target.replace(/\\$/, "").trim(), path);
    return place ? `${open ?? lead}\0${[place, ...rest].join("#")}` : raw;
  });
}

function withoutMarkers(text) {
  const lines = [];
  for (const line of text.split("\n")) {
    const bare = line.replace(ORBIT_MARKER, "").trimEnd();
    if (bare.trim() || bare === line.trimEnd()) lines.push(bare);
    else if (lines.at(-1) === "") lines.pop();
  }
  return lines.join("\n");
}

function canvasText(text, placeOf) {
  const placed = (key, value) => (["file", "background"].includes(key) && typeof value === "string" && placeOf?.(value, "")) || value;
  try { return JSON.stringify(JSON.parse(text), placed); } catch { return text; }
}

function pageText(text, actor) {
  const { span, entries, frontmatter, refused } = parse(text), head = span && !refused;
  const { updated: _updated, Author = [], Owner: _owner, ...kept } = head ? normalizeValues(migrate(frontmatter).frontmatter).frontmatter : {};
  const people = [documentOwner(frontmatter) || frontmatter.Owner, [Author].flat().filter(name => login(name) !== actor)];
  const unread = entries.filter(entry => !entry.known).map(entry => entry.lines);
  const body = head ? text.slice(span.to).replace(/^\n/, "") : text;
  return JSON.stringify([Object.entries(kept).sort(), unread, people]) + withoutMarkers(body);
}

function identify(raw, { path = "", actor = "", placeOf = null } = {}) {
  const text = plainText(raw), lasting = CANVAS.test(path) ? canvasText(text, placeOf) : pageText(text, actor);
  return { mark: contentId(text), own: documentIdOf(text), blank: !text.trim(), core: contentId(withoutMovedLinks(lasting, path, placeOf)) };
}

const statesOf = entry => [entry, ...(entry.typed || [])];

function isSame(before, now) {
  if (!before?.mark || !now?.mark) return false;
  return statesOf(now).every(state => statesOf(before).some(known => known.mark === state.mark || Boolean(known.core && known.core === state.core)));
}

module.exports = { contentId, bytesId, isContentId, folderId, isFolderEntry, idIn, isNamed, identify, isSame };
