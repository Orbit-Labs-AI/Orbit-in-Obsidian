import { deletionDecided, transferGuard, type Guard } from "../../contracts/guard.ts";
import { gitCarries, heldReasons, syncModule, syncStatus, transport, type Transport } from "../../contracts/sync.ts";
import { implement, Refusal, type Moment, type Speaker } from "../../kernel/index.ts";

export default implement(syncModule, (context, caller) => {
  let guard: Guard | null = null;
  const carrier = (from?: Speaker) => {
    const found = context.use(transport, from);
    found.use(context.setting(gitCarries), guard);
    return found;
  };
  const look = (now: Transport) => {
    const { phase, waiting, says } = now.state;
    return { phase, waiting, says, held: [...now.held()].length };
  };
  if (context.has(transport)) {
    carrier(caller);
    context.hear(deletionDecided, (_, caller) => carrier(caller).now(caller.signal));
    context.settings([gitCarries], caller => { carrier(caller); });
    context.items(transferGuard, (items, caller) => { guard = items.find(({ module }) => module === "guard")?.code ?? null; carrier(caller); });
  }
  return {
    operations: {
      syncNow: { async run(_, turn) {
        const now = carrier(turn);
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
