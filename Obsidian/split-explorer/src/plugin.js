'use strict';

const constants = require('./constants');
const settingsCore = require('./settings-core');
const stringsCore = require('./strings-core');
const rules = require('./rules');
const hidden = require('./hidden');
const diskMove = require('./disk-move');
const history = require('./history');
const classifier = require('./classifier');
const obsidianHooks = require('./obsidian-hooks');
const modals = require('./modals');
const { SplitExplorerSettingTab } = require('./settings-tab');
const { SplitExplorerCorePlugin } = require('./explorer-core');
const collab = require('./collab');

class SplitExplorerPlugin extends SplitExplorerCorePlugin {
  constructor(...args) {
    super(...args);
    this.login = null;
    this.suite = collab.createCollabSuite(this);
  }

  defaults() {
    return collab.DEFAULTS;
  }

  sanitize(saved) {
    return collab.sanitizeSettings(saved);
  }

  refreshLogin() {
    return this.suite.policy.refreshLogin();
  }

  showMemberFolders() {
    return this.suite.expandOwnFolders();
  }

  loadReviews() {
    this.suite.reviews.loadReviews();
  }

  toggleReviews(view) {
    this.suite.reviews.toggleReviews(view);
  }

  reviewListKey(view, event, state) {
    this.suite.reviews.reviewListKey(view, event, state);
  }

  moveHistory() {
    return this.suite.moveHistory();
  }

  teamSettings() {
    return this.suite.policy.teamSettings();
  }

  isSyncPulling() {
    return this.suite.isSyncPulling();
  }

  propertyOrder() {
    return this.suite.propertyOrder();
  }
}

const exportBag = {
  ...constants,
  ...settingsCore,
  ...stringsCore,
  ...rules,
  ...hidden,
  ...diskMove,
  ...history,
  ...classifier,
  ...obsidianHooks,
  ...modals,
  ...collab,
  SplitExplorerSettingTab,
  SplitExplorerCorePlugin,
  SplitExplorerPlugin,
};
Object.defineProperty(exportBag, 'T', {
  enumerable: true,
  get: () => stringsCore.getT(),
});
SplitExplorerPlugin.__exports = Object.freeze(exportBag);

module.exports = SplitExplorerPlugin;
