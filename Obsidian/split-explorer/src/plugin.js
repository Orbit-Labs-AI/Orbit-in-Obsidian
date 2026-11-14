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
