import { attempts, keepAttempt, settleAttempt, type AttemptKey } from "../../../contracts/forge-act.ts";
import { publishNote, publishSteps, recordPublication, stops as stopWords } from "../../../contracts/forge-publish.ts";
import { digest, Refusal, type Context, type Json, type Of, type Reach } from "../../../kernel/index.ts";
import { norm, positiveInt, sameLogin, scanPages, userLogin, type AfterAct } from "../acts/words.ts";
import { object } from "../facts.ts";
import { answered, refuse } from "../once.ts";
import type { Session } from "../session.ts";
import { baseTitle, } from "./records.ts";
import { branchCandidates, makePlan } from "./plan.ts";

type Input = Of<typeof publishNote.input>;
type Output = Of<typeof publishNote.output>;
type Step = keyof typeof publishSteps;
type RecordOf = Record<string, unknown>;

interface PublishMark {
  readonly kind: "publish";
  readonly file: string;
  readonly host?: string;
  readonly login?: string;
  readonly repository: string;
  readonly contentSum: string;
  readonly treeSum?: string;
  readonly step: "begun" | "commit" | "branch" | "item";
  readonly commit?: string;
  readonly branch?: string;
  readonly number?: number;
  readonly after?: number;
}

function parsePublishMark(raw: unknown): PublishMark | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const m = raw as RecordOf;
  if (m.kind !== "publish" || typeof m.file !== "string" || typeof m.repository !== "string" || typeof m.contentSum !== "string") return null;
  if (m.step !== "begun" && m.step !== "commit" && m.step !== "branch" && m.step !== "item") return null;
  return {
    kind: "publish",
    file: m.file,
    ...(typeof m.host === "string" && { host: m.host }),
    ...(typeof m.login === "string" && { login: m.login }),
    repository: m.repository,
    contentSum: m.contentSum,
    ...(typeof m.treeSum === "string" && { treeSum: m.treeSum }),
    step: m.step,
    ...(typeof m.commit === "string" && { commit: m.commit }),
    ...(typeof m.branch === "string" && { branch: m.branch }),
    ...(typeof m.number === "number" && { number: m.number }),
    ...(typeof m.after === "number" && { after: m.after }),
  };
}

function encodePublishMark(mark: PublishMark): Record<string, Json> {
  return {
    kind: mark.kind,
    file: mark.file,
    ...(mark.host !== undefined && { host: mark.host }),
    ...(mark.login !== undefined && { login: mark.login }),
    repository: mark.repository,
    contentSum: mark.contentSum,
    ...(mark.treeSum !== undefined && { treeSum: mark.treeSum }),
    step: mark.step,
    ...(mark.commit !== undefined && { commit: mark.commit }),
    ...(mark.branch !== undefined && { branch: mark.branch }),
    ...(mark.number !== undefined && { number: mark.number }),
    ...(mark.after !== undefined && { after: mark.after }),
  };
}

const encodeRef = (ref: string): string => ref.split("/").map(encodeURIComponent).join("/");

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export function publishNoteReach(ctx: Context, session: Session, afterAct?: AfterAct): Reach<Input, Output, Step> {
  return {
    async *run(input, turn) {
      yield "checking";
      const line = await session.lineOf(input.account);
      const checkInput = {
        path: input.path,
        ...(input.as !== undefined && { as: input.as }),
        ...(input.repository !== undefined && { repository: input.repository }),
        ...(input.ticked !== undefined && { ticked: input.ticked }),
        ...(input.to !== undefined && { to: input.to }),
        ...(input.into !== undefined && { into: input.into }),
        ...(input.title !== undefined && { title: input.title }),
        ...(input.message !== undefined && { message: input.message }),
      };
      const built = await makePlan(ctx, session, checkInput, turn, { confirmedAccount: input.account });

      if (built.plan.stops.length > 0) {
        const first = built.plan.stops[0]!;
        throw new Refusal(first, stopWords[first]);
      }
      if (built.plan.file !== input.file || built.plan.sum !== input.sum) {
        throw refuse("changed", { now: { sum: built.plan.sum, into: built.plan.into, stops: built.plan.stops } });
      }

      const repo = built.plan.repository!;
      const base = built.plan.base ?? "main";
      const ownKey: AttemptKey = `attempt:${digest(turn.key)}`;
      const ownMark = parsePublishMark(turn.get(attempts, ownKey)?.mark);
      const leftKey = !ownMark && built.plan.left?.sameWords ? built.plan.left.attempt : null;
      const leftMark = leftKey ? parsePublishMark(turn.get(attempts, leftKey)?.mark) : null;
      const attemptKey: AttemptKey = leftKey && leftMark && leftMark.file === input.file
        && leftMark.repository.toLowerCase() === repo.toLowerCase()
        && (!leftMark.host || leftMark.host.toLowerCase() === input.account.host.toLowerCase())
        && (!leftMark.login || leftMark.login.toLowerCase() === input.account.login.toLowerCase())
        && leftMark.contentSum === built.contentSum
        && leftMark.treeSum === built.treeSum
        ? leftKey
        : ownKey;
      const readMark = (): PublishMark | null => parsePublishMark(turn.get(attempts, attemptKey)?.mark);
      const keep = async (mark: PublishMark) => {
        await turn.call(keepAttempt, { attempt: attemptKey, mark: encodePublishMark(mark) });
      };
      const settle = async () => {
        const row = turn.get(attempts, attemptKey);
        if (row) await turn.call(settleAttempt, { attempt: attemptKey }, { expect: row.$.revision });
      };

      let saved = readMark();
      if (!saved || saved.treeSum !== built.treeSum) {
        saved = {
          kind: "publish", file: input.file, host: input.account.host, login: input.account.login,
          repository: repo, contentSum: built.contentSum, treeSum: built.treeSum, step: "begun",
        };
        await keep(saved);
      }

      let number = saved.number ?? 0;
      let branch = saved.branch ?? built.plan.branch ?? "";

      if (built.plan.as === "pull") {
        let commitSha = saved.commit ?? "";
        if (!commitSha) {
          yield "files";
          const treeEntries: { readonly path: string; readonly mode: string; readonly type: string; readonly sha: string }[] = [];
          for (const f of built.files) {
            const blobReply = await line.send("POST", `/repos/${repo}/git/blobs`, {
              content: toBase64(f.content), encoding: "base64",
            }, turn.signal);
            if (blobReply.is === "refused") { await settle(); throw refuse(blobReply.why, blobReply); }
            if (blobReply.is !== "done") throw refuse("unsure");
            const sha = String(object(blobReply.data).sha ?? "");
            if (!sha) throw refuse("unsure");
            treeEntries.push({ path: f.to, mode: "100644", type: "blob", sha });
          }

          let baseSha = built.plan.into?.state === "open" ? built.plan.into.head ?? "" : "";
          if (!baseSha) {
            const refReply = await line.get(`/repos/${repo}/git/ref/heads/${encodeRef(base)}`, turn.signal);
            const refData = object(answered(refReply));
            const obj = refData.object && typeof refData.object === "object" ? refData.object as RecordOf : {};
            baseSha = String(obj.sha ?? "");
          }
          if (!baseSha) { await settle(); throw refuse("missing"); }

          let baseTree = baseSha;
          const commitInfo = await line.get(`/repos/${repo}/git/commits/${baseSha}`, turn.signal);
          if (commitInfo.is === "done" && commitInfo.data && typeof commitInfo.data === "object") {
            const treeObj = (commitInfo.data as RecordOf).tree;
            if (treeObj && typeof treeObj === "object" && typeof (treeObj as RecordOf).sha === "string") {
              baseTree = String((treeObj as RecordOf).sha);
            }
          }

          const treeReply = await line.send("POST", `/repos/${repo}/git/trees`, {
            base_tree: baseTree, tree: treeEntries,
          }, turn.signal);
          if (treeReply.is === "refused") { await settle(); throw refuse(treeReply.why, treeReply); }
          if (treeReply.is !== "done") throw refuse("unsure");
          const treeSha = String(object(treeReply.data).sha ?? "");

          const commitReply = await line.send("POST", `/repos/${repo}/git/commits`, {
            message: `Publish ${built.plan.title}`, tree: treeSha, parents: [baseSha],
          }, turn.signal);
          if (commitReply.is === "refused") { await settle(); throw refuse(commitReply.why, commitReply); }
          if (commitReply.is !== "done") throw refuse("unsure");
          commitSha = String(object(commitReply.data).sha ?? "");
          if (!commitSha) throw refuse("unsure");

          saved = { ...saved, step: "commit", commit: commitSha, ...(branch ? { branch } : {}) };
          await keep(saved);
        }

        if (saved.step === "commit" || !saved.branch) {
          yield "branch";
          const guardCheck = await makePlan(ctx, session, checkInput, turn, { confirmedAccount: input.account });
          if (guardCheck.plan.stops.length > 0) {
            const first = guardCheck.plan.stops[0]!;
            await settle();
            throw new Refusal(first, stopWords[first]);
          }
          if (guardCheck.plan.repository?.toLowerCase() !== repo.toLowerCase() || (guardCheck.plan.base ?? "main") !== base || guardCheck.contentSum !== built.contentSum || guardCheck.treeSum !== built.treeSum) {
            await settle();
            throw refuse("changed", { now: { sum: guardCheck.plan.sum, into: guardCheck.plan.into, stops: guardCheck.plan.stops } });
          }

          const updatingOpen = built.plan.into?.state === "open";
          if (updatingOpen && branch) {
            const branchRef = encodeRef(branch);
            const existingRef = await line.get(`/repos/${repo}/git/ref/heads/${branchRef}`, turn.signal);
            const curSha = existingRef.is === "done" && existingRef.data && typeof existingRef.data === "object"
              ? String(((existingRef.data as RecordOf).object as RecordOf | undefined)?.sha ?? "") : "";
            if (curSha !== commitSha) {
              const patchReply = await line.send("PATCH", `/repos/${repo}/git/refs/heads/${branchRef}`, {
                sha: commitSha, force: false,
              }, turn.signal);
              if (patchReply.is === "refused") {
                await settle();
                throw refuse(patchReply.why === "refused" ? "changed" : patchReply.why, patchReply);
              }
              if (patchReply.is !== "done") {
                const recheck = await line.get(`/repos/${repo}/git/ref/heads/${branchRef}`, turn.signal);
                const nowSha = recheck.is === "done" && recheck.data && typeof recheck.data === "object"
                  ? String(((recheck.data as RecordOf).object as RecordOf | undefined)?.sha ?? "") : "";
                if (nowSha !== commitSha) throw refuse("unsure");
              }
            }
          } else {
            const candidates = branch ? [branch, ...branchCandidates(baseTitle(input.path), new Date(ctx.now())).filter(c => c !== branch)]
              : branchCandidates(baseTitle(input.path), new Date(ctx.now()));
            let createdBranch = "";
            for (const cand of candidates) {
              const candRef = encodeRef(cand);
              const checkRef = await line.get(`/repos/${repo}/git/ref/heads/${candRef}`, turn.signal);
              if (checkRef.is === "done") {
                const curSha = String(((object(checkRef.data).object ?? {}) as RecordOf).sha ?? "");
                if (curSha === commitSha) { createdBranch = cand; break; }
                continue;
              }
              const refReply = await line.send("POST", `/repos/${repo}/git/refs`, {
                ref: "refs/heads/" + cand, sha: commitSha,
              }, turn.signal);
              if (refReply.is === "done") { createdBranch = cand; break; }
              if (refReply.is === "refused" && refReply.why === "refused") {
                const after = await line.get(`/repos/${repo}/git/ref/heads/${candRef}`, turn.signal);
                const curSha = after.is === "done" ? String(((object(after.data).object ?? {}) as RecordOf).sha ?? "") : "";
                if (curSha === commitSha) { createdBranch = cand; break; }
                continue;
              }
              if (refReply.is === "refused") { await settle(); throw refuse(refReply.why, refReply); }
              const after = await line.get(`/repos/${repo}/git/ref/heads/${candRef}`, turn.signal);
              const curSha = after.is === "done" ? String(((object(after.data).object ?? {}) as RecordOf).sha ?? "") : "";
              if (curSha === commitSha) { createdBranch = cand; break; }
              throw refuse("unsure");
            }
            if (!createdBranch) { await settle(); throw refuse("refused"); }
            branch = createdBranch;
          }

          saved = { ...saved, step: "branch", commit: commitSha, branch };
          await keep(saved);
        }

        if (!number) {
          yield "item";
          const itemGuard = await makePlan(ctx, session, checkInput, turn, { confirmedAccount: input.account });
          if (itemGuard.plan.stops.length > 0) {
            const first = itemGuard.plan.stops[0]!;
            await settle();
            throw new Refusal(first, stopWords[first]);
          }
          if (itemGuard.plan.repository?.toLowerCase() !== repo.toLowerCase() || (itemGuard.plan.base ?? "main") !== base || itemGuard.contentSum !== built.contentSum || itemGuard.treeSum !== built.treeSum) {
            await settle();
            throw refuse("changed", { now: { sum: itemGuard.plan.sum, into: itemGuard.plan.into, stops: itemGuard.plan.stops } });
          }
          if (built.plan.into?.state === "open") {
            number = built.plan.into.number;
          } else {
            const owner = repo.split("/")[0]!;
            const existing = await line.get(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + branch)}`, turn.signal);
            if (existing.is === "done" && Array.isArray(existing.data) && existing.data.length > 0) {
              number = positiveInt((existing.data[0] as RecordOf).number);
            }
            if (!number) {
              const prReply = await line.send("POST", `/repos/${repo}/pulls`, {
                title: built.plan.title, body: built.plan.message, head: branch, base,
              }, turn.signal);
              if (prReply.is === "done") {
                number = positiveInt(object(prReply.data).number);
              } else if (prReply.is === "refused") {
                await settle();
                throw refuse(prReply.why, prReply);
              } else {
                const retry = await line.get(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + branch)}`, turn.signal);
                if (retry.is === "done" && Array.isArray(retry.data) && retry.data.length > 0) {
                  number = positiveInt((retry.data[0] as RecordOf).number);
                }
                if (!number) throw refuse("unsure");
              }
            }
          }
          saved = { ...saved, step: "item", branch, number };
          await keep(saved);
        }
      } else {
        yield "item";
        const body = built.plan.text ?? "";
        if (built.plan.into && built.plan.into.state !== "gone") {
          const patchReply = await line.send("PATCH", `/repos/${repo}/issues/${built.plan.into.number}`, {
            title: built.plan.title, body,
          }, turn.signal);
          if (patchReply.is === "refused") { await settle(); throw refuse(patchReply.why, patchReply); }
          if (patchReply.is !== "done") {
            const check = await line.get(`/repos/${repo}/issues/${built.plan.into.number}`, turn.signal);
            if (check.is !== "done" || norm(String(object(check.data).body ?? "")) !== norm(body)) throw refuse("unsure");
          }
          number = built.plan.into.number;
        } else if (!number) {
          const issuesPath = `/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100&page=1`;
          if (saved.after !== undefined) {
            const rows = await scanPages(line, issuesPath, turn.signal, true);
            const found = rows.find(row =>
              row.pull_request === undefined && positiveInt(row.number) > saved!.after!
              && sameLogin(userLogin(row), input.account.login) && row.title === built.plan.title
              && norm(String(row.body ?? "")) === norm(body)
            );
            if (found) number = positiveInt(found.number);
          } else {
            const rows = await scanPages(line, issuesPath, turn.signal, false);
            const after = rows.reduce((max, row) => Math.max(max, positiveInt(row.number)), 0);
            saved = { ...saved, after };
            await keep(saved);
          }
          if (!number) {
            const createReply = await line.send("POST", `/repos/${repo}/issues`, {
              title: built.plan.title, body,
            }, turn.signal);
            if (createReply.is === "done") {
              number = positiveInt(object(createReply.data).number);
            } else if (createReply.is === "refused") {
              await settle();
              throw refuse(createReply.why, createReply);
            } else {
              const rows = await scanPages(line, issuesPath, turn.signal, true);
              const found = rows.find(row =>
                row.pull_request === undefined && positiveInt(row.number) > (saved!.after ?? 0)
                && sameLogin(userLogin(row), input.account.login) && row.title === built.plan.title
                && norm(String(row.body ?? "")) === norm(body)
              );
              if (!found) throw refuse("unsure");
              number = positiveInt(found.number);
            }
          }
        }
        saved = { ...saved, step: "item", number };
        await keep(saved);
      }

      yield "record";
      const to = built.plan.as === "pull" ? built.files[0]?.to : undefined;
      const recorded = await turn.call(recordPublication, {
        file: input.file,
        path: input.path,
        host: input.account.host,
        repository: repo,
        as: built.plan.as,
        number,
        ...(to && { to }),
        ticked: built.plan.ticked,
        login: input.account.login,
        sum: built.contentSum,
      });
      try { await settle(); } catch {}
      if (afterAct) await afterAct(repo, number).catch(() => {});
      return { publication: recorded.out.publication, as: built.plan.as, number };
    },
  };
}
