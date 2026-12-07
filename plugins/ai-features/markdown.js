// Turns the Markdown an AI model writes into the small HTML subset the note
// editor (and the site's own note editor, through Note Backup sync) understands:
// paragraphs, headings, bold, italic, strikethrough, inline code, code blocks,
// links, quotes, rules and bulleted/numbered lists (one nesting level per two
// spaces of indent). Everything is escaped first, so model output can never add
// markup of its own. Loaded by renderer.js through a script tag and by tests
// through require().
(function (root) {
  "use strict";

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function inline(raw) {
    const codes = [];
    let s = esc(raw).replace(/`([^`\n]+)`/g, function (_, c) {
      codes.push("<code>" + c + "</code>");
      return "\uE000" + (codes.length - 1) + "\uE000";
    });
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/__(.+?)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*(?!\s)(.+?)(?<!\s)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/(^|[^_\w])_(?!\s)(.+?)(?<!\s)_(?![_\w])/g, "$1<em>$2</em>")
      .replace(/~~(.+?)~~/g, "<s>$1</s>");
    return s.replace(/\uE000(\d+)\uE000/g, function (_, i) { return codes[Number(i)]; });
  }

  const BULLET = /^(\s*)[-*+•]\s+(.*)$/;
  const ORDERED = /^(\s*)(\d+)[.)]\s+(.*)$/;

  function toHtml(text) {
    const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [];
    const stack = []; // open lists: { tag, indent }
    let i = 0;

    function flushPara() {
      if (para.length) { out.push("<p>" + para.map(inline).join("<br>") + "</p>"); para = []; }
    }
    function closeLists(toDepth) {
      while (stack.length > toDepth) out.push("</li></" + stack.pop().tag + ">");
    }

    for (; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      const fence = trimmed.match(/^```/);
      if (fence) {
        flushPara(); closeLists(0);
        const code = [];
        for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
        out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
        continue;
      }
      if (!trimmed) { flushPara(); closeLists(0); continue; }

      const item = line.match(BULLET) || line.match(ORDERED);
      if (item && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
        flushPara();
        const ordered = item.length === 4;
        const indent = item[1].replace(/\t/g, "  ").length;
        const body = ordered ? item[3] : item[2];
        const tag = ordered ? "ol" : "ul";
        while (stack.length && stack[stack.length - 1].indent > indent) out.push("</li></" + stack.pop().tag + ">");
        const top = stack[stack.length - 1];
        if (!top || indent > top.indent) {
          out.push("<" + tag + (ordered && item[2] !== "1" ? ' start="' + Number(item[2]) + '"' : "") + "><li>");
          stack.push({ tag, indent });
        } else if (top.tag !== tag) {
          out.push("</li></" + stack.pop().tag + ">");
          out.push("<" + tag + "><li>");
          stack.push({ tag, indent });
        } else {
          out.push("</li><li>");
        }
        out.push(inline(body));
        continue;
      }

      closeLists(0);
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); out.push("<hr>"); continue; }
      const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (heading) { flushPara(); out.push("<p><strong>" + inline(heading[2]) + "</strong></p>"); continue; }
      const quote = trimmed.match(/^>\s?(.*)$/);
      if (quote) {
        flushPara();
        const q = [quote[1]];
        while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) q.push(lines[++i].replace(/^\s*>\s?/, ""));
        out.push("<blockquote>" + q.map(inline).join("<br>") + "</blockquote>");
        continue;
      }
      para.push(trimmed);
    }
    flushPara(); closeLists(0);
    return out.join("");
  }

  const api = { toHtml, inline };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.AiMarkdown = api;
})(typeof window !== "undefined" ? window : null);
