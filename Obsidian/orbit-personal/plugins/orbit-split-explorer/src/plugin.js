'use strict';
const { configureI18n, registerCatalogs } = require('../../../../orbit-core/runtime/i18n');
const { releaseKitStyles } = require('../../../../orbit-core/ui/kit-styles');
const { closeOverlays } = require('../../../../orbit-core/ui/floating');
const { SplitExplorerCorePlugin } = require('../../../../orbit-core/split-explorer/explorer-core');
const { PersonalSuite } = require('./personal-suite');
const { isChinese } = require('./personal-strings');

registerCatalogs([() => require('../../../../orbit-core/locales/personal/common'), () => require('../../../../orbit-core/locales/shared/loading'), () => require('../../../../orbit-core/locales/shared/plugin-data'), () => require('../../../../orbit-core/locales/shared/split-explorer')]);

module.exports = class SplitExplorerPlugin extends SplitExplorerCorePlugin {
  constructor(...a) { super(...a); this.diagnostics = null; this.suite = new PersonalSuite(this); }
  async onload() {
    configureI18n(() => ((this.suite.suiteLanguage() ?? (isChinese() ? 'zh' : 'en')) === 'en' ? 'en' : 'zh-CN'));
    return super.onload();
    }
  addMenuItems(m, fs, src = null, leaf = null) {
    super.addMenuItems(m, fs, src, leaf);
    const xs = (fs || []).filter(x => x?.path && !x.isRoot?.());
    if (xs.length > 1) this.suite.addLifecycleMenu(m, xs, i => ((i.splitExplorerOwn = true), i));
  }
  get reviewLists() { return this.suite.reviewLists; }
  reviewStep(f, to) { return this.suite.reviewStep(f, to); }
  moreReviewRows(v, st) { return this.suite.moreReviewRows(v, st); }
  reviewListKey(v, ev, st) { return this.suite.reviewListKey(v, ev, st); }
  writeKindTag(f, k, s) { return this.suite.writeKindTag(f, k, s); }
  onunload() { super.onunload(); closeOverlays(this); releaseKitStyles(this); }
};
