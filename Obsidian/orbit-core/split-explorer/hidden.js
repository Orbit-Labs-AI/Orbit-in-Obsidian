'use strict';

const { AGENT, HUMAN, HISTORY_DIR, NEVER_SHOWN, TRASH_DIR } = require('./constants');
const { safeVaultPath, isHiddenPath } = require('./settings-core');
const { parseRules, ruleMatch, ruleSection, isLiteralLineFor } = require('./rules');

// The folder a path is in, or '' at the vault root.
function parentOf(path) {
  const slash = String(path).lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

// The show list's patterns: a match shows a hidden item and a `!` line hides it again. A
// trailing slash makes no difference, since a path's last name may be a file or a folder.
function parseShowList(lines) {
  return parseRules(lines.map((line) => String(line).trim().replace(/\/+$/, '')));
}

// Whether a path is one Orbit Split View never shows, whatever the settings say: .git,
// .DS_Store and Thumbs.db at any depth, the configuration folder, and the history and
// Obsidian's trash at the vault root. Case does not matter, so .GIT cannot get past it.
function protectedPath(path, configDir) {
  const names = String(path).split('/');
  if (names.some((name) => NEVER_SHOWN.has(name.toLowerCase()))) return true;
  const lower = String(path).toLowerCase();
  const config = configDir?.toLowerCase().replace(/\/+$/, '');
  if (config && (lower === config || lower.startsWith(`${config}/`))) return true;
  const root = names[0].toLowerCase();
  return root === HISTORY_DIR || root === TRASH_DIR;
}

// Whether a hidden path may enter the vault, and why. Protected and unsafe paths never do.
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

function hiddenShown(path, rules, configDir, all = false) {
  return hiddenVisibility(path, rules, configDir, all).shown;
}

// The show list after a choice for the item at `path`.
function linesForShow(lines, path, show) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, path));
  if (show === null) return kept;
  const item = { path, name: path.split('/').pop(), folder: true };
  const want = show ? AGENT : HUMAN;
  return ruleSection(parseShowList(kept), item) === want ? kept : [...kept, `${show ? '' : '!'}/${path}`];
}

// Obsidian's adapter treats a hidden path as deleted, so it never enters the vault. For the
// paths `shows` accepts, this reconciles them like any other file or folder instead; a
// path that is gone from disk still goes through the original deletion.
function revealHidden(original, shows) {
  return async function (realPath, path, ...rest) {
    if (typeof path === 'string' && isHiddenPath(path) && shows(path)) {
      try {
        const result = await this.reconcileFileInternal(realPath, path);
        // A hide/unload may happen while indexing is waiting on disk. Remove its result
        // as well, rather than leaving a newly indexed hidden folder behind.
        if (shows(path)) return result;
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
  hiddenShown,
  linesForShow,
  revealHidden,
};
