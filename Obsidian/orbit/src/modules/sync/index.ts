import { accessReads, approveIncoming, type AccessReads } from "../../contracts/access.ts";
import { deletionDecided, policyChanged, transferGuard, type Guard, type IncomingHoldInfo } from "../../contracts/guard.ts";
import { controls } from "./controls.ts";
import {
  gitCarries, heldPage, heldReasons, openSync, syncChanged, syncCompareHeld, syncModule, syncNow, syncPage, syncStatus, transport, type CarrierState, type HeldWhy, type Transport,
} from "../../contracts/sync.ts";
import { implement, Refusal, type By, type Lines, type Moment } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { comparisons } from "./conflict/index.ts";
import { questions } from "./conflict/waiting.ts";
import { follow } from "./follow.ts";
import { page } from "./page.ts";
import { editingPresence } from "./presence.ts";
import { pendingCount, rulesWaiting } from "./rules-waiting.ts";
import { meant, said, together, turns, type Mark } from "./said.ts";
import { statusItem } from "./status-item.ts";

const absent: CarrierState = { phase: "not-set-up", waiting: 0, since: null, says: null, cause: "off" };
const unknownAuthor = { zh: "未知作者", en: "Unknown author" } as const;
const place = (why: HeldWhy) => together(why) ? 3 : ["you", "orbit", "rule"].indexOf(turns[why]);
const toneOf = (mark: Mark | null): "good" | "warn" | "busy" | "off" =>
  mark === "synced" ? "good" : mark === null ? "busy" : mark === "canceled" ? "off" : "warn";

export default implement(syncModule, async context => {
  let guard: Guard | null = null, telling = false;
  const carrier = () => {
    const found = context.use(transport);
    if (guard && actions.byGit()) found.use(true, guard, context.receiveLog);
    else found.use(false, null);
    return found;
  };
  const tell = () => {
    if (telling) return;
    telling = true;
    void Promise.resolve().then(() => { telling = false; if (!context.signal.aborted) context.emit(syncChanged, null); });
  };
  const actions = await controls(context, tell, carrier);
  const presence = editingPresence(context, () => guard);
  const rules = rulesWaiting(context);
  const look = (now: Transport) => {
    const { phase, waiting, says, apart } = now.state;
    return { phase, waiting, says, ...apart && { apart }, held: [...now.held()].filter(([, why]) => !meant(why)).length };
  };
  let rights: AccessReads | undefined;
  const incomingTargets = (now: Transport, path: string, info: IncomingHoldInfo | null | undefined): readonly string[] => {
    if (!info) return [path];
    const group = info.group.length ? info.group : [path];
    return [...new Set(group.map(member => now.incomingDetails?.(member)?.because ?? member))];
  };
  const mayDecideIncoming = (now: Transport, path: string, by: By, info = now.incomingDetails?.(path)) => {
    if (by.agent || !rights) return { yes: false as const };
    for (const target of incomingTargets(now, path, info)) {
      const grant = rights.sets(target, false, by);
      if (!grant.yes) return grant;
    }
    return { yes: true as const };
  };
  const review = comparisons(context, tell, () => guard ?? undefined);
  context.items(transferGuard, items => {
    guard = items.find(({ module }) => module === "guard")?.code ?? null;
    if (context.has(transport)) carrier();
  });
  const drawGitState: Lines = (stay, show) => {
    const stop = new AbortController();
    follow(stay, syncStatus, () => ({}), status => {
      if (!status.by.includes("git")) return show([]);
      const info = said(status);
      show([{
        kind: "state", id: "sync.git-state", tone: toneOf(info.mark),
        name: { zh: `Git 同步：${info.short[0]}`, en: `Git sync: ${info.short[1]}` },
        says: { zh: info.long[0], en: info.long[1] },
        act: { by: openSync, input: {}, name: openSync.name },
        ...status.phase !== "not-set-up" && { or: [{ by: syncNow, input: {}, name: syncNow.name }] },
      }]);
    }, why => {
      console.error(why);
      show([{ kind: "state", id: "sync.git-state", tone: "warn", name: { zh: "无法读取 Git 同步状态", en: "Git sync status is unavailable" } }]);
    }, AbortSignal.any([stay.signal, stop.signal]));
    return () => { stop.abort(); };
  };
  if (context.has(transport)) {
    context.defer(context.items(accessReads, items => { rights = items.find(item => item.module === "access")?.code; }));
    const road = context.use(transport);
    const changed = () => { rules.update(road); tell(); };
    context.defer(road.watch(changed));
    rules.update(road);
    context.defer(() => road.use(false, null));
    carrier();
    context.hear(policyChanged, () => carrier().nudge());
    context.hear(deletionDecided, (_, caller) => carrier().now(caller.signal));
    context.settings([gitCarries], () => { carrier(); tell(); });
  }
  return {
    alarms: actions.update,
    operations: {
      ...review.operations,
      ...actions.operations,
      ...presence.operations,
      syncSettle: { run: (_, turn) => actions.settle(turn.signal) },
      async openSync(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(syncPage);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "sync.open", text: ["Agent 想打开同步页", "Your agent wants to show you the state of sync"], action: { label: ["打开", "Open"], onPress: open }, lasting: true, arrives: true });
        return { shown: "offered" };
      },
      keepBranch: { async run({ head }, turn) { return { accepted: await carrier().keepBranch(head, turn.signal) }; } },
      followAgain: { async run({ head }, turn) { return { accepted: await carrier().followAgain(head, turn.signal) }; } },
      async syncCompareHeld({ path }, eye) {
        const now = carrier();
        const compared = await now.compare?.(path, eye.signal);
        if (!compared) throw new Refusal("missing", syncCompareHeld.refuses!["missing"]!);
        const { info } = compared;
        const canDecide = mayDecideIncoming(now, path, eye.by, info).yes;
        const authorName = info.author ? rights?.nameOf(info.author) ?? { zh: info.author, en: info.author } : unknownAuthor;
        return {
          path: compared.path,
          version: compared.version,
          local: compared.local,
          incoming: compared.incoming,
          base: compared.base,
          binary: compared.binary,
          detail: {
            author: info.author,
            authorName,
            rule: info.rule,
            commit: info.commit,
            at: info.at,
            kind: info.kind,
            from: info.from,
            because: info.because,
            canDecide,
          },
        };
      },
      syncChoose: { async run({ path, version, action }, turn) {
        const now = carrier(), why = now.place(path)?.why;
        if (why === "incoming-rights") {
          if (turn.by.agent) {
            throw new Refusal("person-only", {
              zh: "只有负责人本人可以处理到达的越权修改。",
              en: "Only a person who looks after this place can decide on an arriving change against the rules.",
            });
          }
          const info = now.incomingDetails?.(path);
          const grant = mayDecideIncoming(now, path, turn.by, info);
          if (!grant.yes) {
            const refused = "code" in grant ? grant : null;
            throw new Refusal(refused?.code ?? "owner-only", refused?.says ?? {
              zh: "只有负责人或维护者可以处理这项修改。",
              en: "Only whoever looks after this place or a maintainer can decide on this change.",
            });
          }
          const offered = now.choices(path);
          if (!offered || offered.version !== version) return { accepted: false };
          if (action === "take" && info) {
            const groupPaths = info.group.length ? info.group : [path];
            const entries = groupPaths.map(memberPath => {
              const memberInfo = now.incomingDetails?.(memberPath);
              return {
                commit: memberInfo?.commit ?? info.commit,
                path: memberPath,
                after: memberInfo ? memberInfo.after : info.after,
                target: memberInfo?.because ?? memberPath,
              };
            });
            await turn.call(approveIncoming, { entries });
          }
          return { accepted: await now.choose(path, version, action, turn.signal) };
        }
        if (why === "rights" && action !== "take") return { accepted: false };
        if (why !== "rights" || action !== "take") {
          const grant = rights?.may({ does: "edit", path }, turn.by);
          if (grant && !grant.yes) throw new Refusal(grant.code, grant.says);
        }
        return { accepted: await now.choose(path, version, action, turn.signal) };
      } },
      takeHeld: { async run({ files }, turn) {
        const now = carrier();
        let done = 0;
        for (const { path, version } of files) {
          turn.signal.throwIfAborted();
          if (now.place(path)?.why !== "rights" || !await now.choose(path, version, "take", turn.signal)) return { done, stopped: path };
          done++;
        }
        return { done, stopped: null };
      } },
      syncHeld({ offset = 0 }, eye) {
        const now = carrier(), all = [...now.held()].sort(([a, why], [b, other]) =>
          place(why) - place(other) || (a < b ? -1 : a > b ? 1 : 0));
        const detailOf = (path: string, by: By) => {
          const info = now.incomingDetails?.(path);
          if (!info) return null;
          const canDecide = mayDecideIncoming(now, path, by, info).yes;
          const authorName = info.author ? rights?.nameOf(info.author) ?? { zh: info.author, en: info.author } : unknownAuthor;
          return {
            author: info.author,
            authorName,
            rule: info.rule,
            commit: info.commit,
            at: info.at,
            kind: info.kind,
            from: info.from,
            because: info.because,
            canDecide,
          };
        };
        return { total: all.length, files: all.slice(offset, offset + heldPage).map(([path, why]) => {
          const { version, actions } = now.choices(path) ?? { version: "", actions: [] };
          if (why === "incoming-rights") {
            const detail = detailOf(path, eye.by);
            return {
              path, why, says: heldReasons[why], version,
              actions: detail?.canDecide ? [...actions] : [],
              ...(detail && { incoming: detail }),
            };
          }
          const grant = why === "rights" ? rights?.may({ does: "edit", path }, { person: context.me }) : null;
          return { path, why, says: grant && !grant.yes ? grant.says : heldReasons[why], version, actions: why === "rights" ? actions.filter(action => action === "take") : [...actions] };
        }) };
      },
      syncNow: { async run(_, turn) {
        const now = carrier();
        const stopped = actions.snapshot();
        if (stopped.teamGit) return { ...look(now), phase: "stopped" as const, says: stopped.teamGit };
        if (stopped.paused || stopped.holds) return { ...look(now), phase: "paused" as const };
        await now.now(turn.signal);
        return look(now);
      } },
      async syncStatus({ file }, eye) {
        const now = context.has(transport) ? carrier() : null, state = now?.state ?? absent, held = [...now?.held() ?? []];
        const place = file === undefined ? null : now?.place(file) ?? null;
        if (file !== undefined && !place) throw new Refusal("missing", syncStatus.refuses!["missing"]!);
        const control = actions.snapshot(), rightsPending = pendingCount(held);
        const stopped = !!control.paused || !!control.holds;
        const entries = await questions(review.ledger, eye, false);
        const total = entries.length, offered = new Set(entries.map(entry => entry.path));
        const decisions = held.filter(([path, why]) => {
          if (turns[why] !== "you" || together(why)) return false;
          if (why === "clash" && offered.has(path)) return false;
          if (why === "incoming-rights") {
            return !!now && mayDecideIncoming(now, path, eye.by).yes;
          }
          return true;
        }).length;
        return {
          ...control, ...rightsPending && { rightsPending },
          by: [...actions.byGit() ? ["git" as const] : [], ...actions.byNative() ? ["obsidian-sync" as const] : []],
          phase: control.teamGit ? "stopped" : stopped ? "paused" : state.phase, waiting: state.waiting,
          says: control.teamGit ?? (stopped ? null : state.says),
          since: control.paused?.since ?? state.since as Moment | null, cause: stopped || control.teamGit ? null : state.cause ?? null,
          file: place && { at: place.at, says: place.why && heldReasons[place.why] },
          ownCommits: state.ownCommits ?? null, ...state.apart && { apart: true },
          held: held.filter(([, why]) => !meant(why)).length, conflicts: total, asks: total + decisions + Number(!!control.damaged || !!control.teamGit) + (control.holds?.filter(row => row.interrupted).length ?? 0) + Number(held.some(([, why]) => together(why))) + Number(state.ownCommits?.kept === false),
        };
      },
    },
    gives: {
      ...review.gives,
      "sync.rules-waiting": rules.source,
      "sync.boundary": { settle: actions.settle, pending: actions.pending },
      "sync.editing-item": presence.status, "sync.page": page, "sync.state": drawGitState, "sync.status-item": statusItem,
    },
  };
});
