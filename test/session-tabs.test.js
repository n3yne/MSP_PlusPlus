"use strict";

const { sessionTabEntries, pickTabUrl } = require("../src/shared/session-tabs");

const throws = () => { throw new Error("webview destroyed"); };

describe("pickTabUrl", () => {
  test("uses the live URL when the page reports one", () => {
    expect(pickTabUrl({ liveUrl: () => "https://a.example/live", lastUrl: "https://a.example/old", srcUrl: "https://a.example/" }))
      .toBe("https://a.example/live");
  });

  test("falls back to the last URL the tab navigated to when the page is already gone (quit)", () => {
    // The Home URL is the src a new tab was opened with; the tab has since moved on.
    expect(pickTabUrl({ liveUrl: throws, lastUrl: "https://x.freshservice.com/a/tickets/42", srcUrl: "https://x.freshservice.com/" }))
      .toBe("https://x.freshservice.com/a/tickets/42");
    expect(pickTabUrl({ liveUrl: () => "", lastUrl: "https://x.freshservice.com/a/tickets/42", srcUrl: "https://x.freshservice.com/" }))
      .toBe("https://x.freshservice.com/a/tickets/42");
  });

  test("falls back to the src for a tab that never finished loading", () => {
    expect(pickTabUrl({ liveUrl: () => "", lastUrl: "", srcUrl: "https://a.example/start" })).toBe("https://a.example/start");
  });
});

describe("sessionTabEntries", () => {
  test("skips blank and Temporary tabs, keeps pinned and profile", () => {
    const tabs = [
      { liveUrl: () => "https://a.example/1", pinned: true },
      { liveUrl: () => "about:blank" },
      { liveUrl: () => "https://b.example/", profileId: "temp" },
      { liveUrl: throws, lastUrl: "https://c.example/z", srcUrl: "https://c.example/", profileId: "abc12345" },
    ];
    expect(sessionTabEntries(tabs, "temp")).toEqual([
      { url: "https://a.example/1", pinned: true },
      { url: "https://c.example/z", pinned: false, profile: "abc12345" },
    ]);
  });
});

test("a tab whose history is still being restored is saved with the address it was opened with", () => {
  const { sessionTabEntries } = require("../src/shared/session-tabs");
  const tab = { liveUrl: () => "about:blank", lastUrl: "", srcUrl: "https://a.example/t/1", contentsId: 4 };
  expect(sessionTabEntries([tab])).toEqual([{ url: "https://a.example/t/1", pinned: false, contentsId: 4 }]);
});
