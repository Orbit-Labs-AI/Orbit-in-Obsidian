import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const stateDir = path.resolve(process.env.PI_WECHAT_STATE_DIR || path.join(os.homedir(), '.local/state/pi-wechat-gateway'));
export const configFile = path.resolve(process.env.PI_WECHAT_CONFIG || path.join(os.homedir(), '.config/pi-wechat-gateway/config.json'));
export const DAY_MS = 86400000;
// A refusal or validation message that is safe to show the owner as written.
export class UserInputError extends Error {}
// A binding is the JSON pair [botId, userId]; the user ID is the owner.
export const bindingOwner = binding => JSON.parse(binding || '[]')[1];
// Width- and case-insensitive digest of trimmed text, for block lists.
export const textDigest = value => createHash('sha256').update(value.normalize('NFKC').trim().toLowerCase()).digest('hex');
// Additive migration: add each missing column, never alter or drop existing ones.
export function addColumns(db, table, columns) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name));
  for (const [name, type] of Object.entries(columns)) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}
// Owner listings show ten rows a page. pageNumber checks the requested page
// before anything is read; pageCount checks it against the rows found.
export const PAGE_SIZE = 10;
export function pageNumber(value) {
  if (value && !/^[1-9]\d{0,3}$/.test(value)) throw new UserInputError('页码需要是正整数。');
  return Number(value || 1);
}
export function pageCount(page, total) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pages) throw new UserInputError(`共 ${pages} 页。`);
  return pages;
}
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  return dir;
}
export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
export function writeJson(file, value) {
  privateDir(path.dirname(file));
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
export function chunkText(text, maxBytes = 3000) {
  if (maxBytes < 4) throw new Error('maxBytes must be >= 4');
  const chunks = [];
  let chunk = '', size = 0;
  for (const char of text) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > maxBytes) {
      // Keep paragraphs/lines together where possible, without losing a byte.
      const paragraph = chunk.lastIndexOf('\n\n');
      let split = paragraph < 0 ? 0 : paragraph + 2;
      if (split < chunk.length / 2) split = chunk.lastIndexOf('\n') + 1;
      if (split < chunk.length / 2) {
        const boundaries = [...chunk.matchAll(/[。！？；.!?;]\s*|\s+/g)];
        const last = boundaries.at(-1);
        split = last ? last.index + last[0].length : 0;
      }
      if (split < chunk.length / 2) split = chunk.length;
      chunks.push(chunk.slice(0, split)); chunk = chunk.slice(split); size = Buffer.byteLength(chunk);
    }
    chunk += char; size += bytes;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}
export async function sleep(ms, signal) {
  try { await delay(ms, undefined, { signal }); }
  catch (error) { if (error.name !== 'AbortError') throw error; }
}
// Do not log messages, URLs, credentials, provider error bodies or tool arguments.
export function log(event, fields = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}
export function errorCode(error) {
  return String(error?.code || error?.cause?.code || error?.name || 'Error').slice(0, 80);
}
export function isAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}
