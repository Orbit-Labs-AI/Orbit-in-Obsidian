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
const { SplitExplorerSettingTab } = require('../../orbit-core/split-explorer/settings-tab');
const { SplitExplorerCorePlugin } = require('../../orbit-core/split-explorer/explorer-core');
const { releaseKitStyles } = require('../../orbit-core/ui/kit-styles');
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

  get reviewLists() {
    return this.suite.reviews.reviewLists;
  }

  reviewer() {
    return this.suite.reviews.reviewer();
  }

  reviewable(view) {
    return this.suite.reviews.reviewable(view);
  }

  loadReviews(options) {
    return this.suite.reviews.loadReviews(options);
  }

  noteReview(file) {
    return this.suite.reviews.noteReview(file);
  }

  moveReview(item) {
    return this.suite.reviews.moveReview(item);
  }

  forgetReview(item) {
    return this.suite.reviews.forgetReview(item);
  }

  markReview(files) {
    return this.suite.reviews.markReview(files);
  }

  flushReviews(options) {
    return this.suite.reviews.flushReviews(options);
  }

  reviewsChanged() {
    return this.suite.reviews.reviewsChanged();
  }

  reviewPages(pane) {
    return this.suite.reviews.reviewPages(pane);
  }

  reviewCount(view) {
    return this.suite.reviews.reviewCount(view);
  }

  setReview(view, on) {
    return this.suite.reviews.setReview(view, on);
  }

  toggleReviews(view) {
    return this.suite.reviews.toggleReviews(view);
  }

  syncReviewList(view) {
    return this.suite.reviews.syncReviewList(view);
  }

  openReviewList(view) {
    return this.suite.reviews.openReviewList(view);
  }

  closeReviewList(view) {
    return this.suite.reviews.closeReviewList(view);
  }

  renderReviewList(view) {
    return this.suite.reviews.renderReviewList(view);
  }

  moreReviewRows(view, state, count) {
    return this.suite.reviews.moreReviewRows(view, state, count);
  }

  reviewRow(list, item, active) {
    return this.suite.reviews.reviewRow(list, item, active);
  }

  watchReviewList(view, el) {
    return this.suite.reviews.watchReviewList(view, el);
  }

  watchReviewKeys(view) {
    return this.suite.reviews.watchReviewKeys(view);
  }

  reviewListKey(view, event, state) {
    return this.suite.reviews.reviewListKey(view, event, state);
  }

  markReviewActive(file) {
    return this.suite.reviews.markReviewActive(file);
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

  onunload() {
    super.onunload();
    releaseKitStyles(this);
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
