import { genuiModule } from "../../contracts/genui.ts";
import { implement } from "../../kernel/index.ts";
import { buttonCode } from "./button.ts";
import { formCode } from "./form.ts";

export default implement(genuiModule, () => ({
  gives: {
    "genui.button": buttonCode,
    "genui.form": formCode,
  },
}));
