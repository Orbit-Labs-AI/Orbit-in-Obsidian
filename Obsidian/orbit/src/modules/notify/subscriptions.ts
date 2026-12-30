import { openItem } from "../../contracts/detail.ts";
import { fileRegister, registerChanged, type FileRegister } from "../../contracts/document.ts";
import { subscriptionsDialog } from "../../contracts/notify.ts";
import { setSubscription, subscriptionKey, subscriptionSubject, subscriptions, topic, type SubscriptionSubject } from "../../contracts/subscriptions.ts";
import { filesChanged, type Context, type Draw, type Lines, type Stay } from "../../kernel/index.ts";
import { ActionRow, asWritten, Button, EmptyState, h, ItemLink, mount, pair, screens, SettingSection, state } from "../../ui/index.ts";

type List = { follow: SubscriptionSubject[]; mute: SubscriptionSubject[] };

function watch(stay: Stay, show: (items: List) => void) {
  let files: FileRegister | undefined;
  const read = () => {
    const items: List = { follow: [], mute: [] };
    for (const row of stay.all(subscriptions)) {
      const target = topic(row), { mode } = row.choice;
      if (mode === "normal" || !row.$.private || !target || subscriptionKey(stay.me, target) !== row.key) continue;
      const value = subscriptionSubject(stay, row, files);
      if (value) items[mode].push(value);
    }
    show(items);
  };
  const stop = [
    stay.items(fileRegister, all => { files = all[0]?.code; read(); }),
    stay.live(subscriptions, {}, read), stay.rights(read),
  ];
  stay.on(registerChanged, read);
  stay.on(filesChanged, change => { if (change.moved.length || change.files.some(file => file.is !== "changed")) read(); });
  return () => { for (const end of stop) end(); };
}

export const following: Lines = (stay, show) => watch(stay, items => {
  const follow = items.follow.length, mute = items.mute.length;
  show([{
    kind: "row", id: "notify.following", name: subscriptionsDialog.name,
    what: {
      zh: "在笔记、任务、项目或决策的菜单里选择。关注与静音仅在此设备上生效，直接问你的事不受静音影响。",
      en: "Choose Follow or Mute in the menu of a note, task, project or decision. Your choices apply on this device only. Direct requests still arrive.",
    },
    ...follow + mute > 0 && { control: {
      words: { zh: `关注 ${follow} · 静音 ${mute}`, en: `Following ${follow} · Muted ${mute}` },
      act: { opens: subscriptionsDialog, name: subscriptionsDialog.name },
    } },
  }]);
});

export const followed = (context: Context): Draw => (screen, stay) => {
  mount(screen, stay, ({ title, life }) => {
    title(pair(subscriptionsDialog.name));
    const items = state<List>({ follow: [], mute: [] });
    life.own(watch(stay, next => { items.value = next; }));
    const section = (mode: keyof List) => {
      const rows = items.value[mode], follow = mode === "follow";
      return rows.length > 0 && h(SettingSection, { title: follow ? ["关注", "Following"] : ["静音", "Muted"] },
        ...rows.map(({ input, kind, title }) => h(ActionRow, { key: topic(input)!, label: asWritten(title),
          end: h(Button, { label: follow ? ["取消关注", "Unfollow"] : ["取消静音", "Unmute"], onPress: ({ event }) =>
            stay.call(setSubscription, { ...input, mode: "normal" }, { press: screen.pressed(event) }) }),
        }, h(ItemLink, { to: kind, title, hang: true, onOpen: async beside => {
          if (input.item) await stay.call(openItem, { item: input.item, beside });
          else await context.use(screens).notes.show(input.path!, undefined, { fresh: beside });
        } }))));
    };
    return () => !items.value.follow.length && !items.value.mute.length
      ? h(EmptyState, { reason: ["没有关注或静音的条目", "No followed or muted items"] })
      : [section("follow"), section("mute")];
  });
};
