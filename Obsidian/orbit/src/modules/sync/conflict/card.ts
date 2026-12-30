import {
  conflictDialog, conflictFiles, conflictLimits, listConflicts, readConflict, resolveFileConflict, showConflicts, type ConflictKey,
} from "../../../contracts/conflict.ts";
import { showing } from "../../../contracts/detail.ts";
import { syncChanged } from "../../../contracts/sync.ts";
import { digest, Refusal, type Context, type Draw, type Eye, type Of, type Screen } from "../../../kernel/index.ts";
import {
  ActionRow, AlertBar, asWritten, Button, derived, EmptyState, FailedState, fill, h, list, LoadingState,
  mount, pair, screens, state, toast, UnfoldingAction, type Words,
} from "../../../ui/index.ts";
import { nameOf, versions, type Comparison } from "./versions.ts";

type Request = Of<typeof showConflicts.input>;
type Questions = Of<typeof listConflicts.output>;
const title: Words = ["核对同步冲突", "Review sync conflicts"];
const retry: Words = ["重试", "Try again"];
const why = (error: unknown): Words => error instanceof Refusal ? pair(error.says) : ["暂时无法核对，请重试。", "Could not compare these versions. Try again."];

export function card(context: Context) {
  let active: Screen | undefined;
  const draw: Draw = (screen, stay) => {
    const input = showConflicts.input.check(screen.input ?? {}, "");
    if (active && active !== screen) active.close();
    active = screen;
    mount(screen, stay, surface => {
      const { life } = surface;
      life.own(() => { if (active === screen) active = undefined; });
      const questions = state<Questions | null>(null), comparison = state<Comparison | null>(null);
      const busy = state(false), loading = state(true), failure = state<Words | null>(null);
      let selected = input.conflict, page = 0, request = 0, scheduled = false;
      const visible = derived(() => !loading.value && comparison.value?.entry.conflict);
      life.effect(() => {
        const item = visible.value;
        if (!item) return;
        context.emit(showing, { item, open: true });
        return () => { if (!context.signal.aborted) context.emit(showing, { item, open: false }); };
      });
      surface.title(derived(() => comparison.value ? fill(["“{name}”有两个版本", "Two versions of “{name}”"], { name: nameOf(comparison.value.entry.path) }) : title));

      async function load(keepFailure = false) {
        if (life.ended || busy.peek()) return;
        const round = ++request;
        const live = () => !life.ended && request === round;
        if (!keepFailure) failure.value = null;
        try {
          if (!selected) {
            const { out } = await stay.call(listConflicts, { ...(input.path && { path: input.path }), offset: page });
            if (!live()) return;
            questions.value = out;
            if (!out.entries.length && page) { page = 0; await load(); return; }
            if (out.total === 1) selected = out.entries[0]!.conflict;
          }
          if (selected) {
            const { out } = await stay.call(readConflict, { conflict: selected });
            if (live()) comparison.value = out;
          }
        } catch (error) {
          if (!live()) return;
          comparison.value = null;
          questions.value = null;
          failure.value = why(error);
        } finally {
          if (live()) loading.value = false;
        }
      }

      const refresh = () => {
        if (scheduled || busy.peek() || life.ended) return;
        scheduled = true;
        life.frame(() => {
          scheduled = false;
          void load();
        });
      };
      const go = (conflict?: ConflictKey, offset = page) => {
        selected = conflict;
        page = offset;
        comparison.value = null;
        loading.value = true;
        return load();
      };
      const back = () => go();
      const again = () => load();
      const open = async (path: string) => {
        if (busy.peek()) return;
        try {
          await context.use(screens).notes.show(path);
          if (!life.ended) screen.close();
        } catch (error) { if (!life.ended) failure.value = why(error); }
      };
      const beside = (shown: Comparison) => async () => {
        if (life.ended || busy.peek()) return;
        const { first, second } = shown.issue;
        try {
          const { out } = await stay.call(readConflict, { conflict: shown.entry.conflict });
          if (life.ended) return;
          const files = context.use(conflictFiles);
          if (!first.copy || !second.copy || !files.beside || !out.review || out.review !== shown.review) {
            await load();
            return;
          }
          await files.beside(first.copy, second.copy, stay.signal);
          if (!life.ended) screen.close();
        } catch (error) { if (!life.ended) failure.value = why(error); }
      };
      const choose = (shown: Comparison) => async (take: Comparison["allowed"][number]) => {
        const { entry: { conflict }, review } = shown;
        if (!review || life.ended || busy.peek() || comparison.peek() !== shown) return;
        request++;
        failure.value = null;
        busy.value = true;
        try {
          const { out } = await stay.call(resolveFileConflict, { conflict, review, take }, { key: digest(JSON.stringify([conflict, review, take])) });
          if (life.ended) return;
          busy.value = false;
          if (out.state === "competing") await load();
          else if (input.conflict || (questions.peek()?.total ?? 0) < 2) screen.close();
          else await back();
        } catch (error) {
          if (life.ended) return;
          busy.value = false;
          failure.value = why(error);
          comparison.value = null;
          await load(true);
        }
      };
      stay.on(syncChanged, refresh);
      life.own(stay.rights(() => {
        comparison.value = null;
        questions.value = null;
        refresh();
      }));
      void load();

      return () => {
        if (loading.value) return h(LoadingState, {});
        const all = questions.value, item = comparison.value;
        const problem = failure.value ?? (item?.reason && pair(item.reason));
        const warning = problem && h(FailedState, {
          density: "inline", live: "alert", tone: "warn", cause: problem, retry: { label: retry, onPress: again },
        });
        if (item) return [
          all && all.total > 1 && h(UnfoldingAction, { label: ["所有冲突", "All conflicts"], icon: "arrow-left", onPress: back, blocked: busy.value ? ["正在保存", "Saving"] : undefined }),
          warning, versions(item, stay.me, busy.value, choose(item), open,
            item.issue.first.copy && item.issue.second.copy && item.review && context.has(conflictFiles) && context.use(conflictFiles).beside ? beside(item) : undefined),
        ];
        if (!all) return warning ?? h(LoadingState, {});
        if (!all.total) return h(EmptyState, { reason: ["没有待解决的冲突。", "No conflicts to resolve."], announce: true });
        const next = page + all.entries.length;
        return [
          failure.value && h(AlertBar, { text: failure.value, tone: "warn" }),
          list({ label: title, place: "sync.conflicts", rows: all.entries, id: row => row.conflict, name: row => row.path || row.preview,
            more: row => row.path && row.preview ? asWritten(row.preview) : null, onOpen: row => go(row.conflict), facts: [], empty: null }),
          (page > 0 || next < all.total) && h(ActionRow, { label: ["翻页", "Pages"] },
            page > 0 && h(Button, { label: ["上一页", "Previous page"], onPress: () => go(undefined, Math.max(0, page - conflictLimits.page)) }),
            next < all.total && h(Button, { label: ["下一页", "Next page"], onPress: () => go(undefined, next) })),
        ];
      };
    });
  };

  async function show(input: Request, { by }: Eye): Promise<Of<typeof showConflicts.output>> {
    const ui = context.use(screens), open = () => ui.open(conflictDialog, input);
    if (!by.agent) { await open(); return { shown: "dialog" }; }
    const offer = toast(ui.here, {
      key: showConflicts.id, lasting: true, arrives: true,
      text: ["Agent 请你核对两版内容。", "Your agent wants you to compare two versions."],
      action: { label: ["核对", "Compare"], onPress: open },
    });
    context.defer(offer.close);
    return { shown: "offered" };
  }

  return { operations: { showConflicts: show }, gives: { "sync.conflicts-dialog": draw } };
}
