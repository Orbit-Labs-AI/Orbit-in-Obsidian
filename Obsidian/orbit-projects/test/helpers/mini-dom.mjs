import { FakeDocument, depthOf, elementsOf, replayParser, textsOf } from "../../../orbit-core/test/kit/dom-stub.mjs";

export function miniDocument(options) {
  return new FakeDocument(options);
}

export { depthOf, elementsOf, replayParser, textsOf };
