"use strict";
// Orbit Personal: commands of the record service that the edition leaves out, by their IDs. They belong to the
// identity, member and team features that a one-person vault does not have: the Git identity, the member card and
// alias, attributed notes, document priority and permission, folder owners, the getting-started guide for new members
// and the team's property normalization.
const LEFT_OUT = new Set(["open-identity", "refresh-identity", "publish-member-card", "create-attributed-note", "set-document-policy", "open-guide", "open-access",
  "normalize-all-document-properties", "normalize-document-properties"]);

// Makes the plugin's addCommand skip those IDs. The plugin registers all of its commands after this call.
function filterCommands(plugin) {
  const add = plugin.addCommand.bind(plugin);
  plugin.addCommand = command => (LEFT_OUT.has(command?.id) ? command : add(command));
}

module.exports = { filterCommands, LEFT_OUT };
