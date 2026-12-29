import { provePages } from "./kit/pages.ts";

/** Proofs with a fault of the kit each, and sound ones beside them. `chrome.test.ts` runs this file. */
provePages({ stuck: [
  { name: "a page that never answers", async run({ screen }) { await screen.run(() => { while (true); }); } },
  { name: "a window that never opens", async run({ screen, popout }) {
    await screen.run(() => { window.open = () => ({ document: document.implementation.createHTMLDocument() }) as Window; });
    await popout();
  } },
  { name: "sound beside them", async run({ screen }) { await screen.rest(); } },
  { name: "sound after them", async run({ screen, popout }) { await (await popout()).rest(); } },
] }, { patience: 4000 });
