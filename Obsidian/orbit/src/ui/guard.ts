import { Component, type ComponentChildren } from "preact";
import { brokenView, Standing, type Ground } from "./component.ts";

/** One broken part shows a sentence and a way to try again; what stands around it goes on. */
export class Guard extends Component<{ readonly children?: ComponentChildren }, { broken: boolean }> {
  static override contextType = Standing;
  override state = { broken: false };

  override componentDidCatch(error: unknown) {
    (this.context as Ground).report(error);
    this.setState({ broken: true });
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    return brokenView(this.context as Ground, () => this.setState({ broken: false }));
  }
}
