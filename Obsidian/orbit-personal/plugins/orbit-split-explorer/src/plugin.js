'use strict';

const { configureI18n, registerCatalogs } = require('../../../../orbit-core/runtime/i18n');
const { releaseKitStyles } = require('../../../../orbit-core/ui/kit-styles');
const constants = require('../../../../orbit-core/split-explorer/constants');
const settingsCore = require('../../../../orbit-core/split-explorer/settings-core');
const rules = require('../../../../orbit-core/split-explorer/rules');
const hidden = require('../../../../orbit-core/split-explorer/hidden');
const diskMove = require('../../../../orbit-core/split-explorer/disk-move');
const history = require('../../../../orbit-core/split-explorer/history');
const classifier = require('../../../../orbit-core/split-explorer/classifier');
const obsidianHooks = require('../../../../orbit-core/split-explorer/obsidian-hooks');
const modals = require('../../../../orbit-core/split-explorer/modals');
const { SplitExplorerSettingTab } = require('../../../../orbit-core/split-explorer/settings-tab');
const { SplitExplorerCorePlugin } = require('../../../../orbit-core/split-explorer/explorer-core');
const personalStrings = require('./personal-strings');
const personalReviews = require('./personal-reviews');
const personalSuite = require('./personal-suite');

registerCatalogs([
  require('../../../../orbit-core/locales/personal/common'),
  require('../../../../orbit-core/locales/shared/loading'),
]);

class SplitExplorerPlugin extends SplitExplorerCorePlugin {
  constructor(...args) {
    super(...args);
    this.diagnostics = this.app?.orbitDiagnostics?.version >= 1 ? this.app.orbitDiagnostics : null;
    this.suite = new personalSuite.PersonalSuite(this);
  }

  async onload() {
    configureI18n(() => {
      const lang = this.recordLanguage()
        ?? (this.settings?.language === 'auto' ? globalThis.moment?.locale?.() : this.settings?.language);
      return /^en/i.test(String(lang || '')) ? 'en' : 'zh-CN';
    });
    return super.onload();
  }

  recordService() { return this.suite.recordService(); }
  recordLanguage() { return this.suite.suiteLanguage(); }
  get reviewLists() { return this.suite.reviews.reviewLists; }
  reviewsApi() { return this.suite.reviews.reviewsApi(); }
  reviewable(view) { return this.suite.reviews.reviewable(view); }
  loadReviews() { return this.suite.reviews.loadReviews(); }
  noteReview(file) { return this.suite.reviews.noteReview(file); }
  moveReview(item) { return this.suite.reviews.moveReview(item); }
  forgetReview(item) { return this.suite.reviews.forgetReview(item); }
  reviewsChanged() { return this.suite.reviews.reviewsChanged(); }
  reviewPages(pane) { return this.suite.reviews.reviewPages(pane); }
  reviewCount(view) { return this.suite.reviews.reviewCount(view); }
  reviewStep(file, to) { return this.suite.reviews.reviewStep(file, to); }
  setReview(view, on) { return this.suite.reviews.setReview(view, on); }
  syncReviewList(view) { return this.suite.reviews.syncReviewList(view); }
  openReviewList(view) { return this.suite.reviews.openReviewList(view); }
  closeReviewList(view) { return this.suite.reviews.closeReviewList(view); }
  renderReviewList(view) { return this.suite.reviews.renderReviewList(view); }
  moreReviewRows(view, state) { return this.suite.reviews.moreReviewRows(view, state); }
  reviewRow(list, item, active, steps) { return this.suite.reviews.reviewRow(list, item, active, steps); }
  watchReviewList(view, el) { return this.suite.reviews.watchReviewList(view, el); }
  watchReviewKeys(view) { return this.suite.reviews.watchReviewKeys(view); }
  reviewListKey(view, event, state) { return this.suite.reviews.reviewListKey(view, event, state); }
  markReviewActive(file) { return this.suite.reviews.markReviewActive(file); }
  updateStore() { return this.suite.updateStore(); }
  moveHistory() { return this.suite.moveHistory(); }
  propertyOrder() { return this.suite.propertyOrder(); }
  writeKindTag(file, kind, set) { return this.suite.writeKindTag(file, kind, set); }

  onunload() {
    super.onunload();
    require('../../../../orbit-core/ui/floating').closeOverlays(this);
    releaseKitStyles(this);
  }
}

SplitExplorerPlugin.__exports = Object.freeze({
  ...constants,
  ...settingsCore,
  ...personalStrings,
  ...rules,
  ...hidden,
  ...diskMove,
  ...history,
  ...classifier,
  ...obsidianHooks,
  ...modals,
  ...personalReviews,
  ...personalSuite,
  SplitExplorerSettingTab,
  SplitExplorerCorePlugin,
  SplitExplorerPlugin,
});

module.exports = SplitExplorerPlugin;
