"use strict";

const { blobOid, pathKey } = require("./git");
const { FoldersOnTheWay } = require("./folders-on-the-way");
const { isGone } = require("./replace-file");

const STAGE_OR_VALID = 0xb000, EXTENDED = 0x4000, SKIP_WORKTREE = 0x4000;
const SECOND = 1000000000n;
const ns = (second, fraction) => BigInt(second) * SECOND + BigInt(fraction);

function readEntries(data, oidBytes) {
  const word = offset => data.readUInt32BE(offset);
  if (data.toString("ascii", 0, 4) !== "DIRC" || ![2, 3].includes(word(4))) return null;
  const entries = [], count = word(8), end = data.length - oidBytes;
  let pos = 12;
  for (let i = 0; i < count; i++) {
    const flagsAt = pos + 40 + oidBytes, flags = data.readUInt16BE(flagsAt);
    const extended = flags & EXTENDED ? data.readUInt16BE(flagsAt + 2) : 0;
    const start = flagsAt + (flags & EXTENDED ? 4 : 2), zero = data.indexOf(0, start);
    if (zero <= start || zero >= end) return null;
    const mode = word(pos + 24);
    if ((mode & 0o170000) === 0o100000 && !(flags & STAGE_OR_VALID) && !(extended & SKIP_WORKTREE)) {
      entries.push({ path: data.toString("utf8", start, zero), mode: mode.toString(8), sha: data.toString("hex", pos + 40, flagsAt),
        ctime: ns(word(pos), word(pos + 4)), mtime: ns(word(pos + 8), word(pos + 12)) });
    }
    pos += Math.ceil((zero + 1 - pos) / 8) * 8;
  }
  while (pos + 8 <= end) {
    if (data.toString("ascii", pos, pos + 4) === "link") return null;
    pos += 8 + word(pos + 4);
  }
  return pos === end ? entries : null;
}

async function gitEntries(git) {
  const output = await git.text(["ls-files", "-z", "--stage", "--debug"]), entries = [];
  const row = /([0-7]+) ([a-f0-9]+) ([0-3])\t([^\0]+)\0  ctime: (\d+):(\d+)\n  mtime: (\d+):(\d+)\n.*\n.*\n.*flags: ([a-f0-9]+)\n/y;
  while (row.lastIndex < output.length) {
    const match = row.exec(output);
    if (!match) throw new Error("Cannot read the Git index metadata");
    const [, mode, sha, stage, path, c, cn, m, mn, flags] = match;
    if (stage === "0" && mode.startsWith("100") && !(parseInt(flags, 16) & (STAGE_OR_VALID | SKIP_WORKTREE << 16))) {
      entries.push({ path, mode, sha, ctime: ns(c, cn), mtime: ns(m, mn) });
    }
  }
  return entries;
}

class IndexChecks {
  async records(engine, file) {
    const { fs, git, lastTips } = engine;
    const st = await fs.stat(file, { bigint: true }).catch(err => { if (!isGone(err)) throw err; });
    if (!st) { this.byName = new Map(); this.key = ""; return []; }
    const key = `${st.ino}:${st.mtimeNs}:${st.ctimeNs}:${st.size}`;
    if (this.key !== key) {
      const entries = readEntries(await fs.readFile(file), lastTips.head.length === 64 ? 32 : 20) || await gitEntries(git);
      this.backdated = entries.filter(e => e.mtime < e.ctime);
      this.byName = new Map(entries.map(e => [pathKey(e.path), e]));
      this.key = key;
    }
    return this.backdated;
  }

  async check(engine, index, entries, named) {
    const listed = new Map(entries.map(e => [e.path, e])), folders = new FoldersOnTheWay(engine);
    const backdated = await this.records(engine, index.source), compare = [], inspect = [];
    const touched = new Set([...named].map(p => this.byName.get(pathKey(p))).filter(Boolean));
    const modified = item => {
      const p = item.path, shown = listed.get(p);
      if (engine.deliveries.get(p)?.state !== "local") engine.setDelivery(p, "local", engine.commitSeq);
      index.refresh.set(p, item);
      if (shown) shown.y = "M";
      else entries.push({ path: p, x: " ", y: "M" });
    };
    for (const item of new Set([...backdated, ...touched])) {
      const p = item.path, shown = listed.get(p);
      if ((shown && shown.y !== " ") || engine.privatePath(p)) continue;
      let st;
      try {
        if (await folders.obstacle(p)) continue;
        st = await engine.fs.lstat(engine.workFile(p), { bigint: true });
      } catch (err) {
        if (!isGone(err)) modified(item);
        continue;
      }
      if (!st.isFile()) continue;
      if (!touched.has(item) && st.ctimeNs === item.ctime && st.mtimeNs === item.mtime && item.ctime % SECOND) continue;
      if (st.size > engine.settings.maxBytes) { modified(item); continue; }
      const data = await engine.readBounded(p), same = data && blobOid(data, item.sha.length) === item.sha;
      if (!same) compare.push(p);
      inspect.push({ item, st, same });
    }
    const hashes = await engine.hashFiles(compare, index);
    for (const { item, st, same } of inspect) {
      const p = item.path;
      if (!same && hashes.get(p) !== item.sha) { modified(item); continue; }
      item.ctime = st.ctimeNs;
      item.mtime = st.mtimeNs;
      const e = engine.deliveries.get(p);
      if (!listed.has(p) && e?.state === "local" && e.seq <= engine.commitSeq) engine.setDelivery(p, "committed", e.seq);
    }
  }
}

module.exports = { IndexChecks };
