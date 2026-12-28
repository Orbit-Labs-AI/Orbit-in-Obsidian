import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { firstWords } from "../../../../src/modules/comment/window/preview.ts";

const stands = { picture: "Picture", formula: "Formula" };
const shown = (cases: Readonly<Record<string, string>>) => { for (const [text, words] of Object.entries(cases)) strictEqual(firstWords(text, stands), words, text); };

test("a thread is listed by the first words of its comment, without the marks that dress them", () => shown({
  "The **fee** rises to *45 crowns* in May\n- ask the harbour master": "The fee rises to 45 crowns in May",
  "\n\n## ==Fees== and ~~tolls~~\n\nMore": "Fees and tolls",
  "> - [ ] call `the pier`\n> - [ ] pay": "call the pier",
  "> [!warning] High **tide**\n> Stay away": "High tide",
  "| *Boat* | Fee |\n| --- | --- |\n| Skiff | 40 |": "Boat",
  "```js\nconst fee = 40;\n```": "const fee = 40;",
  "2 \\* 3 and snake_case_name, @harbour-master": "2 * 3 and snake_case_name, @harbour-master",
  "**费用**涨到*45 克朗*": "费用涨到45 克朗",
}));

test("a link is listed by its words, a picture and a formula by a word for them", () => shown({
  "See [the **list**](https://example.org/a) and [[Notes/Tide|the tide]]": "See the list and the tide",
  "[[Tide]] first": "Tide first",
  "![[pier.png|300]]": "Picture",
  "![old map](maps/old.png) of the pier": "Picture of the pier",
  "![[Tide]] says so": "Tide says so",
  "So $a^2 + b_1$ it is": "So Formula it is",
  "$$\n\\int_0^1 x\n$$\n\nas shown": "Formula",
}));

test("what is hidden is passed over, and a comment without any words is listed as it was typed", () => shown({
  "%% to myself %%\n\nThe fee": "The fee",
  "---": "---",
  "": "",
}));
