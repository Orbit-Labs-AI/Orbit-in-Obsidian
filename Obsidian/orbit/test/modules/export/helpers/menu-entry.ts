import type { Hand } from "../../../e2e/hand.ts";

export async function pressMenuEntry(hand: Pick<Hand, "reach">, words: string): Promise<void> {
  await hand.reach("the entry in the open menu", (words: string) =>
    [...document.querySelectorAll<HTMLElement>(".menu .menu-item")]
      .filter(one => one.getClientRects().length)
      .find(one => one.innerText.trim() === words || one.querySelector(".menu-item-title")?.textContent?.trim() === words),
  words);
}
