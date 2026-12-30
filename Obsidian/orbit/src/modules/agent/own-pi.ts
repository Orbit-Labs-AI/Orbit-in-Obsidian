import { cannot, requests, type Terms, type Why } from "../../contracts/agent.ts";
import { OWN_MODEL, piCompany, piModel, piModelOf, piProvider, piReceives, type OwnPi, type PiAccount, type PiErrand, type ProgramModel, type ProgramSummary } from "../../contracts/crew.ts";
import type { Ask } from "../../contracts/mention.ts";
import { digest, type Context, type Look, type Words } from "../../kernel/index.ts";
import { converse } from "./converse.ts";
import type { Harness, Launch } from "./harness.ts";
import { piAccount, planAt, profileName } from "./pi-profile.ts";
import type { Programs } from "./programs.ts";
import type { Starts } from "./starts.ts";

const DESKTOP_ONLY: Words = {
  zh: "你在 Pi 中登录的订阅只能在电脑上使用，手机上无法调用；如需在手机上提问，请改选 API 模型。",
  en: "The subscription signed in to Pi only works on a computer, not on a phone. Choose an API model to ask from a phone.",
};
const OWN_ONLY: Words = {
  zh: "Pi 中的订阅只能回答你自己的提问，不能替同事回答；请改选 API 模型。",
  en: "A sign-in in Pi answers only your own questions, not a colleague’s. Choose an API model instead.",
};
const THIS_COMPUTER_ONLY: Words = {
  zh: "Pi 中的订阅只能回答在这台电脑上发起的本人提问，不能处理手机或其他设备发来的请求；请改选 API 模型。",
  en: "A sign-in in Pi answers only your own questions asked on this computer, not requests delivered from a phone or another device. Choose an API model instead.",
};
const SLOT_CHANGED: Words = {
  zh: "Pi 当前已切换到另一个登录，原来选定的模型不再属于这个登录；请在设置中重新选择模型或切回原来的登录。",
  en: "Pi is now on a different sign-in, so the chosen model no longer belongs to it. Choose another model or switch back in the settings.",
};
const MODEL_GONE: Words = {
  zh: "所选模型已不在当前 Pi 登录的可用列表中，请换一个模型或重新检查 Pi。",
  en: "The chosen model is no longer listed for the current Pi sign-in. Choose another model or check Pi again.",
};
const BAD_LEVEL: Words = {
  zh: "当前的思考档位不适用于这个模型，请换一个档位。",
  en: "This thinking level isn’t offered by the model. Choose one that it supports.",
};
const NO_PICTURES: Words = {
  zh: "这个 Pi 模型不能读取图片，请去掉图片或换一个支持图片的模型。",
  en: "This Pi model can’t read pictures. Remove the pictures or choose a model that reads them.",
};

const MAX_MODEL_NAME = 200;
type Seen = Pick<Look, "get" | "all">;

function prefixed(slot: number, models: readonly ProgramModel[], stripProvider: boolean): readonly ProgramModel[] {
  return models.flatMap(one => {
    if (one.model === OWN_MODEL) return [];
    const model = piModel(slot, one.model);
    if (model.length > MAX_MODEL_NAME) return [];
    const provider = piProvider(one.model), suffix = provider ? ` (${provider})` : "";
    const name = stripProvider && suffix && one.name.endsWith(suffix) ? one.name.slice(0, -suffix.length) : one.name;
    return [{ ...one, model, name }];
  });
}

function accountOf(known: Programs, seen: Seen): { readonly account: PiAccount; readonly program: ProgramSummary; readonly slot: number } | null {
  if (!known.canRunHere) return null;
  const program = known.about("pi", seen), details = known.piDetails(seen);
  if (!details) return null;
  const { slot } = details.profile, plan = planAt(details.profile), label = profileName(details.profile).slice(0, 60);
  const blocked = !program.connected
    ? null
    : program.signIn === "out"
      ? { why: "program-signed-out", says: program.says }
      : null;
  if (!program.connected) return null;
  return {
    slot,
    program,
    account: {
      slot,
      provider: `pi-${slot}`,
      account: piAccount(program.notice.id),
      label,
      receives: piReceives(plan),
      notice: program.notice.says,
      models: blocked ? [] : prefixed(slot, program.models, !!plan),
      blocked,
    },
  };
}

function sealOf(program: ProgramSummary, slot: number, rawModel: string, thinking: string | null): string {
  return digest(JSON.stringify(["own-pi", program.executable, program.version, program.notice.id, slot, rawModel, thinking]));
}

export function ownPiOf(context: Context, known: Programs, starts: Starts, harness: Harness): OwnPi {
  const whyNot = (seen: Seen, { model, level, pictures }: { readonly model: string; readonly level?: string | null | undefined; readonly pictures?: number | undefined }) => {
    if (!known.canRunHere) return { why: "program-desktop-only", says: DESKTOP_ONLY };
    const parsed = piModelOf(model);
    if (!parsed) return { why: "program-model-gone", says: MODEL_GONE };
    const program = known.about("pi", seen), details = known.piDetails(seen);
    if (!details || !program.connected) return { why: program.signIn === "out" ? "program-signed-out" : "program-disconnected", says: program.says };
    if (program.signIn === "out") return { why: "program-signed-out", says: program.says };
    if (details.profile.slot !== parsed.slot) return { why: "program-slot-changed", says: SLOT_CHANGED };
    const chosen = program.models.find(one => one.model === parsed.model);
    if (!chosen || chosen.blocked) return { why: "program-model-gone", says: chosen?.blocked ?? MODEL_GONE };
    if (level && !chosen.levels.includes(level)) return { why: "no-level", says: BAD_LEVEL };
    if (pictures && pictures > 0 && !chosen.sees) return { why: "pictures", says: NO_PICTURES };
    return null;
  };

  return {
    get blocked(): Words | null { return known.canRunHere ? null : DESKTOP_ONLY; },

    accounts(seen: Seen): readonly PiAccount[] {
      const found = accountOf(known, seen);
      return found ? [found.account] : [];
    },

    whyNot,

    terms(ask: Ask, wish: { readonly model: string; readonly thinking: string | null }, remote = false): Terms {
      if (!known.canRunHere) throw cannot("no-home", DESKTOP_ONLY);
      if (ask.asker !== context.me || ask.to.person !== context.me) throw cannot("not-trusted", OWN_ONLY);
      if (remote || ask.wish.at || context.get(requests, ask.request)?.from) throw cannot("not-trusted", THIS_COMPUTER_ONLY);
      const parsed = piModelOf(wish.model);
      if (!parsed) throw cannot("unavailable", MODEL_GONE);
      const blocked = whyNot(context, { model: wish.model, level: wish.thinking });
      if (blocked) throw cannot("unavailable", blocked.says);
      const program = known.about("pi", context), details = known.piDetails(context)!;
      const provider = piProvider(parsed.model);
      const destination = piCompany(provider) ?? (provider || profileName(details.profile));
      return {
        model: wish.model,
        thinking: wish.thinking,
        account: piAccount(program.notice.id),
        destination,
        seal: sealOf(program, parsed.slot, parsed.model, wish.thinking),
      };
    },

    async answer(errand: PiErrand): Promise<{ readonly text: string } | { readonly why: Why }> {
      const { handoff, says, tools, may, question, say } = errand;
      const { ask, terms, signal } = handoff;
      if (!known.canRunHere) return { why: "rule" };
      if (ask.asker !== context.me || ask.to.person !== context.me) return { why: "rule" };
      if (ask.wish.at || context.get(requests, handoff.request)?.from) return { why: "rule" };
      const parsed = piModelOf(terms.model);
      if (!parsed) return { why: "changed" };
      const program = known.about("pi", context), details = known.piDetails(context);
      if (!details || !program.connected || !program.executable || details.profile.slot !== parsed.slot) return { why: "changed" };
      if (program.signIn === "out") return { why: "signed-out" };
      const chosen = program.models.find(one => one.model === parsed.model);
      if (!chosen || chosen.blocked || sealOf(program, parsed.slot, parsed.model, terms.thinking) !== terms.seal) return { why: "changed" };
      if (errand.pictures && !chosen.sees) return { why: "pictures" };
      const folder = await known.preparePi(program.executable, signal);
      if (folder === null) return { why: "signed-out" };
      const launch: Launch = {
        kind: "pi",
        executable: program.executable,
        folder,
        model: parsed.model,
        thinking: terms.thinking,
        voice: { says, tools },
      };
      const stands = (): boolean => {
        const now = known.about("pi", context), nowDetails = known.piDetails(context);
        return now.connected && now.signIn !== "out" && now.executable === launch.executable
          && !!nowDetails && nowDetails.profile.slot === parsed.slot && nowDetails.folder === folder
          && piAccount(now.notice.id) === terms.account
          && now.models.some(model => model.model === parsed.model);
      };
      const heard = await converse(context, {
        handoff,
        launch,
        harness,
        starts,
        may,
        stands,
        question: async () => {
          const asked = await question();
          if ("why" in asked) return asked;
          if (asked.pictures?.length && !chosen.sees) return { why: "pictures" };
          return asked;
        },
        say,
      });
      return heard.kind === "failed" ? { why: heard.why } : { text: heard.text };
    },
  };
}
