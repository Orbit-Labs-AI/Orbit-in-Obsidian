import { crewCannot, piCheck, piPlans, type PiPlan, type PiProfile, type PiSelection } from "../../contracts/crew.ts";
import type { Processes } from "../../contracts/services.ts";
import { digest, Refusal, type Context } from "../../kernel/index.ts";
import { ownerId } from "../../shared/model/profiles.ts";

export const piOwner = ({ device, me, linked }: Pick<Context, "device" | "me" | "linked">) =>
  digest(JSON.stringify([device, ownerId({ me, linked })]));
export const piAccount = (notice: string) => `account:pi-${notice}` as const;
export const planAt = (profile: PiProfile) => profile.plans[profile.slot - 1];
export const folderFor = (owner: string, profile: PiProfile) =>
  `~/.orbit-pi-${digest(JSON.stringify([owner, profile.slot, planAt(profile)]))}`;
export const profileName = (profile: PiProfile) => {
  const plan = planAt(profile);
  if (!plan) return "Pi";
  const same = profile.plans.filter(one => one === plan).length;
  if (same < 2) return piPlans[plan];
  const order = profile.plans.slice(0, profile.slot).filter(one => one === plan).length;
  return `${piPlans[plan]} ${order}`;
};

export function selectPi(before?: PiProfile | null, requested?: PiSelection | null): PiProfile {
  const plans = [...before?.plans ?? []], slot = requested?.slot ?? before?.slot ?? 0;
  if (requested?.add) {
    if (slot !== plans.length + 1) throw crewCannot("notice-changed");
    plans.push(requested.add);
  }
  if (slot > plans.length) throw crewCannot("notice-changed");
  return { slot, plans, ready: slot === 0 };
}

export async function signedIn(service: Processes, program: string, folder: string, provider: PiPlan, signal: AbortSignal): Promise<boolean> {
  try {
    const { code, out } = await service.run({ program, args: ["--agent-dir", folder, ...piCheck(provider)] }, signal);
    if (code !== 0 || out.length > 512) return false;
    const result = JSON.parse(new TextDecoder().decode(out)) as Record<string, unknown>;
    return result?.status === "ready" && result.provider === provider && result.authType === "oauth" && Object.keys(result).length === 3;
  } catch (error) {
    if (signal.aborted || !(error instanceof Refusal)) throw error;
    return false;
  }
}
