import {
  align,
  cardModule,
  cardWidth,
  colorScheme,
  dateFormat,
  density,
  mediaHeight,
  showIn,
  xCommunityNotes,
  xCounts,
  xCoverSensitive,
  xMedia,
  xPlayHere,
  xPreviews,
  xQuotes,
  xReplyTo,
  type CardRef,
  type XCardData,
} from "../../contracts/card.ts";
import { settingRows, type Setting, type SettingRows } from "../../contracts/config.ts";
import { updateSettings, type Draw, type Json, type Screen, type Stay } from "../../kernel/index.ts";
import {
  Button,
  component,
  h,
  LoadingState,
  mount,
  Native,
  s,
  SettingIntro,
  SettingSheet,
  state,
  toast,
  type Child,
  type Language,
  type Live,
  type Words,
} from "../../ui/index.ts";
import { drawCard } from "./draw/index.ts";
import { cardLook, lookSettings } from "./look.ts";
import type { CardDrawing, CardPicture } from "./parts.ts";

const LOOK_GROUP = [showIn, density, cardWidth, mediaHeight, align, colorScheme, dateFormat] as const;
const X_GROUP = [xMedia, xPlayHere, xCoverSensitive, xQuotes, xPreviews, xCommunityNotes, xReplyTo, xCounts] as const;
const DIALOG_SETTINGS = [...LOOK_GROUP, ...X_GROUP] as const;

const SAMPLE_REF: CardRef = {
  id: "x:sample",
  provider: "x",
  key: "sample",
  url: "https://x.com/orbitlabs/status/1001",
};

const SAMPLE_MEDIA_URL = "https://pbs.twimg.com/media/orbit-sample-photo.svg";
const SAMPLE_AVATAR_URL = "https://pbs.twimg.com/profile_images/orbit-sample-avatar.svg";

const svgDataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const SAMPLE_MEDIA_SRC = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90" width="160" height="90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1d9bf0"/><stop offset="1" stop-color="#6c5ce7"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/><circle cx="122" cy="28" r="14" fill="#ffffff" opacity="0.28"/><path d="M0 72 Q52 46 102 64 T160 58 V90 H0 Z" fill="#ffffff" opacity="0.32"/></svg>',
);

const SAMPLE_AVATAR_SRC = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><rect width="64" height="64" rx="32" fill="#1d9bf0"/><circle cx="32" cy="32" r="15" fill="none" stroke="#ffffff" stroke-width="5"/></svg>',
);

function samplePost(language: Language): XCardData {
  const zh = language === "zh";
  return {
    kind: "x",
    v: 2,
    id: "1001",
    url: SAMPLE_REF.url,
    site: "X",
    title: zh ? "示例帖子" : "Sample post",
    description: zh ? "修改下方任意选项，卡片会立即更新。" : "Change any setting below to see the card update at once.",
    picture: SAMPLE_MEDIA_URL,
    icon: "",
    author: zh ? "示例作者" : "Sample Author",
    date: "2026-12-29T09:30:00Z",
    lang: language,
    created: "2026-12-29T09:30:00Z",
    user: {
      name: zh ? "示例作者" : "Sample Author",
      handle: "sample",
      avatar: SAMPLE_AVATAR_URL,
      square: false,
      badge: "blue",
    },
    replyTo: ["orbitlabs"],
    segments: [{
      text: zh
        ? "这是一张链接卡片预览。修改下方设置时，这里的样式和已打开的笔记都会立即更新。"
        : "This is a live link card preview. Any change below updates both this sample and open notes at once.",
    }],
    note: false,
    sensitive: true,
    media: [{
      kind: "photo",
      src: SAMPLE_MEDIA_URL,
      href: SAMPLE_REF.url,
      alt: zh ? "示例配图" : "Sample media",
      w: 1600,
      h: 900,
    }],
    card: {
      kind: "poll",
      final: true,
      choices: [
        { label: zh ? "实时预览" : "Live Preview", votes: 68, image: "" },
        { label: zh ? "阅读视图" : "Reading view", votes: 32, image: "" },
      ],
    },
    article: null,
    quote: {
      kind: "x",
      v: 2,
      id: "1000",
      url: "https://x.com/orbitlabs/status/1000",
      site: "X",
      title: "",
      description: "",
      picture: "",
      icon: "",
      author: "Orbit Labs",
      date: "2026-12-28T15:00:00Z",
      lang: language,
      created: "2026-12-28T15:00:00Z",
      user: { name: "Orbit Labs", handle: "orbitlabs", avatar: SAMPLE_AVATAR_URL, square: false, badge: "blue" },
      replyTo: [],
      segments: [{ text: zh ? "引用帖子随“引用的帖子”开关即时显示或隐藏。" : "Quoted posts follow the Quoted posts toggle immediately." }],
      note: false,
      sensitive: false,
      media: [],
      card: null,
      article: null,
      quote: null,
      communityNote: null,
      edited: false,
      latest: null,
      replies: null,
      likes: null,
    },
    communityNote: {
      title: zh ? "读者补充了背景信息" : "Readers added context",
      href: null,
      segments: [{ text: zh ? "社区附注随下方勾选即时显示或隐藏。" : "Community notes follow the toggle below immediately." }],
    },
    edited: false,
    latest: null,
    replies: 12,
    likes: 345,
  };
}

function samplePicture(url: string): Live<CardPicture> {
  const src = url === SAMPLE_AVATAR_URL ? SAMPLE_AVATAR_SRC : SAMPLE_MEDIA_SRC;
  return state<CardPicture>({ is: "shown", src });
}

const SettingSlot = component({
  id: "card-look-setting",
  name: ["卡片设置项", "Card setting row"],
  purpose: ["通过设置模块绘制单项卡片设置。", "Mounts one declared card setting through the config renderer."],
  props: {
    rows: s.own<SettingRows>(),
    setting: s.own<Setting>(),
    as: s.choice("lines", "checks"),
    onChanged: s.own<() => void>(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { rows, setting, as, onChanged } = ui.props.peek();
  const draw = rows.draw(setting, { as, feature: cardModule.name, onChanged });
  return () => h(Native, {
    mount: (holder, life) => {
      const stop = draw(holder);
      life.own(stop);
    },
  });
});

const LookDialogView = component({
  id: "card-look-dialog",
  name: ["链接卡片的样子", "How link cards look"],
  purpose: ["预览并调整链接卡片的外观与 X 帖子显示项。", "Previews and adjusts link card appearance and X post display options."],
  props: {
    screen: s.own<Screen>(),
    stay: s.own<Stay>(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { stay } = ui.props.peek();
  const look = state(cardLook(stay));
  const shownIn = state(stay.setting(showIn));
  const rows = state<SettingRows | null>(null);
  const revision = state(0);
  const resetting = state(false);

  const sync = () => {
    look.value = cardLook(stay);
    shownIn.value = stay.setting(showIn);
    revision.value += 1;
  };

  ui.life.own(stay.settings(DIALOG_SETTINGS, sync));
  ui.life.own(stay.items(settingRows, items => {
    const one = items[0];
    if (!one) {
      rows.value = null;
      return;
    }
    if (one.code) {
      rows.value = one.code;
      return;
    }
    void one.load().then(code => {
      if (!ui.life.ended) rows.value = code;
    }, error => {
      if (!ui.life.ended) ui.ground.report(error);
    });
  }));

  const resettableFor = (renderer: SettingRows) => {
    const person: Record<string, Json> = {};
    const device: Record<string, Json> = {};
    let anyLocked = false;
    for (const item of DIALOG_SETTINGS) {
      const exp = renderer.explain(item as unknown as Setting);
      if (exp.locked) { anyLocked = true; continue; }
      if (exp.from !== "person" && exp.from !== "device") continue;
      if (exp.from === "device") device[item.id] = null;
      else person[item.id] = null;
    }
    return { person, device, anyLocked };
  };

  const resetAll = async () => {
    const renderer = rows.peek();
    if (!renderer || resetting.peek()) return;
    const { person, device } = resettableFor(renderer);
    const hasPerson = Object.keys(person).length > 0;
    const hasDevice = Object.keys(device).length > 0;
    if (!hasPerson && !hasDevice) return;
    resetting.value = true;
    try {
      if (hasPerson) await stay.call(updateSettings, { set: person, for: "person" });
      if (hasDevice) await stay.call(updateSettings, { set: device, for: "device" });
      sync();
    } catch (error) {
      ui.ground.report(error);
      toast(ui.ground, { text: ["未能恢复默认设置，可以再试一次。", "Could not restore defaults. You can try again."], tone: "crit" });
    } finally {
      resetting.value = false;
    }
  };

  return (): Child => {
    void revision.value;
    const renderer = rows.value;
    const language = ui.host.language.value;
    const drawing: CardDrawing = {
      ref: SAMPLE_REF,
      face: { is: "card", data: samplePost(language), isOld: false, isRenewing: false },
      look: look.value,
      on: "screen",
      ownWidth: null,
      picture: samplePicture,
      does: {},
    };

    if (!renderer) {
      return [
        drawCard(drawing),
        h(LoadingState, { kind: "line" }),
      ];
    }

    const { person, device, anyLocked } = resettableFor(renderer);
    const canReset = Object.keys(person).length > 0 || Object.keys(device).length > 0;
    const blocked: Words | undefined = resetting.value
      ? ["正在恢复默认…", "Restoring defaults…"]
      : canReset
        ? undefined
        : anyLocked
          ? ["当前设置已由团队锁定", "Current settings are locked by the team"]
          : ["当前已是默认设置", "Already at default settings"];

    return h(
      SettingSheet,
      {
        act: h(Button, {
          label: ["恢复默认", "Restore defaults"],
          ...(blocked ? { blocked } : {}),
          onPress: () => { void resetAll(); },
        }),
      },
      shownIn.value === "off" && h(SettingIntro, {
        text: ["当前设置为只显示链接，下方仅预览卡片外观。", "Links are currently set to plain links; below is a style preview."],
      }),
      drawCard(drawing),
      ...LOOK_GROUP.map(item => h(SettingSlot, {
        key: item.id,
        rows: renderer,
        setting: item as unknown as Setting,
        as: "lines",
        onChanged: sync,
      })),
      h(SettingIntro, { text: ["X 帖子卡片显示的内容", "What cards of X posts show"] }),
      ...X_GROUP.map(item => h(SettingSlot, {
        key: item.id,
        rows: renderer,
        setting: item as unknown as Setting,
        as: "checks",
        onChanged: sync,
      })),
    );
  };
});

export const drawLookDialog: Draw = (screen, stay) => {
  mount(screen, stay, () => h(LookDialogView, { screen, stay }));
};
