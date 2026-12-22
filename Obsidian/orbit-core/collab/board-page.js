"use strict";

const DEFAULT_MEMBER_ROOT = "团队/成员与分工", MANAGED_NOTICE = "> [!info] 由 Orbit 自动维护，请在看板中编辑任务。";
const LOGIN_TAIL = / \(@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\)$/i;
const boardKind = page => (page === "个人看板.md" ? "personal-board" : "personal-tasks");
const folderKey = v => String(v).normalize("NFKC").toLowerCase();

function boardPage(path, memberRoot) {
  if (typeof path !== "string" || typeof memberRoot !== "string" || !memberRoot) return null;
  const root = memberRoot.replace(/\/+$/, "");
  if (path.length <= root.length + 1 || path.slice(0, root.length).toLowerCase() !== root.toLowerCase() || path[root.length] !== "/") return null;
  const rest = path.slice(root.length + 1).split("/");
  if (rest.length !== 2) return null;
  const login = LOGIN_TAIL.exec(rest[0])?.[1], page = rest[1];
  if (!login || !(page === "任务与待办.md" || page === "个人看板.md" || /^已完成任务 \d{4} Q[1-4]\.md$/.test(page))) return null;
  return { login: login.toLowerCase(), folder: rest[0], page };
}

function memberFolderOk(board, members) {
  const m = board && Array.isArray(members) && members.find(x => x?.id === board.login);
  return Boolean(m && typeof m.label === "string" && m.label) && folderKey(board.folder) === folderKey(`${m.label} (@${m.id})`);
}

function memberRootOf(settings) {
  const v = settings && typeof settings === "object" ? settings.memberRoot : undefined;
  return typeof v === "string" && v.length > 0 && v.length <= 512 && !/[\\:*?"<>|\u0000-\u001f]/.test(v)
    && v.split("/").every(p => p && p === p.trim() && p !== "." && p !== ".." && !p.startsWith(".")) ? v : DEFAULT_MEMBER_ROOT;
}

function boardNoteKind(text, page) {
  if (!text || text.includes("\0")) return "";
  const props = require("./properties");
  const span = props.span(text);
  if (!span || span.lines.some(line => line.length > 4096)) return "";
  const { refused, frontmatter } = props.parse(text);
  if (refused) return "";
  if (Object.hasOwn(frontmatter, "orbit_kind")) return typeof frontmatter.orbit_kind === "string" ? frontmatter.orbit_kind : "";
  return page && text.includes(MANAGED_NOTICE) ? boardKind(page) : "";
}

function boardPageExempt(path, action, actor, { memberRoot, members }, kindOf) {
  const board = boardPage(path, memberRoot);
  if (!actor || !board || !memberFolderOk(board, members)) return false;
  if (action === "create") return board.login === actor;
  return action === "edit" && kindOf(board.page) === boardKind(board.page);
}

module.exports = { boardPageExempt, boardPage, boardKind, boardNoteKind, memberFolderOk, memberRootOf, DEFAULT_MEMBER_ROOT, MANAGED_NOTICE };
