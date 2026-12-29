import { signal } from "@preact/signals";
import type { GuideBody, GuideMeta, PackedGuide } from "../shared/guide/index.ts";

declare const ORBIT_GUIDE: PackedGuide | undefined;

const EMPTY_META: GuideMeta = {
  groups: [],
  top: { everybody: [], team: [], maintainer: [] },
  pages: [],
  plain: [],
  written: [],
};
const EMPTY_BODY: GuideBody = { pages: {}, drawings: {} };

let overridePack: PackedGuide | null | undefined;
let metaValue: GuideMeta | null = null;
let bodyValue: GuideBody | null = null;
let metaPromise: Promise<GuideMeta> | null = null;
let bodyPromise: Promise<GuideBody> | null = null;
let metaUnpacks = 0;
let bodyUnpacks = 0;

export const guideMetaVersion = signal(0);

function currentPack(): PackedGuide | undefined {
  if (overridePack !== undefined) return overridePack ?? undefined;
  return typeof ORBIT_GUIDE !== "undefined" ? ORBIT_GUIDE : undefined;
}

async function gunzipBase64(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const writing = writer.write(bytes).then(() => writer.close());
  const text = await new Response(stream.readable).text();
  await writing;
  return text;
}

export function peekGuideMeta(): GuideMeta | null {
  return metaValue;
}

export function guideUnpackCounts(): { readonly meta: number; readonly body: number } {
  return { meta: metaUnpacks, body: bodyUnpacks };
}

export function loadGuideMeta(): Promise<GuideMeta> {
  if (metaValue) return Promise.resolve(metaValue);
  if (!metaPromise) {
    const pack = currentPack();
    if (!pack?.meta) {
      metaValue = EMPTY_META;
      return Promise.resolve(metaValue);
    }
    metaUnpacks += 1;
    metaPromise = gunzipBase64(pack.meta)
      .then(raw => {
        metaValue = JSON.parse(raw) as GuideMeta;
        guideMetaVersion.value += 1;
        return metaValue;
      })
      .catch(error => {
        metaPromise = null;
        throw error;
      });
  }
  return metaPromise;
}

export function loadGuideBody(): Promise<GuideBody> {
  if (bodyValue) return Promise.resolve(bodyValue);
  if (!bodyPromise) {
    const pack = currentPack();
    if (!pack?.body) {
      bodyValue = EMPTY_BODY;
      return Promise.resolve(bodyValue);
    }
    bodyUnpacks += 1;
    bodyPromise = gunzipBase64(pack.body)
      .then(raw => {
        bodyValue = JSON.parse(raw) as GuideBody;
        return bodyValue;
      })
      .catch(error => {
        bodyPromise = null;
        throw error;
      });
  }
  return bodyPromise;
}

export function setGuidePackForTest(packed: PackedGuide | null | undefined): void {
  overridePack = packed;
  metaValue = null;
  bodyValue = null;
  metaPromise = null;
  bodyPromise = null;
  metaUnpacks = 0;
  bodyUnpacks = 0;
  guideMetaVersion.value += 1;
}
