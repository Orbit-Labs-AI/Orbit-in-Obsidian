import { inboxModule } from "../../contracts/inbox.ts";
import { checkBanners, confirmTest, here, openSystemSettings, rememberTold, states, steps, testBanner, thisDevice } from "../../contracts/notify.ts";
import type { Banners } from "../../contracts/services.ts";
import { Refusal, type Context, type Lines, type Of, type Watch } from "../../kernel/index.ts";

type State = keyof typeof states;
const wording = {
  yes: { zh: "看到了", en: "I saw it" },
  no: { zh: "没看到", en: "I didn’t see it" },
  try: { zh: "发送测试横幅", en: "Send a test banner" },
  test: { zh: "测试横幅", en: "Test banner" },
  sent: { zh: "已发送测试横幅", en: "Test banner sent" },
  example: { zh: "这是一条测试横幅，点按它即可确认横幅能正常显示。", en: "This is a test banner. Press it to confirm that banners are visible." },
};

function status(look: Pick<Watch, "get">, system?: Banners): State {
  if (!system) return "none";
  if (system.state !== "allowed") return system.state;
  const saved = look.get(here, thisDevice);
  return saved?.refused ? "refused" : saved?.test ?? "untried";
}

export const help = (system: Banners) => steps[system.os];

export function check(context: Context, system?: Banners) {
  function answer(eye: Pick<Watch, "get">): Of<typeof checkBanners.output> {
    const state = status(eye, system);
    return {
      state, says: context.say(states[state]), inbox: context.isOn(inboxModule),
      ...(system && ["blocked", "refused", "missed"].includes(state) && { helps: context.say(help(system)) }),
    };
  }
  const lines: Lines = (stay, show) => stay.live(here, {}, () => {
    const state = status(stay, system);
    if (state === "sent") return show([{
      kind: "state", id: "notify.confirm", tone: "busy", name: wording.sent, says: states.sent,
      act: { by: confirmTest, input: { seen: true }, name: wording.yes },
      or: [{ by: confirmTest, input: { seen: false }, name: wording.no }],
    }]);
    const guidance = system && (state === "blocked" || state === "refused" || state === "missed") ? help(system) : null;
    const settings = guidance && system?.openSettings ? [{ by: openSystemSettings, input: {}, name: openSystemSettings.name }] : [];
    const [act, ...or] = [...settings, ...system ? [{ by: testBanner, input: {}, name: wording.try }] : []];
    show([{
      kind: "state", id: "notify.state", tone: guidance ? "warn" : state === "seen" ? "good" : "off", name: wording.test,
      says: guidance ? { zh: states[state].zh + guidance.zh, en: states[state].en + " " + guidance.en } : states[state],
      ...act && { act, or },
    }]);
  });
  return {
    lines,
    operations: {
      checkBanners: (_: unknown, eye: Pick<Watch, "get">) => answer(eye),
      testBanner: {
        async run() {
          if (!system) throw new Refusal("off", states.none);
          if (system.state === "undecided") await system.ask();
          let seen = false;
          const accepted = system.state === "allowed" && await system.show({
            title: "Orbit", body: context.say(wording.example), tag: "notify.test:" + context.device,
            pressed() {
              seen = true;
              context.work.once("confirmed", "now", async caller => { await caller.call(confirmTest, { seen: true }); }, context.own);
            },
          }, context.signal);
          await context.own.call(rememberTold, { told: [], refused: !accepted, ...(accepted && { test: seen ? "seen" : "sent" }) });
          return { state: status(context.own, system) };
        },
      },
      openSystemSettings: {
        async run() {
          if (!system?.openSettings) throw new Refusal("off", system ? help(system) : states.none);
          await system.openSettings();
        },
      },
    },
  };
}
