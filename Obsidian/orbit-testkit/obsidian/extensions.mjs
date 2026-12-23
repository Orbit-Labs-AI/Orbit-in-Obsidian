export function extensionRegistrations() {
  class Facet {
    of(value) { return { value, is: target => target === this }; }
    static define() { return new Facet(); }
  }
  class Compartment extends Facet {
    reconfigure(value) { return this.of(value); }
  }
  return {
    "@codemirror/state": {
      StateEffect: Facet, StateField: { define: spec => spec },
      EditorState: { readOnly: new Facet() }, Compartment,
      RangeSet: { empty: [] },
    },
    "@codemirror/view": {
      WidgetType: class WidgetType {},
      ViewPlugin: { fromClass: (type, spec) => ({ type, spec }) },
      Decoration: { none: [] },
      EditorView: { domEventHandlers: handlers => ({ handlers }) },
    },
    "@codemirror/language": {},
  };
}
