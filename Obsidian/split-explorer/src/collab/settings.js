'use strict';

const { CORE_DEFAULTS, sanitizeCoreSettings, safeVaultPath } = require('../../../orbit-core/split-explorer/settings-core');
const { DEVICE_KEYS } = require('./constants');

const DEFAULTS = Object.freeze({
  ...CORE_DEFAULTS,
  author: '',
  memberRoot: '团队',
});

const SWITCHER_EXAMPLES = [
  ['团队 = users\n知识库 = library\n指南 = compass\n\n项目 = folder-kanban', 'Orbit Labs today · 今天的 Orbit Labs'],
  ['公司 = building-2\n团队 = users\n知识与指南 = library\n\n产品与研发 = code\n市场与增长 = trending-up\n商务与销售 = handshake\n品牌与设计 = palette\n其他职能 = briefcase', 'Orbit Labs as planned · 规划中的 Orbit Labs'],
];

function sanitizeSettings(saved) {
  return sanitizeCoreSettings(saved, DEFAULTS, (out, raw) => {
    if (typeof raw?.author === 'string') out.author = raw.author.trim().slice(0, 100);
    if (typeof raw?.memberRoot === 'string') {
      const root = raw.memberRoot.trim().replace(/^\/+|\/+$/g, '');
      if (!root || (safeVaultPath(root) && !root.includes('/'))) out.memberRoot = root;
    }
  });
}

// What Orbit Sync's team settings mean for this plugin, from `api.teamSettings(id)`
// ({ managed, editable, maintainers, local }): { shared: [keys], editable, maintainers }, or null.
function teamSharing(info) {
  if (!info || typeof info !== 'object' || !info.managed) return null;
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : null);
  const local = list(info.local) ?? DEVICE_KEYS;
  const shared = Object.keys(DEFAULTS).filter((key) => !local.includes(key));
  return shared.length ? { shared, editable: info.editable !== false, maintainers: list(info.maintainers) ?? [] } : null;
}

module.exports = {
  DEFAULTS,
  SWITCHER_EXAMPLES,
  sanitizeSettings,
  teamSharing,
};
