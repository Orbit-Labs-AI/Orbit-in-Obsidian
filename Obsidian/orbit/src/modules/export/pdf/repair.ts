import type { PdfZlibCodec } from "../../../platform/export-adapter.ts";
import { plainIdeographs } from "./cjk-text.ts";

const ESC: Readonly<Record<string, string>> = Object.freeze({
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
});

function bytesToLatin1(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let out = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function latin1ToBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    out[i] = text.charCodeAt(i) & 0xff;
  }
  return out;
}

function decodeUtf16BeLatin1(raw: string): string {
  if (!raw.startsWith("\xFE\xFF")) return raw;
  let out = "";
  for (let i = 2; i + 1 < raw.length; i += 2) {
    const code = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeHexToLatin1(hexText: string): string {
  const clean = hexText.replace(/\s+/g, "");
  const padded = clean.length % 2 ? clean + "0" : clean;
  let out = "";
  for (let i = 0; i < padded.length; i += 2) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  return out;
}

function encodeUtf16BeHex(value: string): string {
  let out = "<FEFF";
  for (let i = 0; i < value.length; i++) {
    out += value.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return out + ">";
}

interface PdfStringMatch {
  readonly a: number;
  readonly b: number;
  readonly v: string;
}

function readPdfStr(source: string, startIndex: number): PdfStringMatch | null {
  let i = startIndex;
  while (i < source.length && /\s/.test(source[i] ?? "")) i++;
  if (source[i] === "(") {
    let depth = 0;
    let out = "";
    for (let j = i; j < source.length; j++) {
      const ch = source[j] ?? "";
      if (ch === "\\") {
        j++;
        const next = source[j] ?? "";
        const oct = /^[0-7]{1,3}/.exec(source.slice(j, j + 3));
        if (oct) {
          out += String.fromCharCode(parseInt(oct[0], 8) & 255);
          j += oct[0].length - 1;
        } else if (ESC[next] !== undefined) {
          out += ESC[next];
        } else if (next !== "\n" && next !== "\r") {
          out += next;
        }
      } else if (ch === "(") {
        if (depth++ > 0) out += ch;
      } else if (ch === ")") {
        if (--depth === 0) return { a: i, b: j + 1, v: decodeUtf16BeLatin1(out) };
        out += ch;
      } else {
        out += ch;
      }
    }
  } else if (source[i] === "<" && source[i + 1] !== "<") {
    const end = source.indexOf(">", i);
    if (end > 0) {
      return { a: i, b: end + 1, v: decodeUtf16BeLatin1(decodeHexToLatin1(source.slice(i + 1, end))) };
    }
  }
  return null;
}

export function repairPdfBytes(
  data: Uint8Array,
  headings: readonly string[],
  codec: PdfZlibCodec,
): Uint8Array {
  const txt = bytesToLatin1(data);
  const tail = txt.slice(-2048);
  const xrefMatch = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  const xAt = xrefMatch?.[1] ? Number(xrefMatch[1]) : -1;
  if (xAt < 0 || !txt.startsWith("xref", xAt)) return data;

  const offsets = new Map<number, number>();
  let pos = xAt + 4;
  for (;;) {
    const head = /^\s*(\d+) (\d+)[ \r]*\n/.exec(txt.slice(pos, pos + 40));
    if (!head?.[1] || !head[2]) break;
    pos += head[0].length;
    const startObj = Number(head[1]);
    const count = Number(head[2]);
    for (let i = 0; i < count; i++, pos += 20) {
      if (txt[pos + 17] === "n") {
        offsets.set(startObj + i, Number(txt.slice(pos, pos + 10)));
      }
    }
  }

  const trailerAt = txt.indexOf("trailer", pos);
  if (trailerAt < 0) return data;
  const startxrefAfter = txt.indexOf("startxref", trailerAt);
  const trailer = startxrefAfter < 0 ? txt.slice(trailerAt) : txt.slice(trailerAt, startxrefAfter);
  const size = /\/Size (\d+)/.exec(trailer)?.[1];
  const root = /\/Root (\d+) 0 R/.exec(trailer)?.[1];
  const info = /\/Info (\d+) 0 R/.exec(trailer)?.[1];
  if (!size || !root || /\/Prev\b/.test(trailer)) return data;

  const obj = (n: number | null): string | null => {
    if (n === null) return null;
    const at = offsets.get(n);
    if (at === undefined || !txt.startsWith(n + " 0 obj", at)) return null;
    const end = txt.indexOf("endobj", at);
    return end < 0 ? null : txt.slice(at, end);
  };

  const ref = (source: string | null, key: string): number | null => {
    const match = new RegExp("/" + key + " (\\d+) 0 R").exec(source ?? "");
    return match?.[1] ? Number(match[1]) : null;
  };

  const fontAt = (at: number): string => {
    const dict = txt.slice(txt.lastIndexOf(" obj", at), txt.indexOf("endobj", at));
    return (
      /\/BaseFont\s*\/([^\s/<>[\]()]+)/.exec(dict)?.[1]
      || /\/FontName\s*\/([^\s/<>[\]()]+)/.exec(obj(ref(dict, "FontDescriptor")) ?? "")?.[1]
      || ""
    );
  };

  const changes: { n: number; s: string }[] = [];
  const toUnicodeMap = new Map<number, number>();
  for (const m of txt.matchAll(/\/ToUnicode (\d+) 0 R/g)) {
    if (m[1] && m.index !== undefined) {
      toUnicodeMap.set(Number(m[1]), m.index);
    }
  }

  for (const [objNum, at] of toUnicodeMap) {
    const start = offsets.get(objNum);
    const streamPos = start === undefined ? -1 : txt.indexOf("stream", start);
    const dict = streamPos < 0 ? "" : txt.slice(start, streamPos);
    const lenMatch = /\/Length (\d+)(?! \d+ R)/.exec(dict);
    const len = lenMatch?.[1] ? Number(lenMatch[1]) : 0;
    if (!len || !/\/Filter\s*\/FlateDecode\b/.test(dict) || /\/DecodeParms\b/.test(dict)) continue;
    const from = streamPos + (txt[streamPos + 6] === "\r" ? 8 : 7);
    const inflated = codec.inflate(data.subarray(from, from + len));
    const cmap = bytesToLatin1(inflated);
    const mended = plainIdeographs(cmap, fontAt(at));
    if (mended === cmap) continue;
    const deflated = bytesToLatin1(codec.deflate(latin1ToBytes(mended)));
    changes.push({
      n: objNum,
      s: objNum + " 0 obj\n<</Filter /FlateDecode\n/Length " + deflated.length + ">> stream\n" + deflated + "\nendstream\n",
    });
  }

  const outlines = headings.length ? obj(ref(obj(Number(root)), "Outlines")) : null;
  const items: { n: number; s: string; t: PdfStringMatch | null }[] = [];
  const walk = (nodeNum: number | null, depth: number): void => {
    let cur = nodeNum;
    while (cur !== null && items.length < 50_000) {
      const body = obj(cur);
      if (!body) break;
      const ti = body.indexOf("/Title");
      items.push({ n: cur, s: body, t: ti < 0 ? null : readPdfStr(body, ti + 6) });
      const child = ref(body, "First");
      if (child !== null && depth < 64) walk(child, depth + 1);
      cur = ref(body, "Next");
    }
  };
  if (outlines) walk(ref(outlines, "First"), 0);

  const squash = (v: string): string => String(v).replace(/\s+/g, "");
  let nextHeading = 0;
  for (const item of items) {
    if (!item.t) continue;
    const target = squash(item.t.v);
    for (let j = nextHeading; j < headings.length; j++) {
      const heading = headings[j];
      if (heading === undefined || squash(heading) !== target) continue;
      nextHeading = j + 1;
      if (heading !== item.t.v) {
        changes.push({
          n: item.n,
          s: item.s.slice(0, item.t.a) + encodeUtf16BeHex(heading) + item.s.slice(item.t.b),
        });
      }
      break;
    }
  }

  if (!changes.length) return data;
  changes.sort((a, b) => a.n - b.n);

  let body = txt.endsWith("\n") ? "" : "\n";
  let table = "xref\n0 1\n0000000000 65535 f \n";
  for (const change of changes) {
    table += change.n + " 1\n" + String(data.length + body.length).padStart(10, "0") + " 00000 n \n";
    body += change.s + "endobj\n";
  }
  const additionText =
    body
    + table
    + "trailer\n<</Size " + size
    + "\n/Root " + root + " 0 R\n"
    + (info ? "/Info " + info + " 0 R\n" : "")
    + "/Prev " + xAt + ">>\nstartxref\n" + (data.length + body.length) + "\n%%EOF\n";

  const addition = latin1ToBytes(additionText);
  const merged = new Uint8Array(data.length + addition.length);
  merged.set(data, 0);
  merged.set(addition, data.length);
  return merged;
}
