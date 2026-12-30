import { createElement } from "preact";
import type { KeyText, RecordProof } from "../contracts/identity.ts";
import {
  BEFORE_TEAM_SENTENCE,
  EARLIER_ORBIT_SENTENCE,
  needsUnprovenSign,
  UNPROVEN_CHECK_DEVICE,
  UNPROVEN_LABEL,
  UNPROVEN_SENTENCE,
  UNPROVEN_SIGN,
} from "../shared/record-proof.ts";
import { component } from "./component.ts";
import { Button } from "./parts/button/button.ts";
import { Chip } from "./parts/chip/chip.ts";
import { Tooltip } from "./parts/tooltip/tooltip.ts";
import { s } from "./schema.ts";

export {
  BEFORE_TEAM_SENTENCE,
  EARLIER_ORBIT_SENTENCE,
  needsUnprovenSign,
  UNPROVEN_CHECK_DEVICE,
  UNPROVEN_LABEL,
  UNPROVEN_SENTENCE,
  UNPROVEN_SIGN,
};

export const ProofMark = component({
  id: "proof-mark",
  name: ["来源核验标记", "Record proof mark"],
  purpose: [
    "标明一条记录无法确认由哪台设备写入，用同一个静默图标和同一句话提示；旧版或建队前带入的记录不在列表中显示图标，仅在打开后给出一句轻提示。",
    "Marks a record whose writing device could not be confirmed using one quiet sign and sentence; earlier-Orbit and pre-team records show no sign in lists and only one quiet line when opened.",
  ],
  props: {
    proof: s.own<RecordProof>(),
    /** `icon` for rows/cards (sign only, sentence on hover/press); `badge` for threads/dialogs (sign + Unproven); `line` for opened items. */
    mode: s.preset(s.choice("icon", "badge", "line"), "badge"),
    onInspect: s.optional(s.act<[key: KeyText]>()),
  },
  words: {
    label: UNPROVEN_LABEL,
    sentence: UNPROVEN_SENTENCE,
    beforeTeam: BEFORE_TEAM_SENTENCE,
    earlierOrbit: EARLIER_ORBIT_SENTENCE,
    inspect: UNPROVEN_CHECK_DEVICE,
  },
  role: "status",
  keys: [],
  states: {
    proven: ["已确认来源，不显示标记", "Proven record; renders nothing"],
    quiet: ["建队前或旧版带入，列表不显图标，打开后一句轻提示", "Pre-team or earlier Orbit: no sign in lists, quiet line when opened"],
    unproven: ["未核实来源，静默图标与同一句话", "Unproven record with the shared quiet sign and sentence"],
    unknown: ["新设备尚未确认，附带查看设备入口", "Unconfirmed device with an optional link to check the device"],
  },
}, ui => ({ proof, mode, onInspect }) => {
  if (!needsUnprovenSign(proof)) {
    if (mode !== "line") return null;
    if (proof.why === "before-team") return createElement("span", ui.at("quiet"), ui.say("beforeTeam"));
    if (proof.why === "old") return createElement("span", ui.at("quiet"), ui.say("earlierOrbit"));
    return null;
  }
  const mark = mode === "line"
    ? createElement(Chip, { icon: UNPROVEN_SIGN, label: UNPROVEN_SENTENCE })
    : createElement(Tooltip, { says: UNPROVEN_SENTENCE },
        createElement(Chip, { icon: UNPROVEN_SIGN, label: UNPROVEN_LABEL, words: mode === "icon" ? "hidden" : "shown" }));
  const inspect = proof.state === "unknown" && proof.signer && onInspect
    ? createElement(Button, { label: UNPROVEN_CHECK_DEVICE, tone: "quiet", onPress: () => onInspect(proof.signer!) })
    : null;
  return createElement("span", ui.at(undefined, { state: proof.state, mode }), mark, inspect);
});
