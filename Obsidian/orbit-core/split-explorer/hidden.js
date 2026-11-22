'use strict';

const { AGENT, HUMAN, HISTORY_DIR, NEVER_SHOWN, TRASH_DIR } = require('./constants');
const { safeVaultPath, isHiddenPath } = require('./settings-core');
const { parseRules, ruleMatch, ruleSection, isLiteralLineFor } = require('./rules');

function parentOf(path) {
  const slash = String(path).lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function parseShowList(lines) {
  return parseRules(lines.map((line) => String(line).trim().replace(/\/+$/, '')));
}

function protectedPath(path, configDir) {
  const names = String(path).split('/');
  if (names.some((name) => NEVER_SHOWN.has(name.toLowerCase()))) return true;
  const lower = String(path).toLowerCase();
  const config = configDir?.toLowerCase().replace(/\/+$/, '');
  if (config && (lower === config || lower.startsWith(`${config}/`))) return true;
  const root = names[0].toLowerCase();
  return root === HISTORY_DIR || root === TRASH_DIR;
}

function hiddenVisibility(path, rules, configDir, all = false) {
  if (!safeVaultPath(path)) return { shown: false, by: 'unsafe' };
  if (protectedPath(path, configDir)) return { shown: false, by: 'protected' };
  const names = path.split('/');
  const first = names.findIndex((name) => name.startsWith('.'));
  if (first < 0) return { shown: true, by: 'shown' };
  for (let index = first; index < names.length; index++) {
    const item = { path: names.slice(0, index + 1).join('/'), name: names[index], folder: true };
    const rule = ruleMatch(rules, item);
    if (rule?.section === HUMAN) return { shown: false, by: 'line', rule };
    if (!rule && !all && names[index].startsWith('.')) return { shown: false, by: 'off' };
  }
  return { shown: true, by: 'shown' };
}

function linesForShow(lines, path, show) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, path));
  if (show === null) return kept;
  const item = { path, name: path.split('/').pop(), folder: true };
  const want = show ? AGENT : HUMAN;
  return ruleSection(parseShowList(kept), item) === want ? kept : [...kept, `${show ? '' : '!'}/${path}`];
}

function revealHidden(original, shows) {
  const accepts = (path) => {
    try {
      return Boolean(shows(path));
    } catch (error) {
      console.error('Orbit Split View: could not decide whether to show', path, error);
      return false;
    }
  };
  return async function (realPath, path, ...rest) {
    if (typeof path === 'string' && isHiddenPath(path) && accepts(path)) {
      try {
        const result = await this.reconcileFileInternal(realPath, path);
        if (accepts(path)) return result;
      } catch (error) {
        if (error?.code !== 'ENOENT') console.error('Orbit Split View: could not read', path, error);
      }
    }
    return original.call(this, realPath, path, ...rest);
  };
}

module.exports = {
  parentOf,
  parseShowList,
  protectedPath,
  hiddenVisibility,
  linesForShow,
  revealHidden,
};
