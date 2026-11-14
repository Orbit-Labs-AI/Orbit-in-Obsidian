'use strict';

const { AGENT, HUMAN, KIND_LINE, VAULT_RULES_HEADER, CONFLICT_MARKER, DATED_NAME } = require('./constants');
const { cleanLines, sameLines } = require('./settings-core');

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

function withoutConflict(text) {
  return joinText(conflictSides(splitText(text)), text);
}

// Parses rule lines. A pattern without a slash matches an item's name at any depth; one
// with a slash (leading, or in the middle) matches the whole path from the vault root; a
// trailing slash limits it to folders. `!` sends matches to Human; `#` starts a remark.
// Lines starting with `record:` or `audit:` mark records and audits and never change a section.
// Git's conflict markers are skipped, so the lines from both sides of a conflict apply.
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

// Parses the record and audit lines among rule lines, in their order.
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

function linesForMove(lines, item, target, parentSection, baseLines = []) {
  const kept = lines.filter((line) => !isLiteralLineFor(line, item.path));
  const natural = ruleSection(parseRules([...baseLines, ...kept]), item) ?? parentSection;
  return natural === target ? kept : [...kept, lineFor(item.path, target)];
}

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

function kindLineFor(path, kind, set) {
  return `${kind}: ${set ? '' : '!'}/${path}`;
}

function ruleKind(rules, item) {
  const rule = ruleMatch(rules, item);
  return rule ? rule.kind : undefined;
}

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

function dateKey(name) {
  const match = DATED_NAME.exec(String(name ?? ''));
  if (!match) return null;
  const [, year, m1, d1, m2, d2, m3] = match;
  return `${year}${m1 ?? m2 ?? m3}${d1 ?? d2 ?? '00'}`;
}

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

function renameInRuleText(text, oldPath, newPath) {
  const next = renameInRules(text.split(/\r?\n/), oldPath, newPath);
  return next ? next.join(text.includes('\r\n') ? '\r\n' : '\n') : null;
}

function ruleLinesOf(text) {
  return cleanLines(conflictSides(splitText(text)));
}

function sourcedLines(vaultText, deviceLines) {
  return [
    ...splitText(vaultText).map((text, index) => ({ text, source: 'vault', line: index + 1 })),
    ...deviceLines.map((text, index) => ({ text, source: 'device', line: index + 1 })),
  ];
}

function shareLines(text, deviceLines, items = []) {
  const lines = splitText(text);
  const present = new Set(lines.map((line) => line.trim()));
  const all = joinText([...lines, ...deviceLines], text);
  const fewer = joinText([...lines, ...deviceLines.filter((line) => !present.has(line.trim()))], text);
  const before = parseRules([...lines, ...deviceLines]);
  const after = parseRules(splitText(fewer));
  return items.every((item) => ruleSection(before, item) === ruleSection(after, item)) ? fewer : all;
}

// Diffs `base` -> `target` line arrays into minimal replacement hunks { start, end, lines }.
function diffLineHunks(base, target) {
  let pre = 0;
  const maxPre = Math.min(base.length, target.length);
  while (pre < maxPre && base[pre] === target[pre]) pre++;
  let suf = 0;
  while (suf < base.length - pre && suf < target.length - pre
    && base[base.length - 1 - suf] === target[target.length - 1 - suf]) {
    suf++;
  }
  const midA = base.slice(pre, base.length - suf);
  const midB = target.slice(pre, target.length - suf);
  if (!midA.length && !midB.length) return [];
  const m = midA.length, n = midB.length;
  // Guard memory on abnormally huge files: fall back to single middle hunk.
  if (m * n > 250000) return [{ start: pre, end: base.length - suf, lines: midB }];
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const row = i * cols, nextRow = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (midA[i] === midB[j]) dp[row + j] = dp[nextRow + j + 1] + 1;
      else dp[row + j] = dp[nextRow + j] >= dp[row + j + 1] ? dp[nextRow + j] : dp[row + j + 1];
    }
  }
  const hunks = [];
  let i = 0, j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && midA[i] === midB[j]) {
      i++;
      j++;
      continue;
    }
    const startA = i, startB = j;
    while (i < m || j < n) {
      if (i < m && j < n && midA[i] === midB[j]) break;
      const down = i < m ? dp[(i + 1) * cols + j] : -1;
      const right = j < n ? dp[i * cols + j + 1] : -1;
      if (i < m && (j >= n || down >= right)) i++;
      else j++;
    }
    hunks.push({ start: pre + startA, end: pre + i, lines: midB.slice(startB, j) });
  }
  return hunks;
}

// 3-way line merge of `.split-explorer` for automatic writes when another device updated disk concurrently
// (`SLICE7-03`). Returns `{ text, conflict: false }` when non-overlapping or safely appendable, else `{ text: null, conflict: true }`.
function mergeRuleText(base, ours, theirs) {
  const b = base ?? '';
  const o = ours ?? '';
  const t = theirs ?? '';
  if (o === t) return { text: o, conflict: false };
  if (o === b) return { text: t, conflict: false };
  if (t === b) return { text: o, conflict: false };
  if (hasConflict(o) || hasConflict(t)) return { text: null, conflict: true };
  const baseLines = splitText(b);
  const hunksO = diffLineHunks(baseLines, splitText(o)).map((h) => ({ ...h, side: 'ours' }));
  const hunksT = diffLineHunks(baseLines, splitText(t)).map((h) => ({ ...h, side: 'theirs' }));
  const all = [...hunksO, ...hunksT].sort((x, y) => x.start - y.start || x.end - y.end);
  const out = [];
  let cursor = 0;
  for (let index = 0; index < all.length; index++) {
    const current = all[index];
    while (cursor < current.start) out.push(baseLines[cursor++]);
    const next = all[index + 1];
    if (next && next.start < current.end) return { text: null, conflict: true };
    if (next && current.start === current.end && next.start === next.end && next.start === current.start) {
      // Pure insertions at the exact same boundary: keep both sides once if non-identical (e.g. concurrent EOF appends).
      const first = current.side === 'theirs' ? current : next;
      const second = current.side === 'theirs' ? next : current;
      const seen = new Set();
      for (const line of [...first.lines, ...second.lines]) {
        if (seen.has(line)) continue;
        if (line === VAULT_RULES_HEADER && out.includes(VAULT_RULES_HEADER)) continue;
        seen.add(line);
        out.push(line);
      }
      index++;
      continue;
    }
    if (next && next.start === current.end && current.start < current.end && next.start < next.end) {
      // Adjoining deletion/modification on adjacent line ranges: safe because their base spans are disjoint.
    }
    out.push(...current.lines);
    cursor = current.end;
  }
  while (cursor < baseLines.length) out.push(baseLines[cursor++]);
  return { text: joinText(out, o || t), conflict: false };
}

module.exports = {
  globToRegExp,
  parsePattern,
  splitText,
  joinText,
  hasConflict,
  conflictSides,
  withoutConflict,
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
  ruleLinesOf,
  sourcedLines,
  shareLines,
  mergeRuleText,
};
