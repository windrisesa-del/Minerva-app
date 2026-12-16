import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".module.css")) return nextLoad(url, context);
    return {
      format: "module",
      shortCircuit: true,
      source: "export default new Proxy({}, { get: (_, key) => String(key) });",
    };
  },
});

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { AssistantOutline } = await jiti.import("./ChatMinimap.tsx");

test("renders math in headings without disabling heading navigation", () => {
  const html = renderToStaticMarkup(
    React.createElement(AssistantOutline, {
      markdown: String.raw`# Inline $f_{k,t+1}$

## Parentheses \(x^2 + y^2\)`,
      onHeadingClick() {},
    }),
  );

  assert.match(html, /class="katex"/);
  assert.match(html, /data-preview-heading-index="0"/);
  assert.match(html, /data-preview-heading-index="1"/);
  assert.doesNotMatch(html, /disabled=""/);
});

test("a concise outline hides third-level headings without changing jump indices", () => {
  const html = renderToStaticMarkup(React.createElement(AssistantOutline, {
    markdown: "## First\n\n### Detail\n\n> ## Quoted\n\n## Last", onHeadingClick() {},
  }));
  assert.match(html, /data-preview-heading-index="0"/);
  assert.match(html, /data-preview-heading-index="3"/);
  assert.doesNotMatch(html, />Detail<|>Quoted</);
});

test("answers without headings still produce a clickable preview", () => {
  const html = renderToStaticMarkup(React.createElement(AssistantOutline, {
    markdown: "- Only list item\n- Another item", onAnswerClick() {},
  }));
  assert.match(html, /<button[^>]*class="paragraph"/);
  assert.match(html, /Only list item/);
});

test("cached previews preserve hidden heading indices and remain unmodified across switches", () => {
  const render = (markdown) => renderToStaticMarkup(React.createElement(AssistantOutline, { markdown, onHeadingClick() {} }));
  const markdown = "## Cached first\n\n### Hidden detail\n\n> ## Nested heading\n\n## Cached last";
  const first = render(markdown);
  render("## Another turn\n\nAn unrelated answer.");
  assert.equal(render(markdown), first);
  assert.match(first, /data-preview-heading-index="3"/);
  assert.doesNotMatch(first, />Hidden detail<|>Nested heading</);
});
