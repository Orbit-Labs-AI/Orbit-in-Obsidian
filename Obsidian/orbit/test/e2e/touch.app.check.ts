// Touch checks in the real Obsidian: node test/e2e/touch.app.check.ts [phone|tablet|split] [folder for pictures]
import { appCheckArgs } from "../kit/app-parts.ts";
import { board } from "../modules/board/touch.ts";
import { comment } from "../modules/comment/touch.ts";
import { settings } from "../modules/config/touch.ts";
import { task } from "../modules/detail/touch.ts";
import { AndroidSession } from "./android.ts";
import { AndroidTouch, androidSteps } from "./android-touch.ts";
import { openOrbitApp } from "./app.ts";
import { walk } from "./hand.ts";
import { Touch, type TouchStep } from "./touch.ts";

export const appParts = ["phone", "tablet", "split"] as const;
const { part } = appCheckArgs(appParts);

const steps: TouchStep[] = [
  task, board, comment, settings,
  ["the named controls are reachable and the content is clear of the bars and keyboard", finger => finger.verify()],
];
if (process.env.ORBIT_APP_HOST === "android") {
  const session = new AndroidSession();
  const hand = new AndroidTouch(session);
  steps.unshift(...androidSteps(session, hand));
  await walk(session, hand, "Android", () => hand.device(),
    steps.map(([name, run]) => [name, () => run(hand)]));
}

console.log("Obsidian mobile emulation: touch input and reported insets only. Not a real on-screen keyboard, an iOS app termination or a device speed test.");
const session = await openOrbitApp({ name: "touch-" + part, seedFiles: { "Forms.md": "# Forms\n" } });
const hand = new Touch(session);
await walk(session, hand, "touch " + part, () => hand.emulate(part),
  steps.map(([name, run]) => [name, () => run(hand)]));
