import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JsonView } from "../src/components/json-view.js";
import { readable } from "../src/lib/describe.js";

const render = (text: string) => renderToStaticMarkup(createElement(JsonView, { text }));
const textOf = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");

describe("what a check returned", () => {
  it("is coloured by kind, without changing a character", () => {
    const text = JSON.stringify(
      { "at: 1": "09:38:37", n: -1.5e3, ok: true, off: false, none: null, q: 'a "b" <i>' },
      null,
      2,
    );
    const html = render(text);
    expect(textOf(html)).toBe(text);
    expect(html).toContain('<span class="json-key">&quot;at: 1&quot;</span>:');
    expect(html).toContain('<span class="json-string">&quot;09:38:37&quot;</span>');
    for (const kind of ["number", "true", "false", "null"]) expect(html).toContain(`json-${kind}`);
    expect(html).not.toContain("<i>");
  });

  it("is still coloured when it was cut short", () => {
    const text = '{\n  "values": [1, "unfin';
    expect(textOf(render(text))).toBe(text);
    expect(render(text)).toContain("json-key");
  });

  it("stays plain when it is an error message", () => {
    expect(render("Error: Docker answered 400")).toBe("<pre>Error: Docker answered 400</pre>");
  });
});

describe("JSON held inside a string", () => {
  it("is unpacked, and anything else is left as it was", () => {
    const line = JSON.stringify({ level: 50, err: "boom", body: '{"id":1}' });
    const output = JSON.stringify([
      { count: 2, latest: line, cut: '{"level":5', text: "[warn] x" },
    ]);
    expect(JSON.parse(readable(output))).toEqual([
      {
        count: 2,
        latest: { level: 50, err: "boom", body: { id: 1 } },
        cut: '{"level":5',
        text: "[warn] x",
      },
    ]);
  });
});
