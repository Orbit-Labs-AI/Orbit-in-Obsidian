import { archivedPath, localNotes, type Birth, type NoteBirth } from "../../contracts/document.ts";
import { auto, ownScheme, teamScheme } from "../../contracts/property.ts";
import { Refusal, type Context, type Contract, type Speaker } from "../../kernel/index.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
import type { ScopeController } from "./scope.ts";

export function localAttribution(context: Context, scope: Pick<ScopeController, "check">, shared: (path: string) => boolean, property: Contract) {
  const host = context.has(localNotes) && context.use(localNotes);
  const credit = property.operations?.["creditNote"];
  const pending = new Map<string, Birth & Pick<Speaker, "by">>();
  const birth: NoteBirth = (path, turn) => {
    const proof = pending.get(path);
    if (proof?.by === turn.by && proof.valid()) return proof;
  };
  async function record(path: string, text: string, turn: Speaker, requested = false) {
    if (!host || !credit || turn.by.person !== context.me || pending.has(path) || !/\.md$/i.test(path) ||
      /\.excalidraw\.md$/i.test(path) || archivedPath(path) || !turn.may(credit, { path }).yes) return false;
    const team = context.workspace.kind === "team";
    const creditMe = requested && team && context.look(turn).requested === "window";
    const eligible = () => {
      if (context.signal.aborted || turn.signal.aborted || !context.isOn(property) || !shared(path) || !scope.check(path, context).reads) return false;
      if (!team) return context.setting(ownScheme) !== "none";
      const scheme = context.setting(teamScheme);
      return scheme !== "none" && (context.setting(auto) || creditMe && scheme === "seven");
    };
    if (!eligible()) return false;
    const current = host.current(path);
    if (!current?.()) return false;
    if (/^\uFEFF?---/.test(text)) {
      const head = editYaml(text, []);
      if (!head.ok || head.keys.some(key => /^(?:(?:orbit_)?(?:authors?|owner|reviewers?)|excalidraw-plugin|template-.+)$/i.test(key))) return false;
    }
    const proof: Birth & Pick<Speaker, "by"> = {
      by: turn.by, text, creditMe, valid: () => pending.get(path) === proof && eligible() && current(),
    };
    pending.set(path, proof);
    try {
      await turn.call(credit, { path });
      return true;
    } catch (error) {
      if (error instanceof Refusal) return false;
      throw error;
    } finally {
      pending.delete(path);
    }
  }
  if (host && credit) context.defer(host.watch(async path => {
    const current = host.current(path);
    if (current) await context.work.run({ lane: "now" }, async turn => {
      if (!turn.by.agent && current()) await record(path, "", turn);
    });
  }));
  return { birth, record };
}
