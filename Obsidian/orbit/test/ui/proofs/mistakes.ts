import assert from "node:assert/strict";
import { approaches, composes, moves, remains, strays } from "../checks.ts";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;
const stand = (screen: Screen, name: keyof Bench["broken"]) => screen.run((name: keyof Bench["broken"]) => { orbit.stand("bad", () => orbit.createElement(orbit.broken[name], {}), "width:400px;padding:20px"); }, name);

/** Every check is shown finding the mistake it is there for. */
export const mistakes: readonly Proof[] = [
  { name: "finds a neighbour that jumps", async run({ screen }) {
    await stand(screen, "jumping");
    assert.match((await approaches(screen, "#bad"))[0]!.moved.join(), /B: /);
  } },
  { name: "finds words that lie over a neighbour, whoever gets the press on them", async run({ screen }) {
    await stand(screen, "covering");
    assert.deepEqual((await approaches(screen, "#bad"))[0]!.covered, ["B"]);
    await screen.run(() => { orbit.clear(); });
    await stand(screen, "seeThrough");
    assert.equal((await approaches(screen, "#bad"))[0]!.on, "nothing", "words that belong to another button cannot be told from none");
  } },
  { name: "finds what closes on the Escape of an input method", async run({ screen }) {
    await stand(screen, "hasty");
    assert.deepEqual(await composes(screen, ".hasty input", ".hasty"), ["the Escape of the input method has closed it"]);
  } },
  { name: "finds what lands in the wrong window", async run({ screen, popout }) {
    await popout();
    const found = await strays(screen, () => screen.run(() => { orbit.stand("bad", () => orbit.createElement(orbit.broken.astray, {}), "", (window as unknown as { other: Window }).other.document); }));
    assert.deepEqual(found, ["added astray-extra"]);
    await screen.run(() => { document.querySelector(".astray-extra")!.remove(); });
  } },
  { name: "finds listeners and observers that stay", async run({ screen }) {
    const found = await remains(screen, () => screen.run(async () => { orbit.stand("bad", () => orbit.createElement(orbit.broken.leaking, {})); await new Promise(done => requestAnimationFrame(done)); orbit.clear(); }), 20);
    assert.match(found.join(), /20 more listeners.*20 more sizes/);
  } },
  { name: "finds what moves although nothing should", async run({ screen }) {
    await stand(screen, "restless");
    assert.deepEqual(await moves(screen, () => screen.rest(30)), ["restless moves"]);
  } },
  { name: "finds a length without a unit and state made while drawing", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("bad", () => orbit.createElement("p", { style: { width: 20 } }, "x"));
      const Late = orbit.component({ id: "late", name: ["", ""], purpose: ["", ""], role: "", props: {}, words: {}, keys: [], states: {} }, () => () => orbit.createElement("p", null, orbit.state(0).value));
      orbit.stand("late", () => orbit.createElement(Late, {}));
    });
    assert.deepEqual(await screen.run(() => orbit.errors.splice(0)), ["style width: 20 has no unit", "late: state() belongs into the setup, not into the drawing"]);
  } },
];
