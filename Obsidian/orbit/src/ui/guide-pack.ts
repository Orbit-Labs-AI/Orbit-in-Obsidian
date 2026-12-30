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

class GuidePart<T> {
  #loaded: Promise<T> | undefined;
  unpacks = 0;

  load(packed: string | undefined, empty: T): Promise<T> {
    if (!packed) return Promise.resolve(empty);
    if (!this.#loaded) {
      this.unpacks++;
      this.#loaded = gunzip(packed).then(raw => JSON.parse(raw) as T).catch(error => {
        this.#loaded = undefined;
        throw error;
      });
    }
    return this.#loaded;
  }
}

class GuidePackCache {
  #override: PackedGuide | null | undefined;
  #owners: GuideOwners | undefined;
  #meta = new GuidePart<GuideMeta>();
  #body = new GuidePart<GuideBody>();

  #current(): PackedGuide | undefined {
    if (this.#override !== undefined) return this.#override ?? undefined;
    return typeof ORBIT_GUIDE !== "undefined" ? ORBIT_GUIDE : undefined;
  }

  owners(): GuideOwners | undefined {
    const pack = this.#current();
    if (pack) return this.#owners ??= unpackGuideOwners(pack.owners);
  }

  counts(): { readonly meta: number; readonly body: number } {
    return { meta: this.#meta.unpacks, body: this.#body.unpacks };
  }

  loadMeta(): Promise<GuideMeta> {
    return this.#meta.load(this.#current()?.meta, EMPTY_META);
  }

  loadBody(): Promise<GuideBody> {
    return this.#body.load(this.#current()?.body, EMPTY_BODY);
  }

  useForTest(packed: PackedGuide | null | undefined): void {
    this.#override = packed;
    this.#owners = undefined;
    this.#meta = new GuidePart<GuideMeta>();
    this.#body = new GuidePart<GuideBody>();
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
