import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { chartCode } from "./chart.ts";
import { numbersCode } from "./numbers.ts";
import { contentsCode } from "./contents.ts";

export default implement(genuiModule, () => ({
  gives: {
    "genui.contents": contentsCode,
    "genui.chart": chartCode,
    "genui.numbers": numbersCode,
  },
}));
