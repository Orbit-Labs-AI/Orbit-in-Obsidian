import { accessModule, recordRules, type Actor, type RecordChange, type RecordRule } from "../../contracts/access.ts";
import { fileRegister, type FileRegister } from "../../contracts/document.ts";
import { implement, type AnyCollection, type By, type Change, type Context, type Guard, type Item, type May, type ModuleState } from "../../kernel/index.ts";
import { effects } from "./effects.ts";

const yes: May = { yes: true };
const waiting: May = { yes: false, code: "not-ready", says: { en: "The rules for this change are not ready yet. Try again.", zh: "暂时无法检查这次修改，请稍后重试。" } };
const ambiguous: May = { yes: false, code: "no-rule", says: { en: "More than one rule applies to this record.", zh: "这条记录有多项修改规则，无法确定权限。" } };

function identity(context: Context, mine: ReadonlySet<string>): RecordChange<AnyCollection>["who"] {
  return (id, written) => {
    if (written.old || !written.device || !id || id.trim() !== id || id === "unknown") return null;
    if (id === "me" && written.device === context.device) return context.me;
    if (mine.has(id)) return context.me;
    return context.workspace.kind === "team" && id !== "me" ? id : null;
  };
}

export function guard(context: Context, mine: ReadonlySet<string> = new Set(context.me === "me" ? [] : [context.me])): Guard {
  const who = identity(context, mine);
  let owners: Map<string, ModuleState> | undefined;
  let rules: Map<string, RecordRule | null> | undefined;
  let register: Item<unknown, FileRegister> | undefined;
  context.modules(parts => {
    owners = new Map(parts.flatMap(part => (part.of.collections ?? []).map(of => [of.id, part])));
  });
  context.items(recordRules, items => {
    rules = new Map();
    for (const { module, data } of items) {
      if (owners?.get(data.of.id)?.of.id !== module) continue;
      rules.set(data.of.id, rules.has(data.of.id) ? null : data);
    }
  });
  context.items(fileRegister, items => { register = items[0]; });

  function check(by: By, changes: readonly Change[]): May {
    if (!owners || !rules) return waiting;
    const solo = context.workspace.kind === "solo" && by.person === context.me;
    const actor: Actor = { ...by, device: context.device, maintains: solo, solo };
    let ask: ReturnType<typeof effects> | undefined;
    for (const change of changes) {
      const owner = owners.get(change.in);
      const rule = rules.get(change.in);
      if (rule === null) return ambiguous;
      if (!owner || !rule && !owner.of.gives?.some(g => g.to === recordRules && g.id === change.in)) continue;
      if (!rule || owner.state === "starting" || owner.state === "failed" || !context.isOn(owner.of)) return waiting;
      if (rule.of.place === "device") continue;
      ask ??= effects(context, changes, actor, { who, ...register?.code && { register: register.code } });
      const answer = ask(rule, change);
      if (answer instanceof Promise) context.work.once("access.rule", "soon", () => answer);
      if (answer?.yes === false) return answer;
      if (answer?.yes !== true) return waiting;
    }
    return yes;
  }

  let checked: { changes: readonly Change[]; by: By; answer: May } | undefined;
  return {
    sees: () => true,
    reads: of => rules?.get(of.id)?.reads ?? [],
    may({ by, changes, past }) {
      if (past || !changes?.length) return yes;
      if (checked?.changes === changes && checked.by === by) return checked.answer;
      try {
        const answer = check(by, changes);
        checked = { changes, by, answer };
        queueMicrotask(() => { checked = undefined; });
        return answer;
      } catch {
        return waiting;
      }
    },
  };
}

export default implement(accessModule, context => ({ guard: guard(context) }));
