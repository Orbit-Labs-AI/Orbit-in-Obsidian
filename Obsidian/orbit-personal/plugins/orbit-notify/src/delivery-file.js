"use strict";
const fs = require("node:fs");
const paths = require("node:path");
const { localDevice, pluginFolder } = require("./common");

class DeliveryFile {
  constructor(file) { this.file = file; }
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
function deliveryFile(plugin) {
  const folder = pluginFolder(plugin);
  return new DeliveryFile(folder ? paths.join(folder, "delivery", `${localDevice(plugin.app)}.json`) : "");
}

module.exports = { DeliveryFile, deliveryFile };
