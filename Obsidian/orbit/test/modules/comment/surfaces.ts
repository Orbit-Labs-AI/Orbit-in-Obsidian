import type { OrbitAppSession } from "../../e2e/app.ts";
import { Hand } from "../../e2e/hand.ts";

const handOf = (session: OrbitAppSession) => new Hand((method, params) => session.host.cdp!.send(method, params));

export async function useCommentDialog(session: OrbitAppSession) {
  await session.host.eval(async () => {
    const plugin = (globalThis as any).app.plugins.plugins.orbit;
    await plugin.ready;
    const { orbit } = plugin.running;
    await orbit.me.call(orbit.named("config.update"), { for: "device", set: { "comment.show-in-margin": false } });
    await orbit.still();
  });
}

export async function tabTo(session: OrbitAppSession, selector: string, backwards = false) {
  const hand = handOf(session);
  for (let step = 0; step < 32; step++) {
    if (await hand.run(selector => document.activeElement?.matches(selector), selector)) return;
    await hand.key("Tab", "Tab", 9, backwards ? 8 : 0);
  }
  throw new Error("Tab did not reach " + selector);
}

export const replyField = '.orbit-dialog .orbit-composer :is(.cm-content, textarea)';

export async function pressCommentAction(session: OrbitAppSession, labels: readonly string[], scope = ".orbit-dialog .orbit-thread-foot .orbit-action-row") {
  const hand = handOf(session);
  const buttons = scope + ' button:not([data-words="folded"])';
  const find = (selector: string, names: readonly string[]) => [...document.querySelectorAll<HTMLElement>(selector)].find(one =>
    one.getClientRects().length && getComputedStyle(one).visibility === "visible" &&
    [one.getAttribute("aria-label"), one.textContent?.trim(), one.innerText.trim()].some(name => name && names.includes(name)));
  const menu = ["More", "更多", "More actions", "更多操作"];
  const visible = await hand.run(selector => [...document.querySelectorAll<HTMLElement>(selector)]
    .filter(one => one.getClientRects().length && getComputedStyle(one).visibility === "visible")
    .flatMap(one => [one.getAttribute("aria-label"), one.textContent?.trim(), one.innerText.trim()]), buttons);
  const direct = labels.some(label => visible.includes(label));
  if (!direct) await hand.reach("More actions", find, buttons, menu);
  await hand.reach(labels.join(" / "), find, direct ? buttons : '[role="menu"] [role="menuitem"]', labels);
}

export async function pressThreadBack(session: OrbitAppSession, scope = ".orbit-dialog") {
  await pressCommentAction(session, ["All threads", "全部讨论"], scope + " .orbit-thread-foot-extra");
}

export async function chooseStatus(session: OrbitAppSession, scope: string, names: readonly string[]) {
  const hand = handOf(session);
  const selector = scope + ' .orbit-action-row button[role="radio"]';
  await hand.reach(names.join(" / "), (selector, names) => [...document.querySelectorAll<HTMLElement>(selector)].find(one => names.includes(one.innerText.trim())), selector, names);
  await hand.until("selected " + names.join(" / "), (selector, names) => [...document.querySelectorAll<HTMLElement>(selector + '[aria-checked="true"]')].some(one => names.includes(one.innerText.trim())), selector, names);
}
