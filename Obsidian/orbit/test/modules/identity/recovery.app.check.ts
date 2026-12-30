import assert from "node:assert/strict";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";
import { Seat } from "./seats.ts";

const earlier = await Seat.at("Earlier tablet", { form: "tablet", called: "Avery", signedLog: true });
const seedFiles = Object.fromEntries([...earlier.disk.data].map(([path, text]) => [orbitFolder + path, text]));
await earlier.orbit.close();

const session = await openOrbitApp({ name: "identity-recovery", seedFiles });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params));
try {
  await session.launch({ enableOrbit: true });
  await hand.until("a fresh profile asks who wrote the existing records", () =>
    document.querySelector<HTMLElement>(".orbit-dialog")?.innerText.includes("Who is using this device now?"));
  const choices = await hand.run(() => {
    const dialog = document.querySelector<HTMLElement>(".orbit-dialog")!;
    return {
      message: dialog.innerText,
      person: (window as any).app.plugins.plugins.orbit.running.orbit.person,
      options: [...dialog.querySelectorAll<HTMLElement>("[role=radio]")].filter(el => el.getClientRects().length)
        .map(el => [el.dataset.orbitOption, el.getAttribute("aria-checked")]),
    };
  });
  assert.equal(choices.person, "unclaimed");
  assert.match(choices.message, /Local drafts may be missing/);
  assert.match(choices.message, /Somebody new/);
  assert.deepEqual(choices.options, [[earlier.person, "false"], ["new", "false"]]);
  await hand.reach("choose the earlier author", id => [...document.querySelectorAll<HTMLElement>(".orbit-dialog [role=radio]")]
    .find(el => el.dataset.orbitOption === id), earlier.person);
  await hand.press("continue with the chosen identity", "Continue");
  await hand.until("only the explicit choice restores the earlier identity", id =>
    (window as any).app.plugins.plugins.orbit?.running?.orbit.person === id &&
    !document.querySelector(".orbit-dialog")?.textContent?.includes("Who is using this device now?"), earlier.person);
  assert.deepEqual(session.host.consoleErrors, []);
  console.log("Identity recovery offered both choices and restored the chosen author.");
} finally {
  const { dirGone, allPidsGone } = await session.close();
  assert.ok(dirGone && allPidsGone, "the isolated identity profile did not close");
}
