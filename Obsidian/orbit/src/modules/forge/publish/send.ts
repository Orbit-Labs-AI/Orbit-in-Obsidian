import { attempts, keepAttempt, settleAttempt, type AttemptKey } from "../../../contracts/forge-act.ts";
import { publishNote, publishSteps, recordPublication, stops as stopWords } from "../../../contracts/forge-publish.ts";
import { digest, Refusal, type Context, type Json, type Of, type Reach } from "../../../kernel/index.ts";
import { issueHistory, norm, scanPages, userLogin, type AfterAct } from "../acts/words.ts";
import { encodeRef, fields, isObj, object, positiveInt, sameLogin } from "../facts.ts";
import { answered, refuse } from "../once.ts";
import type { Session } from "../session.ts";
import { baseTitle } from "./records.ts";
import { branchCandidates, makePlan, toBase64 } from "./plan.ts";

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

function parsePublishMark(m: unknown): PublishMark | null {
  if (!isObj(m)) return null;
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

export function publishNoteReach(ctx: Context, session: Session, afterAct?: AfterAct): Reach<Input, Output, Step> {
  return {
    async *run(input, turn) {
      yield "checking";
      const { account } = input;
      const { signal } = turn;
      const planNow = () => makePlan(ctx, session, input, turn, { confirmedAccount: account });
      const { plan: confirmed, verify, files, treeSum: confirmedTree, contentSum: confirmedContent } = await planNow();

      if (confirmed.stops.length > 0) {
        const first = confirmed.stops[0]!;
        throw new Refusal(first, stopWords[first]);
      }
      if (confirmed.file !== input.file || confirmed.sum !== input.sum) {
        throw refuse("changed", { now: { sum: confirmed.sum, into: confirmed.into, stops: confirmed.stops } });
      }

      verify();
      const line = await session.lineOf(account, verify);
      const repo = confirmed.repository!;
      const refPath = (encoded: string) => `/repos/${repo}/git/ref/heads/${encoded}`;
      const base = confirmed.base ?? "main";
      const ownKey: AttemptKey = `attempt:${digest(turn.key)}`;
      const ownMark = parsePublishMark(turn.get(attempts, ownKey)?.mark);
      const leftKey = !ownMark && confirmed.left?.sameWords ? confirmed.left.attempt : null;
      const leftMark = leftKey ? parsePublishMark(turn.get(attempts, leftKey)?.mark) : null;
      const attemptKey: AttemptKey = leftKey && leftMark && leftMark.file === input.file
        && sameLogin(leftMark.repository, repo)
        && (!leftMark.host || sameLogin(leftMark.host, account.host))
        && (!leftMark.login || sameLogin(leftMark.login, account.login))
        && leftMark.contentSum === confirmedContent
        && leftMark.treeSum === confirmedTree
        ? leftKey
        : ownKey;
      const readMark = (): PublishMark | null => parsePublishMark(turn.get(attempts, attemptKey)?.mark);
      const keep = async (mark: PublishMark) => {
        await turn.call(keepAttempt, { attempt: attemptKey, mark: { ...mark } });
      };
      const settle = async () => {
        const row = turn.get(attempts, attemptKey);
        if (row) await turn.call(settleAttempt, { attempt: attemptKey }, { expect: row.$.revision });
      };

      let saved = readMark();
      if (!saved || saved.treeSum !== confirmedTree) {
        saved = {
          kind: "publish", file: input.file, host: account.host, login: account.login,
          repository: repo, contentSum: confirmedContent, treeSum: confirmedTree, step: "begun",
        };
        await keep(saved);
      }

      const recheck = async () => {
        const { plan, contentSum, treeSum } = await planNow();
        const first = plan.stops[0];
        if (first) {
          await settle();
          throw new Refusal(first, stopWords[first]);
        }
        if (!sameLogin(plan.repository, repo) || (plan.base ?? "main") !== base || contentSum !== confirmedContent || treeSum !== confirmedTree || plan.sum !== confirmed.sum) {
          await settle();
          throw refuse("changed", { now: { sum: plan.sum, into: plan.into, stops: plan.stops } });
        }
      };

      let number = saved.number ?? 0;
      let branch = saved.branch ?? confirmed.branch ?? "";

      if (confirmed.as === "pull") {
        let commitSha = saved.commit ?? "";
        if (!commitSha) {
          yield "files";
          const postObject = async (kind: "blobs" | "trees" | "commits", body: Json) => {
            const reply = await line.send("POST", `/repos/${repo}/git/${kind}`, body, signal);
            if (reply.is === "refused") { await settle(); throw refuse(reply.why, reply); }
            if (reply.is !== "done") throw refuse("unsure");
            return String(object(reply.data).sha ?? "");
          };
          const treeEntries: { readonly path: string; readonly mode: string; readonly type: string; readonly sha: string }[] = [];
          for (const f of files) {
            const sha = await postObject("blobs", { content: toBase64(f.content), encoding: "base64" });
            if (!sha) throw refuse("unsure");
            treeEntries.push({ path: f.to, mode: "100644", type: "blob", sha });
          }

          let baseSha = confirmed.into?.state === "open" ? confirmed.into.head ?? "" : "";
          if (!baseSha) {
            const refReply = await line.get(refPath(encodeRef(base)), signal);
            const refData = object(answered(refReply));
            const obj = fields(refData.object);
            baseSha = String(obj.sha ?? "");
          }
          if (!baseSha) { await settle(); throw refuse("missing"); }

          let baseTree = baseSha;
          const commitInfo = await line.get(`/repos/${repo}/git/commits/${baseSha}`, signal);
          if (commitInfo.is === "done") {
            const sha = fields(fields(commitInfo.data).tree).sha;
            if (typeof sha === "string") baseTree = sha;
          }

          const treeSha = await postObject("trees", { base_tree: baseTree, tree: treeEntries });
          commitSha = await postObject("commits", {
            message: `Publish ${confirmed.title}`, tree: treeSha, parents: [baseSha],
          });
          if (!commitSha) throw refuse("unsure");

          saved = { ...saved, step: "commit", commit: commitSha, ...(branch ? { branch } : {}) };
          await keep(saved);
        }

        if (saved.step === "commit" || !saved.branch) {
          yield "branch";
          await recheck();

          const updatingOpen = confirmed.into?.state === "open";
          if (updatingOpen && branch) {
            const branchRef = encodeRef(branch);
            const branchHead = async () => {
              const reply = await line.get(refPath(branchRef), signal);
              return reply.is === "done" ? String((fields(reply.data).object as RecordOf | undefined)?.sha ?? "") : "";
            };
            if (await branchHead() !== commitSha) {
              const patchReply = await line.send("PATCH", `/repos/${repo}/git/refs/heads/${branchRef}`, {
                sha: commitSha, force: false,
              }, signal);
              if (patchReply.is === "refused") {
                await settle();
                throw refuse(patchReply.why === "refused" ? "changed" : patchReply.why, patchReply);
              }
              if (patchReply.is !== "done" && await branchHead() !== commitSha) throw refuse("unsure");
            }
          } else {
            const available = branchCandidates(baseTitle(input.path), new Date(ctx.now()));
            const candidates = branch ? [branch, ...available.filter(c => c !== branch)] : available;
            let createdBranch = "";
            for (const cand of candidates) {
              const candRef = encodeRef(cand);
              const checkRef = await line.get(refPath(candRef), signal);
              if (checkRef.is === "done") {
                const curSha = String(((object(checkRef.data).object ?? {}) as RecordOf).sha ?? "");
                if (curSha === commitSha) { createdBranch = cand; break; }
                continue;
              }
              const refReply = await line.send("POST", `/repos/${repo}/git/refs`, {
                ref: "refs/heads/" + cand, sha: commitSha,
              }, signal);
              if (refReply.is === "done") { createdBranch = cand; break; }
              if (refReply.is === "refused" && refReply.why !== "refused") {
                await settle();
                throw refuse(refReply.why, refReply);
              }
              const after = await line.get(refPath(candRef), signal);
              const curSha = after.is === "done" ? String(((object(after.data).object ?? {}) as RecordOf).sha ?? "") : "";
              if (curSha === commitSha) { createdBranch = cand; break; }
              if (refReply.is === "unsure") throw refuse("unsure");
            }
            if (!createdBranch) { await settle(); throw refuse("refused"); }
            branch = createdBranch;
          }

          saved = { ...saved, step: "branch", commit: commitSha, branch };
          await keep(saved);
        }

        if (!number) {
          yield "item";
          await recheck();
          if (confirmed.into?.state === "open") {
            number = confirmed.into.number;
          } else {
            const owner = repo.split("/")[0]!;
            const findPull = async () => {
              const reply = await line.get(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + branch)}`, signal);
              return reply.is === "done" && Array.isArray(reply.data) && reply.data.length
                ? positiveInt((reply.data[0] as RecordOf).number) : 0;
            };
            number = await findPull();
            if (!number) {
              const prReply = await line.send("POST", `/repos/${repo}/pulls`, {
                title: confirmed.title, body: confirmed.message, head: branch, base,
              }, signal);
              if (prReply.is === "done") {
                number = positiveInt(object(prReply.data).number);
              } else if (prReply.is === "refused") {
                await settle();
                throw refuse(prReply.why, prReply);
              } else {
                number = await findPull();
                if (!number) throw refuse("unsure");
              }
            }
          }
          saved = { ...saved, step: "item", branch, number };
          await keep(saved);
        }
      } else {
        yield "item";
        const body = confirmed.text ?? "";
        if (confirmed.into && confirmed.into.state !== "gone") {
          const patchReply = await line.send("PATCH", `/repos/${repo}/issues/${confirmed.into.number}`, {
            title: confirmed.title, body,
          }, signal);
          if (patchReply.is === "refused") { await settle(); throw refuse(patchReply.why, patchReply); }
          if (patchReply.is !== "done") {
            const check = await line.get(`/repos/${repo}/issues/${confirmed.into.number}`, signal);
            if (check.is !== "done" || norm(String(object(check.data).body ?? "")) !== norm(body)) throw refuse("unsure");
          }
          number = confirmed.into.number;
        } else if (!number) {
          const issuesPath = issueHistory(repo);
          const findIssue = async (after: number) => {
            const rows = await scanPages(line, issuesPath, signal, true);
            const found = rows.find(row =>
              row.pull_request === undefined && positiveInt(row.number) > after
              && sameLogin(userLogin(row), account.login) && row.title === confirmed.title
              && norm(String(row.body ?? "")) === norm(body)
            );
            return found ? positiveInt(found.number) : 0;
          };
          if (saved.after !== undefined) {
            number = await findIssue(saved.after);
          } else {
            const rows = await scanPages(line, issuesPath, signal, false);
            const after = rows.reduce((max, row) => Math.max(max, positiveInt(row.number)), 0);
            saved = { ...saved, after };
            await keep(saved);
          }
          if (!number) {
            const createReply = await line.send("POST", `/repos/${repo}/issues`, {
              title: confirmed.title, body,
            }, signal);
            if (createReply.is === "done") {
              number = positiveInt(object(createReply.data).number);
            } else if (createReply.is === "refused") {
              await settle();
              throw refuse(createReply.why, createReply);
            } else {
              number = await findIssue(saved.after ?? 0);
              if (!number) throw refuse("unsure");
            }
          }
        }
        saved = { ...saved, step: "item", number };
        await keep(saved);
      }

      yield "record";
      const to = confirmed.as === "pull" ? files[0]?.to : undefined;
      const recorded = await turn.call(recordPublication, {
        file: input.file,
        path: input.path,
        host: account.host,
        repository: repo,
        as: confirmed.as,
        number,
        ...(to && { to }),
        ticked: confirmed.ticked,
        login: account.login,
        sum: confirmedContent,
      });
      try { await settle(); } catch {}
      if (afterAct) await afterAct(repo, number).catch(() => {});
      return { publication: recorded.out.publication, as: confirmed.as, number };
    },
  };
}
