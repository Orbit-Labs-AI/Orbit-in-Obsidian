import { gitCarries, heldReasons, syncModule, syncStatus, transport, type Transport } from "../../contracts/sync.ts";
import { implement, Refusal, type Moment } from "../../kernel/index.ts";

const count = (items: Iterable<unknown>) => [...items].length;

export default implement(syncModule, (context, caller) => {
  if (context.has(transport)) {
    const carrier = context.use(transport, caller);
    context.settings([gitCarries], () => carrier.use(context.setting(gitCarries)));
  }
  const summary = (carrier: Transport) => ({ phase: carrier.state.phase, waiting: carrier.state.waiting, held: count(carrier.held()), says: carrier.state.says });
  return {
    operations: {
      syncNow: { async run(_, turn) {
        const carrier = context.use(transport, turn);
        await carrier.now(turn.signal);
        return summary(carrier);
      } },
      syncStatus({ file }, eye) {
        const carrier = context.use(transport);
        const place = file === undefined ? null : carrier.place(file);
        if (file !== undefined && !place) throw new Refusal("missing", syncStatus.refuses!["missing"]!);
        return {
          ...summary(carrier), since: carrier.state.since as Moment | null,
          file: place && { at: place.at, says: place.why && heldReasons[place.why] },
        };
      },
    },
  };
});
