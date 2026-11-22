'use strict';

const { CORE_MENU_SOURCES } = require('../../../orbit-core/split-explorer/constants');
const { PLACES } = require('../../../orbit-core/collab/store-layout');

const TEAM_CONFIG = Object.freeze(['obsidian', 'sync.json']);
const PROTECTION_FILE = 'protection.json';
const TEAM_CONFIG_RELOAD_MS = 300;

const HISTORY_PLACE = PLACES.explorer[1];
const DEVICES_PLACE = PLACES.devices[1];
const HISTORY_MOVED_KEY = 'split-explorer-history-moved';
const HISTORY_MOVED_DONE = '1';
const HISTORY_MOVE_BUILD = '0.0.9+2026.11.11-dev.5';
const HISTORY_MOVE_RECHECK_MS = 2000;
const DEVICE_KEYS = ['author', 'history'];

const REVIEW_ICON = 'inbox';
const REVIEW_MS = 150;
const REVIEW_PAGE = 30;
const REVIEW_MENU = 'split-explorer-review';
const MENU_SOURCES = new Set([...CORE_MENU_SOURCES, REVIEW_MENU]);

const MEMBER_MARKER = 'orbit-member-folder.json';
const ACCESS_NOTICE_MS = 5e3;

const IDENTITY_PLUGIN = 'orbit-identity';
const SYNC_PLUGIN = 'orbit-sync';
const PROJECTS_PLUGIN = 'orbit-projects';

module.exports = {
  TEAM_CONFIG,
  PROTECTION_FILE,
  TEAM_CONFIG_RELOAD_MS,
  HISTORY_PLACE,
  DEVICES_PLACE,
  HISTORY_MOVED_KEY,
  HISTORY_MOVED_DONE,
  HISTORY_MOVE_BUILD,
  HISTORY_MOVE_RECHECK_MS,
  DEVICE_KEYS,
  REVIEW_ICON,
  REVIEW_MS,
  REVIEW_PAGE,
  REVIEW_MENU,
  MENU_SOURCES,
  MEMBER_MARKER,
  ACCESS_NOTICE_MS,
  IDENTITY_PLUGIN,
  SYNC_PLUGIN,
  PROJECTS_PLUGIN,
};
