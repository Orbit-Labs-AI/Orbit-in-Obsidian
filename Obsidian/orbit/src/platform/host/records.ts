import type { Host } from "../../kernel/index.ts";

type RecordCarrier = NonNullable<Host["carrier"]>;

export const forRecords = (carrier: RecordCarrier): RecordCarrier => ({
  ...(carrier.kind && { kind: carrier.kind }),
  get most() { return carrier.most; },
  carries: (path, bytes) => carrier.carries("Orbit/" + path, bytes),
  arrived: ({ path, ...piece }) => carrier.arrived({ ...piece, path: "Orbit/" + path }),
  nudge: () => carrier.nudge(),
});
