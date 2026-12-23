const FENCED = /^\x60{3}(\w*)[^\n]*\n([^]*?)^\x60{3}$/m, TAG = /(<\/?[a-z][^<>]*>)/i;

export function createMarkdownRenderer({ highlighted = Promise.resolve() } = {}) {
  const steps = [], read = new WeakMap(), diagrams = [];
  const textOf = code => {
    if (!read.has(code)) read.set(code, code.textContent.replace(/\n$/, ""));
    return read.get(code);
  };
  const add = (parent, tag, className, text = "") => {
    const element = parent.ownerDocument.createElement(tag);
    element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  };
  const MarkdownPreviewRenderer = {
    registerPostProcessor(step, order) {
      step.sortOrder = order;
      steps.push(step);
      steps.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    },
    unregisterPostProcessor(step) {
      for (let index = steps.length - 1; index >= 0; index--) if (steps[index] === step) steps.splice(index, 1);
    },
  };
  const MarkdownRenderer = {
    render(_app, markdown, element) {
      const [, language, code] = FENCED.exec(markdown.replace(/^[ \t>]*/gm, "")), block = add(element, "pre", "");
      add(block, "code", "language-" + language, code);
      const pending = [];
      for (const step of steps) pending.push(step(element, {}));
      return Promise.all(pending);
    },
  };
  MarkdownPreviewRenderer.registerPostProcessor(element => {
    for (const code of element.querySelectorAll("code.language-mermaid")) diagrams.push(textOf(code));
  });
  MarkdownPreviewRenderer.registerPostProcessor(element => {
    for (const code of element.querySelectorAll("pre > code")) {
      const text = textOf(code), button = add(code.parentElement, "button", "copy-code-button");
      button.addEventListener("click", () => button.ownerDocument.defaultView.navigator.clipboard.writeText(text));
    }
  });
  MarkdownPreviewRenderer.registerPostProcessor(async element => {
    await highlighted;
    for (const code of element.querySelectorAll("code")) {
      const parts = code.textContent.split(TAG);
      code.textContent = "";
      parts.forEach((part, index) => add(code, "span", index % 2 ? "token tag" : "", part));
    }
  }, 100);
  return { obsidian: { MarkdownRenderer, MarkdownPreviewRenderer }, steps, diagrams };
}

export async function copyCode(element) {
  element.querySelector(".copy-code-button").click();
  return element.ownerDocument.defaultView.navigator.clipboard.readText();
}
