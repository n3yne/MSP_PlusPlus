"use strict";

// Note Backup — formatting and pictures for live sync (window.NoteBackupRich)
//
// The site's note editor is read as plain text (for change detection and
// header/footer stripping, see strip.js) and, when the site plugin sends it, as
// HTML too. splitHtml() cuts that HTML at the same places strip.js cut the text,
// so the Notes tab keeps the notes' formatting and pictures, and the header and
// footer (such as the agent's signature) are put back on push exactly as the
// site wrote them, formatting and pictures included.
//
// The cut is found by counting visible characters: whitespace is left out of the
// count because the page's innerText and the HTML's text nodes space things
// differently, but the letters are the same. When they are not (hidden text,
// CSS that changes case...), splitHtml() returns null and the caller falls back
// to plain text, as before.
//
// Loaded by a <script> tag next to renderer.js and by the tests through require.
// It works on any DOM-like tree: nodes with nodeType, childNodes, nodeValue,
// localName, firstChild, cloneNode(true) and removeChild().
(function (root) {
  // Not counted: whitespace and the zero-width characters rich editors use as
  // caret markers.
  const SKIP = /[\s\u200B-\u200D\u2060\uFEFF]/;

  // Pictures stay with the notes they sit next to.
  const PICTURES = ["img"];
  // Line breaks and rules (and empty elements) next to the header or footer go
  // with it, so its spacing is put back as it was.
  const BLANKS = ["br", "hr", "wbr"];

  function countChars(text) {
    let n = 0;
    for (const ch of String(text || "")) if (!SKIP.test(ch)) n++;
    return n;
  }

  function compact(text) {
    let out = "";
    for (const ch of String(text || "")) if (!SKIP.test(ch)) out += ch;
    return out;
  }

  // Concatenated text of every text node under a node, in document order.
  function textOf(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    let out = "";
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) out += textOf(kids[i]);
    return out;
  }

  // cut = { n, b, f }: the header is characters [0, n), the body [n, b), the
  // footer [b, total), with f = total - b.
  function regionOfChar(i, cut) {
    return i < cut.n ? "header" : i < cut.b ? "body" : "footer";
  }
  // A picture after p characters: one between the header and the body, or the
  // body and the footer, belongs to the body.
  function regionOfPicture(p, cut) {
    return p < cut.n ? "header" : p <= cut.b ? "body" : "footer";
  }
  function regionOfBlank(p, cut) {
    if (cut.n > 0 && p <= cut.n) return "header";
    if (cut.f > 0 && p >= cut.b) return "footer";
    return "body";
  }

  function onlyWhitespace(node) {
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) {
      if (kids[i].nodeType !== 3) return false;
      if (compact(kids[i].nodeValue) !== "") return false;
    }
    return true;
  }

  // Removes everything under parent that is not in region `keep`. ctx.pos is
  // the count of characters passed so far. Returns true when anything changed.
  function prune(parent, keep, ctx) {
    let changed = false;
    const kids = Array.prototype.slice.call(parent.childNodes || []);
    for (const node of kids) {
      if (node.nodeType === 3) {
        let out = "";
        for (const ch of String(node.nodeValue || "")) {
          if (SKIP.test(ch)) {
            // Whitespace goes with the character before it.
            if (regionOfChar(Math.max(ctx.pos - 1, 0), ctx.cut) === keep) out += ch;
          } else {
            if (regionOfChar(ctx.pos, ctx.cut) === keep) out += ch;
            ctx.pos++;
          }
        }
        if (out !== node.nodeValue) changed = true;
        if (out) node.nodeValue = out;
        else parent.removeChild(node);
        continue;
      }
      if (node.nodeType !== 1) { parent.removeChild(node); changed = true; continue; }
      const tag = String(node.localName || node.tagName || "").toLowerCase();
      if (PICTURES.includes(tag)) {
        if (regionOfPicture(ctx.pos, ctx.cut) !== keep) { parent.removeChild(node); changed = true; }
        continue;
      }
      if (BLANKS.includes(tag) || !node.firstChild) {
        if (regionOfBlank(ctx.pos, ctx.cut) !== keep) { parent.removeChild(node); changed = true; }
        continue;
      }
      const inner = prune(node, keep, ctx);
      if (inner) changed = true;
      if (!node.firstChild || (inner && onlyWhitespace(node))) { parent.removeChild(node); changed = true; }
    }
    return changed;
  }

  // Splits the field's HTML like strip.split() split its text.
  //   html:  the field's HTML
  //   parts: { header, body, footer } from strip.split() of the field's text
  //   parse(html) → a container node holding the HTML (not attached anywhere)
  //   serialize(container) → its inner HTML
  // Returns { header, body, footer } as HTML, or null when the HTML's text
  // doesn't line up with the text that was split.
  function splitHtml(html, parts, parse, serialize) {
    if (typeof html !== "string" || !parts) return null;
    let tree;
    try { tree = parse(html); } catch { return null; }
    if (!tree) return null;
    const header = String(parts.header || "");
    const body = String(parts.body || "");
    const footer = String(parts.footer || "");
    const all = compact(textOf(tree));
    if (all !== compact(header) + compact(body) + compact(footer)) return null;

    const n = countChars(header);
    const f = countChars(footer);
    if (n === 0 && f === 0) return { header: "", body: serialize(tree), footer: "" };

    const cut = { n: n, b: all.length - f, f: f };
    const out = {};
    let bodyText = "";
    ["header", "body", "footer"].forEach(function (region) {
      const copy = tree.cloneNode(true);
      prune(copy, region, { pos: 0, cut: cut });
      if (region === "body") bodyText = textOf(copy);
      out[region] = compact(textOf(copy)) === "" && !hasPicture(copy) ? "" : serialize(copy);
    });
    if (compact(bodyText) !== compact(body)) return null;
    return out;
  }

  function hasPicture(node) {
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      if (k.nodeType !== 1) continue;
      if (PICTURES.includes(String(k.localName || k.tagName || "").toLowerCase())) return true;
      if (hasPicture(k)) return true;
    }
    return false;
  }

  // Puts notes HTML back between a header and footer from splitHtml().
  function wrapHtml(body, header, footer) {
    return [header, body, footer].map(function (s) { return String(s || ""); }).join("");
  }

  function looseText(text) {
    return text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  }

  // True when two plain texts say the same thing, whatever the spacing and line
  // breaks (the page's editor and the Notes tab break lines differently).
  function sameText(a, b) {
    if (a === b) return true;
    if (typeof a !== "string" || typeof b !== "string") return false;
    return looseText(a) === looseText(b);
  }

  // A picture as a data: address the Notes tab will keep: a common bitmap
  // format, base64, not too large. SVG is left out (it can carry scripts when
  // opened on its own).
  const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=\r\n]+$/;
  function isSafeDataImage(value, maxChars) {
    return typeof value === "string" && value.length <= (maxChars || Infinity) && DATA_IMAGE.test(value);
  }

  const api = { countChars, compact, textOf, splitHtml, wrapHtml, sameText, isSafeDataImage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.NoteBackupRich = api;
})(typeof window !== "undefined" ? window : null);
