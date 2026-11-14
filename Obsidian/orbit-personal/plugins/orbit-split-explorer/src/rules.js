'use strict';

const {
  AGENT, HUMAN, CONFLICT_MARKER, NEVER_SHOWN, HISTORY_DIR, TRASH_DIR,
  VAULT_RULES_HEADER, KIND_LINE, DATED_NAME,
} = require('./constants');
const { cleanLines, sameLines, safeVaultPath, isHiddenPath } = require('./settings');

// Turns a glob into an anchored, case-insensitive regular expression: `*` and `?` stay
// within one path segment, `**` crosses segments and `**/` also matches no folder at all.
function globToRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      if (glob[index + 2] === '/') {
        source += '(?:.*/)?';
        index += 2;
      } else {
        source += '.*';
        index += 1;
      }
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 'iu');
}

// One pattern: { negated, anchored, foldersOnly, literal, regex }, or null when nothing is left of it.
function parsePattern(pattern) {
  let text = pattern.trim();
  const negated = text.startsWith('!');
  if (negated) text = text.slice(1).trim();
  const foldersOnly = text.endsWith('/');
  text = text.replace(/\/+$/, '');
  const anchored = text.includes('/');
  text = text.replace(/^\/+/, '');
  if (!text) return null;
  return { negated, anchored, foldersOnly, literal: anchored && !/[*?]/.test(text) ? text.toLowerCase() : null, regex: globToRegExp(text) };
}

// Keep the two merge sides, but not the ancestor block in diff3/zdiff3 conflicts.
// Preserve sourced records so line numbers still refer to the original file.
function conflictSides(lines) {
  let ancestor = false;
  return lines.filter((line) => {
    const text = String(typeof line === 'string' ? line : line?.text ?? '').trim();
    if (CONFLICT_MARKER.test(text)) {
      ancestor = text.startsWith('|||||||');
      return false;
    }
    return !ancestor;
  });
}

// The lines of a text, without the empty string after a final line break.
function splitText(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Lines joined with the line endings of `like`, ending with a line break.
function joinText(lines, like) {
  const eol = String(like ?? '').includes('\r\n') ? '\r\n' : '\n';
  return lines.length ? `${lines.join(eol)}${eol}` : '';
}

function hasConflict(text) {
  return splitText(text).some((line) => CONFLICT_MARKER.test(line.trim()));
}

function withoutConflict(text) {
  return joinText(conflictSides(splitText(text)), text);
}

// The rule lines a rules file holds, without blank lines or conflict markers.
function ruleLinesOf(text) {
  return cleanLines(conflictSides(splitText(text)));
}

// Every rule line with where it comes from, the vault's first: line numbers count in the
// vault's file as written, and in this device's list.
function sourcedLines(vaultText, deviceLines) {
  return [
    ...splitText(vaultText).map((text, index) => ({ text, source: 'vault', line: index + 1 })),
    ...deviceLines.map((text, index) => ({ text, source: 'device', line: index + 1 })),
  ];
}

// Parses rule lines. A pattern without a slash matches an item's name at any depth; one
// with a slash (leading, or in the middle) matches the whole path from the vault root; a
// trailing slash limits it to folders. `!` sends matches to Human; `#` starts a comment.
// Lines starting with `record:` or `audit:` mark records and audits and never change a section.
// Merge conflict markers are skipped, so the lines from both sides of a conflict apply.
// A line may be a { text, source, line } record, which the parsed rule keeps, so that the
// settings can say which line placed an item.
function parseRules(lines) {
  const rules = [];
  for (const entry of conflictSides(lines)) {
    const original = typeof entry === 'string' ? entry : String(entry?.text ?? '');
    const text = original.trim();
    if (!text || text.startsWith('#') || CONFLICT_MARKER.test(text) || KIND_LINE.test(text)) continue;
    const pattern = parsePattern(text);
    if (!pattern) continue;
    rules.push({
      section: pattern.negated ? HUMAN : AGENT,
      anchored: pattern.anchored,
      foldersOnly: pattern.foldersOnly,
      literal: pattern.literal,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  return rules;
}

// Parses the record and audit lines among rule lines, in their order: `record: <pattern>` marks what the pattern
// matches as a record, `audit: <pattern>` as an AI audit or research item, and `record: !<pattern>` or
// `audit: !<pattern>` as an ordinary item. The pattern is written like an Agent rule; the last line that matches an
// item decides, whichever kind it names, and an item no line matches takes its folder's kind.
function parseKindRules(lines) {
  const rules = [];
  for (const entry of conflictSides(lines)) {
    const original = typeof entry === 'string' ? entry : String(entry?.text ?? '');
    const text = original.trim();
    const match = KIND_LINE.exec(text);
    const pattern = match ? parsePattern(match[2]) : null;
    if (!pattern) continue;
    rules.push({
      kind: pattern.negated ? null : match[1].toLowerCase(),
      prefix: match[1].toLowerCase(),
      anchored: pattern.anchored,
      foldersOnly: pattern.foldersOnly,
      literal: pattern.literal,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  return rules;
}

// The last rule that matches an item at its own level, or null, as in .gitignore.
// `skipPath` ignores literal rules that name exactly that path.
function ruleMatch(rules, item, skipPath = null) {
  const skip = skipPath?.toLowerCase();
  let match = null;
  for (const rule of rules) {
    if (rule.foldersOnly && !item.folder) continue;
    if (skip !== undefined && rule.literal === skip) continue;
    if (rule.regex.test(rule.anchored ? item.path : item.name)) match = rule;
  }
  return match;
}

// The section the rules give an item at its own level, or null.
function ruleSection(rules, item, skipPath = null) {
  return ruleMatch(rules, item, skipPath)?.section ?? null;
}

function isLiteralLineFor(line, path) {
  const [rule] = parseRules([line]);
  return rule?.literal === path.toLowerCase();
}

function lineFor(path, section) {
  return `${section === HUMAN ? '!' : ''}/${path}`;
}

// The device's rule lines after moving an item to `target`: earlier lines naming exactly
// this path are dropped, and a line is added only if the vault's rules (`baseLines`), the
// other device rules and the item's folder would not already put it there.
function linesForMove(lines, item, target, parentSection, baseLines = []) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const natural = ruleSection(parseRules([...baseLines, ...kept]), item) ?? parentSection;
  return natural === target ? kept : [...kept, lineFor(item.path, target)];
}

// The vault's rule text and this device's lines after moving an item to `target`, when moves
// are saved in the vault. Lines naming exactly this path go from both, and the vault gets a
// line when the other rules and the item's folder would not already put it there; only a
// pattern of this device that still overrides it also gets a device line. A new file starts
// with a comment that says what it is.
function vaultRulesForMove(text, deviceLines, item, target, parentSection) {
  const lines = splitText(text);
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const device = deviceLines.filter((line) => !isLiteralLineFor(line, item.path));
  const section = () => ruleSection(parseRules([...kept, ...device]), item) ?? parentSection;
  if (section() !== target) {
    if (cleanLines(kept).length === 0 && kept.length === lines.length) kept.unshift(VAULT_RULES_HEADER);
    kept.push(lineFor(item.path, target));
  }
  if (section() !== target) device.push(lineFor(item.path, target));
  return { text: sameLines(kept, lines) ? text : joinText(kept, text), device };
}

function isLiteralKindLineFor(line, path) {
  const [rule] = parseKindRules([line]);
  return rule?.literal === path.toLowerCase();
}

// The line that marks a path as `kind` (`set` true) or as an ordinary item again.
function kindLineFor(path, kind, set) {
  return `${kind}: ${set ? '' : '!'}/${path}`;
}

// The kind the kind lines give an item at its own level: 'record', 'audit' or null for an ordinary item, or undefined
// when no line matches it.
function ruleKind(rules, item) {
  const rule = ruleMatch(rules, item);
  return rule ? rule.kind : undefined;
}

// The vault's rule text and this device's lines after marking an item as `kind` (`set` true) or as an ordinary item
// again, with the new line in this vault's rules or this device's (`target`). Record and audit lines naming exactly
// this path go from both, and a line is added only when the other lines and the item's folder (`parentKind`) would
// not already give it that; a device pattern that still overrides it gets a device line.
function kindRulesFor(text, deviceLines, item, kind, set, parentKind, target = 'vault') {
  const want = set ? kind : null;
  const lines = splitText(text);
  const kept = lines.filter((line) => !isLiteralKindLineFor(line, item.path));
  const device = deviceLines.filter((line) => !isLiteralKindLineFor(line, item.path));
  const state = () => {
    const own = ruleKind(parseKindRules([...kept, ...device]), item);
    return own === undefined ? parentKind : own;
  };
  if (state() !== want) {
    if (target === 'vault') {
      if (cleanLines(kept).length === 0 && kept.length === lines.length) kept.unshift(VAULT_RULES_HEADER);
      kept.push(kindLineFor(item.path, kind, set));
    } else device.push(kindLineFor(item.path, kind, set));
  }
  if (state() !== want) device.push(kindLineFor(item.path, kind, set));
  return { text: sameLines(kept, lines) ? text : joinText(kept, text), device };
}

// The sort key of a name that begins with a date ('YYYYMMDD', '00' for a month alone), or null.
function dateKey(name) {
  const match = DATED_NAME.exec(String(name ?? ''));
  if (!match) return null;
  const [, year, m1, d1, m2, d2, m3] = match;
  return `${year}${m1 ?? m2 ?? m3}${d1 ?? d2 ?? '00'}`;
}

// Explorer items with the dated names among the folders, and among the files, put newest first in the places that
// dated names held; folders stay before files and every other item keeps its place. Equal dates keep their order.
function newestFirst(items, isFolder, nameOf) {
  const result = [...items];
  for (const folders of [true, false]) {
    const slots = [];
    result.forEach((item, index) => {
      if (isFolder(item) === folders && dateKey(nameOf(item)) !== null) slots.push(index);
    });
    if (slots.length < 2) continue;
    const dated = slots.map((index, order) => ({ item: result[index], key: dateKey(nameOf(result[index])), order }))
      .sort((a, b) => (a.key === b.key ? a.order - b.order : a.key < b.key ? 1 : -1));
    slots.forEach((index, at) => { result[index] = dated[at].item; });
  }
  return result;
}

// The panes' folders from their setting: one `folder = icon` per line (the icon is a Lucide name and may be left
// out), a blank line between groups, `#` for comments. Returns the groups as [[{ folder, icon }]].
function parseSwitcher(text) {
  const groups = [];
  let group = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (group.length) groups.push(group);
      group = [];
      continue;
    }
    if (line.startsWith('#')) continue;
    const at = line.lastIndexOf('=');
    const folder = (at < 0 ? line : line.slice(0, at)).trim().replace(/^\/+|\/+$/g, '');
    const icon = at < 0 ? '' : line.slice(at + 1).trim().replace(/^lucide-/i, '').toLowerCase();
    if (folder) group.push({ folder, icon: /^[a-z0-9-]+$/.test(icon) ? icon : 'folder' });
  }
  if (group.length) groups.push(group);
  return groups;
}

// The rule lines with literal paths at or under `oldPath` moved to `newPath`, or null
// when no line names that path. Name patterns and wildcards are left alone; record and audit
// lines follow like the others.
function renameInRules(lines, oldPath, newPath) {
  const from = oldPath.toLowerCase();
  let changed = false;
  const next = lines.map((line) => {
    if (line.trimStart().startsWith('#')) return line;
    const match = /^(\s*(?:(?:record|audit):\s*)?!?\s*)(\/?)([^*?]*?)(\/*)(\s*)$/i.exec(line);
    if (!match) return line;
    const [, bang, lead, body, trail, space] = match;
    if (!lead && !body.includes('/')) return line;
    const lower = body.toLowerCase();
    let rest;
    if (lower === from) rest = '';
    else if (lower.startsWith(`${from}/`)) rest = body.slice(from.length);
    else return line;
    changed = true;
    return `${bang}${lead}${newPath}${rest}${trail}${space}`;
  });
  return changed ? next : null;
}

// The same for the text of a rules file: blank lines, comments and line endings are kept.
function renameInRuleText(text, oldPath, newPath) {
  const next = renameInRules(text.split(/\r?\n/), oldPath, newPath);
  return next ? next.join(text.includes('\r\n') ? '\r\n' : '\n') : null;
}

// Device lines appended to the vault's rules. They come after the vault's own lines, as
// they did, so the split stays the same; a line the vault already has is not repeated
// unless leaving it out would change where some item goes.
function shareLines(text, deviceLines, items = []) {
  const lines = splitText(text);
  const present = new Set(lines.map((line) => line.trim()));
  const all = joinText([...lines, ...deviceLines], text);
  const fewer = joinText([...lines, ...deviceLines.filter((line) => !present.has(line.trim()))], text);
  const before = parseRules([...lines, ...deviceLines]);
  const after = parseRules(splitText(fewer));
  return items.every((item) => ruleSection(before, item) === ruleSection(after, item)) ? fewer : all;
}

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
// Otherwise each name from the first one that starts with a dot is checked against the show
// list: a `!` line hides a match and everything in it, a line shows it, and a name with a
// dot that no line names follows `all`, whether Show hidden items is on.
function hiddenVisibility(path, rules, configDir, all = false) {
  if (!safeVaultPath(path)) return { shown: false, by: 'unsafe' };
  if (protectedPath(path, configDir)) return { shown: false, by: 'protected' };
  const names = path.split('/');
  const first = names.findIndex((name) => name.startsWith('.'));
  if (first < 0) return { shown: true, by: 'shown' };   // not hidden: Obsidian lists it anyway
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

// The show list after a choice for the item at `path`: lines naming exactly that path go.
// Then `show` true or false adds a line when the remaining lines would not already show or
// hide it, so the choice holds whether Show hidden items is on or off; null leaves the item
// to that switch.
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
  globToRegExp,
  parsePattern,
  parseRules,
  parseKindRules,
  ruleMatch,
  ruleSection,
  isLiteralLineFor,
  lineFor,
  linesForMove,
  vaultRulesForMove,
  isLiteralKindLineFor,
  kindLineFor,
  ruleKind,
  kindRulesFor,
  dateKey,
  newestFirst,
  parseSwitcher,
  renameInRules,
  renameInRuleText,
  splitText,
  joinText,
  ruleLinesOf,
  sourcedLines,
  hasConflict,
  conflictSides,
  withoutConflict,
  shareLines,
  parentOf,
  isHiddenPath,
  parseShowList,
  protectedPath,
  hiddenVisibility,
  hiddenShown,
  linesForShow,
  revealHidden,
};
