"use strict";

const { PRIVATE_FOLDER } = require("./vault-paths");

const nfc = path => path.normalize("NFC"), key = name => nfc(name).toLowerCase();
const isPath = path => typeof path === "string" && path !== "";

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
    await this.ready();
    if (this.folder() === null) throw new Error("The private folder of this team is not known yet.");
    const open = asked.filter(path => !this.isInFolder(path)), found = new Set(open.length ? await this.ignored(open) : []);
    for (const path of open) if (found.has(path)) this.withheld.add(path); else this.withheld.delete(path);
  }
}

module.exports = { OwnPlaces };
