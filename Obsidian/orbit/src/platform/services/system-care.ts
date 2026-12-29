import { deviceIndexes } from "../../contracts/system-care.ts";
import { offer, Refusal, type Orbit } from "../../kernel/index.ts";

export function deviceCare(current: () => Orbit | undefined) {
  return offer(deviceIndexes, {
    async rebuild(signal) {
      const orbit = current();
      if (!orbit) throw new Refusal("off", deviceIndexes.missing);
      const plan = await orbit.store.prepareIndexRebuild(signal);
      return plan.rebuild(signal);
    },
  });
}
