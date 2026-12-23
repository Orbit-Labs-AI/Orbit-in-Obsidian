"use strict";

const { CommitGraph, sees } = require("../orbit-core/node/commit-graph");
const { inStore, placeOf } = require("./store-layout");

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PASTE_MS = 36e5, CLOCK_MS = 6e4, STAMP_MS = 6e5, SOON_MS = 5184e5, STEPS = 64;
const EMPTY_FILES = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813"]);
const nfc = path => (typeof path === "string" ? path.normalize("NFC") : "");
const push = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
const knows = (later, earlier) => (earlier.sha ? Boolean(later.node) && sees(later.node, earlier.node) : !later.sha && later.turn >= earlier.turn);
const inOrder = (a, b) => (a.sha && b.sha ? a.node.depth - b.node.depth || (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : 0) : a.sha ? -1 : b.sha ? 1 : a.turn - b.turn);
const stepOf = exit => (exit.pasted ? exit.to.came : exit.by);
const byStep = (a, b) => inOrder(stepOf(a), stepOf(b));
const byArrival = (a, b) => inOrder(a.came, b.came) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const newest = stays => [...stays].sort(byArrival).at(-1) || null;
const cameFrom = (stay, page) => { const last = newest(stay.prev); return last?.came.sha ? stay.prev.includes(page) : Boolean(last) && (last === page || cameFrom(last, page)); };
const isBy = (login, step) => Boolean(login) && step.login === login;
const isHere = stay => !stay.left.length;
const exitsOf = inGit => stay => (inGit ? stay.left.filter(exit => exit.by.sha) : stay.left);
const isElsewhere = stay => stay.left.some(exit => exit.to && nfc(exit.to.path) !== nfc(stay.path));
const hasText = blob => Boolean(blob) && !EMPTY_FILES.has(blob);
const isRemoval = (exit, stay, { path, by }) => {
  if (nfc(stay.path) !== nfc(path)) return false;
  const own = stay.left.filter(other => other.by.login === by), deleted = own.filter(({ to, pasted }) => !to || pasted);
  return (deleted.length ? deleted : own).includes(exit);
};
const isRecord = path => /\.jsonl?$/i.test(path) && inStore(path), isOfPages = ({ path, oldPath }) => !(isRecord(path) && isRecord(oldPath || path));
const eventIn = ({ status, path }) => (status === "A" && placeOf(path)?.key === "events" && /([0-9a-f-]{36})\.json$/i.exec(path)?.[1]) || "";
const once = (list, key) => [...new Map(list.map(item => [key(item), item])).values()];
const need = ok => { if (!ok) throw new Error("The saved index of moves is damaged."); };
const whole = (value, end = Infinity) => Number.isSafeInteger(value) && value >= 0 && value < end;
const namesIn = commits => new Set(commits.flatMap(({ changes }) => changes.filter(isOfPages).flatMap(({ path, oldPath }) => [path, oldPath].filter(Boolean).map(nfc))));

class PageStays {
  constructor(isOwn = () => false) { Object.assign(this, { isOwn, graph: new CommitGraph(), head: null, paths: new Map(), all: [], cuts: new Map(), brought: new Map(), turns: 0, left: 0, changes: 0 }); }

  at(path) { return this.paths.get(nfc(path)) || []; }
  staysHere(stay) { return !stay.came.sha && this.isOwn(stay.path); }
  keep(path, by, seen) {
    const stay = { path, came: by, seen, prev: [], left: [] };
    if (this.at(path).length) this.changes++;
    push(this.paths, nfc(path), stay);
    this.all.push(stay);
    return stay;
  }
  leave(path, by, blob = "", brings = new Set()) {
    let stays = this.at(path).filter(stay => stay.came !== by && knows(by, stay.came) && !stay.left.some(exit => knows(by, exit.by)));
    if (!stays.length) stays = [this.keep(path, by, false)];
    this.left++;
    const ways = stays.map(stay => { const exit = { by, to: null, blob, pasted: false }; stay.left.push(exit); return { stay, exit }; });
    for (const noted of by.sha ? this.at(path).filter(stay => !stay.came.sha && isHere(stay)) : []) {
      const way = ways.find(({ stay }) => this.isBackFrom(stay, noted, by, brings));
      if (way) noted.left.push(way.exit);
    }
    return ways;
  }
  isBackFrom(page, noted, commit, brings) {
    const isRead = ({ path, came }) => brings.has(nfc(path)) && commit.at <= noted.came.at && (!came.login || !commit.login || came.login === commit.login);
    return noted.prev.some(before => before === page || (!before.came.sha && !isRead(before) && this.isBackFrom(page, before, commit, brings)));
  }
  enter(path, by, from = [], pasted = false) {
    const noted = by.sha ? this.at(path).filter(stay => !stay.came.sha && this.records(by, stay)) : [], isSame = stay => this.originsOf(stay).some(page => from.some(before => before.stay === page));
    const stay = noted.find(isSame) || noted[0] || this.keep(path, by, true);
    Object.assign(stay, { came: by, seen: true });
    if (from.length) this.changes++;
    for (const { stay: before, exit } of from) {
      if (!exit.to) Object.assign(exit, { to: stay, pasted });
      else before.left.push({ ...exit, to: stay, pasted });
      before.left = before.left.filter(other => other.by.sha || other.by === exit.by || other.to !== stay);
      if (!stay.prev.includes(before)) stay.prev.push(before);
    }
    return stay;
  }
  originsOf(noted) { return noted.prev.flatMap(before => (before.came.sha ? [before] : this.originsOf(before))); }
  records(commit, noted) {
    const pages = this.originsOf(noted), isOver = stay => stay.left.some(({ by, to }) => by.sha || (to && (to.came.sha || isOver(to))));
    return !isOver(noted) && (!pages.length || pages.some(page => page.left.some(exit => exit.by.sha && knows(commit, exit.by))));
  }
  putBack(blob, by, path) {
    const isBack = (stay, cut) => stay.left.some(exit => exit.by === cut && exit.to && knows(by, exit.to.came));
    return this.at(path).filter(stay => stay.came.sha).flatMap(stay => once(stay.left.filter(exit => exit.blob === blob && knows(by, exit.by) && !isBack(stay, exit.by)), exit => exit.by).map(exit => ({ stay, exit })));
  }
  cutOf(blob, by, here = []) {
    if (here.length) return here.length === 1 ? here[0] : [];
    const open = (this.cuts.get(blob) || []).filter(([{ exit }]) => exit.by.login && exit.by.login === by.login && by.at - exit.by.at <= PASTE_MS
      && by.at >= exit.by.at - CLOCK_MS && knows(by, exit.by) && !(exit.to && knows(by, exit.to.came)));
    return open.length === 1 ? open[0] : [];
  }

  record(commits, { head = commits.at(-1)?.sha, graph = [] } = {}) {
    for (const [sha, parents] of graph) this.graph.add(sha, parents);
    const nodeOf = sha => this.graph.of(sha) || this.graph.add(sha, this.head ? [this.head.sha] : []);
    for (const { sha, login, email, at, changes } of commits) {
      const node = nodeOf(sha), by = { sha, login: login || null, email, at, node };
      this.head = node;
      for (const id of changes.map(eventIn)) if (id && !this.brought.has(id)) this.brought.set(id, by);
      const renamed = [], removed = new Map(), added = new Map(), ofPages = changes.filter(isOfPages), brings = new Set(ofPages.filter(({ status }) => status !== "D").map(({ path }) => nfc(path)));
      for (const change of ofPages) {
        if (change.status === "R") renamed.push([change.path, this.leave(change.oldPath, by, "", brings)]);
        else if (change.status === "D") push(removed, change.oldBlob, this.leave(change.oldPath, by, change.oldBlob, brings));
        else if (change.status === "A") push(added, change.newBlob, change.path);
      }
      for (const [path, from] of renamed) this.enter(path, by, from);
      for (const [blob, paths] of added) {
        const isKnown = hasText(blob), cut = isKnown && paths.length === 1 ? this.cutOf(blob, by, removed.get(blob)) : [];
        for (const path of paths) {
          const back = isKnown && !removed.has(blob) ? this.putBack(blob, by, path) : [];
          this.enter(path, by, back.length ? back : cut, true);
        }
      }
      for (const [blob, cuts] of removed) if (cuts.length === 1 && hasText(blob)) push(this.cuts, blob, cuts[0]);
    }
    if (head) this.head = nodeOf(head);
  }

  note({ from, to, login, at }) {
    if (!from && !this.isLeft(to)) return null;
    const by = { sha: null, login, email: "", at, node: this.head, turn: ++this.turns };
    return this.enter(to, by, from ? this.leave(from, by) : []);
  }
  isOnlyNoted(arrival) {
    const isInGit = exit => Boolean(exit.by.sha || exit.to?.came.sha);
    return !arrival.came.sha && isHere(arrival) && this.at(arrival.path).every(stay => stay === arrival || stay.left.some(isInGit));
  }
  forget(arrival) {
    if (!this.isOnlyNoted(arrival)) return false;
    this.paths.set(nfc(arrival.path), this.at(arrival.path).filter(stay => stay !== arrival));
    this.all = this.all.filter(stay => stay !== arrival);
    this.changes++;
    return true;
  }
  isLeft(path) {
    const stays = this.at(path);
    return stays.length > 0 && !stays.some(isHere);
  }
  isCommitted(path) { return this.at(path).some(stay => isHere(stay) && Boolean(stay.came.sha)); }
  hasRead(sha) { return Boolean(this.graph.of(sha)); }
  isLater({ sha = "", at }, { since = 0, event = "", gone = "" } = {}) {
    const seen = this.brought.get(event)?.node || this.graph.of(gone), node = this.graph.of(sha);
    if (!seen || !node) return at >= since - since % 1000;
    return node === seen ? Boolean(event) : !sees(seen, node);
  }

  last(path) {
    const stays = this.at(path);
    return stays.filter(stay => !stays.some(next => next !== stay && stay.left.some(exit => knows(next.came, exit.by))));
  }
  endsOf(page, seen) {
    const ends = [], go = stay => {
      if (seen.has(stay)) return;
      seen.add(stay);
      if (isHere(stay)) ends.push({ stay, exit: null });
      for (const exit of stay.left) if (exit.to) go(exit.to); else ends.push({ stay, exit });
    };
    go(page);
    return ends;
  }
  pageIn(path, commit) {
    const read = { sha: commit, node: this.graph.of(commit) }, isPast = by => knows(read, by);
    return (read.node && [...this.at(path)].sort(byArrival).find(stay => (!stay.seen || isPast(stay.came)) && !stay.left.some(exit => isPast(exit.by)))) || null;
  }
  aheadOf(path, by) {
    const stays = this.at(path), shown = newest(stays.filter(stay => isHere(stay) && stay.seen && !stay.came.sha)), endOf = stay => this.endsOf(stay, new Set())[0].stay;
    const isInGit = stay => (stay.came.sha || !(stay.seen || endOf(stay).came.sha)) && !stay.left.some(exit => exit.by.sha) && knows(shown.came, stay.came);
    const page = shown && this.head ? stays.find(stay => isInGit(stay) && !cameFrom(shown, stay)) : null, end = page && endOf(page);
    return page && { head: this.head.sha, to: nfc(end.path) === nfc(path) || this.staysHere(end) ? "" : end.path, by };
  }
  isFirstAfter(read, { by, to }) {
    const [before] = by.node.parents, isStep = ({ by: step }) => step.node === before && step.at === by.at && step.login === by.login;
    return before === read || Boolean(to && this.at(to.path).some(stay => stay.left.some(exit => isStep(exit) && this.isFirstAfter(read, exit))));
  }
  exitsAhead(path, { head, to, by }, since) {
    const read = this.graph.of(head), isThere = exit => nfc(exit.to?.path) === nfc(to), isOwn = exit => isBy(by, exit.by), isSoon = exit => Math.abs(exit.by.at - since) <= SOON_MS;
    const isKnown = exit => (this.isFirstAfter(read, exit) ? isThere(exit) || isOwn(exit) : isThere(exit) && isOwn(exit) && isSoon(exit));
    return (this.pageIn(path, head)?.left || []).filter(exit => exit.by.sha && isKnown(exit));
  }
  pageSince(path, { since = 0, gone = null, ahead = null, writer = "", slack = 0, event = "", commit = "", inGit = false } = {}) {
    const read = this.pageIn(path, commit);
    if (read) return read;
    const stays = [...this.at(path)].filter(stay => !inGit || stay.came.sha).sort(byArrival), exits = exitsOf(inGit), last = gone ? stays.flatMap(exits).find(exit => exit.by.sha === gone) : null, timed = gone === null || (gone !== "" && !last), came = this.brought.get(event);
    const known = [last, ...(ahead ? this.exitsAhead(path, ahead, since) : [])].filter(Boolean);
    const endOf = exit => (exit.to && nfc(exit.to.path) === nfc(path) ? exit.by : stepOf(exit)), isPast = step => step.at < since - since % 1000 - (timed && !isBy(writer, step) ? slack : 0);
    const isLater = exit => (exit.by.sha ? Boolean(came) || !(timed || exit.pasted) || !isPast(endOf(exit)) : exit.by.at > since);
    const isSeen = exit => (came ? exit.by !== came && Boolean(exit.by.sha) && knows(came, exit.by) : known.some(({ by }) => knows(by, exit.by)));
    const distance = stay => (!came || knows(came, stay.came) ? 0 : knows(stay.came, came) ? 1 : 2);
    return stays.filter(stay => !exits(stay).some(isSeen) && (!exits(stay).length || exits(stay).some(isLater))).sort((a, b) => distance(a) - distance(b) || byArrival(a, b))[0] || null;
  }
  turnsAt(path, record) {
    const stays = [...this.at(path)].sort(byArrival), turns = [];
    for (let stay = this.pageSince(path, record); stay && !turns.includes(stay);) {
      turns.push(stay);
      stay = isHere(stay) || isElsewhere(stay) ? null : stay.left.find(exit => exit.to)?.to || stays[stays.indexOf(stay) + 1];
    }
    return turns;
  }
  pageFor(path, record) {
    const page = this.turnsAt(path, record).at(-1);
    return page && (isHere(page) || isElsewhere(page)) ? page : null;
  }
  pagesFor(path, { until = null, ...record } = {}) {
    if (until === null) return [this.pageFor(path, record)].filter(Boolean);
    const stays = [...this.at(path)].sort(byArrival), first = this.pageFor(path, { ...record, slack: STAMP_MS }), last = this.pageFor(path, { since: until + STAMP_MS });
    const isMovedIn = stay => stay.prev.some(before => nfc(before.path) !== nfc(path)), isCertain = first === last && !stays.slice(stays.indexOf(last) + 1).some(isMovedIn);
    return first && !isCertain ? stays.slice(stays.indexOf(first)) : [first].filter(Boolean);
  }
  whereabouts(path, exists, pages = this.last(path)) {
    const ways = pages.map(() => new Set()), ends = pages.map((page, index) => this.endsOf(page, ways[index])), places = new Map();
    const live = list => list.filter(({ stay, exit }) => !exit && exists(stay.path));
    for (const { stay } of ends.flatMap(live).sort((a, b) => byArrival(a.stay, b.stay))) places.set(nfc(stay.path), stay.path);
    const one = pages.length === 1 || (places.size === 1 && ends.every(list => live(list).length));
    const told = pages.length === 1 || ends.every(list => list.every(({ exit }) => exit)) ? ends.flat() : [];
    const state = one && places.size === 1 ? "moved" : places.size ? "split" : this.at(path).length ? "gone" : "unseen";
    return {
      state, at: (one && [...places.values()].at(-1)) || null, places: [...places.values()],
      touches: names => names.has(nfc(path)) || ways.some(way => [...way].some(stay => names.has(nfc(stay.path)))),
      ends: told.map(({ stay, exit }) => ({ path: stay.path, exit, came: stay.came })),
    };
  }

  placesSince(path, { here = false, ...record } = {}) {
    const page = this.pageSince(path, record), exits = exitsOf(record.inGit), places = new Map(), seen = new Set();
    const mayBe = here ? isHere : stay => !stay.left.some(exit => exit.by.sha) || !stay.left.some(exit => exit.to);
    const go = stay => {
      if (seen.has(stay)) return;
      seen.add(stay);
      for (const exit of [...exits(stay)].sort(byStep)) if (exit.to) go(exit.to);
      if (mayBe(stay) && !this.staysHere(stay)) places.set(nfc(stay.path), stay.path);
    };
    if (page) go(page);
    return places.size || (here && page) ? [...places.values()] : [path];
  }
  placeAt(path, record, later) {
    const came = this.brought.get(later.event), hadCome = stay => (came ? knows(came, stay.came) : stay.came.at <= later.since), way = new Set();
    for (const stay of this.turnsAt(path, record)) this.endsOf(stay, way);
    const names = new Set((later.names || []).map(nfc)), stood = [...way].filter(stay => hadCome(stay) && this.pageSince(stay.path, later) === stay).sort(byArrival);
    return (stood.findLast(stay => names.has(nfc(stay.path))) || stood.at(-1))?.path || null;
  }
  livesOn(path, { removed, ...record }) {
    const page = this.pageSince(path, record), stays = new Set(), leads = (exit, stay) => exit.to && !isRemoval(exit, stay, removed);
    const go = stay => {
      if (stays.has(stay)) return;
      stays.add(stay);
      for (const before of stay.prev) if (before.left.some(exit => exit.to === stay && leads(exit, before))) go(before);
      for (const exit of stay.left) if (leads(exit, stay)) go(exit.to);
    };
    if (page) go(page);
    const isTaken = stay => nfc(stay.path) === nfc(removed.path), taken = page && isTaken(page) ? page : [...stays].filter(isTaken).sort(byArrival)[0];
    return [...stays].some(stay => isHere(stay) && stay !== taken && !this.staysHere(stay));
  }
  wasLastPage(from, record, { path, was, commit = "" }) {
    const page = this.pageSince(from, record), then = { sha: commit, node: this.graph.of(commit) }, isGone = stay => (then.node ? stay.left.some(exit => knows(then, exit.by)) : !isHere(stay));
    if (!page || !isGone(page) || this.at(from).some(next => next !== page && next.seen && isGone(next) && page.left.some(exit => knows(next.came, exit.by)))) return false;
    return nfc(from) === nfc(was) || this.endsOf(page, new Set()).some(({ stay, exit }) => !exit && nfc(stay.path) === nfc(path));
  }
  departures(path) { return [...new Set(this.at(path).flatMap(stay => stay.left))].sort(byStep); }
  latest(path) { return [...this.at(path)].sort((a, b) => isHere(a) - isHere(b) || byArrival(a, b)).at(-1) || null; }
  way(path) { return this.wayTo(this.latest(path)).map(({ before, stay, by, pasted }) => ({ from: before.path, to: stay.path, by, pasted })); }
  wayTo(stay) {
    const steps = [], latest = (a, b) => Boolean(a.by.sha) - Boolean(b.by.sha) || byStep(a, b) || byArrival(a.before, b.before);
    for (let count = 0; stay && count < STEPS; count++) {
      const [exit] = stay.prev.flatMap(before => before.left.filter(other => other.to === stay).map(other => ({ ...other, before }))).sort(latest).slice(-1);
      if (!exit) break;
      steps.unshift({ before: exit.before, stay, by: stepOf(exit), pasted: exit.pasted });
      stay = exit.before;
    }
    return steps;
  }
  names(path, record = null) {
    const page = record ? this.pageSince(path, record) : this.latest(path);
    return page ? [page, ...this.wayTo(page).reverse().map(({ before }) => before)].map(stay => ({ path: stay.path, took: this.takeover(stay), next: this.successor(stay)?.came || null })) : [];
  }
  successor(page) {
    const own = this.takeover(page);
    return this.at(page.path).filter(stay => stay !== page && knows(stay.came, page.came)).sort(byArrival).find(stay => this.takeover(stay) !== own);
  }
  takeover(page) {
    const isPast = step => knows(page.came, step), isSame = path => nfc(path) === nfc(page.path), own = this.wayTo(page).find(({ before }) => isSame(before.path))?.before;
    if (own) return this.takeover(own);
    const gone = this.departures(page.path).filter(exit => exit.to && !isSame(exit.to.path) && isPast(stepOf(exit))).at(-1);
    if (!gone) return null;
    const [first] = this.at(page.path).filter(stay => isPast(stay.came) && knows(stay.came, stepOf(gone))).sort(byArrival);
    return first === page ? page.came : this.takeover(first);
  }
  moves() {
    const moves = this.all.flatMap(stay => stay.left.filter(exit => exit.to && exit.to.path !== stay.path).map(exit => ({ from: stay.path, to: exit.to.path, by: stepOf(exit), pasted: exit.pasted })));
    return once(moves, ({ from, to, by }) => `${by.sha || by.turn}\0${from}\0${to}`)
      .sort((a, b) => inOrder(a.by, b.by) || (a.from < b.from ? -1 : 1));
  }

  snapshot() {
    const nodes = new Map([...this.graph.nodes.values()].map((node, index) => [node, index])), stays = this.all.filter(stay => stay.came.sha), index = new Map(stays.map((stay, at) => [stay, at]));
    const commits = [], known = new Map(), commit = by => {
      if (!known.has(by)) known.set(by, commits.push([nodes.get(by.node), by.login || "", by.email || "", by.at]) - 1);
      return known.get(by);
    };
    const rows = stays.map(({ path, came, seen, left }) => [path, commit(came), seen ? 1 : 0, left.filter(exit => exit.by.sha).map(({ by, to, pasted, blob }) => [commit(by), to ? index.get(to) : -1, pasted ? 1 : 0, blob])]);
    const events = [...this.brought].map(([id, by]) => [id, commit(by)]);
    return { head: this.head?.sha || "", graph: this.graph.rows(), commits, stays: rows, events };
  }
  static from({ head, graph, commits, stays, events }, isOwn) {
    need([graph, commits, stays, events].every(Array.isArray) && graph.every((row, at) => Array.isArray(row) && SHA.test(row[0]) && row.slice(1).every(parent => whole(parent, at))));
    const pages = new PageStays(isOwn), cuts = new Map();
    pages.graph = CommitGraph.from(graph);
    const nodes = [...pages.graph.nodes.values()], by = commits.map(row => {
      need(Array.isArray(row) && row.length === 4 && whole(row[0], nodes.length) && typeof row[1] === "string" && typeof row[2] === "string" && Number.isFinite(row[3]));
      return { sha: nodes[row[0]].sha, login: row[1] || null, email: row[2], at: row[3], node: nodes[row[0]] };
    });
    pages.head = pages.graph.of(head);
    need(pages.head && nodes.length === graph.length);
    const made = stays.map(row => { need(Array.isArray(row) && row.length === 4 && typeof row[0] === "string" && whole(row[1], by.length) && Array.isArray(row[3])); return pages.keep(row[0], by[row[1]], row[2] === 1); });
    stays.forEach(([path, , , left], at) => left.forEach(row => {
      need(Array.isArray(row) && row.length === 4 && whole(row[0], by.length) && (row[1] === -1 || whole(row[1], made.length)) && typeof row[3] === "string");
      const stay = made[at], exit = { by: by[row[0]], to: made[row[1]] || null, blob: row[3], pasted: row[2] === 1 };
      stay.left.push(exit);
      if (exit.to && !exit.to.prev.includes(stay)) exit.to.prev.push(stay);
      if (hasText(exit.blob)) push(cuts, `${row[0]}\0${exit.blob}`, { stay, exit });
      pages.left++;
    }));
    for (const row of events) {
      need(Array.isArray(row) && row.length === 2 && typeof row[0] === "string" && whole(row[1], by.length));
      pages.brought.set(row[0], by[row[1]]);
    }
    for (const from of cuts.values()) if (new Set(from.map(({ stay }) => nfc(stay.path))).size === 1) push(pages.cuts, from[0].exit.blob, from);
    return pages;
  }
}

module.exports = { PageStays, SHA, inOrder, namesIn, nfc, once, stepOf };
