'use strict';

const { registerCatalogs } = require('../../orbit-core/runtime/i18n');
const { SplitExplorerCorePlugin } = require('../../orbit-core/split-explorer/explorer-core');
const policy = require('./collab/policy');

registerCatalogs([
  () => require('../../orbit-core/locales/shared/loading'),
  () => require('../../orbit-core/locales/shared/common'),
  () => require('../../orbit-core/locales/shared/split-explorer'),
  () => require('../../orbit-core/locales/collab/plugin-data'),
  () => require('../../orbit-core/locales/collab/split-explorer'),
]);

class SplitExplorerPlugin extends SplitExplorerCorePlugin {
  constructor(...args) {
    super(...args);
    this.login = null;
    this.suite = new policy.CollabSuite(this);
  }

  defaults() { return policy.DEFAULTS; }
  sanitize(saved) { return policy.sanitizeSettings(saved); }
  get reviewLists() { return this.suite.reviews.reviewLists; }
  showMemberFolders() { return this.suite.expandOwnFolders(); }
  propertyOrder() { return this.suite.propertyOrder(); }

  onunload() {
    super.onunload();
    require('../../orbit-core/ui/floating').closeOverlays(this);
    require('../../orbit-core/ui/kit-styles-runtime').releaseKitStyles(this);
  }
}

for (const name of ['refreshLogin', 'teamSettings']) {
  SplitExplorerPlugin.prototype[name] = function (...a) { return this.suite[name](...a); };
}

for (const name of [
  'reviewer', 'reviewable', 'loadReviews', 'noteReview', 'markReview',
  'reviewPages', 'reviewCount', 'setReview', 'moreReviewRows', 'reviewRow', 'reviewListKey',
]) {
  SplitExplorerPlugin.prototype[name] = function (...a) { return this.suite.reviews[name](...a); };
}

let cachedExports = null;
Object.defineProperty(SplitExplorerPlugin, '__exports', {
  enumerable: false,
  get() {
    if (!cachedExports) {
      const stringsCore = require('../../orbit-core/split-explorer/strings-core');
      const bag = {
        ...require('../../orbit-core/split-explorer/constants'),
        ...require('../../orbit-core/split-explorer/settings-core'),
        ...stringsCore,
        ...require('../../orbit-core/split-explorer/rules'),
        ...require('../../orbit-core/split-explorer/hidden'),
        ...require('../../orbit-core/split-explorer/disk-move'),
        ...require('../../orbit-core/split-explorer/history'),
        ...require('../../orbit-core/split-explorer/classifier'),
        ...require('../../orbit-core/split-explorer/obsidian-hooks'),
        ...require('../../orbit-core/split-explorer/modals'),
        ...policy,
        ...require('./collab/reviews'),
        ...require('../../orbit-core/split-explorer/settings-tab'),
        SplitExplorerCorePlugin,
        SplitExplorerPlugin,
      };
      Object.defineProperty(bag, 'T', { enumerable: true, get: () => stringsCore.getT() });
      Object.defineProperty(bag, 'sections', { enumerable: true, get: () => require('../../orbit-core/split-explorer/sections') });
      cachedExports = Object.freeze(bag);
    }
    return cachedExports;
  },
});

module.exports = SplitExplorerPlugin;
