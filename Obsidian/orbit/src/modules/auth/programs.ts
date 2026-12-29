import type { ConnectWay } from "../../contracts/auth.ts";
import { crewRefusals, programKinds, type ProgramSummary } from "../../contracts/crew.ts";

const programs = [
  ["claude", "anthropic", programKinds.claude.en],
  ["codex", "openai", programKinds.codex.en],
  ["agy", "google", programKinds.agy.en],
  ["pi", "pi", programKinds.pi.en],
  ["gemini", "google", "Gemini CLI"],
  ["kimi", "kimi-coding", "Kimi CLI"],
] as const;

export function programWays(here: readonly ProgramSummary[], providers: readonly ConnectWay[]): ConnectWay[] {
  return programs.map(([key, provider, label]): ConnectWay => {
    const name = { zh: label, en: label }, providerName = providers.find(one => one.provider === provider)?.providerName ?? label;
    const way = { provider, providerName, key, name, method: "program" as const };
    const program = here.find(one => one.kind === key && (one.provider ?? one.kind) === provider);
    if (!program) {
      const why = !here.length && Object.hasOwn(programKinds, key) ? "desktop-only" : "no-driver";
      const says = why === "desktop-only" ? crewRefusals[why] : {
        zh: `Orbit 还不能通过 ${label} 提问。`,
        en: `Orbit can’t send questions through ${label} yet.`,
      };
      return { ...way, says, act: "none", blocked: { why, says } };
    }
    const { says, status, act, notice, connected, signIn } = program;
    const problem = status !== "ready" && status !== "unchecked";
    const why = problem ? status : connected && signIn === "out" ? "signed-out" : null;
    return { ...way, says, act: act ?? "none", blocked: why ? { why, says } : null, ...(act === "choose" && { notice }) };
  });
}
