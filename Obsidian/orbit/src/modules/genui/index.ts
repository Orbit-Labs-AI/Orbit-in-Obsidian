import type { Language } from "../../contracts/component.ts";
import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { buttonCode } from "./button.ts";
import { formCode } from "./form.ts";
import { chartCode } from "./chart.ts";
import { completion } from "./complete.ts";
import { contentsCode } from "./contents.ts";
import { editor } from "./edit.ts";
import { insertion } from "./insert.ts";
import { numbersCode } from "./numbers.ts";
import { declarations } from "./skill.ts";

export default implement(genuiModule, context => {
  const knows = declarations(context);
  const language = (): Language => context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en";
  return {
    gives: {
      "genui.button": buttonCode,
      "genui.form": formCode,
      "genui.edit": editor(knows, () => context.use(screens).stay(context.signal)),
      "genui.insert": insertion(knows, language),
      "genui.complete": completion(knows, language),
      "genui.contents": contentsCode,
      "genui.chart": chartCode,
      "genui.numbers": numbersCode,
    },
  };
});
