import { cardModule } from "../../../src/contracts/card.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import type { Web, WebRequest, WebResponse } from "../../../src/contracts/services.ts";

export const cards = [
  { of: docmodelModule, load: () => import("../../../src/modules/docmodel/index.ts") },
  { of: cardModule, load: () => import("../../../src/modules/card/index.ts") },
];

const codePoints = (text: string) => Array.from(text).length;

export function span(text: string, needle: string): [number, number] {
  const offset = text.indexOf(needle);
  if (offset < 0) throw new Error(`"${needle}" not in fixture text`);
  const start = codePoints(text.slice(0, offset));
  return [start, start + codePoints(needle)];
}

export const user = {
  name: "Sample Author",
  screen_name: "sample",
  is_blue_verified: true,
  profile_image_shape: "Circle",
  profile_image_url_https: "https://pbs.twimg.com/profile_images/1/sample_normal.jpg",
};

const entityText =
  "Ship it 🚀 &amp; read the notes @Sample_Dev #Release #Выпуск $TSLA https://t.co/notes00001 https://t.co/media00001";

export const entities = {
  __typename: "Tweet",
  id_str: "1001",
  lang: "en",
  created_at: "2026-10-04T15:43:23.000Z",
  favorite_count: 3105,
  conversation_count: 461,
  display_text_range: [0, codePoints(entityText) + 1],
  text: entityText,
  user,
  entities: {
    urls: [{
      url: "https://t.co/notes00001",
      expanded_url: "https://example.com/notes?x=1",
      display_url: "example.com/notes?x=1",
      indices: span(entityText, "https://t.co/notes00001"),
    }],
    user_mentions: [{ screen_name: "sample_dev", indices: span(entityText, "@Sample_Dev") }],
    hashtags: [
      { text: "Release", indices: span(entityText, "#Release") },
      { text: "Выпуск", indices: span(entityText, "#Выпуск") },
    ],
    symbols: [{ text: "TSLA", indices: span(entityText, "$TSLA") }],
    media: [{ url: "https://t.co/media00001", indices: span(entityText, "https://t.co/media00001") }],
  },
  mediaDetails: [{
    type: "photo",
    media_url_https: "https://pbs.twimg.com/media/SAMPLE1.jpg",
    expanded_url: "https://x.com/sample/status/1001/photo/1",
    ext_alt_text: "A sample chart",
    original_info: { width: 1932, height: 1302, focus_rects: [] },
  }],
};

const replyText = "@alice @bob Thanks, both!";
export const reply = {
  __typename: "Tweet",
  id_str: "1002",
  text: replyText,
  display_text_range: [11, codePoints(replyText)],
  in_reply_to_screen_name: "alice",
  user,
  entities: {
    user_mentions: [
      { screen_name: "alice", indices: span(replyText, "@alice") },
      { screen_name: "bob", indices: span(replyText, "@bob") },
    ],
  },
};

const cardText = "Release notes are out https://t.co/card000001";
export const linkCard = {
  __typename: "Tweet",
  id_str: "1003",
  text: cardText,
  display_text_range: [0, codePoints(cardText)],
  user,
  entities: {
    urls: [{
      url: "https://t.co/card000001",
      expanded_url: "https://example.com/blog/release",
      display_url: "example.com/blog/release",
      indices: span(cardText, "https://t.co/card000001"),
    }],
  },
  card: {
    name: "summary_large_image",
    url: "https://t.co/card000001",
    binding_values: {
      title: { string_value: "Release notes" },
      description: { string_value: "Everything that changed." },
      vanity_url: { string_value: "example.com" },
      photo_image_full_size_large: {
        image_value: { url: "https://pbs.twimg.com/card_img/1/abc?format=jpg&name=800x419", width: 800, height: 419 },
      },
    },
  },
};

export const poll = {
  __typename: "Tweet",
  id_str: "1004",
  text: "Which one?",
  display_text_range: [0, 10],
  user,
  entities: {},
  card: {
    name: "poll3choice_text_only",
    url: "card://1004",
    binding_values: {
      choice1_label: { string_value: "Red" },
      choice1_count: { string_value: "41476" },
      choice2_label: { string_value: "Blue" },
      choice2_count: { string_value: "57063" },
      choice3_label: { string_value: "Green" },
      choice3_count: { string_value: "0" },
      counts_are_final: { boolean_value: true },
    },
  },
};

const quotedText = "Charts &amp; notes inside";
export const quote = {
  __typename: "Tweet",
  id_str: "1005",
  text: "Worth a read",
  display_text_range: [0, 12],
  user,
  entities: {},
  quoted_tweet: {
    id_str: "1006",
    text: quotedText,
    display_text_range: [0, codePoints(quotedText)],
    user: { ...user, name: "Quoted Author", screen_name: "quoted", verified_type: "Business", profile_image_shape: "Square" },
    entities: {},
    mediaDetails: [
      { type: "photo", media_url_https: "https://pbs.twimg.com/media/Q1.jpg", original_info: { width: 3840, height: 2160 } },
      { type: "photo", media_url_https: "https://pbs.twimg.com/media/Q2.jpg", original_info: { width: 1805, height: 1015 } },
    ],
  },
};

export const media = {
  __typename: "Tweet",
  id_str: "1007",
  text: "Clips",
  display_text_range: [0, 5],
  user,
  entities: {},
  mediaDetails: [
    {
      type: "video",
      media_url_https: "https://pbs.twimg.com/amplify_video_thumb/1/img/poster.jpg",
      original_info: { width: 0, height: 0 },
      video_info: {
        aspect_ratio: [9, 16],
        duration_millis: 44033,
        variants: [
          { content_type: "application/x-mpegURL", url: "https://video.twimg.com/pl/v.m3u8" },
          { bitrate: 10368000, content_type: "video/mp4", url: "https://video.twimg.com/vid/1080x1920/v.mp4" },
          { bitrate: 632000, content_type: "video/mp4", url: "https://video.twimg.com/vid/320x568/v.mp4" },
          { bitrate: 2176000, content_type: "video/mp4", url: "https://video.twimg.com/vid/720x1280/v.mp4" },
        ],
      },
    },
    {
      type: "animated_gif",
      media_url_https: "https://pbs.twimg.com/tweet_video_thumb/G.jpg",
      original_info: { width: 480, height: 480 },
      video_info: { aspect_ratio: [1, 1], variants: [{ bitrate: 0, content_type: "video/mp4", url: "https://video.twimg.com/tweet_video/G.mp4" }] },
    },
    { type: "photo", media_url_https: "https://evil.example.com/x.jpg", original_info: { width: 10, height: 10 } },
  ],
};

export const note = {
  __typename: "Tweet",
  id_str: "1008",
  text: "A long post that X truncates in the syndication data and",
  display_text_range: [0, 57],
  note_tweet: { id: "Tm90ZVR3ZWV0" },
  user,
  entities: {},
};

export const tombstone = { __typename: "TweetTombstone", tombstone: { text: { text: "This Post is unavailable." } } };
export const wrapped = { __typename: "TweetWithVisibilityResults", tweet: { ...reply, id_str: "1009" } };

export const article = {
  __typename: "Tweet",
  id_str: "1010",
  text: "Our long read https://t.co/article001",
  display_text_range: [0, 37],
  user,
  entities: {
    urls: [{
      url: "https://t.co/article001",
      expanded_url: "http://x.com/i/article/2100217797129240576",
      display_url: "x.com/i/article/2100…",
      indices: [14, 37],
    }],
  },
  article: {
    rest_id: "2100217797129240576",
    title: "Introducing the Sample Institute ",
    preview_text: "We are on the cusp of something new.",
    cover_media: { media_info: { original_img_url: "https://pbs.twimg.com/media/COVER.png", original_img_width: 1343, original_img_height: 537 } },
  },
};

const noteText = "Context 🔎 matters. See x.com/sample/s… for the source.";
const noteLink = "x.com/sample/s…";
const utf16 = noteText.indexOf(noteLink);
const points = Array.from(noteText.slice(0, utf16)).length;
export const communityNote = (pointIndices: boolean) => ({
  __typename: "Tweet",
  id_str: "1011",
  text: "Claim",
  display_text_range: [0, 5],
  user,
  entities: {},
  birdwatch_pivot: {
    destinationUrl: "https://twitter.com/i/birdwatch/n/2107916161027555782",
    title: "Readers added context they thought people might want to know",
    shorttitle: "Readers added context",
    subtitle: {
      text: noteText,
      entities: [{
        fromIndex: pointIndices ? points : utf16,
        toIndex: (pointIndices ? points : utf16) + (pointIndices ? Array.from(noteLink).length : noteLink.length),
        ref: { url: { url: "https://t.co/notelink01", urlType: "ExternalUrl" } },
      }],
    },
  },
});

export const quoteGone = {
  __typename: "Tweet",
  id_str: "1012",
  text: "Look at this",
  display_text_range: [0, 12],
  user,
  entities: {},
  quoted_tweet: { __typename: "TweetTombstone", tombstone: {} },
};

export const staleEdit = {
  __typename: "Tweet",
  id_str: "1013",
  text: "First draft",
  display_text_range: [0, 11],
  user,
  entities: {},
  isEdited: true,
  isStaleEdit: true,
  edit_control: { edit_tweet_ids: ["1013", "1014", "1015"] },
};

export const player = {
  __typename: "Tweet",
  id_str: "1016",
  text: "Watch https://t.co/video00001",
  display_text_range: [0, 29],
  user,
  entities: { urls: [{ url: "https://t.co/video00001", expanded_url: "https://www.youtube.com/watch?v=abc", display_url: "youtube.com/watch?v=abc", indices: [6, 29] }] },
  card: {
    name: "player",
    url: "https://t.co/video00001",
    binding_values: {
      title: { string_value: "A video" },
      player_image_large: { image_value: { url: "https://pbs.twimg.com/card_img/2/p?format=jpg&name=800x450", width: 1280, height: 720 } },
    },
  },
};

const quoteLinkText = "Worth a read https://t.co/quote00001";
export const quoteLink = {
  ...quote,
  id_str: "1017",
  text: quoteLinkText,
  display_text_range: [0, codePoints(quoteLinkText)],
  entities: {
    urls: [{
      url: "https://t.co/quote00001",
      expanded_url: "https://x.com/quoted/status/1006",
      display_url: "x.com/quoted/status/1006",
      indices: span(quoteLinkText, "https://t.co/quote00001"),
    }],
  },
};

export const noteWith = (text: string, from: number, to: number) => ({
  __typename: "Tweet",
  id_str: "1018",
  text: "Claim",
  display_text_range: [0, 5],
  user,
  entities: {},
  birdwatch_pivot: {
    shorttitle: "Readers added context",
    destinationUrl: "https://x.com/i/birdwatch/n/1",
    subtitle: { text, entities: [{ fromIndex: from, toIndex: to, ref: { url: { url: "https://t.co/notelink02" } } }] },
  },
});

export const legacyTeamCache = {
  v: 3,
  entries: {
    "github:issue:book/test#7": {
      data: {
        v: 1,
        kind: "issue",
        repo: "Book/Test",
        number: 7,
        title: "Late",
        state: "open",
        author: "Author",
        updated: "2024-02-13",
      },
      public: true,
      fetched: 1707800000000,
      used: 1707800005000,
      etag: "tag1",
    },
    "github:repo:book/test": {
      data: {
        v: 1,
        kind: "repo",
        repo: "Book/Test",
        title: "Book/Test",
        text: "A project",
        stars: 21,
        language: "Java",
      },
      public: true,
      fetched: 1707800000000,
      used: 1707800004000,
      etag: "tag1",
    },
    "github:issue:secret/private#9": {
      data: {
        v: 1,
        kind: "issue",
        repo: "Secret/Private",
        number: 9,
        title: "Unverified",
        state: "open",
        author: "Ops",
        updated: "2024-02-14",
      },
      fetched: 1707800000000,
      used: 1707800006000,
    },
    "x:12345": {
      data: {
        v: 2,
        id: "12345",
        url: "https://x.com/Ada/status/12345",
        lang: "en",
        created: "2024-02-12",
        user: {
          name: "Ada A",
          handle: "Ada",
          avatar: "https://pbs.twimg.com/a.jpg",
          square: false,
          badge: "",
        },
        replyTo: [],
        segments: [{ text: "post text" }],
        note: false,
        sensitive: false,
        media: [{
          kind: "photo",
          src: "https://pbs.twimg.com/1.jpg",
          href: null,
          alt: "",
          w: 600,
          h: 400,
        }],
        card: null,
        article: null,
        quote: { id: "23456", user: { name: "Sam", handle: "Sam" }, text: "Quoted" },
        communityNote: null,
        edited: false,
        latest: null,
        replies: 7,
        likes: 14,
      },
      fetched: 1707800000000,
      used: 1707800003000,
    },
    "web:https://example.com/doc": {
      data: {
        v: 1,
        site: "example.com",
        title: "旧资料",
        text: "Keep me",
      },
      fetched: 1707800000000,
      used: 1707800001000,
    },
  },
  heights: {
    "x:12345:480": 244,
    "web:https://example.com/doc|480": 180,
  },
};

export const legacyPersonalCache = {
  schema: 1,
  entries: [
    [
      "https://example.com/doc",
      {
        card: {
          kind: "web",
          url: "https://example.com/doc",
          site: "example.com",
          title: "旧资料",
          description: "Keep me",
          image: "https://example.com/p.png",
        },
        fetched: 1707800000000,
      },
    ],
    [
      "https://x.com/Ada/status/12345",
      {
        card: {
          kind: "x",
          id: "12345",
          url: "https://x.com/Ada/status/12345",
          poster: {
            name: "Ada A",
            handle: "Ada",
            avatar: "https://pbs.twimg.com/a.jpg",
          },
          text: "post text",
          created: "2024-02-12",
          media: ["https://pbs.twimg.com/1.jpg"],
          replies: 7,
          likes: 14,
        },
        fetched: 1707800002000,
      },
    ],
    [
      "https://github.com/Book/Test",
      {
        card: {
          kind: "github",
          repo: "Book/Test",
          itemKind: "repo",
          number: null,
          url: "https://github.com/Book/Test",
          title: "Book/Test",
          description: "A project",
          state: "repo",
          handle: "Book",
          stars: 21,
          updatedAt: "2024-02-11",
        },
        fetched: 1707800003000,
      },
    ],
    [
      "https://github.com/Book/Test/issues/7",
      {
        card: {
          kind: "github",
          repo: "Book/Test",
          itemKind: "issue",
          number: 7,
          url: "https://github.com/Book/Test/issues/7",
          title: "Late",
          description: "deadline",
          state: "open",
          handle: "Author",
          stars: null,
          updatedAt: "2024-02-13",
        },
        fetched: 1707800003000,
      },
    ],
  ],
};

export type FakeWebHandler = (req: WebRequest, signal: AbortSignal) => Promise<Omit<WebResponse, "route"> & { readonly route?: WebResponse["route"] }>;

export function createFakeWeb(opts: {
  readonly online?: boolean;
  readonly needsPress?: boolean;
  readonly handler?: FakeWebHandler;
} = {}) {
  let online = opts.online ?? true;
  let needsPress = opts.needsPress ?? false;
  let handler: FakeWebHandler = opts.handler ?? (async () => ({ status: 404, headers: {}, body: new Uint8Array() }));
  const requests: WebRequest[] = [];
  const service: Web & { readonly needsPress?: boolean } = {
    get online() { return online; },
    get needsPress() { return needsPress; },
    async fetch(req: WebRequest, signal: AbortSignal): Promise<WebResponse> {
      requests.push(req);
      const res = await handler(req, signal);
      return { ...res, route: res.route ?? ["direct"] };
    },
  };
  return {
    service,
    requests,
    setOnline(v: boolean) { online = v; },
    setNeedsPress(v: boolean) { needsPress = v; },
    setHandler(fn: FakeWebHandler) { handler = fn; },
  };
}

export function makeFakeClock(start = Date.UTC(2026, 11, 29)) {
  let now = start;
  let monotonic = 0;
  const timers: { id: number; at: number; fn: () => void }[] = [];
  let nextId = 1;
  return {
    now: () => now,
    after(ms: number, fn: () => void) {
      const id = nextId++;
      timers.push({ id, at: monotonic + Math.max(0, ms), fn });
      return () => {
        const idx = timers.findIndex(t => t.id === id);
        if (idx >= 0) timers.splice(idx, 1);
      };
    },
    shiftWallClock(deltaMs: number) {
      now += deltaMs;
    },
    async advance(ms: number) {
      const target = monotonic + ms;
      for (let i = 0; i < 12; i++) await Promise.resolve();
      while (true) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const first = timers[0];
        if (!first || first.at > target) break;
        timers.shift();
        const step = first.at - monotonic;
        monotonic = first.at;
        now += step;
        first.fn();
        for (let i = 0; i < 12; i++) await Promise.resolve();
      }
      if (target > monotonic) {
        now += target - monotonic;
        monotonic = target;
      }
      for (let i = 0; i < 12; i++) await Promise.resolve();
    },
    pending: () => timers.length,
  };
}
