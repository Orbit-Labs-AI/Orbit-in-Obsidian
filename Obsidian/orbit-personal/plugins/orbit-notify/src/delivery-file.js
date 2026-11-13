"use strict";
// This device's delivery state (notifications.js): the receipts of banners, the fold times, the notices that agents sent
// and whether the next cycle records the open to-dos quietly. It lives in the plugin folder, beside the change log and
// under the same device ID: <config>/plugins/orbit-notify/delivery/<device>.json. No other device writes this file, so a
// sync tool that carries the plugin folder never mixes two devices' states. The file is written whole, to a temporary
// name first and then renamed over the old one, so a reader never sees half a file.
const fs = require("node:fs");
const paths = require("node:path");
const { localDevice, pluginFolder } = require("./common");

class DeliveryFile {
  // `file`: the file's absolute path; "" keeps the state in memory only (a vault without a folder on this computer).
  constructor(file) { this.file = file; }
  // The file's content: undefined when there is no file, null when it holds no JSON. Throws when the file cannot be
  // read at all (no permission, a file where its folder belongs): whether this device has a state is unknown then.
  async read() {
    if (!this.file) return undefined;
    let text;
    try { text = await fs.promises.readFile(this.file, "utf8"); }
    catch (error) { if (error?.code === "ENOENT") return undefined; throw error; }
    try { return JSON.parse(text); } catch { return null; }
  }
  async write(value) {
    if (!this.file) return;
    const temporary = `${this.file}.tmp`;
    await fs.promises.mkdir(paths.dirname(this.file), { recursive: true });
    await fs.promises.writeFile(temporary, `${JSON.stringify(value)}\n`, "utf8");
    try { await fs.promises.rename(temporary, this.file); }
    catch (error) { await fs.promises.rm(temporary, { force: true }).catch(() => {}); throw error; }
  }
}
// This device's file of the plugin.
function deliveryFile(plugin) {
  const folder = pluginFolder(plugin);
  return new DeliveryFile(folder ? paths.join(folder, "delivery", `${localDevice(plugin.app)}.json`) : "");
}

module.exports = { DeliveryFile, deliveryFile };
