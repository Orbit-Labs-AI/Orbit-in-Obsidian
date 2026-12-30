import { piCompany, piModelOf, piProvider, piReceives, type OwnPi } from "../../contracts/crew.ts";
import type { listAccounts, listModels, status } from "../../contracts/model.ts";
import type { Look, Of } from "../../kernel/index.ts";
import { blockedBy, type Choice, type Wanted } from "./selection.ts";

type Option = Of<typeof listModels.output>["models"][number];
type Payer = Of<typeof listAccounts.output>["accounts"][number];
type StatusOut = Of<typeof status.output>;

export const piUnavailable = blockedBy("program-unavailable", "这台设备暂时无法使用 Pi 中的登录。", "Sign-ins in Pi aren’t available on this device right now.");
export const piNotForApi = blockedBy("unsupported-provider", "Pi 中的订阅只能回答你本人的直接提问，不能用于自动任务或 Swarm 子任务。请在设置中改选 API 模型账号。", "A subscription in Pi can only answer your own direct questions, not automations or Swarm parts. Choose an API model account in Settings.");

export function piModels(own: OwnPi | undefined, look: Look, choice: Choice | null, find = ""): readonly Option[] {
  if (!own || own.blocked) return [];
  const parts = find.toLowerCase().split(/\s+/).filter(Boolean);
  return own.accounts(look).flatMap(account => {
    if (account.blocked) return [];
    return account.models.flatMap(one => {
      const parsed = piModelOf(one.model);
      if (!parsed) return [];
      const company = piCompany(piProvider(parsed.model)) ?? "";
      if (parts.length && !parts.every(part => `${one.name} ${one.model} ${account.label} ${company} pi 订阅 subscription plan`.toLowerCase().includes(part))) return [];
      return [{
        model: one.model,
        name: one.name,
        provider: account.provider,
        providerName: account.label,
        levels: [...one.levels],
        seesPictures: !!one.sees,
        window: 0,
        longest: 0,
        price: { read: 0, written: 0 },
        dearest: { read: 0, written: 0 },
        chosen: choice?.model === one.model,
        blocked: one.blocked ? { why: "program-model-blocked", says: one.blocked } : null,
        inPlan: true,
      }];
    });
  });
}

export function piPayers(own: OwnPi | undefined, look: Look, provider?: string): readonly Payer[] {
  if (!own || own.blocked) return [];
  return own.accounts(look)
    .filter(one => provider === undefined || one.provider === provider)
    .map(one => ({
      account: one.account,
      provider: one.provider,
      label: one.label,
      state: one.blocked ? "unchecked" as const : "ready" as const,
      inUse: true,
      blocked: one.blocked,
      usedUp: false,
    }));
}

export function piStatus(own: OwnPi | undefined, look: Look, choice: Choice | null, wanted: Wanted & { readonly seal?: string | undefined }): StatusOut {
  const id = wanted.model ?? choice?.model;
  const parsed = piModelOf(id);
  if (!id || !parsed) return { choice, terms: null, blocked: piUnavailable };
  if (!own) return { choice, terms: null, blocked: piUnavailable };
  if (own.blocked) return { choice, terms: null, blocked: { why: "program-desktop-only", says: own.blocked } };
  const account = own.accounts(look).find(one => one.slot === parsed.slot);
  const model = account?.models.find(one => one.model === id);
  const levels = model?.levels ?? [];
  const level = wanted.level ?? (choice?.model === id ? choice.level ?? undefined : undefined) ?? (levels.length === 1 ? levels[0] : undefined);
  const blocked = own.whyNot(look, { model: id, level: level ?? null, pictures: wanted.pictures });
  if (blocked) return { choice, terms: null, blocked };
  if (!account || !model) return { choice, terms: null, blocked: piUnavailable };
  if (levels.length > 0 && level === undefined) {
    return { choice, terms: null, blocked: blockedBy("no-level", `还没有为 ${model.name} 选择思考档位。`, `No thinking level has been chosen for ${model.name} yet.`) };
  }
  if (wanted.seal !== undefined) {
    return {
      choice,
      terms: null,
      blocked: blockedBy("changed", "模型、账号、密钥、价格或限额在你查看后已变化，因此没有发送。请先查看新的条件，再重新开始。", "Model, account, key, price, or limit changed since you checked, so nothing was sent. Check the new terms and start again."),
    };
  }
  const receives = piReceives(piProvider(parsed.model));
  return {
    choice,
    terms: null,
    signIn: { account: account.account, label: account.label, notice: account.notice, receives },
    blocked: null,
  };
}
