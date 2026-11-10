"use strict";

// Who wrote a file of the team configuration (the author guard of config-sync.js), from Git alone: no Obsidian imports,
// so a Node script can check the rule against scratch repositories.
//
// Only commits that are not merges count. A merge commit carries its author's name over text that came from both of its
// parents: when a maintainer's device merges its own change with a member's change to the same file, the member's part
// must not become trusted because the maintainer's device made the merge.
//
// A file is trusted when every commit that changed it is a maintainer's, or lies in the history of a maintainer's commit
// that changed the file too: that maintainer wrote the file knowing the other change. A member's change that no
// maintainer's commit builds on (it sits on the other side of a merge, or is the newest commit) makes the file untrusted,
// whichever of the two commits has the later date.
const { loginOf } = require("./login");

const FORMAT = "--format=%H%x00%ae%x00%an", WINDOW = 200, COVER = 8;
const parse = (text, members) => text.split("\n").filter(Boolean).map(line => { const [sha, email, name] = line.split("\0"); return { sha, login: loginOf(email, name, members, { strict: true }) }; });

// The commits that changed `path`, newest first, without merges: [{ sha, login }]. A Git failure throws: "no history"
// (untracked) and "could not tell" must not look alike.
async function history(git, path, members = []) {
  return parse(await git.text(["log", "--no-merges", FORMAT, "-n", String(WINDOW), "--", path], { ok: [0] }), members);
}

// { trusted, login, sha, untracked? } for `path`: whether its committed content is the maintainers', the login whose
// change makes it untrusted ("" when trusted), and the newest maintainer commit that changed it (null without one).
// `list` is history(path), so a caller can cache it.
async function authorship(git, path, maintainers, members = [], list = null) {
  const commits = list || await history(git, path, members);
  if (!commits.length) return { trusted: true, login: "", sha: null, untracked: true };
  const own = commits.filter(item => maintainers.includes(item.login)), other = commits.find(item => !maintainers.includes(item.login));
  if (!own.length) return { trusted: false, login: other.login, sha: null };
  if (!other) return { trusted: true, login: own[0].login, sha: own[0].sha };
  // Commits that changed the file and that no maintainer commit of the file has in its history.
  const loose = parse(await git.text(["log", "--no-merges", FORMAT, "-n", "20", "HEAD", "--not", ...own.slice(0, COVER).map(item => item.sha), "--", path], { ok: [0] }), members)
    .filter(item => !maintainers.includes(item.login));
  return { trusted: !loose.length, login: loose.length ? loose[0].login : own[0].login, sha: own[0].sha };
}

module.exports = { history, authorship };
