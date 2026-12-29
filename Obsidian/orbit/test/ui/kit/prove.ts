import type { FeatureId } from "../../kit/features.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Screen } from "./screen.ts";

declare const orbit: Bench;
export type Stage = {
  readonly screen: Screen;
  /** Opens a second window of the same program, or lets `open` do it; `window.other` is it. */
  popout(open?: () => unknown): Promise<Screen>;
};
export type Proof = { readonly name: string; readonly tags?: readonly FeatureId[]; /** Runs with no other page beside it: it fills the memory of a Chrome on its own. */ readonly alone?: boolean; run(stage: Stage): Promise<void> };

const LONGEST_MOVE = 320;

/** Until no timer waits and nothing moves any more in the window or the second one. What never comes to rest is looked at after the longest move. */
const settled = async (longest: number) => {
  const end = performance.now() + longest, { other } = window as { other?: Partial<Window> };
  const moves = () => [window, other].some(view => !view?.closed && view?.document?.getAnimations().length);
  do await new Promise<void>(done => requestAnimationFrame(() => setTimeout(done)));
  while (performance.now() < end && (orbit.waiting.size || moves()));
};

/** Runs one proof and looks afterwards whether it left anything: this is checked every time, not only once. */
export async function prove(proof: Proof, stage: Stage) {
  await proof.run(stage);
  await stage.screen.run(settled, LONGEST_MOVE);
  const left = await stage.screen.run(() => {
    const parts = orbit.clear(), timers = orbit.waiting.size, errors = orbit.errors.splice(0);
    orbit.kept.clear();
    return { parts, timers, errors };
  });
  if (left.parts.length || left.timers || left.errors.length) throw new Error(`after the proof: ${JSON.stringify(left)}`);
}
