import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { buttonCode } from "./button.ts";
import { formCode } from "./form.ts";
import { chartCode } from "./chart.ts";
import { contentsCode } from "./contents.ts";
import { editor } from "./edit.ts";
import { insertion } from "./insert.ts";
import { numbersCode } from "./numbers.ts";
import { declarations } from "./skill.ts";

export default implement(genuiModule, context => {
  const knows = declarations(context);
  return {
    gives: {
      "genui.button": buttonCode,
      "genui.form": formCode,
      "genui.edit": editor(knows, () => context.use(screens).stay(context.signal)),
      "genui.insert": insertion(knows, () => context.say({ zh: "zh", en: "en" }) === "zh" ? "zh" : "en"),
      "genui.contents": contentsCode,
      "genui.chart": chartCode,
      "genui.numbers": numbersCode,
    },
  };
});
