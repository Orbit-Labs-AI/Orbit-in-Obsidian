"use strict";
// Orbit Personal: the record service's settings tab without its team sections. Upstream builds the whole tab in one
// function; this pass runs at its end and removes what a one-person vault has no use for, by the same translated names
// the tab was built with: the sections on new notes' authors, new members, team decisions, the store's layout and folder
// owners, and the rows on the Git identity, the alias and the weekly folder.
const { t } = require("@upstream/orbit-collab-core/i18n");

const SECTIONS = ["New notes", "New members", "Team decisions", "Store layout", "Owners and permissions"];
const ROWS = ["GitHub identity", "My alias", "Weekly folder"];

function trim(container) {
  const sections = new Set(SECTIONS.map(name => t(name))), rows = new Set(ROWS.map(name => t(name)));
  const nameOf = element => element.querySelector?.(":scope > .setting-item-info > .setting-item-name")?.textContent || "";
  let leftOut = false;
  for (const child of [...container.children]) {
    if (child.classList.contains("orbit-identity-settings-state")) continue;
    if (child.classList.contains("setting-item-heading")) leftOut = sections.has(nameOf(child));
    if (leftOut || (child.classList.contains("setting-item") && rows.has(nameOf(child)))) child.remove();
  }
}

module.exports = { trim, SECTIONS, ROWS };
