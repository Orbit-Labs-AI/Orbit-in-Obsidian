'use strict';

const { CORE_MENU_SOURCES } = require('../../../orbit-core/split-explorer/constants');
const { PLACES } = require('../../../orbit-core/collab/store-layout');

const REVIEW_MENU = 'split-explorer-review';

module.exports = {
  TEAM_CONFIG: Object.freeze(['obsidian', 'sync.json']),
  PROTECTION_FILE: 'protection.json',
  TEAM_CONFIG_RELOAD_MS: 300,
  HISTORY_PLACE: PLACES.explorer[1],
  DEVICES_PLACE: PLACES.devices[1],
  HISTORY_MOVED_KEY: 'split-explorer-history-moved',
  HISTORY_MOVED_DONE: '1',
  HISTORY_MOVE_BUILD: '0.0.9+2026.11.11-dev.5',
  HISTORY_MOVE_RECHECK_MS: 2000,
  DEVICE_KEYS: ['author', 'history'],
  REVIEW_ICON: 'inbox',
  REVIEW_MS: 150,
  REVIEW_PAGE: 30,
  REVIEW_MENU,
  MENU_SOURCES: new Set([...CORE_MENU_SOURCES, REVIEW_MENU]),
  MEMBER_MARKER: 'orbit-member-folder.json',
  ACCESS_NOTICE_MS: 5e3,
  IDENTITY_PLUGIN: 'orbit-identity',
  SYNC_PLUGIN: 'orbit-sync',
  PROJECTS_PLUGIN: 'orbit-projects',
};
