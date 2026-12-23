"use strict";

const { memberError } = require("../runtime/error-text");
const { t } = require("../runtime/i18n");
const { PRIVATE_FOLDER } = require("./vault-paths");

const nfc = path => path.normalize("NFC"), key = name => nfc(name).toLowerCase();
const isPath = path => typeof path === "string" && path !== "", PAGE = /^[^\r\n]{1,1024}\.(?:md|canvas)$/i;
const UNKNOWN = "Orbit could not check whether Git shares this note. Nothing was saved; try again in a moment.";
const STAYS = "This note stays on this device, so nothing about it goes to the team and nothing was saved. Move it to a folder that the team shares first.";
const refusal = (message, code, cause) => Object.assign(memberError(t(message), cause), { code });

function pagesIn(value, found = new Set()) {
  if (typeof value === "string") { if (PAGE.test(value)) found.add(value); }
  else if (value && typeof value === "object") for (const part of Object.values(value)) pagesIn(part, found);
  return found;
}

class OwnPlaces {
  constructor({ ready = async () => {}, folder = () => "", ignored = async () => [] } = {}) {
    Object.assign(this, { ready, folder, ignored, withheld: new Set() });
  }
  isInFolder(path) {
    const top = key(path.split("/")[0]);
    return top === PRIVATE_FOLDER || top === key(this.folder() || PRIVATE_FOLDER);
  }
  has(path) { return isPath(path) && (this.isInFolder(path) || this.withheld.has(nfc(path))); }
  async learn(paths) {
    const asked = [...new Set(paths.filter(isPath).map(nfc))];
    if (!asked.length) return;
    let open, found;
    try {
      await this.ready();
      if (this.folder() === null) throw new Error("The private folder of this team is not known yet.");
      open = asked.filter(path => !this.isInFolder(path));
      found = new Set(open.length ? await this.ignored(open) : []);
    } catch (error) { throw refusal(UNKNOWN, "NOT_READY", error); }
    for (const path of open) if (found.has(path)) this.withheld.add(path); else this.withheld.delete(path);
  }
  names(record) { return [...pagesIn(record)].some(path => this.has(path)); }
  async among(paths) {
    await this.learn(paths);
    return paths.filter(path => this.has(path));
  }
  async assertNone(paths) { if ((await this.among(paths)).length) throw refusal(STAYS, "FORBIDDEN"); }
  assertShared(record) { return this.assertNone([...pagesIn(record)]); }
  async sharedPart(record) {
    await this.learn([...pagesIn(record)]);
    if (!this.names(record)) return record;
    const { before, after, ...rest } = record;
    if (!Array.isArray(before) || !Array.isArray(after) || this.names(rest)) return null;
    const [was, is] = [before, after].map(items => items.filter(item => !this.names(item)));
    return was.length || is.length ? { ...rest, before: was, after: is } : null;
  }
}

module.exports = { OwnPlaces };
