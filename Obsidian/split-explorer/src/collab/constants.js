'use strict';

const { CORE_MENU_SOURCES, PULL_SUPPRESS_MS } = require('../../../orbit-core/split-explorer/constants');

const STORE_ROOTS = Object.freeze(['agent/collaboration', 'collaboration']);
const isStoreRoot = (path) => STORE_ROOTS.includes(String(path).toLowerCase());

const TOOLS_FOLDER = 'tools';
const TEAM_CONFIG = Object.freeze(['obsidian', 'sync.json']);
const PROTECTION_FILE = 'protection.json';
const DEFAULT_MAINTAINERS = Object.freeze([]);

const HISTORY_PLACE = 'log/explorer';
const HISTORY_MOVED_KEY = 'split-explorer-history-moved';
const HISTORY_MOVE_BUILD = '0.0.9+2026.11.11-dev.5';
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
  STORE_ROOTS,
  isStoreRoot,
  TOOLS_FOLDER,
  TEAM_CONFIG,
  PROTECTION_FILE,
  DEFAULT_MAINTAINERS,
  HISTORY_PLACE,
  HISTORY_MOVED_KEY,
  HISTORY_MOVE_BUILD,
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
  PULL_SUPPRESS_MS,
};
