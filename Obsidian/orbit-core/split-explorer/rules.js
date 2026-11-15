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

const SIMPLE_CASE = /^[\x00-\x7f\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]*$/;
const DATE_KEY_CACHE = new Map();
const MAX_DATE_CACHE = 8192;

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
  const hasWildcard = /[*?]/.test(text);
  const simple = SIMPLE_CASE.test(text);
  const literal = anchored && !hasWildcard ? text.toLowerCase() : null;
  let exactName = null;
  let suffixName = null;
  let prefixName = null;
  if (!anchored && simple) {
    if (!hasWildcard) exactName = text.toLowerCase();
    else if (text.startsWith('*') && !/[*?]/.test(text.slice(1))) suffixName = text.slice(1).toLowerCase();
    else if (text.endsWith('*') && !/[*?]/.test(text.slice(0, -1))) prefixName = text.slice(0, -1).toLowerCase();
  }
  return {
    negated,
    anchored,
    foldersOnly,
    literal,
    simpleLiteral: simple && literal !== null,
    exactName,
    suffixName,
    prefixName,
    regex: globToRegExp(text),
  };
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
function compileRules(rules) {
  const pathMap = new Map();
  const nameMap = new Map();
  const otherRules = [];
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    Object.defineProperty(rule, '_idx', { value: i, enumerable: false, configurable: true });
    if (rule.simpleLiteral) {
      let entry = pathMap.get(rule.literal);
      if (!entry) {
        entry = { fileHit: null, folderHit: null };
        pathMap.set(rule.literal, entry);
      }
      entry.folderHit = rule;
      if (!rule.foldersOnly) entry.fileHit = rule;
    } else if (rule.exactName !== null && rule.exactName !== undefined) {
      let entry = nameMap.get(rule.exactName);
      if (!entry) {
        entry = { fileHit: null, folderHit: null };
        nameMap.set(rule.exactName, entry);
      }
      entry.folderHit = rule;
      if (!rule.foldersOnly) entry.fileHit = rule;
    } else {
      otherRules.push(rule);
    }
  }
  otherRules.reverse();
  const compiled = { pathMap, nameMap, otherRules };
  Object.defineProperty(rules, '_compiled', { value: compiled, enumerable: false, configurable: true });
  return compiled;
}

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
      simpleLiteral: pattern.simpleLiteral,
      exactName: pattern.exactName,
      suffixName: pattern.suffixName,
      prefixName: pattern.prefixName,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  compileRules(rules);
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
      simpleLiteral: pattern.simpleLiteral,
      exactName: pattern.exactName,
      suffixName: pattern.suffixName,
      prefixName: pattern.prefixName,
      regex: pattern.regex,
      text,
      source: typeof entry === 'string' ? null : entry?.source ?? null,
      line: typeof entry === 'string' ? null : entry?.line ?? null,
    });
  }
  compileRules(rules);
  return rules;
}

// The last rule that matches an item at its own level, or null, as in .gitignore.
// `skipPath` ignores literal rules that name exactly that path.
function ruleMatch(rules, item, skipPath = null) {
  const len = rules.length;
  if (!len) return null;
  let lowerPath = item.lowerPath;
  let lowerName = item.lowerName;
  if (skipPath === null || skipPath === undefined) {
    const compiled = rules._compiled ?? compileRules(rules);
    let best = null;
    let bestIdx = -1;
    if (compiled.pathMap.size > 0) {
      if (lowerPath === undefined) lowerPath = String(item.path ?? '').toLowerCase();
      const entry = compiled.pathMap.get(lowerPath);
      if (entry) {
        const hit = item.folder ? entry.folderHit : entry.fileHit;
        if (hit) {
          best = hit;
          bestIdx = hit._idx;
        }
      }
    }
    if (compiled.nameMap.size > 0) {
      if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
      const entry = compiled.nameMap.get(lowerName);
      if (entry) {
        const hit = item.folder ? entry.folderHit : entry.fileHit;
        if (hit && hit._idx > bestIdx) {
          best = hit;
          bestIdx = hit._idx;
        }
      }
    }
    const others = compiled.otherRules;
    for (let i = 0; i < others.length; i++) {
      const rule = others[i];
      if (rule._idx <= bestIdx) break;
      if (rule.foldersOnly && !item.folder) continue;
      let hit = false;
      if (rule.suffixName !== null && rule.suffixName !== undefined) {
        if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
        hit = lowerName.endsWith(rule.suffixName);
      } else if (rule.prefixName !== null && rule.prefixName !== undefined) {
        if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
        hit = lowerName.startsWith(rule.prefixName);
      } else {
        hit = rule.regex.test(rule.anchored ? item.path : item.name);
      }
      if (hit) return rule;
    }
    return best;
  }
  const skip = skipPath.toLowerCase();
  for (let i = len - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule.foldersOnly && !item.folder) continue;
    if (rule.literal === skip) continue;
    let hit = false;
    if (rule.simpleLiteral) {
      if (lowerPath === undefined) lowerPath = String(item.path ?? '').toLowerCase();
      hit = lowerPath === rule.literal;
    } else if (rule.exactName !== null && rule.exactName !== undefined) {
      if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
      hit = lowerName === rule.exactName;
    } else if (rule.suffixName !== null && rule.suffixName !== undefined) {
      if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
      hit = lowerName.endsWith(rule.suffixName);
    } else if (rule.prefixName !== null && rule.prefixName !== undefined) {
      if (lowerName === undefined) lowerName = String(item.name ?? '').toLowerCase();
      hit = lowerName.startsWith(rule.prefixName);
    } else {
      hit = rule.regex.test(rule.anchored ? item.path : item.name);
    }
    if (hit) return rule;
  }
  return null;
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
  const str = typeof name === 'string' ? name : String(name ?? '');
  if (str.length < 7) return null;
  const c0 = str.charCodeAt(0);
  if (c0 < 48 || c0 > 57) return null;
  let cached = DATE_KEY_CACHE.get(str);
  if (cached !== undefined) return cached;
  const match = DATED_NAME.exec(str);
  if (!match) {
    cached = null;
  } else {
    const [, year, m1, d1, m2, d2, m3] = match;
    cached = `${year}${m1 ?? m2 ?? m3}${d1 ?? d2 ?? '00'}`;
  }
  if (DATE_KEY_CACHE.size >= MAX_DATE_CACHE) DATE_KEY_CACHE.clear();
  DATE_KEY_CACHE.set(str, cached);
  return cached;
}

function reorderDatedGroup(result, slots, keys) {
  const count = slots.length;
  const order = new Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => (keys[a] === keys[b] ? a - b : keys[a] < keys[b] ? 1 : -1));
  const picked = new Array(count);
  for (let i = 0; i < count; i++) picked[i] = result[slots[order[i]]];
  for (let i = 0; i < count; i++) result[slots[i]] = picked[i];
}

function newestFirst(items, isFolder, nameOf) {
  const len = items.length;
  if (len < 2) return items.slice();
  let folderSlots = null;
  let folderKeys = null;
  let foldersOrdered = true;
  let fileSlots = null;
  let fileKeys = null;
  let filesOrdered = true;
  for (let i = 0; i < len; i++) {
    const item = items[i];
    const folder = isFolder(item);
    const key = dateKey(nameOf(item));
    if (key === null) continue;
    if (folder) {
      if (!folderSlots) {
        folderSlots = [i];
        folderKeys = [key];
      } else {
        if (foldersOrdered && folderKeys[folderKeys.length - 1] < key) foldersOrdered = false;
        folderSlots.push(i);
        folderKeys.push(key);
      }
    } else if (!fileSlots) {
      fileSlots = [i];
      fileKeys = [key];
    } else {
      if (filesOrdered && fileKeys[fileKeys.length - 1] < key) filesOrdered = false;
      fileSlots.push(i);
      fileKeys.push(key);
    }
  }
  const sortFolders = folderSlots !== null && folderSlots.length > 1 && !foldersOrdered;
  const sortFiles = fileSlots !== null && fileSlots.length > 1 && !filesOrdered;
  const result = items.slice();
  if (sortFolders) reorderDatedGroup(result, folderSlots, folderKeys);
  if (sortFiles) reorderDatedGroup(result, fileSlots, fileKeys);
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
