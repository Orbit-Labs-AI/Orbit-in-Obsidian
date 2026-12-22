"use strict";

async function publishFiles(adapter, { files = [], gone = [], allowed = () => {}, left = () => {} }) {
  const waiting = new Set(), shown = [];
  let moving = null;
  const present = path => adapter.exists(path).catch(() => true);
  const take = async path => {
    try { await adapter.remove?.(path); }
    catch (error) { if (await present(path)) left(path, error); }
  };
  try {
    allowed();
    for (const { temporary, text } of files) {
      if (!temporary) continue;
      waiting.add(temporary);
      await adapter.write(temporary, text);
    }
    for (const file of files) {
      allowed();
      if (file.torn) await adapter.remove(file.path);
      moving = file;
      if (file.temporary) await adapter.rename(file.temporary, file.path);
      else await adapter.write(file.path, file.text);
      moving = null;
      shown.push(file.path);
      waiting.delete(file.temporary);
    }
    for (const path of gone) {
      allowed();
      try { await adapter.remove(path); }
      catch (error) { if (await present(path)) throw error; }
    }
  } catch (error) {
    if (moving && !(moving.temporary && await present(moving.temporary))) shown.push(moving.path);
    for (const path of [...shown.reverse(), ...waiting]) await take(path);
    throw error;
  }
  return [...shown, ...gone];
}

module.exports = { publishFiles };
