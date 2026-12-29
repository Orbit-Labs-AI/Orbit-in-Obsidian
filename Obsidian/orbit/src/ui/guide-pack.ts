import { compressedBytes } from "../shared/compressed-bytes.ts";
import { unpackGuideOwners, type GuideBody, type GuideMeta, type GuideOwners, type PackedGuide } from "../shared/guide/book.ts";

declare const ORBIT_GUIDE: PackedGuide | undefined;

const EMPTY_META: GuideMeta = {
  groups: [],
  top: { everybody: [], team: [], maintainer: [] },
  pages: [],
  plain: [],
  written: [],
};
const EMPTY_BODY: GuideBody = { pages: {}, drawings: {} };

async function gunzip(packed: string): Promise<string> {
  const bytes = compressedBytes(packed, atob);
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const writing = writer.write(bytes).then(() => writer.close());
  const text = await new Response(stream.readable).text();
  await writing;
  return text;
}

class GuidePackCache {
  #override: PackedGuide | null | undefined;
  #owners: GuideOwners | undefined;
  #meta: GuideMeta | null = null;
  #body: GuideBody | null = null;
  #metaPromise: Promise<GuideMeta> | null = null;
  #bodyPromise: Promise<GuideBody> | null = null;
  #metaUnpacks = 0;
  #bodyUnpacks = 0;

  #current(): PackedGuide | undefined {
    if (this.#override !== undefined) return this.#override ?? undefined;
    return typeof ORBIT_GUIDE !== "undefined" ? ORBIT_GUIDE : undefined;
  }

  owners(): GuideOwners | undefined {
    const pack = this.#current();
    if (pack) return this.#owners ??= unpackGuideOwners(pack.owners);
  }

  counts(): { readonly meta: number; readonly body: number } {
    return { meta: this.#metaUnpacks, body: this.#bodyUnpacks };
  }

  loadMeta(): Promise<GuideMeta> {
    if (this.#meta) return Promise.resolve(this.#meta);
    if (!this.#metaPromise) {
      const pack = this.#current();
      if (!pack?.meta) {
        this.#meta = EMPTY_META;
        return Promise.resolve(this.#meta);
      }
      this.#metaUnpacks += 1;
      this.#metaPromise = gunzip(pack.meta)
        .then(raw => {
          this.#meta = JSON.parse(raw) as GuideMeta;
          return this.#meta;
        })
        .catch(error => {
          this.#metaPromise = null;
          throw error;
        });
    }
    return this.#metaPromise;
  }

  loadBody(): Promise<GuideBody> {
    if (this.#body) return Promise.resolve(this.#body);
    if (!this.#bodyPromise) {
      const pack = this.#current();
      if (!pack?.body) {
        this.#body = EMPTY_BODY;
        return Promise.resolve(this.#body);
      }
      this.#bodyUnpacks += 1;
      this.#bodyPromise = gunzip(pack.body)
        .then(raw => {
          this.#body = JSON.parse(raw) as GuideBody;
          return this.#body;
        })
        .catch(error => {
          this.#bodyPromise = null;
          throw error;
        });
    }
    return this.#bodyPromise;
  }

  useForTest(packed: PackedGuide | null | undefined): void {
    this.#override = packed;
    this.#owners = undefined;
    this.#meta = null;
    this.#body = null;
    this.#metaPromise = null;
    this.#bodyPromise = null;
    this.#metaUnpacks = 0;
    this.#bodyUnpacks = 0;
  }
}

const cache = new GuidePackCache();

export function packedGuideOwners(): GuideOwners | undefined {
  return cache.owners();
}

export function guideUnpackCounts(): { readonly meta: number; readonly body: number } {
  return cache.counts();
}

export function loadGuideMeta(): Promise<GuideMeta> {
  return cache.loadMeta();
}

export function loadGuideBody(): Promise<GuideBody> {
  return cache.loadBody();
}

export function setGuidePackForTest(packed: PackedGuide | null | undefined): void {
  cache.useForTest(packed);
}
