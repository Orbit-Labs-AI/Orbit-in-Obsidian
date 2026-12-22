"use strict";

const { fileText, isAbsent } = require("../orbit-core/storage/absent");
const { parseOperation } = require("./lifecycle-records");
const { monthFolder, storePath } = require("./store-layout");

const nameOf = path => path.slice(path.lastIndexOf("/") + 1);

async function stateOnDisk(adapter, id) {
  const name = `${id}.json`;
  for (const layout of [2, 1]) {
    const root = storePath(layout, "lifecycle");
    if (await isAbsent(adapter, root)) continue;
    const months = (await adapter.list(root)).folders.filter(folder => monthFolder(nameOf(folder)));
    for (const folder of [root, ...months]) {
      const text = await fileText(adapter, `${folder}/${name}`);
      if (text !== null) return parseOperation(text, name).state;
    }
  }
  return "";
}

module.exports = { stateOnDisk };
