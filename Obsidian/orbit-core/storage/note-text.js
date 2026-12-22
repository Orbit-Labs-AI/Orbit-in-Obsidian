"use strict";

const bare = raw => raw.replace(/^\uFEFF/, "");

function processNote(vault, file, edit) {
  return vault.process(file, raw => {
    const text = bare(raw), next = edit(text);
    return raw === text ? next : "\uFEFF" + next;
  });
}

module.exports = { bare, processNote };
