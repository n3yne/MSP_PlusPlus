"use strict";

const strip = require("../plugins/note-backup/strip");
const noteBackup = require("../plugins/note-backup/main");

function matchers(lines, literals) {
  const user = strip.compilePatterns(lines || []).sources;
  const lit = (literals || []).map(strip.literalSource).filter(Boolean);
  return strip.buildMatchers(lit.concat(user));
}

const SIG = "Sean Example\nIT Support | Example Co\next. 1234";

describe("note-backup strip: compilePatterns", () => {
  test("skips blank and # lines and reports bad ones by line number", () => {
    const out = strip.compilePatterns(["^Hi .*,$", "", "# a comment", "([", "a*", "x".repeat(501)]);
    expect(out.sources).toEqual(["^Hi .*,$"]);
    expect(out.errors.map((e) => e.line)).toEqual([4, 5, 6]);
    expect(out.errors[1].message).toBe("matches empty text");
  });

  test("tolerates a missing or odd list", () => {
    expect(strip.compilePatterns(undefined)).toEqual({ sources: [], errors: [] });
    expect(strip.compilePatterns([null, 5]).sources).toEqual([]);
  });
});

describe("note-backup strip: split", () => {
  test("cuts a greeting from the top and a signature from the bottom", () => {
    const text = "Hi John,\n\nReset the password and tested sign-in.\nAll good.\n\n" + SIG;
    const parts = strip.split(text, matchers(["^Hi .*,$"], [SIG]));
    expect(parts).toEqual({
      header: "Hi John,",
      body: "Reset the password and tested sign-in.\nAll good.",
      footer: SIG,
    });
  });

  test("matches a signature whatever the line breaks and spacing", () => {
    const text = "Done.\n\nSean  Example IT Support |\nExample Co ext. 1234";
    expect(strip.split(text, matchers([], [SIG])).body).toBe("Done.");
  });

  test("is not case-sensitive", () => {
    expect(strip.split("HI JOHN,\nnotes", matchers(["^hi .*,$"])).body).toBe("notes");
  });

  test("leaves a match in the middle of the notes alone", () => {
    const text = "Called user.\nHi John, said they're fine.\nClosed.";
    expect(strip.split(text, matchers(["^Hi .*,$"])).body).toBe(text);
    expect(strip.split("Notes\n\n" + SIG + "\n\nmore notes", matchers([], [SIG])).body)
      .toBe("Notes\n\n" + SIG + "\n\nmore notes");
  });

  test("cuts several pieces from each end", () => {
    const text = "Ticket update\nHi John,\n\nnotes here\n\nThanks\n" + SIG;
    const parts = strip.split(text, matchers(["^Ticket update$", "^Hi .*,$", "^Thanks$"], [SIG]));
    expect(parts.body).toBe("notes here");
    expect(parts.header).toBe("Ticket update\nHi John,");
    expect(parts.footer).toBe("Thanks\n" + SIG);
  });

  test("a fresh reply with only the template gives empty notes", () => {
    const parts = strip.split("Hi John,\n\n" + SIG, matchers(["^Hi .*,$"], [SIG]));
    expect(parts.body).toBe("");
    expect(parts.header).toBe("Hi John,");
    expect(parts.footer).toBe(SIG);
  });

  test("a footer pattern can run to the end with [\\s\\S]*", () => {
    const text = "notes\n\nKind regards,\nSean\nanything else";
    expect(strip.split(text, matchers(["^Kind regards[\\s\\S]*"])).body).toBe("notes");
  });

  test("no patterns leaves the text as it is (trimmed)", () => {
    expect(strip.split("  notes  ", [])).toEqual({ header: "", body: "notes", footer: "" });
    expect(strip.split("notes", null).body).toBe("notes");
  });
});

describe("note-backup strip: wrap", () => {
  test("puts the header and footer back a blank line apart", () => {
    expect(strip.wrap("new notes", "Hi John,", SIG)).toBe("Hi John,\n\nnew notes\n\n" + SIG);
    expect(strip.wrap("new notes", "", "")).toBe("new notes");
    expect(strip.wrap("", "Hi John,", "")).toBe("Hi John,");
  });

  test("round-trips: splitting the wrapped text gives the notes back", () => {
    const m = matchers(["^Hi .*,$"], [SIG]);
    const page = strip.wrap("line one\nline two", "Hi John,", SIG);
    expect(strip.split(page, m)).toEqual({ header: "Hi John,", body: "line one\nline two", footer: SIG });
  });
});

describe("note-backup validateSettings: strip settings", () => {
  const { validateSettings, defaultSettings } = noteBackup;

  test("defaults are on with no patterns", () => {
    expect(defaultSettings.noteStripEnabled).toBe(true);
    expect(defaultSettings.noteStripPatterns).toEqual([]);
    expect(validateSettings(defaultSettings)).toBe(true);
  });

  test("checks types and sizes", () => {
    expect(validateSettings({ noteStripEnabled: false, noteStripPatterns: ["^Hi .*,$"] })).toBe(true);
    expect(validateSettings({ noteStripEnabled: "yes" })).toBe(false);
    expect(validateSettings({ noteStripPatterns: "^Hi" })).toBe(false);
    expect(validateSettings({ noteStripPatterns: [5] })).toBe(false);
    expect(validateSettings({ noteStripPatterns: ["x".repeat(501)] })).toBe(false);
    expect(validateSettings({ noteStripPatterns: new Array(101).fill("a") })).toBe(false);
  });
});
