import { parseYaml } from "./yaml.mjs";

const TAG = /^#[^\u2000-\u206F\u2E00-\u2E7F'!"#$%&()*+,.:;<=>?@^`{|}~\[\]\\\s]+/;
const ONLY_DIGITS = /^#\d+$/;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WIKILINK = /^\[\[([^\n]*?)\]\]/;
const DESTINATION = /^\(\s*(?:<([^<>\n]*)>|([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*))(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
const INLINE_TAG = /^<\/?[a-zA-Z][\w-]*(?:\s+[^<>]*)?\/?>/;
const AUTOLINK = /^<(?:[a-z][a-z\d+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/i;
const BLOCK_ID = /(?:^|\s)\^([a-zA-Z0-9-]+)$/;
const HEADING = /^( {0,3})(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ITEM = /^( *)([-+*]|\d{1,9}[.)])(?=[ \t]|$)/;
const TASK = /^\[(.)\][ \t]/;
const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const HTML_BLOCK = /^ {0,3}<(?:\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$))/i;
const FOOTNOTE = /^ {0,3}\[\^([^\]\s]+)\]:/;
const DEFINITION = /^ {0,3}\[([^\]^][^\]]*)\]:\s*(\S+)/;
const FRONT_MATTER = /^---(\r?\n)/;

export function frontMatterInfo(text) {
  const nothing = { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
  const first = FRONT_MATTER.exec(text);
  if (!first) return nothing;
  const from = first[0].length;
  const last = /---(\r?\n|$)/g;
  last.lastIndex = from;
  for (let found = last.exec(text); found; found = last.exec(text)) {
    if (text[found.index - 1] === "\n") return { exists: true, frontmatter: text.slice(from, found.index), from, to: found.index, contentStart: last.lastIndex };
    if (!found[0].endsWith("\n")) break;
  }
  return nothing;
}

export const splitLink = link => {
  const at = link.indexOf("#");
  return at < 0 ? { path: link, subpath: "" } : { path: link.slice(0, at), subpath: link.slice(at) };
};

const shownPath = link => link.split("#").filter(Boolean).join(" > ").trim();

export function readWikilink(original, content) {
  const bar = content.indexOf("|");
  const link = (bar < 0 ? content : content.slice(0, bar)).replace(/\\$/, "").trim();
  return { link, original, displayText: bar < 0 ? shownPath(content.trim()) : content.slice(bar + 1).trim() };
}

const unescapedPath = path => { try { return decodeURIComponent(path); } catch { return path; } };

function linesOf(text) {
  const lines = [];
  let offset = 0;
  text.split("\n").forEach((raw, line) => {
    lines.push({ text: raw.endsWith("\r") ? raw.slice(0, -1) : raw, line, col: 0, offset });
    offset += raw.length + 1;
  });
  return lines;
}

const columnsOf = text => {
  let columns = 0;
  for (const char of text) {
    if (char === " ") columns += 1;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
};
const isBlank = line => !line.text.trim();

function withoutColumns(line, wanted) {
  let columns = 0;
  let index = 0;
  while (index < line.text.length && columns < wanted) {
    const char = line.text[index];
    if (char === " ") columns += 1;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
    index += 1;
  }
  return { ...line, text: " ".repeat(Math.max(0, columns - wanted)) + line.text.slice(index), col: line.col + index, offset: line.offset + index, pad: Math.max(0, columns - wanted) };
}

export function parseNote(text) {
  const found = { links: [], embeds: [], tags: [], headings: [], footnotes: [], footnoteRefs: [], referenceLinks: [], sections: [], listItems: [], blocks: {} };
  const lines = linesOf(text);
  const end = { line: lines.length - 1, col: lines.at(-1).text.length, offset: text.length };
  const startOf = line => ({ line: line.line, col: line.col, offset: line.offset });
  const endOf = line => ({ line: line.line, col: line.col + line.text.length - (line.pad ?? 0), offset: line.offset + line.text.length - (line.pad ?? 0) });

  function inline(parts) {
    const joined = parts.map(part => part.text).join("\n");
    const starts = [];
    let sum = 0;
    for (const part of parts) {
      starts.push(sum);
      sum += part.text.length + 1;
    }
    const at = index => {
      let part = parts.length - 1;
      while (starts[part] > index) part -= 1;
      const { line, col, offset, pad = 0 } = parts[part];
      const inside = Math.max(0, index - starts[part] - pad);
      return { line, col: col + inside, offset: offset + inside };
    };
    const place = (from, to) => ({ start: at(from), end: at(to) });
    const closer = (mark, from, to) => {
      for (let index = joined.indexOf(mark, from); index >= 0 && index < to; index = joined.indexOf(mark, index + 1)) {
        if (joined[index - 1] === "\\" || /\s/.test(joined[index - 1])) continue;
        if (mark[0] === "_" && /\w/.test(joined[index + mark.length] ?? "")) continue;
        if (mark.length === 1 && (joined[index + 1] === mark || joined[index - 1] === mark)) {
          index += 1;
          continue;
        }
        return index;
      }
      return -1;
    };
    const walk = (from, to) => {
      let fresh = true;
      for (let index = from; index < to;) {
        const char = joined[index];
        const rest = joined.slice(index, to);
        const skip = count => {
          index += count;
          fresh = true;
        };
        if (char === "\\" && (PUNCTUATION.test(joined[index + 1] ?? "") || joined[index + 1] === "\n")) {
          skip(2);
          continue;
        }
        if (char === "`") {
          const ticks = /^`+/.exec(rest)[0];
          const close = [...rest.slice(ticks.length).matchAll(/`+/g)].find(match => match[0].length === ticks.length);
          skip(close ? ticks.length * 2 + close.index : ticks.length);
          if (!close) fresh = false;
          continue;
        }
        if (rest.startsWith("%%")) {
          skip(2);
          continue;
        }
        if (char === "$") {
          const math = rest.startsWith("$$") ? /^\$\$[^$]+?\$\$/.exec(rest) : /^\$(?![\s$])(?:[^$\\\n]|\\.)*?(?<![\s\\])\$(?!\d)/.exec(rest);
          if (math) {
            skip(math[0].length);
            continue;
          }
        }
        if (char === "<") {
          const node = /^<!--[\s\S]*?-->/.exec(rest) ?? AUTOLINK.exec(rest) ?? INLINE_TAG.exec(rest);
          if (node) {
            skip(node[0].length);
            continue;
          }
        }
        const isEmbed = char === "!" && joined[index + 1] === "[";
        if (char === "[" || isEmbed) {
          const lead = Number(isEmbed);
          const wiki = WIKILINK.exec(rest.slice(lead));
          if (wiki && wiki[1].trim() && !wiki[1].includes("[[")) {
            const original = (isEmbed ? "!" : "") + wiki[0];
            (isEmbed ? found.embeds : found.links).push({ position: place(index, index + original.length), ...readWikilink(original, wiki[1]) });
            skip(original.length);
            continue;
          }
          const reference = lead ? null : /^\[\^([^\]\s]+)\]/.exec(rest);
          if (reference) {
            found.footnoteRefs.push({ position: place(index, index + reference[0].length), id: reference[1] });
            skip(reference[0].length);
            continue;
          }
          let depth = 0;
          let close = -1;
          for (let scan = index + lead; scan < to && close < 0; scan += 1) {
            if (joined[scan] === "\\") scan += 1;
            else if (joined[scan] === "[") depth += 1;
            else if (joined[scan] === "]") {
              depth -= 1;
              if (depth === 0) close = scan;
            }
          }
          const target = close > 0 ? DESTINATION.exec(joined.slice(close + 1, to)) : null;
          if (target) {
            const whole = close + 1 + target[0].length - index;
            const path = target[1] ?? target[2];
            const shown = joined.slice(index + lead + 1, close);
            if (path && !SCHEME.test(path)) (isEmbed ? found.embeds : found.links).push({ position: place(index, index + whole), link: unescapedPath(path), original: joined.slice(index, index + whole), displayText: shown });
            if (!isEmbed) walk(index + 1, close);
            skip(whole);
            continue;
          }
          if (close > 0 && !lead) {
            index += 1;
            fresh = true;
            continue;
          }
        }
        if (char === "#" && fresh) {
          const tag = TAG.exec(rest);
          if (tag && !ONLY_DIGITS.test(tag[0])) {
            found.tags.push({ position: place(index, index + tag[0].length), tag: tag[0] });
            skip(tag[0].length);
            continue;
          }
        }
        if ("*_~=".includes(char)) {
          const run = /^(?:\*{1,3}|_{1,3}|~~|==)/.exec(rest)?.[0];
          const before = joined[index - 1] ?? " ";
          const opens = run && !/\s/.test(joined[index + run.length] ?? " ") && !(char === "_" && /\w/.test(before) && index > from);
          const close = opens ? closer(run, index + run.length + 1, to) : -1;
          if (close > 0) {
            walk(index + run.length, close);
            index = close + run.length;
            fresh = true;
            continue;
          }
          index += run?.length ?? 1;
          fresh = false;
          continue;
        }
        fresh = /\s/.test(char);
        index += 1;
      }
    };
    walk(0, joined.length);
  }

  const noteId = (id, position) => { found.blocks[id.toLowerCase()] ??= { position, id }; };
  const itemIds = [];

  function readList(items, { depth, parentLine, parentTask, inQuote }) {
    const listLine = items[0].lines[0].line;
    for (const { lines: own, contentColumn, marker } of items) {
      const [first] = own;
      const item = { position: null, parent: parentLine === undefined || (parentLine === listLine && !parentTask) ? -listLine || -1 : parentLine };
      found.listItems.push(item);
      const rest = withoutColumns({ ...first, text: first.text.slice(marker.length), col: first.col + marker.length - (first.pad ?? 0), offset: first.offset + marker.length - (first.pad ?? 0), pad: 0 }, contentColumn - marker.length);
      const task = TASK.exec(rest.text);
      if (task) item.task = task[1];
      const inner = [task ? { ...rest, text: rest.text.slice(4), col: rest.col + 4, offset: rest.offset + 4 } : rest, ...own.slice(1).map(line => withoutColumns(line, Math.min(contentColumn + Number(/^ *\d\D/.test(marker)), columnsOf(line.text))))];
      const children = blocksOf(inner, { depth: depth + 1, itemLine: first.line, itemTask: Boolean(task), inQuote });
      const mine = [];
      for (const child of children) {
        if (child.type === "list") break;
        mine.push(child);
      }
      const last = mine.at(-1) ?? children.at(-1);
      let ending = last ? last.position.end : endOf({ ...first, text: first.text.trimEnd() });
      const content = own.findLastIndex(line => !isBlank(line));
      if (children.length === 1 && last?.type === "paragraph" && content < own.length - 1 && own.followed) ending = startOf(own[content + 1]);
      item.position = { start: { line: first.line, col: first.col, offset: first.offset }, end: ending };
      const id = !inQuote && mine.length && ["paragraph", "blockquote", "callout"].includes(last.type) ? BLOCK_ID.exec(last.lines.at(-1).text)?.[1] : null;
      if (id) {
        item.id = id;
        itemIds.push([id, item.position]);
      }
    }
  }

  function itemsFrom(all, from) {
    const kind = marker => (/\d/.test(marker) ? marker.at(-1) : marker);
    const items = [];
    let index = from;
    const first = ITEM.exec(all[from].text);
    while (index < all.length) {
      const start = ITEM.exec(all[index].text);
      if (!start || start[1].length > 3 || kind(start[2]) !== kind(first[2]) || RULE.test(all[index].text)) break;
      const marker = start[0];
      const after = all[index].text.slice(marker.length);
      const gap = columnsOf(after);
      const contentColumn = marker.length + (after.trim() === "" || gap > 4 ? 1 : gap);
      const own = [all[index]];
      let next = index + 1;
      let blanks = 0;
      let opensWithBlank = after.trim() === "";
      for (; next < all.length; next += 1) {
        const line = all[next];
        if (isBlank(line)) {
          if (opensWithBlank && own.length === 1) break;
          blanks += 1;
          own.push(line);
          continue;
        }
        if (columnsOf(line.text) >= contentColumn) {
          own.push(line);
          blanks = 0;
          opensWithBlank = false;
          continue;
        }
        const sibling = ITEM.exec(line.text);
        if (blanks || (sibling && sibling[1].length <= 3) || interruptsList(line)) break;
        own.push(line);
      }
      while (own.length > 1 && isBlank(own.at(-1)) && next >= all.length) own.pop();
      items.push({ lines: own, contentColumn, marker });
      index = next;
      const follows = index < all.length && ITEM.exec(all[index].text);
      own.followed = Boolean(follows && follows[1].length <= 3 && kind(follows[2]) === kind(first[2]) && !RULE.test(all[index].text));
      if (!own.followed) {
        const last = own.findLastIndex(line => !isBlank(line));
        index -= own.length - 1 - last;
        own.length = last + 1;
        break;
      }
    }
    return { items, next: index };
  }

  const interruptsList = ({ text: own }) => HEADING.test(own) || FENCE.test(own) || RULE.test(own) || /^%%(?!.*%%)/.test(own);

  const startsBlock = line => {
    const { text: own } = line;
    if (HEADING.test(own) || FENCE.test(own) || RULE.test(own) || /^ {0,3}>/.test(own) || HTML_BLOCK.test(own) || /^ {0,3}<!--/.test(own) || /^%%(?!.*%%)/.test(own) || /^ {0,3}\$\$(?!.*\$\$)/.test(own)) return true;
    const item = ITEM.exec(own);
    return Boolean(item) && item[1].length <= 3 && own.slice(item[0].length).trim() !== "" && !/^(?!1[.)])\d/.test(item[2]);
  };

  function blocksOf(all, { depth = 0, itemLine, itemTask, inQuote = false } = {}) {
    const blocks = [];
    const add = (type, from, to, extra = {}) => {
      const [first, last] = [all[from], all[Math.min(to, all.length - 1)]];
      const block = { type, position: { start: startOf(first), end: extra.toEnd ? { ...end } : endOf(last) }, lines: all.slice(from, to + 1), ...extra };
      blocks.push(block);
      return block;
    };
    const untilMark = (from, isEnd) => {
      for (let index = from; index < all.length; index += 1) if (isEnd(all[index])) return { to: index };
      const last = all.findLastIndex(line => line.text !== "");
      return depth ? { to: Math.max(from - 1, last) } : { to: all.length - 1, toEnd: true };
    };
    for (let index = 0; index < all.length;) {
      const line = all[index];
      if (isBlank(line)) {
        index += 1;
        continue;
      }
      const { text: own } = line;
      if (columnsOf(own) >= 4) {
        let last = index;
        for (let next = index + 1; next < all.length && (isBlank(all[next]) || columnsOf(all[next].text) >= 4); next += 1) if (!isBlank(all[next])) last = next;
        add("code", index, last);
        index = last + 1;
        continue;
      }
      const heading = HEADING.exec(own);
      if (heading) {
        const block = add("heading", index, index);
        if (!depth) found.headings.push({ position: block.position, heading: (heading[3] ?? "").trim(), level: heading[2].length });
        const lead = own.length - own.trimStart().length + heading[2].length;
        inline([{ ...line, text: own.slice(lead), col: line.col + lead, offset: line.offset + lead }]);
        index += 1;
        continue;
      }
      const fence = FENCE.exec(own);
      if (fence) {
        const { to, toEnd } = untilMark(index + 1, item => new RegExp("^ {0,3}" + fence[2][0] + "{" + fence[2].length + ",}[ \\t]*$").test(item.text));
        add("code", index, to, { toEnd });
        index = to + 1;
        continue;
      }
      if (/^ {0,3}\$\$/.test(own) && !/^ {0,3}\$\$.+\$\$/.test(own) && index + 1 < all.length) {
        const { to, toEnd } = untilMark(index + 1, item => /\$\$[ \t]*$/.test(item.text));
        add("math", index, to, { toEnd });
        index = to + 1;
        continue;
      }
      if (/^%%/.test(own) && !/^%%.*%%/.test(own)) {
        const { to, toEnd } = untilMark(index + 1, item => item.text.includes("%%"));
        const block = add("comment", index, to, { toEnd });
        if (!toEnd) block.position.end = { ...block.position.end, col: all[to].col + all[to].text.indexOf("%%") + 2, offset: all[to].offset + all[to].text.indexOf("%%") + 2 };
        inline(block.lines);
        index = to + 1;
        continue;
      }
      if (RULE.test(own)) {
        add("thematicBreak", index, index);
        index += 1;
        continue;
      }
      if (/^ {0,3}<!--/.test(own)) {
        const { to, toEnd } = own.includes("-->") ? { to: index } : untilMark(index + 1, item => item.text.includes("-->"));
        add("html", index, to, { toEnd });
        index = to + 1;
        continue;
      }
      if (HTML_BLOCK.test(own)) {
        let last = index;
        while (last + 1 < all.length && !isBlank(all[last + 1])) last += 1;
        add("html", index, last);
        index = last + 1;
        continue;
      }
      if (/^ {0,3}>/.test(own)) {
        let last = index;
        const inner = [];
        let lazy = false;
        for (let next = index; next < all.length && !isBlank(all[next]); next += 1) {
          const quote = /^ {0,3}> ?/.exec(all[next].text);
          if (!quote && (!lazy || columnsOf(all[next].text) >= 4 || startsBlock(all[next]))) break;
          const cut = quote ? quote[0].length : 0;
          const content = { ...all[next], text: all[next].text.slice(cut), col: all[next].col + cut, offset: all[next].offset + cut };
          inner.push(content);
          lazy = !isBlank(content) && !HEADING.test(content.text) && !FENCE.test(content.text) && columnsOf(content.text) < 4;
          last = next;
        }
        const isCallout = /^\[![^\]]+\][+-]?[ \t]*/.exec(inner[0].text);
        if (isCallout) Object.assign(inner[0], { text: inner[0].text.slice(isCallout[0].length), col: inner[0].col + isCallout[0].length, offset: inner[0].offset + isCallout[0].length });
        const block = add(isCallout ? "callout" : "blockquote", index, last);
        blocksOf(inner, { depth: depth + 1, inQuote: true });
        block.lastText = inner.at(-1).text;
        index = last + 1;
        continue;
      }
      const item = ITEM.exec(own);
      if (item && item[1].length <= 3) {
        const { items, next } = itemsFrom(all, index);
        const lastLines = items.at(-1).lines;
        add("list", index, all.indexOf(lastLines.at(-1)));
        readList(items, { depth, parentLine: itemLine, parentTask: itemTask, inQuote });
        index = next;
        continue;
      }
      const footnote = FOOTNOTE.exec(own);
      if (footnote) {
        let last = index;
        for (let next = index + 1; next < all.length; next += 1) {
          if (isBlank(all[next])) continue;
          if (columnsOf(all[next].text) < 4 && (isBlank(all[next - 1]) || startsBlock(all[next]) || FOOTNOTE.test(all[next].text))) break;
          last = next;
        }
        const block = add("footnoteDefinition", index, last);
        found.footnotes.push({ position: block.position, id: footnote[1] });
        inline([{ ...line, text: own.slice(footnote[0].length), col: line.col + footnote[0].length, offset: line.offset + footnote[0].length }, ...all.slice(index + 1, last + 1)]);
        index = last + 1;
        continue;
      }
      const definition = DEFINITION.exec(own);
      if (definition) {
        const block = add("definition", index, index);
        found.referenceLinks.push({ position: block.position, id: definition[1], link: definition[2] });
        index += 1;
        continue;
      }
      if (own.includes("|") && DELIMITER_ROW.test(all[index + 1]?.text ?? "") && all[index + 1].text.includes("|")) {
        let last = index + 1;
        while (last + 1 < all.length && all[last + 1].text.includes("|") && !startsBlock(all[last + 1])) last += 1;
        const block = add("table", index, last);
        for (const row of block.lines) inline([row]);
        index = last + 1;
        continue;
      }
      let last = index;
      const isLoneMath = at => at === all.length - 1 && /^ {0,3}\$\$[ \t]*$/.test(all[at].text);
      while (last + 1 < all.length && !isBlank(all[last + 1]) && (!startsBlock(all[last + 1]) || isLoneMath(last + 1))) {
        if (last === index && /^ {0,3}(?:=+|-+)[ \t]*$/.test(all[last + 1].text)) break;
        last += 1;
      }
      const underline = last === index ? /^ {0,3}(=+|-+)[ \t]*$/.exec(all[index + 1]?.text ?? "") : null;
      if (underline) {
        const block = add("heading", index, index + 1);
        block.lastText = own;
        if (!depth) found.headings.push({ position: block.position, heading: own.trim(), level: underline[1][0] === "=" ? 1 : 2 });
        inline([line]);
        index += 2;
        continue;
      }
      const only = last === index ? /^\s*\^([a-zA-Z0-9-]+)\s*$/.exec(own) : null;
      const before = blocks.at(-1);
      if (only && !depth && (before || !all[index + 1] || isBlank(all[index + 1]))) {
        if (before) before.id = only[1];
        index += 1;
        continue;
      }
      const block = add("paragraph", index, last);
      inline(block.lines);
      index = last + 1;
    }
    return blocks;
  }

  const info = frontMatterInfo(text);
  let body = lines;
  let frontmatter = null;
  if (info.exists) {
    const last = lines.findIndex(line => line.offset === info.to);
    const position = { start: { line: 0, col: 0, offset: 0 }, end: { line: last, col: 3, offset: info.to + 3 } };
    found.sections.push({ type: "yaml", position });
    body = lines.slice(last + 1);
    let value = null;
    try {
      value = parseYaml(info.frontmatter);
    } catch {
      value = null;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) frontmatter = { value, position };
  }
  for (const { type, position, lines: own, id, lastText } of body.length ? blocksOf(body) : []) {
    const section = { type, position };
    const ending = id ?? (["paragraph", "heading", "blockquote", "callout", "comment"].includes(type) ? BLOCK_ID.exec((lastText ?? own.at(-1).text).trimEnd())?.[1] : null);
    if (ending) {
      section.id = ending;
      noteId(ending, position);
    }
    found.sections.push(section);
  }
  for (const [id, position] of itemIds) noteId(id, position);

  const defined = new Set(found.footnotes.map(({ id }) => id));
  found.footnoteRefs = found.footnoteRefs.filter(({ id }) => defined.has(id));
  const inOrder = list => list.sort((left, right) => left.position.start.offset - right.position.start.offset);
  const cache = {};
  for (const name of ["links", "embeds", "tags", "headings", "footnotes", "footnoteRefs", "referenceLinks", "sections", "listItems"]) if (found[name].length) cache[name] = inOrder(found[name]);
  if (Object.keys(found.blocks).length) cache.blocks = found.blocks;
  cache.v = 1;
  if (frontmatter) {
    cache.frontmatter = frontmatter.value;
    cache.frontmatterPosition = frontmatter.position;
    const links = [];
    const visit = (value, key) => {
      if (typeof value === "string") {
        const link = /^\[\[([^\n]*)\]\]$/.exec(value);
        if (link && link[1].trim()) links.push({ key, ...readWikilink(value, link[1]) });
      } else if (value !== null && typeof value === "object") for (const [name, item] of Object.entries(value)) visit(item, key ? key + "." + name : name);
    };
    visit(frontmatter.value, "");
    if (links.length) cache.frontmatterLinks = links;
  }
  return cache;
}
