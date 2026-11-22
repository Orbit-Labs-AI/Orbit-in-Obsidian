'use strict';

const { CORE_DEFAULTS, sanitizeCoreSettings, safeVaultPath } = require('../../../orbit-core/split-explorer/settings-core');
const { DEVICE_KEYS } = require('./constants');

const DEFAULTS = Object.freeze({
  ...CORE_DEFAULTS,
  author: '',
  memberRoot: '团队',
});

const TEAM_SWITCHER = '公司 = building-2\n团队 = users\n知识与指南 = library\n\n产品与研发 = code\n市场与增长 = trending-up\n商务与销售 = handshake\n品牌与设计 = palette\n其他职能 = briefcase';

function switcherExamples(t) {
  return [[TEAM_SWITCHER, t.switcherTeamExample]];
}

function sanitizeSettings(saved) {
  return sanitizeCoreSettings(saved, DEFAULTS, (out, raw) => {
    if (typeof raw?.author === 'string') out.author = raw.author.trim().slice(0, 100);
    if (typeof raw?.memberRoot === 'string') {
      const root = raw.memberRoot.trim().replace(/^\/+|\/+$/g, '');
      if (!root || (safeVaultPath(root) && !root.includes('/'))) out.memberRoot = root;
    }
  });
}

function teamSharing(info) {
  if (!info || typeof info !== 'object' || !info.managed) return null;
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : null);
  const local = list(info.local) ?? DEVICE_KEYS;
  const keys = info.policy === 'keys' ? list(info.keys) ?? [] : Object.keys(DEFAULTS);
  const shared = keys.filter((key) => Object.hasOwn(DEFAULTS, key) && !local.includes(key));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) ?? [] } : null;
}

module.exports = {
  DEFAULTS,
  TEAM_SWITCHER,
  switcherExamples,
  sanitizeSettings,
  teamSharing,
};
