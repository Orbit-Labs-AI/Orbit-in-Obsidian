import { connectProgram, crewRefusals, disconnectProgram, listPrograms, programBounds, scanPrograms } from "../../contracts/crew.ts";
import { Refusal, type Line, type Lines, type Of, type Words } from "../../kernel/index.ts";

export function programLines({ canRunHere, note, programs }: Of<typeof listPrograms.output>): Line[] {
  if (!canRunHere) return [{ kind: "says", id: "agent.computer", places: {}, says: note ?? crewRefusals["desktop-only"] }];
  const lines: Line[] = [{ kind: "act", id: "agent.check", act: { by: scanPrograms, input: {}, name: { zh: "重新检查", en: "Check again" } } }];
  for (const { kind, name, status, connected, notice, says, why, bounds } of programs) {
    const ready = status === "ready", detail = ready ? connected ? programBounds[bounds] : notice.says : why ?? says;
    const beside: Words = detail === says ? says : { zh: `${says.zh} ${detail.zh}`, en: `${says.en} ${detail.en}` };
    lines.push({
      kind: "item", id: `agent.program-${kind}`, name: { zh: name, en: name }, beside,
      ...ready && { acts: [connected
        ? { by: disconnectProgram, input: { kind }, name: { zh: "断开", en: "Disconnect" } }
        : { by: connectProgram, input: { kind, notice: notice.id }, name: { zh: "连接", en: "Connect" } }] },
    });
  }
  return lines;
}

export const drawPrograms: Lines = (stay, show) => stay.answer(listPrograms, {}, result => show(programLines(result)), error => {
  show([{ kind: "todo", id: "agent.program-error", says: error instanceof Refusal ? error.says : { zh: "无法读取程序列表。", en: "Cannot read the program list." } }]);
});
