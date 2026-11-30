// Note Backup plugin — header and footer stripping
//
// Sites put their own text into a reply before the agent types anything: a
// greeting from a reply template at the top, the agent's signature at the
// bottom. When the Notes tab reads the site's editor, that text is cut off so
// the tab, its backups and anything reading it (AI Suggest, Copy) only see the
// agent's own notes. When the tab pushes back, the same header and footer are
// put back around the notes so live sync never deletes them from the reply.
//
// Only text at the very top or bottom is cut. A pattern that matches in the
// middle of a note is left alone, so it can never take part of the notes.
//
// Loaded by renderer.js (main window) and settings.js (the Try it box) through
// a <script> tag next to them, and by the tests through require().
(function (root) {
  "use strict";

  const MAX_PATTERNS = 50;
  const MAX_PATTERN_LENGTH = 500;
  const MAX_TEXT = 200000;   // longer text is left as it is
  const MAX_ROUNDS = 20;     // header/footer pieces cut from each end at most

  // Freshservice and similar sites treat greetings and sign-offs without regard
  // to case; m lets ^ and $ in a pattern mean the start and end of a line.
  const FLAGS = "im";

  // Start and end of the whole text, whatever the m flag does to ^ and $.
  const TEXT_START = "(?<![\\s\\S])";
  const TEXT_END = "(?![\\s\\S])";

  // Turns a block of literal text (a signature) into a pattern source that
  // matches it with any whitespace between words: the site's editor and the API
  // rarely agree on line breaks and spaces.
  function literalSource(text) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return words.map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("\\s*");
  }

  // Compiles the user's pattern lines. Blank lines and lines starting with #
  // are skipped. Returns { sources, errors: [{ line, message }] }, where line
  // counts from 1. A pattern that can match nothing at all is refused, since it
  // would cut nothing and only slow every read down.
  function compilePatterns(lines) {
    const sources = [];
    const errors = [];
    (Array.isArray(lines) ? lines : []).forEach(function (raw, i) {
      const line = typeof raw === "string" ? raw.trim() : "";
      if (!line || line.charAt(0) === "#") return;
      if (line.length > MAX_PATTERN_LENGTH) {
        errors.push({ line: i + 1, message: "longer than " + MAX_PATTERN_LENGTH + " characters" });
        return;
      }
      let re;
      try { re = new RegExp(line, FLAGS); } catch (err) {
        errors.push({ line: i + 1, message: String((err && err.message) || err).replace(/^Invalid regular expression: (\/.*\/[a-z]*: )?/, "") });
        return;
      }
      if (re.test("")) {
        errors.push({ line: i + 1, message: "matches empty text" });
        return;
      }
      if (sources.length < MAX_PATTERNS) sources.push(line);
    });
    return { sources, errors };
  }

  // Builds the anchored matchers for a list of pattern sources (user patterns
  // and literal sources from literalSource). Bad sources are skipped.
  function buildMatchers(sources) {
    const out = [];
    (sources || []).forEach(function (src) {
      if (typeof src !== "string" || !src) return;
      try {
        out.push({
          head: new RegExp(TEXT_START + "\\s*(?:" + src + ")", FLAGS),
          tail: new RegExp("(?:" + src + ")\\s*" + TEXT_END, FLAGS),
        });
      } catch { /* skipped */ }
    });
    return out;
  }

  // Splits text into { header, body, footer }. header and footer are trimmed
  // and may each hold several cut pieces (joined by blank lines); body is the
  // trimmed text left between them. With no matchers, body is the whole text.
  function split(text, matchers) {
    const all = String(text || "");
    const none = { header: "", body: all.trim(), footer: "" };
    if (!matchers || !matchers.length || all.length > MAX_TEXT) return none;

    let start = 0;
    let end = all.length;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let cut = false;
      for (const m of matchers) {
        const rest = all.slice(start, end);
        const hit = m.head.exec(rest);
        if (hit && hit[0].trim()) { start += hit[0].length; cut = true; }
      }
      for (const m of matchers) {
        const rest = all.slice(start, end);
        const hit = m.tail.exec(rest);
        if (hit && hit[0].trim()) { end = start + hit.index; cut = true; }
      }
      if (!cut || start >= end) break;
    }
    if (start >= end) return { header: all.slice(0, start).trim(), body: "", footer: all.slice(start).trim() };
    return {
      header: all.slice(0, start).trim(),
      body: all.slice(start, end).trim(),
      footer: all.slice(end).trim(),
    };
  }

  // Puts notes back between a header and footer from split(), a blank line
  // apart, the way the page text normalises (three or more newlines → two).
  function wrap(body, header, footer) {
    return [header, body, footer]
      .map(function (s) { return String(s || "").trim(); })
      .filter(Boolean)
      .join("\n\n");
  }

  const api = { compilePatterns, literalSource, buildMatchers, split, wrap, MAX_PATTERNS, MAX_PATTERN_LENGTH };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.NoteBackupStrip = api;
})(typeof window !== "undefined" ? window : null);
