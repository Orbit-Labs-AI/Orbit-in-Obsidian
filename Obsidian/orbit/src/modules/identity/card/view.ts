import { cardLines, getCard, identityChanged, openIdentity, type CardLine, type CardLineData, type CardOf, type CardShown } from "../../../contracts/identity.ts";
import type { Draw, Item } from "../../../kernel/index.ts";
import { ActionRow, AlertBar, asWritten, Button, confirm, Disclosure, FailedState, fill, h, LoadingState, mount, pair, SettingIntro, state, type From } from "../../../ui/index.ts";
import { W } from "./words.ts";

export const drawCard: Draw = (screen, stay) => {
  screen.el.classList.add("orbit-identity-card");
  mount(screen, stay, surface => {
    const of = screen.input as CardOf, turn = state(0);
    const card = surface.answer<CardShown>(getCard, () => { turn.value; return of; }), ways = surface.items<Item<CardLineData, CardLine>>(cardLines);
    stay.on(identityChanged, () => { turn.value += 1; });
    surface.life.effect(() => { const now = card.value.value; if (now) surface.title(asWritten(now.name)); });
    const go = async (open: PromiseLike<unknown>) => { await open; screen.close(); };
    return () => {
      const now = card.value.value;
      if (!now) return card.error.value ? h(FailedState, { cause: W.failed, density: "inline", retry: { label: W.again, onPress: () => { turn.value += 1; } } }) : h(LoadingState, { shape: "text", count: 2 });
      const lines = now.lines.flatMap(({ id, says, input }) => {
        const way = ways.value.find(one => one.id === id);
        if (!way) return [];
        const { opens, confirm: ask } = way.data, label = asWritten(says);
        const open = ({ event }: From) => go(stay.call(opens, input, { press: screen.pressed(event) }));
        const onPress = ask ? confirm({
          title: fill(pair(ask.title), { name: now.name }), says: pair(ask.says), tone: "main",
          act: { label, onPress: open },
        }) : open;
        return [{ id, label, onPress }];
      });
      const because = [
        ...now.because.map(words => h(SettingIntro, { key: words, text: asWritten(words) })),
        h(ActionRow, { key: "devices", label: W.toDevices }, [h(Button, { key: "open", label: W.toDevices, onPress: () => go(stay.call(openIdentity, now.source ? { source: now.source } : {})) })]),
      ];
      return [
        now.says === null ? null : h(SettingIntro, { key: "says", text: asWritten(now.says) }),
        now.missing[0] ? h(AlertBar, { key: "missing", tone: "warn", text: fill(W.missing, { why: now.missing[0].why }), exits: [{ label: W.again, onPress: () => { turn.value += 1; } }] }) : null,
        lines.length > 0 && h(ActionRow, { key: "lines", label: asWritten(now.name) },
          lines.map(({ id, label, onPress }, at) => h(Button, { key: id, label, tone: at ? "quiet" : "main", onPress }))),
        lines.length > 0 ? h(Disclosure, { key: "why", label: W.whyTitle, place: "identity.card.why", folds: [{ id: "why", says: W.whyTitle, draw: () => because }] }) : because,
      ];
    };
  });
};
