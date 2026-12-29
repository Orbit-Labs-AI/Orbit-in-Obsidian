import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { chartCode } from "./chart.ts";
import { numbersCode } from "./numbers.ts";
import { contentsCode } from "./contents.ts";

import { insertion } from "./insert.ts";
import { declarations } from "./skill.ts";

export default implement(genuiModule, context => {
  const knows = declarations(context);
  return {
  gives: {
    "genui.insert": insertion(knows, () => context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en"),
    "genui.contents": contentsCode,
    "genui.chart": chartCode,
    "genui.numbers": numbersCode,
  },
  };
});
