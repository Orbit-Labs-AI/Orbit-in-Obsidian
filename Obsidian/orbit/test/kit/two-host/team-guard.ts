export type GuardCallOutcome<T = unknown> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string; readonly code?: string };

export type GuardCall = <T = unknown>(
  operation: string,
  input: Record<string, unknown>,
  press: boolean
) => Promise<GuardCallOutcome<T>>;

export interface GuardSetupDescriptor {
  operation: string;
  input: Record<string, unknown>;
}

export interface GuardStatusValue {
  setup: GuardSetupDescriptor | null;
}

export interface TeamStatusValue {
  canBegin?: boolean;
  verified?: boolean | null;
  maintainers?: string[];
}

export type TeamGuardMethod = "already-configured" | "begin-team" | "config-update" | "begin-team+config-update";

export interface TeamGuardOutcome {
  found: boolean;
  configured: boolean;
  method: TeamGuardMethod;
  canBegin: boolean | null;
}

export async function startOrbitTeam(
  call: GuardCall,
  options: { folder?: string; canFound?: boolean } = {}
): Promise<TeamGuardOutcome> {
  const cfg = await call("config.update", { set: { "sync.git": true }, for: "device" }, true);
  if (!cfg.ok) throw new Error("config.update sync.git failed: " + cfg.error);
  return ensureTeamGuard(call, options);
}

export async function ensureTeamGuard(call: GuardCall, options: { folder?: string; canFound?: boolean } = {}): Promise<TeamGuardOutcome> {
  const first = await call<GuardStatusValue>("guard.status", {}, false);
  if (!first.ok) throw new Error("guard.status failed: " + first.error);
  if (!first.value?.setup) {
    return { found: false, configured: true, method: "already-configured", canBegin: null };
  }
  let canBegin: boolean | null = null;
  let beginError = "";
  let found = false;
  const team = await call<TeamStatusValue>("guard.team-status", {}, false);
  if (team.ok) {
    canBegin = team.value?.canBegin === true;
    if (canBegin && options.canFound !== false) {
      const begun = await call("guard.begin-team", { folder: options.folder ?? "" }, true);
      if (begun.ok) found = true;
      else beginError = begun.error;
    }
  }
  let after = await call<GuardStatusValue>("guard.status", {}, false);
  if (!after.ok) throw new Error("guard.status failed: " + after.error);
  if (!after.value?.setup) {
    return { found, configured: true, method: found ? "begin-team" : "already-configured", canBegin };
  }
  if (found) {
    for (let i = 0; i < 10 && after.ok && after.value?.setup; i++) {
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      after = await call<GuardStatusValue>("guard.status", {}, false);
    }
    if (!after.ok) throw new Error("guard.status failed: " + after.error);
    if (!after.value?.setup) {
      return { found, configured: true, method: "begin-team", canBegin };
    }
  }
  const setup = after.value.setup;
  const resolved = await call(setup.operation, setup.input, true);
  let verify = await call<GuardStatusValue>("guard.status", {}, false);
  if (!verify.ok) throw new Error("guard.status failed: " + verify.error);
  if (verify.value?.setup && (found || resolved.ok)) {
    for (let i = 0; i < 10 && verify.ok && verify.value?.setup; i++) {
      await new Promise<void>(resolve => setTimeout(resolve, 100));
      verify = await call<GuardStatusValue>("guard.status", {}, false);
    }
    if (!verify.ok) throw new Error("guard.status failed: " + verify.error);
  }
  if (!verify.value?.setup) {
    return { found, configured: true, method: found ? (resolved.ok ? "begin-team+config-update" : "begin-team") : "config-update", canBegin };
  }
  if (!resolved.ok) {
    const parts: string[] = [];
    if (beginError) parts.push("guard.begin-team failed: " + beginError);
    if (!team.ok) parts.push("guard.team-status unavailable: " + team.error);
    parts.push("guard setup refused: " + resolved.error);
    throw new Error(parts.join("; ") + "; vault privacy stays unknown");
  }
  throw new Error("guard setup " + setup.operation + " finished but guard.status still reports setup; vault privacy stays unknown");
}
