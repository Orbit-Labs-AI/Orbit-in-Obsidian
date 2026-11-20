"use strict";
// Bookmark titles of a finished PDF.
const fs = require('fs');

// Chromium builds the bookmarks, but when a heading wraps onto a second line it
// drops the space at the line break ("LLMPropositional"). The headings are
// known here, so the affected titles are corrected in the finished file. The
// corrected objects are appended as a standard PDF incremental update; nothing
// in the original file is changed, and any doubt leaves the file as it is.

function readPdfString(text, from) {
  let i = from;
  while (/\s/.test(text[i])) i++;
  if (text[i] === '(') {
    let depth = 0;
    let bytes = '';
    for (let j = i; j < text.length; j++) {
      const ch = text[j];
      if (ch === '\\') {
        const next = text[++j];
        const octal = /^[0-7]{1,3}/.exec(text.slice(j, j + 3));
        if (octal) {
          bytes += String.fromCharCode(parseInt(octal[0], 8) & 255);
          j += octal[0].length - 1;
        } else if (next === 'n') bytes += '\n';
        else if (next === 'r') bytes += '\r';
        else if (next === 't') bytes += '\t';
        else if (next === 'b') bytes += '\b';
        else if (next === 'f') bytes += '\f';
        else if (next !== '\n' && next !== '\r') bytes += next;
      } else if (ch === '(') {
        if (depth++ > 0) bytes += ch;
      } else if (ch === ')') {
        if (--depth === 0) return { start: i, end: j + 1, value: decodePdfText(bytes) };
        bytes += ch;
      } else {
        bytes += ch;
      }
    }
    return null;
  }
  if (text[i] === '<' && text[i + 1] !== '<') {
    const close = text.indexOf('>', i);
    if (close < 0) return null;
    const hex = text.slice(i + 1, close).replace(/\s+/g, '');
    let bytes = '';
    for (let j = 0; j + 1 < hex.length; j += 2) bytes += String.fromCharCode(parseInt(hex.substr(j, 2), 16));
    return { start: i, end: close + 1, value: decodePdfText(bytes) };
  }
  return null;
}

function decodePdfText(bytes) {
  if (bytes.charCodeAt(0) === 0xFE && bytes.charCodeAt(1) === 0xFF) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
    return out;
  }
  return bytes;
}

function encodePdfText(value) {
  let hex = 'FEFF';
  for (let i = 0; i < value.length; i++) hex += value.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return '<' + hex + '>';
}

async function repairOutlineTitles(filepath, headings) {
  if (!headings.length) return false;
  const data = await fs.promises.readFile(filepath);
  const text = data.toString('latin1'); // one character per byte
  const tail = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text.slice(-2048));
  if (!tail) return false;
  const xrefOffset = Number(tail[1]);
  if (text.substr(xrefOffset, 4) !== 'xref') return false;

  // The table of object positions.
  const offsets = new Map();
  let pos = xrefOffset + 4;
  for (;;) {
    const header = /^\s*(\d+) (\d+)[ \r]*\n/.exec(text.substr(pos, 40));
    if (!header) break;
    pos += header[0].length;
    const first = Number(header[1]);
    const count = Number(header[2]);
    for (let i = 0; i < count; i++) {
      const entry = text.substr(pos + i * 20, 20);
      if (entry[17] === 'n') offsets.set(first + i, Number(entry.slice(0, 10)));
    }
    pos += count * 20;
  }
  const trailerAt = text.indexOf('trailer', pos);
  if (trailerAt < 0) return false;
  const trailer = text.slice(trailerAt, text.indexOf('startxref', trailerAt));
  const size = /\/Size (\d+)/.exec(trailer);
  const root = /\/Root (\d+) 0 R/.exec(trailer);
  const info = /\/Info (\d+) 0 R/.exec(trailer);
  if (!size || !root || /\/Prev\b/.test(trailer)) return false;

  const objectText = (number) => {
    const at = offsets.get(number);
    if (at === undefined || !text.startsWith(number + ' 0 obj', at)) return null;
    const stop = text.indexOf('endobj', at);
    return stop < 0 ? null : text.slice(at, stop);
  };
  const reference = (source, key) => {
    const match = new RegExp('/' + key + ' (\\d+) 0 R').exec(source || '');
    return match ? Number(match[1]) : null;
  };

  const catalog = objectText(Number(root[1]));
  const outlines = objectText(reference(catalog, 'Outlines'));
  if (!outlines) return false;

  // Bookmarks in reading order.
  const items = [];
  const visit = (number, depth) => {
    for (let current = number; current !== null && items.length < 50000; ) {
      const source = objectText(current);
      if (!source) return;
      const titleAt = source.indexOf('/Title');
      const title = titleAt < 0 ? null : readPdfString(source, titleAt + 6);
      items.push({ number: current, source, title });
      const child = reference(source, 'First');
      if (child !== null && depth < 64) visit(child, depth + 1);
      current = reference(source, 'Next');
    }
  };
  visit(reference(outlines, 'First'), 0);

  const squash = (value) => String(value).replace(/\s+/g, '');
  const changed = [];
  let next = 0;
  for (const item of items) {
    if (!item.title) continue;
    const wanted = squash(item.title.value);
    for (let i = next; i < headings.length; i++) {
      if (squash(headings[i]) !== wanted) continue;
      next = i + 1;
      if (headings[i] !== item.title.value) {
        changed.push({
          number: item.number,
          source: item.source.slice(0, item.title.start) + encodePdfText(headings[i]) + item.source.slice(item.title.end),
        });
      }
      break;
    }
  }
  if (!changed.length) return false;

  changed.sort((a, b) => a.number - b.number);
  let body = text.endsWith('\n') ? '' : '\n';
  let table = 'xref\n0 1\n0000000000 65535 f \n';
  for (const item of changed) {
    const at = data.length + body.length;
    body += item.source + 'endobj\n';
    table += item.number + ' 1\n' + String(at).padStart(10, '0') + ' 00000 n \n';
  }
  const tableAt = data.length + body.length;
  const update = body + table + 'trailer\n<</Size ' + size[1] + '\n/Root ' + root[1] + ' 0 R\n'
    + (info ? '/Info ' + info[1] + ' 0 R\n' : '') + '/Prev ' + xrefOffset + '>>\nstartxref\n' + tableAt + '\n%%EOF\n';
  await fs.promises.appendFile(filepath, Buffer.from(update, 'latin1'));
  return true;
}

module.exports = { repairOutlineTitles };
