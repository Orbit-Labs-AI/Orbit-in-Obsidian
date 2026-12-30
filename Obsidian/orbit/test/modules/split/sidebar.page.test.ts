import assert from "node:assert/strict";
import test from "node:test";
import { openChrome } from "../../ui/kit/chrome.ts";
import { styles } from "../../ui/kit/serve.ts";

test("split pane separator leaves the last upper file row clickable 12 px above the bar on desktop and expands to 44 px under coarse pointers", {
  tags: ["split.collapse-panes"],
}, async t => {
  const chrome = await openChrome();
  t.after(() => chrome.close());
  const page = await chrome.page("about:blank");
  try {
    await page.size(260, 420, false);

    const css = styles();
    const res = await page.run((sheetText: string) => {
    const style = document.createElement("style");
    style.textContent = sheetText + "\nhtml, body { margin: 0; height: 100%; } .host { display: flex; flex-direction: column; width: 240px; height: 400px; } .nav-files-container { height: 100%; display: flex; flex-direction: column; justify-content: flex-end; } .tree-item-self { height: 24px; line-height: 24px; }";
    document.head.append(style);

    const host = document.createElement("div");
    host.className = "host";
    const split = document.createElement("div");
    split.className = "orbit-split";

    const head1 = document.createElement("div");
    head1.className = "orbit-split-head";
    head1.style.height = "36px";
    const pane1 = document.createElement("div");
    pane1.dataset.orbitPane = "upper";
    const files1 = document.createElement("div");
    files1.className = "nav-files-container";
    const row = document.createElement("div");
    row.className = "tree-item-self";
    row.dataset.path = "Notes/last.md";
    row.textContent = "last.md";
    files1.append(row);
    pane1.append(files1);

    const bar = document.createElement("div");
    bar.setAttribute("role", "separator");
    const head2 = document.createElement("div");
    head2.className = "orbit-split-head";
    head2.style.height = "36px";
    const pane2 = document.createElement("div");
    pane2.dataset.orbitPane = "middle";

    split.append(head1, pane1, bar, head2, pane2);
    host.append(split);
    document.body.append(host);

    const barRect = bar.getBoundingClientRect();
    const x = barRect.left + barRect.width / 2;
    const hit12Above = document.elementFromPoint(x, barRect.top - 12);
    const hit4Above = document.elementFromPoint(x, barRect.top - 4);
    const coarseRules: { selector: string; flexBasis: string; insetBlockStart: string; insetBlockEnd: string }[] = [];
    const walk = (rules: CSSRuleList, inCoarse: boolean) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule) {
          if (inCoarse && /\[role=["']?separator["']?\]/.test(rule.selectorText)) {
            coarseRules.push({
              selector: rule.selectorText,
              flexBasis: rule.style.flexBasis,
              insetBlockStart: rule.style.insetBlockStart,
              insetBlockEnd: rule.style.insetBlockEnd,
            });
          }
        } else if (rule instanceof CSSMediaRule) {
          walk(rule.cssRules, inCoarse || rule.conditionText.includes("pointer: coarse"));
        } else if ("cssRules" in rule && rule.cssRules) {
          walk(rule.cssRules as CSSRuleList, inCoarse);
        }
      }
    };
    walk(style.sheet!.cssRules, false);

    return {
      barHeight: Math.round(barRect.height),
      hit12Path: hit12Above?.closest<HTMLElement>(".tree-item-self")?.dataset.path ?? null,
      hit12Role: hit12Above?.getAttribute("role") ?? null,
      hit4Role: hit4Above?.getAttribute("role") ?? null,
      coarseRules,
    };
  }, css);

  assert.equal(res.barHeight, 8);
  assert.equal(res.hit12Path, "Notes/last.md", `12 px above separator hit role=${res.hit12Role} instead of upper file row`);
  assert.equal(res.hit4Role, "separator");
  assert.ok(
    res.coarseRules.some(r => !r.selector.includes("::after") && r.flexBasis === "16px"),
    `expected coarse separator flex-basis: 16px, got ${JSON.stringify(res.coarseRules)}`,
  );
    assert.ok(
      res.coarseRules.some(r => r.selector.includes("::after") && r.insetBlockStart === "-14px" && r.insetBlockEnd === "-14px"),
      `expected coarse separator::after inset-block: -14px, got ${JSON.stringify(res.coarseRules)}`,
    );
  } finally {
    await page.close();
  }
});

test("split panes hide away and folded native bodies and give each open pane its share in Obsidian's unlayered styles", {
  tags: ["split.collapse-panes"],
}, async t => {
  const chrome = await openChrome();
  t.after(() => chrome.close());
  const page = await chrome.page("about:blank");
  try {
    await page.size(280, 460, false);

    const css = styles();
    const res = await page.run((sheetText: string) => {
      const style = document.createElement("style");
      style.textContent = sheetText + [
        "html, body { margin: 0; height: 100%; }",
        ".host { display: flex; flex-direction: column; width: 260px; height: 420px; }",
        ".workspace-leaf-content { display: flex; flex-direction: column; }",
        ".nav-files-container { flex: 1 1 0; padding: 4px 12px 24px 12px; }",
        ".tree-item-self { height: 24px; line-height: 24px; }",
      ].join("\n");
      document.head.append(style);

      const host = document.createElement("div");
      host.className = "host";
      const split = document.createElement("div");
      split.className = "orbit-split";
      host.append(split);
      document.body.append(host);

      const row = (text: string) => {
        const el = document.createElement("div");
        el.className = "tree-item-self";
        el.textContent = text;
        return el;
      };
      const make = (id: string, cls: string, texts: string[]) => {
        const head = document.createElement("div");
        head.className = "orbit-split-head";
        head.style.height = "36px";
        head.textContent = id;
        const body = document.createElement("div");
        body.className = cls;
        body.dataset.orbitPane = id;
        body.style.setProperty("--orbit-share", "33.3333");
        if (cls === "workspace-leaf-content") {
          const inner = document.createElement("div");
          inner.className = "nav-files-container";
          inner.append(...texts.map(row));
          body.append(inner);
        } else body.append(...texts.map(row));
        const bar = document.createElement("div");
        bar.setAttribute("role", "separator");
        return { head, body, bar };
      };

      const upper = make("upper", "workspace-leaf-content", []);
      upper.head.hidden = true;
      upper.body.hidden = true;
      upper.bar.hidden = true;
      const middle = make("middle", "nav-files-container", ["Draft", "Launch", "map"]);
      middle.bar.hidden = true;
      const agent = make("agent", "workspace-leaf-content", ["Orbit-Ob"]);
      split.append(upper.bar, upper.head, upper.body, middle.bar, middle.head, middle.body, agent.bar, agent.head, agent.body);

      const hiddenUpperH = upper.body.getBoundingClientRect().height;
      upper.body.hidden = false;
      upper.body.setAttribute("data-folded", "");
      const foldedUpperDisplay = getComputedStyle(upper.body).display;
      upper.body.removeAttribute("data-folded");
      upper.body.hidden = true;

      const middleH = middle.body.getBoundingClientRect().height, agentH = agent.body.getBoundingClientRect().height;
      const launch = [...middle.body.querySelectorAll<HTMLElement>(".tree-item-self")].find(el => el.textContent === "Launch")!;
      const r = launch.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        hiddenUpperH, foldedUpperDisplay, middleH, agentH,
        hitText: at?.closest<HTMLElement>(".tree-item-self")?.textContent ?? null,
        hitRole: at?.getAttribute("role") ?? null,
      };
    }, css);

    assert.equal(res.hiddenUpperH, 0, "an away native body with hidden still takes flex height");
    assert.equal(res.foldedUpperDisplay, "none", "a folded native body with data-folded is not display:none");
    assert.ok(Math.abs(res.middleH - res.agentH) <= 2 && res.middleH > 80, `middle share ${res.middleH} vs agent share ${res.agentH}`);
    assert.equal(res.hitText, "Launch", `clicking Launch hit role=${res.hitRole} instead`);
  } finally {
    await page.close();
  }
});
