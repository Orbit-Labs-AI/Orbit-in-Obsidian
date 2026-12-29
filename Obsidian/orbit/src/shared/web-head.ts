export function bomEncoding(b: Uint8Array): "utf-16le" | "utf-16be" | "utf-8" | null {
  if (b[0] === 255 && b[1] === 254) return "utf-16le";
  if (b[0] === 254 && b[1] === 255) return "utf-16be";
  return b[0] === 239 && b[1] === 187 && b[2] === 191 ? "utf-8" : null;
}

type Part = "meta" | "title" | "link";

export function headScanner(collect?: (kind: Part, raw: string) => void) {
  let tag = "", naming = false, value = "", rawEnd = "", comment: string | null = null;
  let buffer = "", capturing = false;
  return (text: string): boolean => {
    for (const ch of text) {
      if (capturing) buffer += ch;
      if (comment !== null) {
        if (ch === ">" && (!comment || comment === "-" || comment.endsWith("--") || comment === "--!")) comment = null;
        else comment = (comment + ch).slice(-3);
        continue;
      }
      if (!tag || (naming && ch === "<")) {
        if (ch === "<") {
          tag = "<";
          naming = true;
          if (!rawEnd) { buffer = "<"; capturing = !!collect; }
        }
        continue;
      }
      if (naming) {
        if (!/[\s>]/.test(ch) && (ch !== "/" || tag === "<")) {
          if (tag.length < 10) tag += ch.toLowerCase();
          if (rawEnd && !rawEnd.startsWith(tag)) tag = "";
          if (tag === "<!--") { tag = ""; comment = ""; capturing = false; }
          continue;
        }
        naming = false;
        if (rawEnd && rawEnd !== tag) { tag = ""; continue; }
      }
      if (value === "=") {
        if (/\s/.test(ch)) continue;
        value = ch === '"' || ch === "'" ? ch : "unquoted";
      } else if (value === "unquoted") {
        if (/\s/.test(ch)) value = "";
      } else if (value) {
        if (ch === value) value = "";
        continue;
      } else if (ch === "=") value = "=";
      if (ch !== ">") continue;
      value = "";
      capturing = false;
      if (rawEnd) {
        if (rawEnd === "</title") collect?.("title", buffer);
        rawEnd = "";
      } else if (tag === "</head" || tag === "<body") return true;
      else if (tag === "<meta" || tag === "<link") collect?.(tag === "<meta" ? "meta" : "link", buffer);
      else if (tag === "<script" || tag === "<style" || tag === "<title") {
        rawEnd = "</" + tag.slice(1);
        if (tag === "<title") capturing = !!collect;
      }
      tag = "";
    }
    return false;
  };
}
