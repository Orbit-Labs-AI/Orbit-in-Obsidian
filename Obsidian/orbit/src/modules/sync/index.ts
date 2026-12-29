import { deletionDecided, policyChanged, transferGuard, type Guard } from "../../contracts/guard.ts";
import { gitCarries, heldReasons, syncModule, syncStatus, transport, type Transport } from "../../contracts/sync.ts";
import { implement, Refusal, type Moment } from "../../kernel/index.ts";

export default implement(syncModule, context => {
  let guard: Guard | null = null;
  const carrier = () => {
    const found = context.use(transport);
    if (guard && context.setting(gitCarries)) found.use(true, guard);
    else found.use(false, null);
    return found;
  };
  const look = (now: Transport) => {
    const { phase, waiting, says } = now.state;
    return { phase, waiting, says, held: [...now.held()].length };
  };
  if (context.has(transport)) {
    carrier();
    context.hear(policyChanged, () => carrier().nudge());
    context.hear(deletionDecided, (_, caller) => carrier().now(caller.signal));
    context.settings([gitCarries], () => { carrier(); });
    context.items(transferGuard, items => { guard = items.find(({ module }) => module === "guard")?.code ?? null; carrier(); });
  }
  return {
    operations: {
      syncNow: { async run(_, turn) {
        const now = carrier();
        await now.now(turn.signal);
        return look(now);
      } },
      syncStatus({ file }) {
        const now = carrier(), place = file === undefined ? null : now.place(file);
        if (file !== undefined && !place) throw new Refusal("missing", syncStatus.refuses!["missing"]!);
        return { ...look(now), since: now.state.since as Moment | null, file: place && { at: place.at, says: place.why && heldReasons[place.why] } };
      },
    },
  };
});
