import type { Members } from "../../../src/contracts/identity.ts";
import { comparison } from "../../../src/modules/identity/team/devices/view.ts";
import { ActionRow } from "../../../src/ui/index.ts";
import type { Seat } from "./seats.ts";

export interface Control {
  readonly props: { readonly label?: readonly string[]; readonly checked?: { value: boolean }; readonly blocked?: unknown; readonly onPress?: (from: object) => Promise<void>; readonly children?: unknown };
}

/** What stands on the page or in a row of its acts, whose words are always in sight. What a fold or a menu holds is not found here. */
function inSight(child: unknown): readonly Control[] {
  if (Array.isArray(child)) return child.flatMap(inSight);
  if (typeof child !== "object" || child === null || !("props" in child)) return [];
  const control = child as Control & { readonly type?: unknown };
  return control.type === ActionRow ? inSight(control.props.children) : [control];
}

/** The page that checks the devices of whoever sent this invitation, as the person at this seat sees it. */
export async function review(at: Seat & { readonly roster: Members | undefined }, source: string, invitedBy?: string): Promise<() => readonly Control[]> {
  const surface = { stay: at.orbit.me, screen: { pressed: () => at.orbit.press() } };
  const ui = comparison(surface as unknown as Parameters<typeof comparison>[0], at.roster!, () => {});
  const rows = await at.devices();
  ui.prepare(rows);
  return () => inSight((ui.draw(rows, at.identity.here(), source, invitedBy).props as Control["props"]).children);
}
