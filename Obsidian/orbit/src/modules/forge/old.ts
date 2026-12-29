import type { OldKind } from "../../contracts/old-records.ts";
import { oldPublicationWriter } from "../../contracts/forge.ts";
import type { publications } from "../../contracts/forge-publish.ts";
import { GITHUB_LOGIN } from "../../contracts/identity.ts";
import { plain, timeOf, UUID } from "../../shared/old.ts";

const publication = /^(?:(?:Collaboration|Agent\/collaboration)\/(?:records\/)?|Orbit\/data\/)publications\/([a-z0-9-]+)\.json$/;
const note = (v: unknown): v is string => typeof v === "string" && v.length <= 1_000 && /\.md$/i.test(v) &&
  !/[\\\x00-\x1f]/.test(v) && v.split("/").every(p => p && p !== "." && p !== "..");
const issue = { en: "This earlier publication record could not be verified. Nothing was sent.", zh: "无法核对旧版发布记录，未发送任何内容。" };

function publicationOf(path: string, text: string) {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (!plain(value) || Object.keys(value).length !== 9 || value.schema !== 1 || typeof value.id !== "string" ||
    !UUID.test(value.id) || value.id !== publication.exec(path)?.[1] || !note(value.page) || !note(value.path) ||
    typeof value.repo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(value.repo) ||
    typeof value.by !== "string" || !GITHUB_LOGIN.test(value.by) || typeof value.at !== "string" || !Number.isFinite(timeOf(value.at)) ||
    typeof value.hash !== "string" || !/^[a-f0-9]{12}$/.test(value.hash) || typeof value.pr !== "number" || !Number.isSafeInteger(value.pr) || value.pr < 1) return null;
  return { id: value.id, page: value.page, to: value.path, repo: value.repo, login: value.by, at: value.at, hash: value.hash, number: value.pr };
}

export const oldPublications: OldKind<typeof publications> = {
  writer: oldPublicationWriter, feature: "forge.published-list",
  accepts: path => publication.test(path),
  async *read(source) {
    for await (const { path, text } of source.files()) {
      const old = publicationOf(path, text);
      if (!old) {
        yield { remark: { is: "publication", path, words: text, says: issue }, unread: true, private: true };
        continue;
      }
      await source.ensure?.(old.page, old.at);
      const file = source.file(old.page, old.at), person = source.person(old.login);
      yield {
        key: `publication:${old.id}`, private: source.edition === "personal" || source.private(old.page),
        record: { from: source.edition + "/publication", at: old.at, place: path, ...(person && { by: { person } }),
          values: { file, host: "github.com", repository: old.repo, as: "pull", number: old.number, login: old.login, oldSum: old.hash, path: old.page, to: old.to } },
      };
    }
  },
};
