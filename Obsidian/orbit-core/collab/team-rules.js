"use strict";

const { parseAccess } = require("./access");
const { AGENT_FOLDERS } = require("./vault-paths");

const SCHEMA = 1, MAX_ENTRIES = 200, MAX_LENGTH = 200;
const unusable = (message, facts) => Object.assign(new Error(message), facts);
const agentDir = key => `${AGENT_FOLDERS[key][0].toLowerCase()}/`;

const FALLBACK = Object.freeze({
  schema: SCHEMA,
  paths: ["AGENTS.md", "README.md", ".agents/", ".github/", ".gitignore", ".gitattributes", ".ignore", ".split-explorer", ...["guides", "memory", "templates", "tools"].map(agentDir)],
  allow: [`${agentDir("memory")}members/{login}.md`, `${agentDir("memory")}members/{login}/`],
  topLevel: false, gitHook: false, privateFolder: "",
});

function validEntry(value) {
  if (typeof value !== "string" || !value || value.length > MAX_LENGTH || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return false;
  return value.replace(/\/$/, "").split("/").every(part => part && part !== "." && part !== "..");
}

const folderName = value => validEntry(value) && !value.includes("/") && !value.startsWith(".") && value === value.trim();

function parseProtection(text) {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw unusable("not an object");
  if (raw.schema !== SCHEMA) throw unusable("schema", Number.isInteger(raw.schema) && raw.schema > SCHEMA ? { newer: raw.schema } : {});
  const { paths = [], allow = [], topLevel = false, gitHook = false, privateFolder: given = "" } = raw;
  for (const [key, list] of Object.entries({ paths, allow })) if (!Array.isArray(list) || list.length > MAX_ENTRIES || !list.every(validEntry)) throw unusable(key);
  for (const [key, value] of Object.entries({ topLevel, gitHook })) if (typeof value !== "boolean") throw unusable(key);
  const privateFolder = typeof given === "string" ? given.replace(/\/$/, "") : given;
  if (given !== "" && !folderName(privateFolder)) throw unusable("privateFolder");
  return { schema: SCHEMA, paths, allow, topLevel, gitHook, privateFolder };
}

function unprovenProtection(text) {
  const { paths, topLevel, privateFolder } = parseProtection(text);
  return { ...FALLBACK, paths: [...new Set([...FALLBACK.paths, ...paths, ...(privateFolder ? [`${privateFolder}/`] : [])])], topLevel };
}

const protectionInForce = read => read.value || (read.state === "unusable" ? FALLBACK : null);

function parseEditRules(text, options) {
  const parsed = parseAccess(text, options);
  if (parsed.errors.some(error => !error.path)) throw unusable("The file holds rules that this build cannot use.", { errors: parsed.errors });
  return parsed;
}

module.exports = { parseProtection, unprovenProtection, protectionInForce, parseEditRules };
