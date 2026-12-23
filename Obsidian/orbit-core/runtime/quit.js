"use strict";

const { getShared, registerShared } = require("./shared");

const QUIT_WAIT_MS = 3000;

function saveBeforeQuit(tasks, saves) {
  const writes = [];
  for (const save of [...saves]) {
    try {
      const work = save();
      if (work?.then) writes.push(work);
    } catch (error) { writes.push(Promise.reject(error)); }
  }
  if (!writes.length) return;
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(resolve, QUIT_WAIT_MS); });
  const wait = Promise.race([Promise.allSettled(writes), deadline]).finally(() => clearTimeout(timer));
  if (typeof tasks?.addPromise === "function") tasks.addPromise(wait);
  else tasks?.add?.(() => wait);
}

function onQuit(app, save) {
  const workspace = app?.workspace;
  if (typeof workspace?.on !== "function") return () => {};
  const shared = getShared(app);
  if (!shared.quit) {
    const saves = new Set(), ref = workspace.on("quit", tasks => saveBeforeQuit(tasks, saves));
    const group = { saves, off() { unregister(); workspace.offref?.(ref); } };
    const unregister = registerShared(app, "quit", group);
  }
  const group = shared.quit;
  group.saves.add(save);
  return () => {
    if (group.saves.delete(save) && !group.saves.size) group.off();
  };
}

module.exports = { onQuit };
