import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { contentsCode } from "./contents.ts";

export default implement(genuiModule, () => ({
  gives: {
    "genui.contents": contentsCode,
  },
}));
