import { Component, createElement } from "preact";
import { Standing, type Child, type Ground } from "./component.ts";
import { inLanguage } from "./words.ts";

/** One broken part shows a sentence and a way to try again; what stands around it goes on. */
export class Guard extends Component<{ readonly children?: Child }, { broken: boolean }> {
  static override contextType = Standing;
  override state = { broken: false };

  override componentDidCatch(error: unknown) {
    (this.context as Ground).report(error);
    this.setState({ broken: true });
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    const { host } = this.context as Ground, language = host.language.value;
    return createElement("p", { class: "orbit orbit-broken", role: "alert" },
      inLanguage(["这一部分没有显示出来。", "This part could not be shown."], language),
      createElement("button", { type: "button", class: "orbit orbit-broken-again", onClick: () => this.setState({ broken: false }) }, inLanguage(["再试一次", "Try again"], language)));
  }
}
