import { connectProgram, crewRefusals, disconnectProgram, listPrograms, maxPiProfiles, piPlans, programBounds, scanPrograms, type PiPlan, type PiSelection } from "../../contracts/crew.ts";
import { Refusal, type Line, type Lines, type Of, type Press, type Words } from "../../kernel/index.ts";
import { planAt, profileName } from "./pi-profile.ts";
import type { Programs } from "./programs.ts";

type PiDetails = ReturnType<Programs["piDetails"]>;
const select = (pi: PiSelection, name: Words): Press => ({ by: scanPrograms, input: { kinds: ["pi"], pi }, name });
function piLines({ folder, profile }: NonNullable<PiDetails>): Line[] {
  const plan = planAt(profile), name = profileName(profile), command = `pi --agent-dir "${folder}"`;
  const sign = plan ? `${command} auth ${profile.ready ? "logout" : "login"} ${plan}` : command;
  const beside = !plan ? {
    zh: `要设置自己的模型，请在终端运行 ${command}，在 Pi 中设置后重新检查。此处不读取 Pi 的默认账号。`,
    en: `To set up your own models, run ${command} in a terminal, set them up in Pi and check again. The usual Pi account is not read here.`,
  } : profile.ready ? {
    zh: `正在使用。要退出登录，请在终端运行 ${sign}，然后重新检查。`,
    en: `Selected. To sign out, run ${sign} in a terminal, then check again.`,
  } : {
    zh: `在终端运行 ${sign}，在 Pi 中完成登录后重新检查。请勿在 Orbit 中粘贴登录信息。`,
    en: `Run ${sign} in a terminal, finish signing in with Pi and check again. Never paste sign-in details into Orbit.`,
  };
  const use = { zh: "选择并检查", en: "Select and check" };
  const rows: Line[] = [{ kind: "item", id: "agent.pi-current", name: { zh: name, en: name }, beside,
    acts: [select({ slot: profile.slot }, plan ? { zh: "检查登录", en: "Check sign-in" } : { zh: "检查模型", en: "Check models" })] }];
  for (let slot = 0; slot <= profile.plans.length; slot++) {
    if (slot === profile.slot) continue;
    const label = profileName({ ...profile, slot });
    rows.push({ kind: "item", id: `agent.pi-${slot}`, name: { zh: label, en: label }, acts: [select({ slot }, use)] });
  }
  if (profile.plans.length < maxPiProfiles) {
    rows.push({ kind: "item", id: "agent.pi-add", name: { zh: "添加 Pi 订阅账号", en: "Add a Pi subscription" },
      acts: (Object.keys(piPlans) as PiPlan[]).map(add => select({ slot: profile.plans.length + 1, add }, { zh: piPlans[add], en: piPlans[add] })) });
  }
  return rows;
}

const installed: Words = { zh: "这台电脑上的 Agent 程序", en: "Agent programs on this computer" };

export function programLines({ canRunHere, note, programs }: Of<typeof listPrograms.output>, pi?: PiDetails): Line[] {
  if (!canRunHere) return [{ kind: "row", id: "agent.computer", name: installed, what: note ?? crewRefusals["desktop-only"] }];
  const lines: Line[] = [{ kind: "row", id: "agent.check", name: installed, what: scanPrograms.what, control: { words: { zh: "重新检查", en: "Check again" }, act: { by: scanPrograms, input: {}, name: scanPrograms.name } } }];
  for (const { kind, name, status, connected, notice, says, why, bounds, act, signIn } of programs) {
    const ready = status === "ready", detail = ready ? connected ? programBounds[bounds] : notice.says : why ?? says;
    const beside: Words = detail === says ? says : { zh: `${says.zh} ${detail.zh}`, en: `${says.en} ${detail.en}` };
    lines.push({
      kind: "item", id: `agent.program-${kind}`, name: { zh: name, en: name }, beside,
      ...ready && act !== "check" && { acts: [connected
        ? { by: disconnectProgram, input: { kind }, name: { zh: "断开", en: "Disconnect" } }
        : { by: connectProgram, input: { kind, notice: notice.id }, name: { zh: "连接", en: "Connect" } }] },
    });
    if (ready && kind === "pi" && pi) lines.push(...piLines({ ...pi, profile: { ...pi.profile, ready: signIn === "in" } }));
  }
  return lines;
}

export const drawPrograms = (known: Programs): Lines => (stay, show) => stay.answer(listPrograms, {}, result => show(programLines(result, known.piDetails(stay))), error => {
  show([{ kind: "todo", id: "agent.program-error", says: error instanceof Refusal ? error.says : { zh: "无法读取程序列表。", en: "Cannot read the program list." } }]);
});
