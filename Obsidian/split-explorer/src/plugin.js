'use strict';

const constants = require('../../orbit-core/split-explorer/constants');
const settingsCore = require('../../orbit-core/split-explorer/settings-core');
const stringsCore = require('../../orbit-core/split-explorer/strings-core');
const rules = require('../../orbit-core/split-explorer/rules');
const hidden = require('../../orbit-core/split-explorer/hidden');
const diskMove = require('../../orbit-core/split-explorer/disk-move');
const history = require('../../orbit-core/split-explorer/history');
const classifier = require('../../orbit-core/split-explorer/classifier');
const obsidianHooks = require('../../orbit-core/split-explorer/obsidian-hooks');
const modals = require('../../orbit-core/split-explorer/modals');
const { registerCatalogs } = require('../../orbit-core/runtime/i18n');
const { SplitExplorerSettingTab } = require('../../orbit-core/split-explorer/settings-tab');
const { SplitExplorerCorePlugin } = require('../../orbit-core/split-explorer/explorer-core');
const { releaseKitStyles } = require('../../orbit-core/ui/kit-styles');
require('./collab/strings');
const collabConstants = require('./collab/constants');
const policy = require('./collab/policy');
const reviews = require('./collab/reviews');
const suite = require('./collab/suite');

registerCatalogs([
  () => require('../../orbit-core/locales/shared/loading'),
  () => require('../../orbit-core/locales/shared/common'),
  () => require('../../orbit-core/locales/shared/keyed-list'),
]);

class SplitExplorerPlugin extends SplitExplorerCorePlugin {
  constructor(...args) {
    super(...args);
    this.login = null;
    this.suite = new suite.CollabSuite(this);
  }
  defaults() { return policy.DEFAULTS; }
  sanitize(saved) { return policy.sanitizeSettings(saved); }
  get reviewLists() { return this.suite.reviews.reviewLists; }
  showMemberFolders() { return this.suite.expandOwnFolders(); }
  moveHistory() { return this.suite.moveHistory(); }
  propertyOrder() { return this.suite.propertyOrder(); }
  onunload() {
    super.onunload();
    require('../../orbit-core/ui/floating').closeOverlays(this);
    releaseKitStyles(this);
  }
}

for (const m of ['refreshLogin', 'teamSettings']) SplitExplorerPlugin.prototype[m] = function (...a) { return this.suite.policy[m](...a); };
for (const m of ['reviewer', 'reviewable', 'loadReviews', 'noteReview', 'markReview', 'reviewPages', 'reviewCount', 'setReview', 'moreReviewRows', 'reviewRow', 'reviewListKey']) {
  SplitExplorerPlugin.prototype[m] = function (...a) { return this.suite.reviews[m](...a); };
}

const exportBag = {
  ...constants, ...settingsCore, ...stringsCore, ...rules, ...hidden, ...diskMove, ...history, ...classifier,
  ...obsidianHooks, ...modals, ...collabConstants, ...policy, ...reviews, ...suite,
  SplitExplorerSettingTab, SplitExplorerCorePlugin, SplitExplorerPlugin,
};
Object.defineProperty(exportBag, 'T', { enumerable: true, get: () => stringsCore.getT() });
Object.defineProperty(exportBag, 'sections', { enumerable: true, get: () => require('../../orbit-core/split-explorer/sections') });
SplitExplorerPlugin.__exports = Object.freeze(exportBag);

module.exports = SplitExplorerPlugin;
