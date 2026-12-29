export type CodeTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "function"
  | "property"
  | "punctuation";

export type CodeToken = {
  readonly text: string;
  readonly kind: CodeTokenKind;
};

export const CODE_TOKEN_COLORS: Readonly<Record<CodeTokenKind, string>> = {
  plain: "24292F",
  keyword: "CF222E",
  string: "0A3069",
  comment: "6E7781",
  number: "0550AE",
  type: "953800",
  function: "8250DF",
  property: "0550AE",
  punctuation: "57606A",
};

const JS_KEYWORDS = new Set([
  "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
  "debugger", "default", "delete", "do", "else", "enum", "export", "extends",
  "false", "finally", "for", "from", "function", "if", "implements", "import",
  "in", "instanceof", "interface", "let", "new", "null", "of", "override",
  "private", "protected", "public", "readonly", "return", "satisfies", "static",
  "super", "switch", "this", "throw", "true", "try", "type", "typeof",
  "undefined", "var", "void", "while", "with", "yield",
]);

const PY_KEYWORDS = new Set([
  "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
  "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
  "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
  "raise", "return", "True", "try", "while", "with", "yield",
]);

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON",
  "GROUP", "BY", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "INSERT", "INTO",
  "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "TABLE", "INDEX", "VIEW",
  "DROP", "ALTER", "AND", "OR", "NOT", "NULL", "AS", "IN", "IS", "DISTINCT",
  "HAVING", "UNION", "ALL", "CASE", "WHEN", "THEN", "ELSE", "END", "PRIMARY",
  "KEY", "FOREIGN", "REFERENCES", "WITH",
]);

const SHELL_KEYWORDS = new Set([
  "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
  "until", "case", "esac", "function", "return", "export", "local", "set",
  "unset", "shift", "exit", "echo", "cd", "pwd", "true", "false",
]);

const RUST_GO_C_KEYWORDS = new Set([
  "auto", "break", "case", "chan", "const", "continue", "default", "defer",
  "do", "else", "enum", "extern", "false", "fn", "for", "func", "go", "goto",
  "if", "impl", "import", "in", "interface", "let", "loop", "map", "match",
  "mod", "mut", "package", "pub", "range", "ref", "return", "select", "self",
  "Self", "sizeof", "static", "struct", "switch", "trait", "true", "type",
  "typedef", "union", "unsafe", "use", "var", "void", "where", "while",
]);

function normalizeLang(lang: string | undefined): string {
  const low = (lang ?? "").trim().toLowerCase();
  if (["ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs"].includes(low)) return "js";
  if (["py", "python", "python3"].includes(low)) return "py";
  if (["json", "jsonc", "jsonl"].includes(low)) return "json";
  if (["sql", "sqlite", "postgres", "postgresql", "mysql"].includes(low)) return "sql";
  if (["sh", "bash", "zsh", "shell"].includes(low)) return "sh";
  if (["yaml", "yml"].includes(low)) return "yaml";
  if (["html", "xml", "svg"].includes(low)) return "xml";
  if (["css", "scss"].includes(low)) return "css";
  if (["rs", "rust", "go", "golang", "c", "cpp", "c++", "java", "swift"].includes(low)) return "clike";
  return "plain";
}

function pushMerged(tokens: CodeToken[], text: string, kind: CodeTokenKind) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === kind) {
    tokens[tokens.length - 1] = { text: last.text + text, kind };
  } else {
    tokens.push({ text, kind });
  }
}

export function highlightCodeLine(line: string, language: string | undefined): readonly CodeToken[] {
  const lang = normalizeLang(language);
  if (lang === "plain" || line.length === 0) {
    return line.length > 0 ? [{ text: line, kind: "plain" }] : [];
  }

  const tokens: CodeToken[] = [];
  let i = 0;
  const n = line.length;

  if (lang === "yaml") {
    const commentIdx = line.indexOf("#");
    const body = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
    const colon = body.indexOf(":");
    if (colon > 0 && !body.trimStart().startsWith("-")) {
      pushMerged(tokens, body.slice(0, colon), "property");
      pushMerged(tokens, ":", "punctuation");
      const val = body.slice(colon + 1);
      if (/^\s*(true|false|null|~)\s*$/i.test(val)) {
        pushMerged(tokens, val, "keyword");
      } else if (/^\s*-?\d+(?:\.\d+)?\s*$/.test(val)) {
        pushMerged(tokens, val, "number");
      } else {
        pushMerged(tokens, val, "string");
      }
      if (commentIdx >= 0) pushMerged(tokens, line.slice(commentIdx), "comment");
      return tokens;
    }
  }

  while (i < n) {
    const ch = line[i]!;
    const rest = line.slice(i);

    if (
      ((lang === "js" || lang === "clike" || lang === "css") && rest.startsWith("//")) ||
      ((lang === "py" || lang === "sh" || lang === "yaml") && ch === "#") ||
      (lang === "sql" && rest.startsWith("--"))
    ) {
      pushMerged(tokens, rest, "comment");
      break;
    }

    if ((lang === "js" || lang === "clike" || lang === "css" || lang === "sql") && rest.startsWith("/*")) {
      const end = line.indexOf("*/", i + 2);
      const slice = end >= 0 ? line.slice(i, end + 2) : rest;
      pushMerged(tokens, slice, "comment");
      i += slice.length;
      continue;
    }

    if (lang === "xml" && rest.startsWith("<!--")) {
      const end = line.indexOf("-->", i + 4);
      const slice = end >= 0 ? line.slice(i, end + 3) : rest;
      pushMerged(tokens, slice, "comment");
      i += slice.length;
      continue;
    }

    if (ch === '"' || ch === "'" || (lang === "js" && ch === "`")) {
      let j = i + 1;
      while (j < n && line[j] !== ch) {
        if (line[j] === "\\" && j + 1 < n) j += 2;
        else j++;
      }
      if (j < n) j++;
      const strText = line.slice(i, j);
      if (lang === "json" && /^\s*:/.test(line.slice(j))) {
        pushMerged(tokens, strText, "property");
      } else {
        pushMerged(tokens, strText, "string");
      }
      i = j;
      continue;
    }

    if (lang === "xml" && ch === "<") {
      const m = rest.match(/^<\/?[A-Za-z_][\w:.-]*/);
      if (m) {
        pushMerged(tokens, m[0], "keyword");
        i += m[0].length;
        continue;
      }
    }

    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]!))) {
      const m = rest.match(/^(?:0x[0-9a-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/);
      if (m) {
        pushMerged(tokens, m[0], "number");
        i += m[0].length;
        continue;
      }
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const m = rest.match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      if (m) {
        const word = m[0];
        const after = line.slice(i + word.length);
        let kind: CodeTokenKind = "plain";
        if (lang === "js" && JS_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "py" && PY_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "sql" && SQL_KEYWORDS.has(word.toUpperCase())) kind = "keyword";
        else if (lang === "sh" && SHELL_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "clike" && RUST_GO_C_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "json" && (word === "true" || word === "false" || word === "null")) kind = "keyword";
        else if (/^\s*\(/.test(after)) kind = "function";
        else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) kind = "type";
        else if (lang === "css" && /^\s*:/.test(after)) kind = "property";
        pushMerged(tokens, word, kind);
        i += word.length;
        continue;
      }
    }

    if (/[{}()\[\];:,.=<>!+\-*/%&|^~?]/.test(ch)) {
      pushMerged(tokens, ch, "punctuation");
      i++;
      continue;
    }

    pushMerged(tokens, ch, "plain");
    i++;
  }

  return tokens;
}
