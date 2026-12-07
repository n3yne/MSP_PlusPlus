"use strict";

const md = require("../plugins/ai-features/markdown");

describe("ai-features markdown.toHtml", () => {
  test("paragraphs, bold, italic, code and links", () => {
    expect(md.toHtml("Hello **bold** and *it* and `x<y`\nnext [Site](https://a.com/p?q=1)\n\nTwo")).toBe(
      '<p>Hello <strong>bold</strong> and <em>it</em> and <code>x&lt;y</code><br>next <a href="https://a.com/p?q=1">Site</a></p><p>Two</p>'
    );
  });

  test("headings become bold paragraphs", () => {
    expect(md.toHtml("## Summary ##\ntext")).toBe("<p><strong>Summary</strong></p><p>text</p>");
  });

  test("bulleted, numbered and nested lists", () => {
    expect(md.toHtml("- a\n- b\n  - c\n- d")).toBe("<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>");
    expect(md.toHtml("1. one\n2. two")).toBe("<ol><li>one</li><li>two</li></ol>");
    expect(md.toHtml("3. x\n4. y")).toBe('<ol start="3"><li>x</li><li>y</li></ol>');
  });

  test("code blocks, quotes and rules", () => {
    expect(md.toHtml("```\na < b\n```")).toBe("<pre><code>a &lt; b</code></pre>");
    expect(md.toHtml("> q1\n> q2")).toBe("<blockquote>q1<br>q2</blockquote>");
    expect(md.toHtml("a\n\n---\n\nb")).toBe("<p>a</p><hr><p>b</p>");
  });

  test("never lets model output add markup or unsafe links", () => {
    const html = md.toHtml('<script>x</script> [bad](javascript:alert(1)) <img src=x onerror=y>');
    expect(html).not.toMatch(/<script|<img|href="javascript/);
  });

  test("empty input", () => {
    expect(md.toHtml("")).toBe("");
    expect(md.toHtml(null)).toBe("");
  });
});
