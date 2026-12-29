import { accessReads, type AccessReads } from "../../contracts/access.ts";
import { deletionDecided, policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { surroundings } from "../../contracts/services.ts";
import {
  gitCarries, heldPage, heldReasons, syncChanged, syncModule, syncPage, syncStatus, transport, type CarrierState, type HeldWhy, type Transport,
} from "../../contracts/sync.ts";
import { implement, Refusal, type Moment } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { comparisons } from "./conflict/index.ts";
import { questions } from "./conflict/waiting.ts";
import { page } from "./page.ts";
import { meant, together, turns } from "./said.ts";
import { statusItem } from "./status-item.ts";

const absent: CarrierState = { phase: "not-set-up", waiting: 0, since: null, says: null, cause: "off" };
const place = (why: HeldWhy) => together(why) ? 3 : ["you", "orbit", "rule"].indexOf(turns[why]);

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
  let rights: AccessReads | undefined;
  const review = comparisons(context, tell, () => guard ?? undefined);
  context.items(transferGuard, items => {
    guard = items.find(({ module }) => module === "guard")?.code ?? null;
    if (context.has(transport)) carrier();
  });
  if (context.has(transport)) {
    context.defer(context.items(accessReads, items => { rights = items.find(item => item.module === "access")?.code; }));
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
        const now = carrier(), why = now.place(path)?.why;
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
      syncHeld({ offset = 0 }) {
        const now = carrier(), all = [...now.held()].sort(([a, why], [b, other]) =>
          place(why) - place(other) || (a < b ? -1 : a > b ? 1 : 0));
        return { total: all.length, files: all.slice(offset, offset + heldPage).map(([path, why]) => {
          const { version, actions } = now.choices(path) ?? { version: "", actions: [] };
          const grant = why === "rights" ? rights?.may({ does: "edit", path }, { person: context.me }) : null;
          return { path, why, says: grant && !grant.yes ? grant.says : heldReasons[why], version, actions: why === "rights" ? actions.filter(action => action === "take") : [...actions] };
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
    gives: { ...review.gives, "sync.page": page, "sync.status-item": statusItem },
  };
});
