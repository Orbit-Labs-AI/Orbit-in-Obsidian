import { templateLimits, type LeftAlone } from "../../contracts/template.ts";

export interface TemplaterResult {
  readonly text: string;
  readonly left: readonly LeftAlone[];
}

export type IncludeLoader = (target: string) => string | null;

const TAG_RE = /<%([*_+-]?)([\s\S]*?)([_-]?)%>/g;

function unquote(raw: string): string | null {
  const s = raw.trim();
  if (s.length < 2) return null;
  const q = s[0];
  if ((q !== '"' && q !== "'" && q !== "`") || s[s.length - 1] !== q) return null;
  return s.slice(1, -1).replace(/\\(.)/g, "$1");
}

function splitArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = "", quote: string | null = null, depth = 0, esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (esc) { cur += ch; esc = false; continue; }
    if (quote) {
      cur += ch;
      if (ch === "\\") esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") { quote = ch; cur += ch; continue; }
    if (ch === "[" || ch === "(" || ch === "{") { depth++; cur += ch; continue; }
    if (ch === "]" || ch === ")" || ch === "}") { if (depth > 0) depth--; cur += ch; continue; }
    if (ch === "," && depth === 0) { args.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function parseStringArray(raw: string): string[] | null {
  const s = raw.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const inner = s.slice(1, -1).trim();
  if (!inner) return [];
  const items = splitArgs(inner);
  const out: string[] = [];
  for (const item of items) {
    const v = unquote(item);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

function formatDateToken(baseOffset: number, args: string[]): string | null {
  const fmt = args[0] ? unquote(args[0]) : "";
  if (args[0] && fmt === null) return null;
  let offsetExpr = "";
  if (baseOffset !== 0) {
    offsetExpr = baseOffset > 0 ? `+${baseOffset}d` : `${baseOffset}d`;
  } else if (args[1]) {
    const offRaw = unquote(args[1]) ?? args[1].trim();
    if (/^[+-]?\d+$/.test(offRaw)) {
      const n = Number(offRaw);
      if (n !== 0) offsetExpr = n > 0 ? `+${n}d` : `${n}d`;
    } else if (/^[+-]?\d+[dwmy]$/i.test(offRaw)) {
      offsetExpr = offRaw.startsWith("+") || offRaw.startsWith("-") ? offRaw.toLowerCase() : `+${offRaw.toLowerCase()}`;
    } else {
      return null;
    }
  }
  if (args.length > 2) return null;
  const suffix = fmt ? `:${fmt}` : "";
  return `{{date${offsetExpr}${suffix}}}`;
}

function translateExpression(
  expr: string,
  full: string,
  depth: number,
  loadInclude: IncludeLoader | undefined,
  left: LeftAlone[],
  translate: (src: string, nextDepth: number) => string,
): string {
  const clean = expr.trim().replace(/^await\s+/, "");

  if (clean === "tp.file.title") return "{{title}}";

  const creation = /^tp\.file\.creation_date\((.*)\)$/.exec(clean);
  if (creation) {
    const args = splitArgs(creation[1]!);
    const fmt = args[0] ? unquote(args[0]) : "";
    if (!args[0] || fmt !== null) return fmt ? `{{date:${fmt}}}` : "{{date}}";
  }

  if (/^tp\.file\.cursor\(.*\)$/.test(clean)) return "{{cursor}}";

  const dateMatch = /^tp\.date\.(now|tomorrow|yesterday)\((.*)\)$/.exec(clean);
  if (dateMatch) {
    const kind = dateMatch[1]!;
    const baseOffset = kind === "tomorrow" ? 1 : kind === "yesterday" ? -1 : 0;
    const args = splitArgs(dateMatch[2]!);
    const tok = formatDateToken(baseOffset, args);
    if (tok) return tok;
  }

  const includeMatch = /^tp\.file\.include\((.*)\)$/.exec(clean);
  if (includeMatch) {
    const args = splitArgs(includeMatch[1]!);
    const targetRaw = args.length === 1 ? unquote(args[0]!) : null;
    if (targetRaw !== null) {
      const target = targetRaw.replace(/^\[\[|\]\]$/g, "").trim();
      if (depth < templateLimits.depth && loadInclude) {
        const loaded = loadInclude(target);
        if (loaded !== null) return translate(loaded, depth + 1);
      }
      left.push({ text: full.slice(0, 5_000), why: "missing" });
      return "";
    }
  }

  const promptMatch = /^tp\.system\.prompt\((.*)\)$/.exec(clean);
  if (promptMatch) {
    const args = splitArgs(promptMatch[1]!);
    const label = args[0] ? unquote(args[0]) : null;
    const defVal = args[1] ? unquote(args[1]) : null;
    if (label) {
      const safeName = label.replace(/[{}|:]/g, " ").trim() || "Input";
      return defVal !== null && defVal !== "" ? `{{${safeName} = ${defVal}}}` : `{{${safeName}}}`;
    }
  }

  const suggesterMatch = /^tp\.system\.suggester\((.*)\)$/.exec(clean);
  if (suggesterMatch) {
    const args = splitArgs(suggesterMatch[1]!);
    const labels = args[0] ? parseStringArray(args[0]) : null;
    const values = args[1] ? parseStringArray(args[1]) : labels;
    const choices = values && values.length ? values : labels;
    if (choices && choices.length) {
      const prompt = args[3] ? unquote(args[3]) : null;
      const safeName = (prompt ?? "Choice").replace(/[{}|:]/g, " ").trim() || "Choice";
      return `{{${safeName}: ${choices.join(" | ")}}}`;
    }
  }

  left.push({ text: full.slice(0, 5_000), why: /^tp\./.test(clean) ? "unknown" : "program" });
  return "";
}

function skipCodeSegments(text: string, transform: (chunk: string) => string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  let fenceIsOrbit = false;
  let buf: string[] = [];

  const flush = () => {
    if (!buf.length) return;
    out.push(transform(buf.join("\n")));
    buf = [];
  };

  for (const line of lines) {
    if (!fenceChar) {
      const open = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (open) {
        const ch = open[1]![0]!;
        const info = open[2]!.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        fenceChar = ch;
        fenceLen = open[1]!.length;
        fenceIsOrbit = info === "orbit";
        if (fenceIsOrbit) {
          buf.push(line);
        } else {
          flush();
          out.push(line);
        }
        continue;
      }
      buf.push(line);
    } else {
      const close = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (fenceIsOrbit) buf.push(line);
      else out.push(line);
      if (close.test(line)) {
        fenceChar = "";
        fenceLen = 0;
        fenceIsOrbit = false;
      }
    }
  }
  flush();
  return out.join("\n");
}

export function translateTemplater(source: string, loadInclude?: IncludeLoader): TemplaterResult {
  const left: LeftAlone[] = [];

  const run = (input: string, depth: number): string => skipCodeSegments(input, chunk =>
    chunk.replace(TAG_RE, (full, prefix: string, body: string) => {
      if (prefix === "*") {
        left.push({ text: full.slice(0, 5_000), why: "program" });
        return "";
      }
      return translateExpression(body, full, depth, loadInclude, left, run);
    }),
  );

  return { text: run(source, 0), left };
}
