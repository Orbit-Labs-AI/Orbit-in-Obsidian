import assert from "node:assert/strict";
import type { Hand } from "../e2e/hand.ts";
import type { StandInProviders } from "./accounts.ts";

export const SECRET_FIELD = '.orbit-dialog input[type="password"]';
export const TEXT_FIELD = '.orbit-dialog input[type="text"]';

export interface AgentsPageOptions {
  readonly hand: () => Hand;
  readonly zh?: boolean;
  readonly phone?: boolean;
  readonly touch?: (type: "touchStart" | "touchEnd", touchPoints: readonly { readonly x: number; readonly y: number }[]) => Promise<unknown>;
  readonly providers?: Pick<StandInProviders, "asked">;
  readonly onTerms?: () => Promise<void>;
}

/** Walks the Agents settings page to connect a model account, choose a model, agree to terms, and confirm it is in use. */
export function agentsPage(options: AgentsPageOptions) {
  const zh = options.zh === true, phone = options.phone === true;
  const t = (chinese: string, english: string) => zh ? chinese : english;
  const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  const pane = () => options.hand();

  /** What stands below the edge of its page or dialog comes into sight first, as a wheel would bring it. */
  const press = async (label: string, words: string) => {
    const find = (words: string, look: boolean) => {
      const found = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemcheckbox]")]
        .filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words))
        .at(-1);
      if (found && !look) found.scrollIntoView({ block: "center" });
      return !!found;
    };
    await pane().until(label + ": no " + words, find, words, true);
    await pane().run(find, words, false);
    if (!phone) return pane().press(label, words);
    await wait(300);
    const at = await pane().run(words => {
      const box = [...document.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=menuitemcheckbox]")]
        .filter(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words))
        .at(-1)!.getClientRects()[0]!;
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height };
    }, words);
    for (const [type, touchPoints] of [["touchStart", [{ x: at.x, y: at.y }]], ["touchEnd", []]] as const) {
      await options.touch!(type, touchPoints);
    }
  };

  const flat = () => document.body.innerText.replace(/\s+/g, " ");

  const says = async (words: string) => {
    let seen = "";
    for (const end = Date.now() + 9_000; Date.now() < end; await wait(60)) if ((seen = await pane().run(flat)).includes(words)) return;
    await pane().picture("missing").catch(() => {});
    assert.fail(`"${words}" is not on the page: ${seen.slice(-1_200)}`);
  };

  const into = async (selector: string, words: string, replace: string | null = null) => {
    await pane().until("the field " + selector, (selector, replace) => {
      const all = document.querySelectorAll<HTMLInputElement>(selector), field = all[all.length - 1];
      return !!field && (replace === null || field.value === replace);
    }, selector, replace);
    await pane().run(selector => {
      const all = document.querySelectorAll<HTMLInputElement>(selector), field = all[all.length - 1]!;
      field.focus();
      field.select();
    }, selector);
    await pane().type(words);
  };

  const closed = () => pane().until("the dialog has closed", () => !document.querySelector(".orbit-dialog"));

  /** A dialog that follows another stands in its place, so its title says which one it is. */
  const titled = (words: string) => pane().until("the dialog " + words, words => !!document.querySelector<HTMLElement>(".orbit-dialog-title")?.innerText.includes(words), words);

  const connect = async (typed: string, provider = "Google") => {
    const controls = [t("连接账号", "Connect an account"), t("连接", "Connect")];
    const there = (labels: string[]) => labels.some(words => [...document.querySelectorAll<HTMLElement>("button, [role=button]")]
      .some(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)));
    await pane().until("the connect control", there, controls);
    const which = await pane().run(labels => labels.find(words => [...document.querySelectorAll<HTMLElement>("button, [role=button]")]
      .some(one => one.getClientRects().length && (one.innerText.trim() === words || one.getAttribute("aria-label") === words)))!, controls);
    await press("connect", which);
    await pane().until("the provider choice", name => [...document.querySelectorAll<HTMLElement>('.orbit-dialog [role="radio"]')].some(one => {
      const { left, top, width, height } = one.getBoundingClientRect();
      return one.innerText.trim() === name && one.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }), provider);
    await press("the provider", provider);
    await pane().until(provider + " chosen", name => document.querySelector<HTMLElement>('.orbit-dialog [role="radio"][aria-checked="true"]')?.innerText.trim() === name, provider);
    await into(SECRET_FIELD, typed);
  };

  const chooseModel = async (find: string, byKey = false) => {
    await titled(t("选择模型", "Choose a model"));
    await pane().until("a model of the account is marked", () => !!document.querySelector(".orbit-dialog [role=option][aria-selected=true]"));
    await into('.orbit-dialog input[role="combobox"]', find);
    await pane().until("the model is found", find => document.querySelector(".orbit-dialog [role=option]")?.textContent?.includes(find), find);
    if (byKey) await pane().key("Enter", "Enter", 13); else await pane().clickOn(".orbit-dialog [role=option]");
    const before = options.providers?.asked.length ?? 0;
    await press("use", t("用 ", "Use ") + find);
    await titled(t("内容发给谁", "Who receives what you ask"));
    if (options.providers) assert.equal(options.providers.asked.length, before, "nothing leaves the device before he agrees");
  };

  const agree = async (provider = "Google", onTerms = options.onTerms) => {
    await titled(t("内容发给谁", "Who receives what you ask"));
    await says(t(`会发给 ${provider}`, `go to ${provider}`));
    await onTerms?.();
    await press("agree", t("同意发送", "Agree"));
    await closed();
  };

  const readAndAgree = async (provider = "Google", onTerms = options.onTerms) => {
    await press("read", t("查看并决定", "Read and decide"));
    await agree(provider, onTerms);
  };

  const connectAndUse = async (params: {
    readonly key: string;
    readonly model: string;
    readonly provider?: string;
    readonly byKey?: boolean;
    readonly submitByEnter?: boolean;
    readonly onConnect?: () => Promise<void>;
    readonly onTerms?: () => Promise<void>;
  }) => {
    const provider = params.provider ?? "Google";
    await connect(params.key, provider);
    await params.onConnect?.();
    if (params.submitByEnter) await pane().key("Enter", "Enter", 13);
    else await press("save the key", t("连接", "Connect"));
    await chooseModel(params.model, params.byKey ?? false);
    await agree(provider, params.onTerms ?? options.onTerms);
    await pane().until("nothing is left to do", () => !!document.querySelector('.orbit-setting-state[data-tone="good"]'));
  };

  return { t, press, flat, says, into, closed, titled, connect, chooseModel, agree, readAndAgree, connectAndUse };
}
