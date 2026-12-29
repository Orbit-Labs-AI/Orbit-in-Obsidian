import type { FeatureId } from "../../kit/features.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Screen } from "./screen.ts";

declare const orbit: Bench;
export type Stage = {
  readonly screen: Screen;
  /** Opens a second window of the same program, or lets `open` do it; `window.other` is it. */
  popout(open?: () => unknown): Promise<Screen>;
};
export type Proof = { readonly name: string; readonly tags?: readonly FeatureId[]; run(stage: Stage): Promise<void> };

/** Runs one proof and looks afterwards whether it left anything: this is checked every time, not only once. */
export async function prove(proof: Proof, stage: Stage) {
  await proof.run(stage);
  await stage.screen.rest(320);
  const left = await stage.screen.run(() => {
    const parts = orbit.clear(), timers = orbit.waiting.size, errors = orbit.errors.splice(0);
    orbit.kept.clear();
    return { parts, timers, errors };
  });
  if (left.parts.length || left.timers || left.errors.length) throw new Error(`after the proof: ${JSON.stringify(left)}`);
}
