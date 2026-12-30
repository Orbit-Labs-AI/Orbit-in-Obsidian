import { generatedTasks, renderStoreReadme } from "../../contracts/store-pages.ts";
import { decodeLog, logChecksum } from "../../kernel/store/log.ts";
import { privateFileHash, sha256Hex } from "../../kernel/store/private.ts";
import { legacyOrbitFolder, legacyOrbitRoot, legacyPrivateFolder, orbitFolder, privateFolder } from "../../shared/orbit-root.ts";
import { hash } from "./device.ts";
import { confirmed, type Confirm } from "./location.ts";
import type { Local } from "./local.ts";
import type { Tell } from "./messages.ts";

interface Access {
  type(path: string): Promise<string | undefined>;
  names(dir: string): Promise<string[]>;
  read(path: string): Promise<Uint8Array>;
  create(relative: string, bytes: Uint8Array, confirm: Confirm): Promise<boolean>;
}

const marker = "migration/orbit-ob/1", pages = marker + "/verified-pages";
const receipts = "migration/orbit-ob", receiptName = /^[0-9a-f]{20}\.json$/;
const conflict = /^private\/conflicts\/([a-zA-Z0-9_-]+)\.json$/;
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const looseDecode = new TextDecoder();
const encode = new TextEncoder();

export function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function isSharedReceiptPath(path: string) {
  return path === "README.md" || path === "Tasks.md" || (!path.startsWith("private/") && !!logChecksum(path));
}

function isPrivateReceiptPath(path: string) {
  return path.startsWith("private/") && (!!logChecksum(path) || !!privateFileHash(path) || conflict.test(path));
}

interface LocalMarker {
  readonly schema?: number;
  readonly collisions?: readonly string[];
  readonly warned?: readonly string[];
}

function localMarker(value: unknown): LocalMarker {
  return value && typeof value === "object" && !Array.isArray(value) ? value as LocalMarker : {};
}

async function readReceipts(access: Access, dir: string, accept: (path: string) => boolean, confirm: Confirm) {
  const copied = new Set<string>();
  if (await destination(access, dir) !== "folder") return copied;
  for (const name of await access.names(dir)) {
    await confirmed(confirm);
    if (!receiptName.test(name)) continue;
    const file = dir + "/" + name;
    if (await access.type(file) !== "file") continue;
    let parsed: unknown;
    try { parsed = JSON.parse(decode.decode(await access.read(file))); }
    catch (error) {
      if (error instanceof TypeError || error instanceof SyntaxError) continue;
      throw error;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const { schema, copied: list } = parsed as { schema?: unknown; copied?: unknown };
    if (schema !== 2 || !Array.isArray(list)) continue;
    for (const entry of list) if (typeof entry === "string" && accept(entry)) copied.add(entry);
  }
  return copied;
}

function sameReceiptBody(existing: Uint8Array, expectedBytes: Uint8Array, expectedText: string) {
  if (sameBytes(existing, expectedBytes)) return true;
  try { return decode.decode(existing).replaceAll("\r\n", "\n") === expectedText; }
  catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

async function writeReceipt(
  access: Access,
  folder: string,
  paths: readonly string[],
  accept: (path: string) => boolean,
  confirm: Confirm,
  allow?: (target: string) => boolean | Promise<boolean>,
) {
  const copied = [...new Set(paths.filter(accept))].sort();
  if (!copied.length) return true;
  const body = JSON.stringify({ schema: 2, copied }) + "\n";
  const relative = folder + "/" + (await hash(body)).slice(0, 20) + ".json";
  const target = orbitFolder + relative;
  const bytes = encode.encode(body);
  if (await destination(access, target) === "file" && sameReceiptBody(await access.read(target), bytes, body)) return true;
  if (allow && !await allow(target)) return false;
  if (!await access.create(relative, bytes, confirm)) {
    if (await destination(access, target) !== "file" || !sameReceiptBody(await access.read(target), bytes, body)) {
      throw new Error("Orbit could not record the completed migration");
    }
  }
  return true;
}

async function* candidates(access: Access) {
  if (await access.type(legacyOrbitRoot) !== "folder") return;
  yield "README.md";
  yield "Tasks.md";
  for (const name of ["log", "private/log", "private/files", "private/conflicts"]) {
    if (name.startsWith("private/") && await access.type(legacyOrbitFolder + "private") !== "folder") continue;
    const dir = legacyOrbitFolder + name;
    if (await access.type(dir) !== "folder") continue;
    for (const child of await access.names(dir)) {
      const path = name + "/" + child;
      if (name.endsWith("log")) {
        if (!/^[a-z0-9-]{1,40}$/.test(child) || await access.type(legacyOrbitFolder + path) !== "folder") continue;
        for (const file of await access.names(legacyOrbitFolder + path)) {
          const relative = path + "/" + file;
          if (logChecksum(relative)) yield relative;
        }
      } else if (privateFileHash(path) || conflict.test(path)) yield path;
    }
  }
}

async function identified(path: string, bytes: Uint8Array) {
  const binary = privateFileHash(path);
  if (binary) return await sha256Hex(bytes) === binary;
  if (logChecksum(path)) {
    const log = await decodeLog(path, looseDecode.decode(bytes), hash);
    if (!log.acts.length) return "unreadable";
    return log.warning ? "partial" : true;
  }
  let text: string;
  try { text = decode.decode(bytes); }
  catch (error) { if (error instanceof TypeError) return false; throw error; }
  if (path === "README.md") {
    const normalized = text.replaceAll("\r\n", "\n")
      .replace("所有协作与本机记录。", "所有共享与设备记录。")
      .replace("根据事件日志生成的只读任务视图，改动请通过 Orbit 进行。", "根据事件记录生成的只读任务视图，修改请通过 Orbit 进行。");
    return normalized === renderStoreReadme("team") || normalized === renderStoreReadme("solo");
  }
  if (path === "Tasks.md") return !!generatedTasks(text);
  const id = conflict.exec(path)?.[1];
  if (!id) return false;
  try {
    const entry = JSON.parse(text);
    return entry?.schema === 1 && entry.id === id && typeof entry.path === "string" && !!entry.path &&
      (entry.kind === "text" || entry.kind === "frontmatter") && Number.isFinite(entry.at) &&
      Number.isSafeInteger(entry.from) && Number.isSafeInteger(entry.to) && entry.to >= entry.from &&
      [entry.base, entry.ours, entry.theirs].every(value => typeof value === "string");
  } catch (error) { if (error instanceof SyntaxError) return false; throw error; }
}

async function destination(access: Access, target: string) {
  let dir = "";
  for (const part of target.split("/").slice(0, -1)) {
    dir = dir ? dir + "/" + part : part;
    const type = await access.type(dir);
    if (!type) return undefined;
    if (type !== "folder") return "blocked";
  }
  return access.type(target);
}

export function rootMigration(access: Access) {
  const sharedDir = orbitFolder + receipts, privateDir = privateFolder + receipts;
  async function previousLog(local: Local, path: string) {
    if (!path.startsWith("log/") || !logChecksum(path)) return;
    if ((await local.read([marker])).has(marker)) return;
    const source = legacyOrbitFolder + path;
    if (await access.type(source) !== "file") return;
    return decode.decode(await access.read(source));
  }
  async function migrateRoot(local: Local, tell: Tell, confirm: Confirm, canCopyPrivate: (target: string) => boolean | Promise<boolean>) {
    const progress = await local.read([marker, pages]);
    if (progress.has(marker)) {
      const saved = localMarker(progress.get(marker));
      if (saved.schema === 2) return;
      const oldCollisions = new Set(Array.isArray(saved.collisions) ? saved.collisions.filter(item => typeof item === "string") : []);
      const sharedReceipted = await readReceipts(access, sharedDir, isSharedReceiptPath, confirm);
      const privateReceipted = await readReceipts(access, privateDir, isPrivateReceiptPath, confirm);
      const sharedBackfill: string[] = [], privateBackfill: string[] = [];
      const held = new Map<string, Set<string>>();
      const isHeld = async (path: string, bytes: Uint8Array, record: Awaited<ReturnType<typeof identified>>) => {
        const target = orbitFolder + path;
        const type = await destination(access, target);
        if (type === "file") {
          const existing = await access.read(target);
          if (sameBytes(existing, bytes)) return true;
          if (path === "README.md" || path === "Tasks.md") return await identified(path, existing) === true;
        } else if (!type && (path === "README.md" || path === "Tasks.md")) return true;
        if (record !== true || !logChecksum(path)) return false;
        const { acts, warning } = await decodeLog(path, looseDecode.decode(bytes), hash);
        if (warning || !acts.length) return false;
        const dir = path.slice(0, path.lastIndexOf("/"));
        let ids = held.get(dir);
        if (!ids) {
          held.set(dir, ids = new Set());
          const folder = orbitFolder + dir;
          if (await destination(access, folder) === "folder") {
            for (const name of await access.names(folder)) {
              await confirmed(confirm);
              const relative = dir + "/" + name;
              if (!logChecksum(relative)) continue;
              const file = orbitFolder + relative;
              if (await access.type(file) !== "file") continue;
              const { acts: present } = await decodeLog(relative, looseDecode.decode(await access.read(file)), hash);
              for (const act of present) ids.add(act.act);
            }
          }
        }
        return acts.every(act => !!act.act && ids.has(act.act));
      };
      for await (const path of candidates(access)) {
        await confirmed(confirm);
        if (oldCollisions.has(path)) continue;
        const isPrivate = path.startsWith("private/");
        if (isPrivate ? privateReceipted.has(path) : sharedReceipted.has(path)) continue;
        const source = legacyOrbitFolder + path;
        if (await access.type(source) !== "file") continue;
        const bytes = await access.read(source);
        const record = await identified(path, bytes);
        if (!record || record === "unreadable" || !await isHeld(path, bytes, record)) continue;
        if (isPrivate) privateBackfill.push(path);
        else sharedBackfill.push(path);
      }
      await writeReceipt(access, receipts, sharedBackfill, isSharedReceiptPath, confirm);
      const privateRecorded = await writeReceipt(access, "private/" + receipts, privateBackfill, isPrivateReceiptPath, confirm, canCopyPrivate);
      if (privateRecorded) {
        await local.write(new Map([[marker, { ...saved, schema: 2 }]]), [pages]);
      }
      return;
    }
    const sharedReceipted = await readReceipts(access, sharedDir, isSharedReceiptPath, confirm);
    const privateReceipted = await readReceipts(access, privateDir, isPrivateReceiptPath, confirm);
    const done = progress.get(pages);
    const verified = new Set<string>(Array.isArray(done) ? done : []);
    const collisions: string[] = [], warned: string[] = [], unreadable: string[] = [];
    const sharedCopied: string[] = [], privateCopied: string[] = [];
    let deferred = false, found = false, skipped = false;
    for await (const path of candidates(access)) {
      await confirmed(confirm);
      const isPrivate = path.startsWith("private/");
      if (isPrivate ? privateReceipted.has(path) : sharedReceipted.has(path)) { skipped = true; continue; }
      const page = path === "Tasks.md" || path === "README.md";
      if (page && verified.has(path)) { sharedCopied.push(path); continue; }
      const source = legacyOrbitFolder + path, target = orbitFolder + path;
      if (await access.type(source) !== "file") continue;
      const bytes = await access.read(source);
      const record = await identified(path, bytes);
      if (!record) continue;
      found = true;
      if (record === "unreadable") { unreadable.push(path); continue; }
      if (record === "partial") warned.push(path);
      let type = await destination(access, target);
      if (!type) {
        if (target.startsWith(privateFolder) && !await canCopyPrivate(target)) { deferred = true; continue; }
        if (!await access.create(path, bytes, confirm)) type = await destination(access, target);
      }
      if (type && type !== "file" || !sameBytes(await access.read(target), bytes)) {
        if (!type) throw new Error("Orbit could not verify the migrated file");
        collisions.push(path);
      } else {
        if (page) verified.add(path);
        if (isPrivate) privateCopied.push(path);
        else sharedCopied.push(path);
      }
    }
    if (!found && !skipped && !progress.has(pages)) return;
    await confirmed(confirm);
    if (collisions.length) {
      const first = collisions[0]!;
      tell({
        en: `Orbit kept both versions. Files in conflict: ${collisions.length}. Compare ${legacyOrbitFolder}${first} with ${orbitFolder}${first}. Nothing was overwritten.`,
        zh: `有 ${collisions.length} 个文件冲突，Orbit 已保留两个版本。请对比 ${legacyOrbitFolder}${first} 和 ${orbitFolder}${first}。未覆盖任何文件。`,
      });
    }
    if (warned.length) tell({
      en: `Orbit found readable records in a damaged log: ${legacyOrbitFolder}${warned[0]}. The original is intact. Check the records before sharing.`,
      zh: `Orbit 在受损的日志 ${legacyOrbitFolder}${warned[0]} 中找到了可读取的记录。原件已保留，请在共享前核对记录。`,
    });
    if (unreadable.length) tell({
      en: `Orbit could not verify any records in ${legacyOrbitFolder}${unreadable[0]}. The file is unchanged. Restore a readable copy and reload Orbit to retry.`,
      zh: `Orbit 无法核实 ${legacyOrbitFolder}${unreadable[0]} 中的记录。原文件未修改，请恢复可读取的副本后重新加载 Orbit 重试。`,
    });
    if (deferred) tell({
      en: `Private files remain in ${legacyPrivateFolder}. Check that Git and shared sync exclude both private folders, then reload Orbit on a computer to retry.`,
      zh: `私密文件仍在 ${legacyPrivateFolder}。请确认 Git 和共享同步都排除了新旧两个私密文件夹，再在电脑上重新加载 Orbit 重试。`,
    });
    await writeReceipt(access, receipts, sharedCopied, isSharedReceiptPath, confirm);
    const privateReceiptWritten = await writeReceipt(access, "private/" + receipts, privateCopied, isPrivateReceiptPath, confirm, canCopyPrivate);
    if (deferred || unreadable.length) {
      await local.write(new Map([[pages, [...verified]]]));
      return;
    }
    await local.write(new Map([[marker, privateCopied.length && !privateReceiptWritten ? { collisions, warned } : { schema: 2, collisions, warned }]]), [pages]);
  }
  return { previousLog, migrateRoot };
}
