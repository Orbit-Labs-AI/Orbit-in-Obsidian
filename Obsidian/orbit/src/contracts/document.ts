import { oldKinds, oldWriter } from "./old-records.ts";
import {
  isOrbitRoot,
  checked,
  collection,
  command,
  contract,
  deviceSettings,
  each,
  either,
  files,
  flag,
  give,
  key,
  list,
  maybe,
  moment,
  one,
  operation,
  orNull,
  point,
  Refusal,
  service,
  setting,
  settings,
  shape,
  dialog,
  signal,
  text,
  way,
  whole,
  writes,
} from "../kernel/index.ts";
import { privacy } from "./context-privacy.ts";
import { managedNotes } from "./docmodel.ts";
import type { FileInfo, Key, Look, Of, Speaker, Stop, Words } from "../kernel/index.ts";
import { touching } from "./access-touches.ts";
import { pathPrivacy, vaultParts, type Guard } from "./guard.ts";

export type FileKey = Key<"file">;

export function canRegisterPath(path: string): boolean {
  const parts = vaultParts(path);
  return !parts.some(part => !part || part.startsWith(".")) && !isOrbitRoot(parts[0]!);
}

export function pagePrivacy(workspace: { readonly kind: "solo" | "team" } | undefined, path: string, guard?: Pick<Guard, "privacy">): ReturnType<typeof pathPrivacy> {
  if (!canRegisterPath(path)) return "unknown";
  return guard ? guard.privacy(path) : pathPrivacy(path, { folder: workspace?.kind === "solo" ? "" : null, ignored: false });
}

export type ExportPrivacy = ReturnType<typeof pathPrivacy>;

export function canExportSource(
  workspace: { readonly kind: "solo" | "team" } | undefined,
  path: string,
  scope: ExportPrivacy,
  readPrivate = false,
): boolean {
  if (!canRegisterPath(path)) return false;
  if (scope === "shared") return true;
  return workspace?.kind === "solo" && readPrivate && scope === "private";
}

const teamPrivateExportRefusal: Words = {
  zh: "团队空间中的私有笔记暂不支持在此导出。",
  en: "Private notes in a team workspace cannot be exported here yet.",
};

export function teamPrivateExportWords(
  workspace: { readonly kind: "solo" | "team" } | undefined,
  path: string,
  scope: ExportPrivacy,
  readPrivate: boolean,
): Words | undefined {
  return workspace?.kind === "team" && readPrivate && canRegisterPath(path) && scope === "private" ? teamPrivateExportRefusal : undefined;
}

export function canIncludeExportTarget(path: string, scope: ExportPrivacy): boolean {
  return canRegisterPath(path) && scope === "shared";
}

export function exportPathPrivacy(
  workspace: { readonly kind: "solo" | "team" } | undefined,
  path: string,
  register?: Pick<FileRegister, "privacy">,
  eye?: Look,
): ExportPrivacy {
  const scope = register && eye ? register.privacy(path, eye) : pagePrivacy(workspace, path);
  if (scope !== "unknown") return scope;
  const fallback = pagePrivacy(workspace, path);
  return fallback === "private" && workspace?.kind === "solo" ? "private" : scope;
}

export function privateVaultFolder(folder: string): boolean {
  const clean = folder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
  return pagePrivacy({ kind: "solo" }, clean ? clean + "/note.md" : "note.md") === "private";
}

/** A note in such a folder is kept to be read: nobody votes, answers or fills in a form there. */
export const archivedPath = (path: string) => path.replaceAll("\\", "/").split("/").slice(0, -1).some(part => /^(?:archive|archives|archived|归档)$/i.test(part));

export const fileKey = key("file", {
  en: "Lasting file key (file:…)",
  zh: "持久文件编号（file:…）",
});

const filePath = text(1_000, {
  en: "Vault-relative file path using forward slashes",
  zh: "以斜杠分隔的仓库内相对路径",
});

interface KnownFile {
  readonly key: FileKey;
  readonly keys: readonly FileKey[];
  readonly private?: boolean;
}

export type FileState =
  | (KnownFile & { readonly is: "here"; readonly path: string; readonly file: FileInfo })
  | (KnownFile & { readonly is: "on-its-way"; readonly path: string | null })
  | (KnownFile & { readonly is: "deleted"; readonly path: string | null })
  | { readonly is: "unknown"; readonly key: FileKey };

export interface RegisterChange {
  readonly moved: readonly { readonly key: FileKey; readonly from: string; readonly to: string }[];
  readonly keys: readonly FileKey[];
}

export interface FileRegister {
  startupMoves?(eye: Look): RegisterChange["moved"];
  privacy(path: string, eye: Look, require?: "existing"): ReturnType<typeof pagePrivacy>;
  keyOf(path: string, eye: Look): FileKey | undefined;
  about(key: FileKey, eye: Look): FileState;
  canonical(key: FileKey, eye: Look): FileKey;
  keysOf(target: FileKey | string, eye: Look): readonly FileKey[];
  same(a: FileKey, b: FileKey, eye: Look): boolean;
  watch(listener: () => void): () => void;
}

export const registeredFiles = collection({
  id: "document.files",
  feature: "document.move-tracking",
  name: { en: "Registered files", zh: "已登记的文件" },
  oldRights: {},
  key: { file: fileKey },
  shownAs: "path",
  fields: {
    path: filePath,
    gone: flag({ en: "Whether the file was deleted from the vault", zh: "文件是否已从仓库删除" }),
    sameAs: maybe(fileKey),
    sharedKeys: each(fileKey, 100),
    missingAt: maybe(filePath),
    replaces: maybe(fileKey),
  },
  quiet: ["path", "gone", "missingAt", "sameAs", "sharedKeys"],
  replaces: ["team/orbit-identity/record/Collaboration/log/documents/<id>.json"],
});

export const fileSnapshot = collection({
  id: "document.snapshot",
  feature: "document.move-tracking",
  name: { en: "Device file snapshot", zh: "本机文件快照" },
  place: "device",
  key: { slot: text(40) },
  fields: {
    entries: text(5_000_000),
  },
});

export const fileRegister = point<Record<string, never>, FileRegister>({
  id: "document.register",
  feature: "document.move-tracking",
  name: { en: "File register", zh: "文件登记" },
  eager: true,
});

export const registerChanged = signal<RegisterChange>({
  id: "document.changed",
  feature: "document.move-tracking",
  replaces: ["team/orbit-identity/event/orbit-moves:changed", "personal/orbit-personal/event/orbit-moves:changed"],
  name: { en: "File register changed", zh: "文件登记已更新" },
});

const fileAnswer = either(
  shape({
    is: one(["here"]),
    key: orNull(fileKey),
    private: maybe(flag()),
    path: filePath,
    keys: list(fileKey, 100),
    bytes: whole(0, 1_000_000_000_000),
    changed: whole(0, 10_000_000_000_000),
    archived: maybe(flag({ en: "It lies in the archive", zh: "文件在归档中" })),
  }),
  shape({
    is: one(["on-its-way"]),
    key: orNull(fileKey),
    private: maybe(flag()),
    path: orNull(filePath),
    keys: list(fileKey, 100),
  }),
  shape({
    is: one(["deleted"]),
    key: orNull(fileKey),
    private: maybe(flag()),
    path: orNull(filePath),
    keys: list(fileKey, 100),
    at: maybe(moment({ en: "When the deletion was recorded", zh: "何时记下删除" })),
    by: maybe(text(200, { en: "Whose device recorded it", zh: "由谁的设备记下" })),
  }),
  shape({
    is: one(["unknown"]),
    key: orNull(fileKey),
    path: orNull(filePath),
  }),
);
export type FileAnswer = Of<typeof fileAnswer>;

export const ensureFile = operation({
  id: "document.ensure-key",
  feature: "document.move-tracking",
  does: "write",
  agent: "may",
  name: { en: "Ensure file key", zh: "获取或分配文件编号" },
  what: {
    en: "Returns the lasting key of a vault file, creating one in the store on first need or restoring its old key if the file returned.",
    zh: "返回仓库文件的持久编号；首次需要时在存储中分配，文件回到原处时恢复原编号。",
  },
  input: shape({
    path: filePath,
  }),
  output: shape({
    file: fileKey,
    created: flag({ en: "True when a new key was created", zh: "新建编号时为真" }),
  }),
  refuses: { private: { en: "Orbit cannot safely register this file. Check where the file is stored and who shares it.", zh: "无法安全登记此文件，请检查文件位置和共享范围。" } },
  writes: [writes(registeredFiles, { create: true, fields: ["path", "gone", "missingAt", "sameAs", "sharedKeys"] })],
  says: ({ path }, language) => (language === "zh" ? `登记文件“${path}”` : `Register file "${path}"`),
  saysField: "path",
  example: { input: { path: "Notes/Plan.md" } },
});

export const getFile = operation({
  id: "document.get-key",
  feature: "document.move-tracking",
  does: "read",
  agent: "may",
  name: { en: "Resolve file key or path", zh: "查询文件编号或路径" },
  what: {
    en: "Resolves a file key to its current path and state, or looks up the key of a vault path without creating one.",
    zh: "根据文件编号查询当前路径与状态，或按路径查找已有编号而不新建。",
  },
  input: either(
    shape({ file: fileKey }),
    shape({ path: filePath }),
  ),
  output: fileAnswer,
  example: { input: { path: "Notes/Plan.md" } },
});

export const updateRegister = operation({
  id: "document.update-register",
  feature: "document.move-tracking",
  does: "write",
  agent: "may",
  name: { en: "Change file register entries", zh: "修改文件登记" },
  what: {
    en: "Updates registered file paths after renames, folder moves, deletions, returns, or merged duplicate keys in one act.",
    zh: "在一次操作中记录文件改名、文件夹移动、删除、恢复或重复编号合并。",
  },
  input: shape({
    privateMoves: maybe(list(shape({ file: fileKey, to: orNull(filePath) }), 5_000)),
    moved: maybe(list(shape({ from: filePath, to: filePath }), 5_000)),
    deleted: maybe(list(filePath, 5_000)),
    missing: maybe(list(filePath, 5_000)),
    restored: maybe(list(filePath, 5_000)),
    merged: maybe(list(shape({ alias: fileKey, into: fileKey }), 5_000)),
  }),
  output: shape({
    moved: whole(0, 5_000),
    deleted: whole(0, 5_000),
    restored: whole(0, 5_000),
    merged: whole(0, 5_000),
  }),
  with: [ensureFile],
  writes: [writes(registeredFiles, { fields: ["path", "gone", "missingAt", "sameAs", "sharedKeys"] })],
  says: ({ moved, deleted, missing, restored, merged, privateMoves }, language) => {
    const count = (privateMoves?.length ?? 0) + (moved?.length ?? 0) + (deleted?.length ?? 0) + (missing?.length ?? 0) + (restored?.length ?? 0) + (merged?.length ?? 0);
    return language === "zh" ? `更新 ${count} 项文件登记` : `Update ${count} file register entries`;
  },
});

export const saveSnapshot = operation({
  id: "document.save-snapshot",
  feature: "document.move-tracking",
  does: "write",
  silent: true,
  agent: "may",
  name: { en: "Save device file snapshot", zh: "保存本机文件快照" },
  what: {
    en: "Stores this device's last-seen file sizes and timestamps so offline moves can be detected on next start.",
    zh: "仅在本机保存已登记文件的大小与修改时间，以便下次启动时识别离线移动。",
  },
  input: shape({
    entries: text(5_000_000),
  }),
  writes: [writes(fileSnapshot, { create: true, fields: ["entries"] })],
});

const folders = list(text(200), 100);
const folderHint = { en: "Enter folder paths relative to the vault.", zh: "请输入相对于仓库根目录的文件夹路径。" };
const folderList = checked(folders.json, (raw, path) => {
  const names = folders.check(raw, path).map(name => name.replaceAll("\\", "/").replace(/\/$/, ""));
  if (names.some(name => name.split("/").some(part => !part || part === "." || part === ".." || /[\0:]/.test(part)))) throw new Refusal("invalid", folderHint);
  return [...new Set(names)];
}, folderHint);
export const excludedFolders = setting({
  words: [{"zh":"排除 忽略 文件夹 扫描范围 模板 附件","en":"exclude ignore skip folder scan scope templates attachments"},{"zh":"模板里的待办出现在看板上","en":"template checkboxes show up on board"}],
  id: "document.excluded-folders", feature: "document.scan-scope", for: "person", level: "advanced", agent: "asks", at: "files/folders", order: 20,
  type: folderList,
  normal: ["Templates", "Attachments", "Tools", "Memory", "Guides", "Collaboration"],
  name: { zh: "不扫描的文件夹", en: "Excluded folders" },
  what: { zh: "指定 Orbit 跳过扫描的文件夹（例如模板与附件目录）。这些目录中的笔记不会提取任务、提及或审阅，也不会自动写入作者属性；你仍可自己编辑或在私密对话中请 Agent 修改。", en: "Folders skipped by Orbit during scanning (such as templates or attachments). Notes in these folders are excluded from tasks, mentions, reviews, and automatic author properties, but you can still edit them yourself or ask your agent in a private chat." },
  says: {
    none: { zh: "Orbit {不额外排除文件夹}。", en: "Orbit {excludes no additional folders}." },
    one: { zh: "Orbit 不会自动修改{<first>}里的笔记。", en: "Orbit skips automatic edits in {<first>}." },
    some: { zh: "Orbit 不会自动修改{<first> 等 <n> 个文件夹}里的笔记。", en: "Orbit skips automatic edits in {<first> and <more|other folder|other folders>}." },
  },
  replaces: [{ key: "personal/orbit-personal/setting/excludedFolders" }, { key: "team/orbit-board/setting/excludedFolders" }, { key: "team/orbit-identity/setting/excludedFolders" }],
});

export const watchedFolders = setting({
  id: "document.watched-folders", feature: "document.scan-scope", for: "team", level: "advanced", agent: "may", at: "files/folders", order: 10,
  type: folderList, normal: [],
  name: { zh: "扫描的文件夹", en: "Scanned folders" },
  what: { zh: "限定 Orbit 扫描任务、提及与审阅的文件夹范围；留空则扫描整个仓库。未列入文件夹中的笔记不会被纳入看板或提醒。", en: "Limits where Orbit scans for tasks, mentions, and reviews; leave empty to scan the entire vault. Notes outside these folders are not included in boards or reminders." },
  says: {
    none: { zh: "Orbit 读取{整个仓库}里的笔记。", en: "Orbit reads the notes in {the whole vault}." },
    one: { zh: "Orbit 只读取{<first>}里的笔记。", en: "Orbit reads only the notes in {<first>}." },
    some: { zh: "Orbit 只读取{<first> 等 <n> 个文件夹}里的笔记。", en: "Orbit reads only the notes in {<first> and <more|other folder|other folders>}." },
  },
  words: [
    { zh: "扫描 范围 监听 文件夹 复选框 没扫到", en: "watched folders scan scope checkboxes missing not found" },
    { zh: "笔记里的任务没出现在看板上", en: "note tasks do not appear on board" },
  ],
  replaces: ["team/orbit-board", "personal/orbit-personal"].map(old => ({
    key: old + "/setting/watchedFolders",
    read: (kept: unknown) => Array.isArray(kept) && !kept.includes("") ? kept.filter((one): one is string => typeof one === "string") : [],
  })),
});

export const unread = {
  hidden: { zh: "它在隐藏文件夹里。", en: "It lies in a hidden folder." },
  archive: { zh: "它在归档中。", en: "It lies in the archive." },
  excluded: { zh: "它在排除的文件夹里。", en: "It lies in an excluded folder." },
  outside: { zh: "它不在 Orbit 扫描的文件夹里。", en: "It lies outside the folders that Orbit scans." },
} as const;
export type Unread = keyof typeof unread;
/** Which notes Orbit looks through for tasks, mentions and reviews: one answer for every module. */
export interface NoteScope {
  /** Null: Orbit reads this note. */
  why(path: string): Unread | null;
  /** The setting or the archive changed; what was read before may count no longer. */
  watch(listener: () => void): () => void;
}
export interface VaultIgnores {
  ignored(path: string): boolean;
  watch(listener: () => void): Stop;
}
export const vaultIgnores = service<VaultIgnores>("vault.ignores", {
  en: "Obsidian's excluded files cannot be read on this device.",
  zh: "此设备无法读取 Obsidian 的已排除文件列表。",
}, ["document"]);

export interface Birth {
  readonly text: string;
  readonly creditMe?: boolean;
  valid(): boolean;
}
export type NoteBirth = (path: string, turn: Pick<Speaker, "by">) => Birth | undefined;
export const noteBirth = point<Record<never, never>, NoteBirth>({
  id: "document.birth", feature: "document.auto-attribution", name: { en: "Local note creation", zh: "本机新建笔记" }, eager: true,
});
export interface LocalNotes {
  watch(created: (path: string) => Promise<void>): Stop;
  current(path: string): (() => boolean) | undefined;
}
export const localNotes = service<LocalNotes>("host.local-notes", { en: "Local note creation is unavailable.", zh: "无法识别本机新建的笔记。" }, ["document"]);

export const noteScope = point<Record<never, never>, NoteScope>({
  id: "document.scope", feature: "document.scan-scope", name: { zh: "扫描哪些笔记", en: "Notes that Orbit reads" }, eager: true,
});
export const checkNote = operation({
  id: "document.check", feature: "document.scan-scope", does: "read", agent: "may",
  name: { zh: "检查这篇笔记是否会被扫描", en: "Check whether Orbit reads this note" },
  what: { zh: "说明 Orbit 是否在这篇笔记里寻找任务和提及；如果不会，说明原因和该改的设置。", en: "Says whether Orbit looks for tasks and mentions in this note and, if not, why and which setting decides it." },
  input: shape({ path: filePath }),
  output: shape({ reads: flag(), why: orNull(one(unread)), setting: orNull(text(80)) }),
  example: { input: { path: "Notes/Plan.md" } },
});

export const nameProblems = {
  empty: { zh: "请输入标题。", en: "Enter a title." },
  character: { zh: "标题里不能有 \\ / : * ? \" < > |，它们在部分设备上无法用于文件名。", en: "A title can’t contain \\ / : * ? \" < > |, which some devices refuse in file names." },
  ending: { zh: "标题不能以句点或空格结尾，Windows 不支持。", en: "A title can’t end in a period or a space, which Windows refuses." },
  reserved: { zh: "Windows 保留了这个名称，请换一个标题。", en: "Windows reserves this name. Choose another title." },
  long: { zh: "标题太长，请缩短。", en: "The title is too long. Shorten it." },
  taken: { zh: "这个文件夹里已有同名笔记。", en: "This folder already has a note with this title." },
  "no-folder": { zh: "没有这个文件夹。", en: "There is no such folder." },
  "left-alone": { zh: "Orbit 不在这个文件夹里创建笔记。可以在设置中更改排除的文件夹。", en: "Orbit creates no notes in this folder. You can change the excluded folders in the settings." },
} as const;
const title = text(300, { zh: "标题，也是文件名，不带 .md", en: "The title, which is also the name of the file, without .md" });
const where = text(1_000, { zh: "放在哪个文件夹；给出笔记时用它所在的文件夹，空白表示仓库根目录", en: "In which folder; a note stands for its folder, and empty means the top of the vault" });
export function noteName(title: string) {
  const stem = title.replace(/\.md$/i, "").normalize("NFC");
  return { stem, at: (folder: string) => (folder ? folder + "/" : "") + stem + ".md" };
}

export const checkName = operation({
  id: "document.check-name", feature: "document.create-attributed", does: "read", agent: "may", uses: [files],
  name: { zh: "检查新笔记的标题和位置", en: "Check title and place of a new note" },
  what: { zh: "说明笔记会建在哪里，或标题和文件夹有什么问题。适用于所有系统的规则都会检查。", en: "Says where the note would be made, or what is wrong with title or folder. The rules of every system count." },
  input: shape({ title, path: maybe(where) }),
  output: shape({ path: orNull(filePath), problem: orNull(one(nameProblems)) }),
  example: { input: { title: "Harbour plan", path: "Projects" } },
});
export const createNote = operation({
  id: "document.create", feature: "document.agent-create-update", does: "reach", stays: "here", agent: "may", uses: [files], inNotes: true,
  name: { zh: "新建笔记", en: "New note" },
  what: { zh: "在一个文件夹里新建笔记，从不覆盖已有文件。团队中可以同时写上合著者。", en: "Makes a note in a folder and never replaces a file. In a team it can name co-authors at once." },
  input: shape({
    title, path: maybe(where),
    text: maybe(text(1_000_000, { zh: "正文 Markdown；不写就是空笔记", en: "Its Markdown; left out, the note is empty" })),
    authors: maybe(list(text(80), 50, { zh: "团队笔记的合著者，不含本人", en: "Co-authors of a team note, excluding yourself" })),
    creditMe: maybe(flag({ zh: "仅限本人在新建窗口中为这一篇共享笔记署名，不改变团队设置", en: "Credit yourself on this shared note only, from the New note window. Does not change team settings." })),
    key: maybe(text(200, { zh: "这次新建的名称；重复请求时只建一次", en: "A name for this piece of work: asked twice, the note is made once" })),
  }),
  output: shape({
    path: filePath, version: text(80, { zh: "正文版本，供 docmodel.patch 使用", en: "Version of the text, for docmodel.patch" }),
    missed: list(text(80), 50, { zh: "没能写入属性的合著者", en: "Co-authors who couldn’t be written into the properties" }),
  }),
  refuses: nameProblems,
  says: ({ title, path }, language) => language === "zh" ? `新建笔记“${title}”${path ? `，放在“${path}”` : ""}` : `Make the note "${title}"${path ? ` in "${path}"` : ""}`,
  saysField: "title",
  example: { input: { title: "Harbour plan", path: "Projects", text: "First thoughts." } },
  replaces: ["team/orbit-identity/operation/document.create"],
});
export const newNoteDialog = dialog({
  id: "document.new", feature: "document.create-attributed", name: { zh: "新建笔记", en: "New note" }, icon: "file-plus-2", size: "small",
  main: createNote, input: shape({ path: maybe(where) }),
});
export const oldFileWriter = oldWriter(registeredFiles, "document.move-tracking");

export const documentModule = contract({
  id: "document",
  fixed: true,
  guards: "shared",
  name: { en: "Notes and files", zh: "笔记与文件" },
  what: {
    en: "Gives a file a lasting key when its sharing scope is known. A private path never goes into a shared key.",
    zh: "为共享范围已知的文件分配持久编号。私密路径不会写入共享编号。",
  },
  reads: [settings, deviceSettings],
  collections: [registeredFiles, fileSnapshot],
  settings: [excludedFolders, watchedFolders],
  operations: { checkNote, checkName, createNote, ensureFile, getFile, importFiles: oldFileWriter.team, importSoloFiles: oldFileWriter.solo, saveSnapshot, updateRegister },
  signals: [registerChanged],
  points: [fileRegister, noteScope, noteBirth],
  gives: [
    give(noteBirth, { id: "document.birth", feature: "document.auto-attribution", data: {} }),
    touching(createNote, ({ title, path }, { folderOf }) => [{ does: "create", path: noteName(title).at(folderOf(path ?? "")) }]),
    command(createNote, { icon: "file-plus-2", replaces: ["team/orbit-identity/command/create-attributed-note"] }),
    newNoteDialog,
    way("menu", createNote, { id: "document.new-here", at: "file", group: "change", icon: "file-plus-2", menuGroup: 2, menuOrder: 20 }),
    give(managedNotes, { id: "document.notes", feature: "document.agent-create-update", data: {} }),
    give(oldKinds, { id: "document.old", feature: "document.move-tracking", data: { feature: "document.move-tracking" }, order: -100 }),
    give(privacy, { id: "document.privacy", feature: "document.move-tracking", data: {} }),
    give(fileRegister, {
      id: "document.register",
      feature: "document.move-tracking",
      data: {},
    }),
    give(noteScope, {
      id: "document.scope",
      feature: "document.scan-scope",
      data: {},
    }),
  ],
  skill: {
    en: "Preview a title with document.check-name. Call document.create with a key for safe retries, then use its version with docmodel.patch. Report any missed co-authors. In a team, use property.update-people for authors and reviewers, property.hand-over for the owner. Use document.get-key to look up a file key or resolve a key or path to its live, archived, or deleted state. Use document.ensure-key (or include ensureFile in with) when attaching a comment, task, or anchor to a file that does not have a key yet. Use document.check to see whether Orbit reads a note for tasks, mentions, and search, and which setting decides it.",
    zh: "用 document.check-name 预览路径。调用 document.create 时传入 key 可安全重试；修改正文时将返回的版本传给 docmodel.patch。告知用户哪些合著者未能添加。团队中用 property.update-people 调整作者和审阅人，用 property.hand-over 转交所有权。查询文件编号、存活、归档或删除状态时使用 document.get-key；为尚无编号的文件挂载评论、任务或锚点时使用 document.ensure-key（或在 with 中组合 ensureFile）；检查某篇笔记是否会被 Orbit 扫描以及由哪项设置决定时使用 document.check。",
  },
});

export { files };
