"use strict";

const { dialog } = require("../../orbit-core/ui/structures");
const { showToAuthor } = require("../../orbit-core/collab/open-draft");

function ownDialog(plugin, { onOpen, onClose, ...options }) {
  let authorOnly = null;
  return dialog(plugin.app, {
    ...options,
    onOpen(handle) {
      onOpen(handle);
      authorOnly = showToAuthor(handle.modal, { actor: () => plugin.actor(), head: () => handle.hero });
    },
    onClose() { authorOnly?.end(); onClose?.(); },
  });
}

module.exports = { ownDialog };
