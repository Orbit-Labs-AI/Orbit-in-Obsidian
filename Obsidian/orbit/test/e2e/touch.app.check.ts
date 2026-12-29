import { board } from "../modules/board/touch.ts";
import { comment, unsent } from "../modules/comment/touch.ts";
import { settings } from "../modules/config/touch.ts";
import { task } from "../modules/detail/touch.ts";
import { openOrbitApp } from "./app.ts";
import { walk } from "./hand.ts";
import { Touch, type TouchStep } from "./touch.ts";

const appParts = ["phone", "tablet", "split", "kill", "immediate"] as const;
const part = appParts.find(name => name === (process.argv[2] ?? "phone"));
if (!part) throw new Error("Choose " + appParts.join(", "));

console.log("Obsidian mobile emulation: touch input and reported insets only. Not a real on-screen keyboard, an iOS app termination or a device speed test.");
const session = await openOrbitApp({ name: "touch-" + part, seedFiles: { "Forms.md": "# Forms\n" } });
const hand = new Touch(session);
const recovery = part === "kill" || part === "immediate";
const steps: TouchStep[] = recovery ? [unsent(part === "kill" ? 300 : 0)] : [
  task, board, comment, settings,
  ["the named controls are reachable and the content is clear of the bars and keyboard", finger => finger.verify()],
];
await walk(session, hand, "touch " + part, () => hand.emulate(recovery ? "phone" : part),
  steps.map(([name, run]) => [name, () => run(hand)]));
