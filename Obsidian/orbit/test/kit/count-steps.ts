import { Session } from "node:inspector";
import { stepsIn } from "./steps.ts";

export { assertSteps } from "./steps.ts";

const session = new Session();
session.connect();
session.post("Profiler.enable");
session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

function take() {
  let sum = 0;
  session.post("Profiler.takePreciseCoverage", (error, { result }) => {
    if (error) throw error;
    sum = stepsIn(result);
  });
  return sum;
}

/** Begins to count; each call of what comes back gives the steps since the last one. Import this file before what it counts: only code that is compiled later is counted block by block. */
export function countSteps() {
  take();
  return take;
}
