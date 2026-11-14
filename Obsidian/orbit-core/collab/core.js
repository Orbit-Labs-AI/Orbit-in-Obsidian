"use strict";

/**
 * Focused barrel entry for Orbit Collab journal core (`V2-ARCH-02`).
 * Re-exports split sub-modules while preserving legacy dynamic path getters.
 */

const constants = require("./core-constants");
const tally = require("./decisions-tally");
const pack = require("./pack");
const { Journal, loginFromEmail, readIdentity } = require("./journal");
const { gitIgnores } = require("../node/git-ignores");
const { newId } = require("../runtime/ids");

module.exports = {
  Journal,
  newId,
  validLogin: constants.validLogin,
  loginFromEmail,
  readIdentity,
  safeNotePath: constants.safeNotePath,
  parseDecisionBlock: tally.parseDecisionBlock,
  tallyDecision: tally.tallyDecision,
  definitionChangedAt: tally.definitionChangedAt,
  STATUSES: constants.STATUSES,
  PRIORITIES: constants.PRIORITIES,
  project: constants.project,
  validateFields: constants.validateFields,
  receiptEnvelope: constants.receiptEnvelope,
  flagEnvelope: constants.flagEnvelope,
  adminReceiptEnvelope: constants.adminReceiptEnvelope,
  LEGACY_ROOT: constants.LEGACY_ROOT,
  PURGEABLE: constants.PURGEABLE,
  FLAGGABLE: constants.FLAGGABLE,
  MAX_ACTIVE_EVENTS: constants.MAX_ACTIVE_EVENTS,
  gitIgnores,
  DEFINITION: constants.DEFINITION,
  RECHECK_FIELDS: constants.RECHECK_FIELDS,
  LINK_RELATIONS: constants.LINK_RELATIONS,
  DECISION_FORMAT: constants.DECISION_FORMAT,
  TEAM_DEFAULTS: constants.TEAM_DEFAULTS,
  validateTeam: constants.validateTeam,
  validateDevice: constants.validateDevice,
  tiebreakSince: tally.tiebreakSince,
  latestWith: tally.latestWith,
  stampAfter: constants.stampAfter,
  decisionState: tally.decisionState,
  voteDeadline: tally.voteDeadline,
  TALLY_FIELDS: constants.TALLY_FIELDS,
  EXTENSION_DAYS: constants.EXTENSION_DAYS,
  MAX_EXTENSIONS: constants.MAX_EXTENSIONS,
  VOTE_GRACE_MS: constants.VOTE_GRACE_MS,
  eventPath: constants.eventPath,
  // Expose pack/tally helpers for direct consumers
  packIndex: pack.packIndex,
  packBody: pack.packBody,
  settleTimes: pack.settleTimes,
};

for (const [name, get] of Object.entries({
  ROOT: constants.ROOT_OF,
  PURGED_ROOT: constants.PURGED_OF,
  FLAGS_ROOT: constants.FLAGS_OF,
  PACKS_ROOT: constants.PACKS_OF,
  TEAM_PATH: constants.TEAM_OF,
  DEVICES_ROOT: constants.DEVICES_OF,
  ADMIN_ROOT: constants.ADMIN_OF,
})) {
  Object.defineProperty(module.exports, name, { get, enumerable: true });
}
