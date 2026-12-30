import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { paths } from "../imports.ts";

const names: Readonly<Record<string, string>> = {
  "Orbit in Obsidian": "The full product name in the glossary",
  Orbit: "The product's short name",
  "Orbit-Ob": "The folder in which Orbit keeps its records",
  Personal: "The earlier Personal edition named in the record claim",
  MCP: "Model Context Protocol",
  Antigravity: "The external program named in the connection list",
  https: "The scheme required for an internet model server",
  Ollama: "A model server the person can run locally",
  EmbeddingGemma: "Google's local embedding model",
  "llama.cpp": "The local inference runtime",
  "llama-embedding": "The runtime's executable name",
  "Hugging Face": "The model host",
  "ggml-org": "The publisher of the GGUF conversion",
  "Q8": "The model's eight-bit quantization format",
  GGUF: "The model file format",
  "Apache 2.0": "The licence of the local model",
  "SHA-256": "The checksum shown to identify a model file",
  "Kimi Code": "The provider's subscription name",
  "Moonshot AI": "The provider's name",
  "M Plan": "The name of a MiniMax subscription",
  OpenRouter: "The provider's name",
  ORBIT_MCP_TOKEN: "The environment variable read by the client",
  Cursor: "The editor offered as an example of an external program",
  '{"$step": 1, "get": "task"}': "A literal tool input referring to the result of a previous step",
  Obsidian: "The host application",
  "Obsidian Sync": "The host's synchronization service",
  "Orbit Sync": "The legacy plugin named in the simultaneous-carrier warning",
  ".obsidian": "The host configuration directory",
  "community-plugins.json": "The host plugin list",
  "Orbit/store.json": "The existing store marker",
  "Orbit/data/scope.json": "The saved scan scope",
  "data.json": "An installed plugin’s settings file",
  "orbit-identity": "The Team identity plugin identifier",
  "styles.css": "The plugin stylesheet",
  "manifest.json": "The plugin manifest",
  "--team-vault": "The installer switch for a managed team vault",
  "-TeamVault": "The Windows installer switch for a managed team vault",
  "Orbit/README.md": "The exact vault path of the storage guide",
  "Orbit/Tasks.md": "The exact vault path of the readable task page",
  "owner/name": "The GitHub repository identifier format",
  "orbit-kept-": "The Git branch prefix for kept local commits",
  ".exe": "The Windows executable extension",
  "Node.js": "The JavaScript runtime",
  ".NET Framework": "The Windows runtime for compiling the job helper",
  "csc.exe": "The name of the C# compiler on Windows",
  "user.name": "Git's author name setting",
  "user.email": "Git's author email setting",
  "git fetch --unshallow": "The literal Git command that retrieves the remaining history",
  Agent: "The term in the Orbit glossary for a named assistant",
  Swarm: "Multi-agent collaboration called Swarm in Chinese and English (owner decision Q26)",
  AlphainO: "The built-in assistant",
  Token: "The unit in the Orbit glossary for model usage",
  Git: "The version control system",
  GitHub: "The collaboration service",
  Word: "Microsoft Word documents",
  PDF: "The portable document format",
  CSS: "The style sheet language",
  GIF: "The image format",
  ".zip": "The extension of a Markdown archive",
  Cloudflare: "The DNS provider disclosed before fetching link cards",
  DNS: "The network service that resolves a site name",
  "fake-IP": "The proxy DNS mode",
  "```orbit": "The opening fence of a live block",
  '"card"': "The exact Markdown link title that enables a card",
  '"nocard"': "The exact Markdown link title that disables a card",
  API: "The interface used by model providers",
  Markdown: "Obsidian's note format",
  Mermaid: "The diagram notation",
  CSV: "Comma-separated data files",
  JSON: "The data exchange format",
  SSH: "The protocol used for Git signing",
  SHA256: "The prefix of an SSH key fingerprint",
  ".gitattributes": "Git's file attributes configuration",
  SVG: "The vector image format",
  PNG: "The image format",
  HTML: "The web document format",
  LaTeX: "The mathematical notation",
  "GB/T": "The prefix of the Chinese national bibliography standard",
  APA: "The APA citation style",
  IEEE: "The IEEE citation style",
  DOI: "Digital object identifier",
  ISBN: "International standard book number",
  PubMed: "The bibliographic database",
  arXiv: "The preprint archive",
  Zotero: "The reference manager",
  BibTeX: "The bibliography file format",
  CSL: "Citation Style Language",
  Pandoc: "The document converter",
  Crossref: "The DOI registration agency",
  DataCite: "The DOI registration agency",
  "Europe PMC": "The bibliographic database",
  "Open Library": "The book catalogue",
  ".bib": "The BibTeX filename extension",
  ".json": "The JSON filename extension",
  HTTPS: "The encrypted web protocol",
  HTTP: "The web protocol",
  UTC: "The time standard",
  MB: "The unit of file size",
  A4: "The paper size",
  iOS: "Apple's phone operating system",
  Windows: "The operating system that reserves these file names",
  Android: "The mobile operating system",
  WebView: "The mobile rendering component",
  Anthropic: "The model provider",
  Google: "The model provider",
  "Amazon Bedrock": "The model service",
  Claude: "The model family",
  Codex: "The coding assistant",
  Pi: "The assistant runtime",
  "Claude Code": "The terminal application",
  "Assisted-by": "Git's trailer for the agent that helped with a commit",
  "GitHub Enterprise": "GitHub's enterprise product",
  "Git LFS": "Git's large file extension",
  "https://api.github.com": "The address of GitHub's public API",
  "Orbit/private/": "The vault directory to check before sharing",
  "Private/": "The default folder that stays on this device",
  "Orbit/log": "The on-disk record directory",
  ".git/orbit-sync/kept": "The legacy backup directory",
  ".trash": "The name of the vault trash folder",
  ".git/info/exclude": "Git's local exclusion file for this computer",
  ".gitignore": "The name of Git's exclusion file",
  ".claude": "The configuration directory",
  "!node_modules": "A literal exclusion rule",
  "AGENTS.md": "The standard instructions file",
  ".md": "The Markdown file extension",
  ".ics": "The calendar file extension",
  "YYYY-MM-DD": "The required date input format",
  "@all": "The literal mention that notifies everyone",
  "reftable": "The name of Git's reference storage format",
  "gh": "The executable for GitHub's command line",
  "Pele": "Obsidian's embedded document renderer",
  "Tasks": "The name of the task plugin",
  "Iconic": "The name of the icon plugin",
  "Templater": "The name of the template plugin",
  "{{date}}": "The literal template token for today's date",
  "{{date+7d}}": "The literal template token for a date offset",
  "sourceOf": "The function that derives a stable key for a comment",
  "ensureFile": "The public operation for assigning a stable note key",
  "Base64": "The data encoding",
  "ID": "The standard abbreviation for a persistent identifier",
  "X": "The publishing service",
  "Twitter": "The former name of X",
  "AI": "The standard abbreviation for artificial intelligence",
  "Control Shift M": "The editor's tab focus shortcut on macOS",
  "Control M": "The editor's tab focus shortcut elsewhere",
  Tab: "The key label",
  Enter: "The key label",
  Shift: "The key label",
  Ctrl: "The key label",
  Control: "The key label",
  Esc: "The key label",
  Escape: "The key label",
  Mod: "The platform modifier key",
};
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const allowed = new RegExp("(?<![a-zA-Z0-9_])(?:" + Object.keys(names).sort((a, b) => b.length - a.length).map(escape).join("|") + ")(?![a-zA-Z0-9_])", "g");
const han = /\p{Script=Han}/u;
const escapes = /\\[xu0-7]/;
const holdsCopy = (source: string) => (source.includes("zh") && source.includes("en")) || escapes.test(source) || han.test(source);

export function mixed(text: string, side: "zh" | "en"): string[] {
  if (side === "en") return text.match(/\p{Script=Han}+/gu) ?? [];
  return text.replace(allowed, " ").match(/[a-zA-Z]+[a-zA-Z0-9]*(?:[.-][a-zA-Z0-9]+)*/g) ?? [];
}

function contractSyntax(word: string, english: string, keys: ReadonlySet<string>) {
  if (["null", "true", "false"].includes(word)) return true;
  if (/^(chart|numbers|contents|button|form): /.test(english) && english.includes("\n")) {
    if (english.split("\n").some(line => line.startsWith(word + ": "))) return true;
    if (["table above", "as: lines", "sum of", "show: rows", "latest", "at most"].some(phrase => phrase.split(" ").includes(word) && english.includes(phrase))) return true;
  }
  if (!word.includes(".") && !keys.has(word) && !english.includes("`" + word + "`")) return false;
  return new RegExp("(?<![a-zA-Z0-9_])" + escape(word) + "(?![a-zA-Z0-9_])").test(english);
}

/** The source of a block, such as "chart: …" with its lines, is typed as it stands: the words that both languages have in it are its syntax. */
const blockSource = (text: string) => text.includes("\n") && text.split("\n").every(line => /^[a-z]+: /.test(line));

function check(zh: string, en: string, where: string, fail: (problem: string) => void, keys?: ReadonlySet<string>) {
  if (zh === "zh" && en === "en") return;
  for (const side of ["zh", "en"] as const) {
    const text = side === "zh" ? zh : en;
    const prose = keys && side === "zh" ? text.replace(/(?:\/?[A-Za-z][\w.-]*[/:][\w./:-]+|\/[a-z]+\d[\w]*|[a-z]+:…|\/[a-z]+)/g, example => en.includes(example) ? "" : example) : text;
    const copy = prose.replace(/\{([a-z][A-Za-z0-9]*)\}|<(?:n|first|more|text|mod)>/g, (mark, field: string | undefined) =>
      !field || field === "count" || en.includes("{" + field + "|") || zh.includes(mark) && en.includes(mark) ? "" : mark);
    const shared = side === "zh" && blockSource(zh) && blockSource(en) ? new Set(mixed(en, "zh")) : undefined;
    const unexpected = mixed(copy, side).filter(word => !shared?.has(word) && (!keys || side === "en" || !contractSyntax(word, en, keys)));
    if (unexpected.length) fail(`${where}.${side}: ${[...new Set(unexpected)].join(", ")} in ${text}`);
  }
}

export function checkSettingWords(value: unknown, where: string, fail: (problem: string) => void) {
  if (!value || typeof value !== "object") return;
  const { zh, en } = value as Record<string, unknown>;
  if (typeof zh === "string" && typeof en === "string") check(zh, en, where, fail);
  for (const [key, part] of Object.entries(value)) checkSettingWords(part, where + "." + key, fail);
}

function literal(node: ts.Node | undefined): string | undefined {
  if (!node) return;
  if (ts.isStringLiteralLikeNode(node)) return node.text;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join(" ");
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return literal(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return [literal(node.left), literal(node.right)].join(" ");
  if (ts.isConditionalExpression(node)) return [literal(node.whenTrue), literal(node.whenFalse)].join(" ");
}

export function checkSourceWords(dir: string): string[] {
  const errors: string[] = [];
  let api: API | undefined;
  try {
    for (const file of paths(dir, "src/**/*.ts")) {
      const source = readFileSync(join(dir, file), "utf8");
      if (!holdsCopy(source)) continue;
      api ??= new API();
      const lease = api.createSourceFile(file, source);
      const keys = file.startsWith("src/contracts/") ? new Set<string>() : undefined;
      const pairs: [string, string, number][] = [];
      let inside = false;
      let side: string | undefined;
      const walk = (node: ts.Node): void => {
        if (keys && !inside) {
          if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isIdentifier(node.name)) keys.add(node.name.text);
          if (ts.isStringLiteralLikeNode(node) && /^[a-z][a-zA-Z0-9-]*$/.test(node.text)) keys.add(node.text);
        }
        const assignment = ts.isPropertyAssignment(node) ? node : undefined;
        const name = assignment && ts.isIdentifier(assignment.name) ? assignment.name.text : undefined;
        if (assignment && (name === "zh" || name === "en") && ts.isArrayLiteralExpression(assignment.initializer)) return;
        let zh: string | undefined, en: string | undefined;
        if (ts.isObjectLiteralExpression(node)) {
          for (const prop of node.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const key = ts.isIdentifier(prop.name) ? prop.name.text : literal(prop.name);
            if (key === "zh") zh = literal(prop.initializer);
            if (key === "en") en = literal(prop.initializer);
          }
        } else if (side !== "zh" && side !== "en" && ts.isArrayLiteralExpression(node) && node.elements.length === 2) {
          const start = node.elements[0]!;
          const first = ts.isStringLiteralLikeNode(start) || ts.isTemplateExpression(start) ? literal(start) : undefined;
          if (first && han.test(first)) { zh = first; en = literal(node.elements[1]); }
        }
        if (zh !== undefined && en !== undefined && !(zh === "zh" && en === "en")) {
          const line = lease.sourceFile.getLineAndCharacterOfPosition(node.pos).line + 1;
          pairs.push([zh, en, line]);
        }
        const outerInside = inside, outerSide = side;
        inside = inside || zh !== undefined && en !== undefined;
        side = name;
        node.forEachChild(walk);
        inside = outerInside;
        side = outerSide;
      };
      try { walk(lease.sourceFile); } finally { lease.dispose(); }
      for (const [zh, en, line] of pairs) check(zh, en, file + ":" + line, problem => errors.push(problem), keys);
    }
  } finally { api?.close(); }
  return errors;
}
