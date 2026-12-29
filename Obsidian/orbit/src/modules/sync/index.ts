import { deletionDecided, policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { surroundings } from "../../contracts/services.ts";
import {
  gitCarries, heldPage, heldReasons, openSync, syncChanged, syncModule, syncNow, syncPage, syncStatus, transport, type CarrierState, type HeldWhy, type Transport,
} from "../../contracts/sync.ts";
import { implement, Refusal, type Line, type Lines, type Moment } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { comparisons } from "./conflict/index.ts";
import { questions } from "./conflict/waiting.ts";
import { page } from "./page.ts";
import { meant, said, together, turns, type Mark, type Status } from "./said.ts";
import { statusItem } from "./status-item.ts";

const absent: CarrierState = { phase: "not-set-up", waiting: 0, since: null, says: null, cause: "off" };
const place = (why: HeldWhy) => together(why) ? 3 : ["you", "orbit", "rule"].indexOf(turns[why]);
const toneOf = (mark: Mark | null): "good" | "warn" | "busy" | "off" =>
  mark === "synced" ? "good" : mark === null ? "busy" : mark === "canceled" ? "off" : "warn";

export default implement(syncModule, context => {
  let guard: Guard | null = null, telling = false;
  const carrier = () => {
    const found = context.use(transport);
    if (guard && context.setting(gitCarries)) found.use(true, guard, context.receiveLog);
    else found.use(false, null);
    return found;
  };
  const tell = () => {
    if (telling) return;
    telling = true;
    void Promise.resolve().then(() => { telling = false; if (!context.signal.aborted) context.emit(syncChanged, null); });
  };
  const look = (now: Transport) => {
    const { phase, waiting, says } = now.state;
    return { phase, waiting, says, held: [...now.held()].filter(([, why]) => !meant(why)).length };
  };
  const review = comparisons(context, tell, () => guard ?? undefined);
  context.items(transferGuard, items => {
    guard = items.find(({ module }) => module === "guard")?.code ?? null;
    if (context.has(transport)) carrier();
  });
  const readGitStateStatus = (): Status => {
    const now = context.has(transport) ? carrier() : null, state = now?.state ?? absent, held = [...now?.held() ?? []];
    const decisions = held.filter(([, why]) => turns[why] === "you" && !together(why)).length;
    return {
      by: [...now && context.setting(gitCarries) ? ["git" as const] : [], ...context.has(surroundings) && context.use(surroundings).carrier === "obsidian-sync" ? ["obsidian-sync" as const] : []],
      phase: state.phase, waiting: state.waiting, says: state.says, since: state.since as Moment | null, cause: state.cause ?? null,
      file: null,
      ownCommits: state.ownCommits ?? null,
      held: held.filter(([, why]) => !meant(why)).length, conflicts: 0,
      asks: decisions + Number(held.some(([, why]) => together(why))) + Number(state.ownCommits?.kept === false),
    };
  };
  const drawGitState: Lines = (stay, show) => {
    const lines = (): readonly Line[] => {
      if (!context.has(transport) || !stay.setting(gitCarries)) return [];
      const status = readGitStateStatus(), info = said(status);
      const open = { by: openSync, input: {}, name: openSync.name };
      const run = { by: syncNow, input: {}, name: syncNow.name };
      return [{
        kind: "state", id: "sync.git-state", tone: toneOf(info.mark),
        name: { zh: info.short[0], en: info.short[1] },
        says: { zh: info.long[0], en: info.long[1] },
        act: open,
        ...status.phase !== "not-set-up" && { or: [run] },
      }];
    };
    const emit = () => { show(lines()); };
    const stopWatch = context.has(transport) ? context.use(transport).watch(emit) : () => {};
    const stopGit = stay.settings([gitCarries], emit);
    try { emit(); }
    catch (error) { stopWatch(); stopGit(); throw error; }
    return () => { stopWatch(); stopGit(); };
  };
  if (context.has(transport)) {
    context.defer(context.use(transport).watch(tell));
    carrier();
    context.hear(policyChanged, () => carrier().nudge());
    context.hear(deletionDecided, (_, caller) => carrier().now(caller.signal));
    context.settings([gitCarries], () => { carrier(); tell(); });
  }
  return {
    operations: {
      ...review.operations,
      async openSync(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(syncPage);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "sync.open", text: ["Agent 想打开同步页", "Your agent wants to show you the state of sync"], action: { label: ["打开", "Open"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
      keepBranch: { async run({ head }, turn) { return { accepted: await carrier().keepBranch(head, turn.signal) }; } },
      followAgain: { async run({ head }, turn) { return { accepted: await carrier().followAgain(head, turn.signal) }; } },
      syncChoose: { async run({ path, version, action }, turn) {
        return { accepted: await carrier().choose(path, version, action, turn.signal) };
      } },
      syncHeld({ offset = 0 }) {
        const now = carrier(), all = [...now.held()].sort(([a, why], [b, other]) =>
          place(why) - place(other) || (a < b ? -1 : a > b ? 1 : 0));
        return { total: all.length, files: all.slice(offset, offset + heldPage).map(([path, why]) => {
          const { version, actions } = now.choices(path) ?? { version: "", actions: [] };
          return { path, why, says: heldReasons[why], version, actions: [...actions] };
        }) };
      },
      syncNow: { async run(_, turn) {
        const now = carrier();
        await now.now(turn.signal);
        return look(now);
      } },
      async syncStatus({ file }, eye) {
        const now = context.has(transport) ? carrier() : null, state = now?.state ?? absent, held = [...now?.held() ?? []];
        const place = file === undefined ? null : now?.place(file) ?? null;
        if (file !== undefined && !place) throw new Refusal("missing", syncStatus.refuses!["missing"]!);
        const entries = await questions(review.ledger, eye, false);
        const total = entries.length, offered = new Set(entries.map(entry => entry.path));
        const decisions = held.filter(([path, why]) => turns[why] === "you" && !together(why) && (why !== "clash" || !offered.has(path))).length;
        return {
          by: [...now && context.setting(gitCarries) ? ["git" as const] : [], ...context.has(surroundings) && context.use(surroundings).carrier === "obsidian-sync" ? ["obsidian-sync" as const] : []],
          phase: state.phase, waiting: state.waiting, says: state.says, since: state.since as Moment | null, cause: state.cause ?? null,
          file: place && { at: place.at, says: place.why && heldReasons[place.why] },
          ownCommits: state.ownCommits ?? null,
          held: held.filter(([, why]) => !meant(why)).length, conflicts: total, asks: total + decisions + Number(held.some(([, why]) => together(why))) + Number(state.ownCommits?.kept === false),
        };
      },
    },
    gives: { ...review.gives, "sync.page": page, "sync.state": drawGitState, "sync.status-item": statusItem },
  };
});
