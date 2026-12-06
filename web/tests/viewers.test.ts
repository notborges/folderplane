import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderMarkdown } from "../src/viewers/markdown";

function html(source: string): string {
  return renderToStaticMarkup(createElement("div", null, renderMarkdown(source)));
}

test("Markdown keeps script URLs inactive", () => {
  const rendered = html("[ok](https://example.com) [bad](javascript:alert(1))");
  expect(rendered).toContain('href="https://example.com"');
  expect(rendered).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
});

test("raw HTML is escaped before rendering", () => {
  for (const source of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>"]) {
    const rendered = html(source);
    expect(rendered).toContain("&lt;");
    expect(rendered).not.toMatch(/<(script|img)\b/i);
  }
});
