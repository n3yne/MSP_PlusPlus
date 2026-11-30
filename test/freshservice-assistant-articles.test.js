"use strict";

const fsTools = require("../plugins/freshservice/assistant-tools");

function ctxWith(response) {
  const calls = [];
  return {
    calls,
    domain: "acme.freshservice.com",
    get: async (what, path) => { calls.push(path); return typeof response === "function" ? response(path) : response; },
    labels: async () => ({ status: {}, priority: {} }),
  };
}

describe("freshservice get_solution_article lookup", () => {
  test("is offered next to search_solutions", () => {
    const names = fsTools.TOOLS.map((t) => t.name);
    expect(names).toContain("get_solution_article");
    expect(fsTools.TOOLS.find((t) => t.name === "search_solutions").description).toContain("get_solution_article");
  });

  test("returns the whole article with its title, link and line breaks", async () => {
    const long = "Step 1: open the portal.\n\n\n   Step 2:   restart the VPN client.\n" + "x".repeat(3000);
    const ctx = ctxWith({ article: { id: 55, title: "VPN reset", status: 2, description_text: long } });
    const res = await fsTools.lookup(ctx, "get_solution_article", { article_id: "55" });
    expect(ctx.calls).toEqual(["/solutions/articles/55"]);
    expect(res.label).toBe("article VPN reset");
    expect(res.link).toBe("https://acme.freshservice.com/support/solutions/articles/55");
    expect(res.content).toContain("Article 55: VPN reset");
    expect(res.content).toContain("Step 1: open the portal.\n\nStep 2: restart the VPN client.");
    // Longer than search_solutions' 800-character preview.
    expect(res.content.length).toBeGreaterThan(3000);
  });

  test("falls back to the HTML body and marks drafts", async () => {
    const ctx = ctxWith({ article: { id: 7, title: "Printers", status: 1, description: "<p>Use the <b>blue</b> tray</p><p>Then print</p>" } });
    const res = await fsTools.lookup(ctx, "get_solution_article", { article_id: 7 });
    expect(res.content).toContain("Article 7: Printers (draft)");
    expect(res.content).toContain("Use the blue tray\nThen print");
  });

  test("caps very long articles", async () => {
    const ctx = ctxWith({ article: { id: 8, title: "Huge", description_text: "y".repeat(50000) } });
    const res = await fsTools.lookup(ctx, "get_solution_article", { article_id: 8 });
    expect(res.content.length).toBeLessThan(8400);
  });

  test("refuses a bad id without calling Freshservice, and reports an empty answer", async () => {
    const ctx = ctxWith({});
    expect((await fsTools.lookup(ctx, "get_solution_article", { article_id: "abc" })).error).toMatch(/number/);
    expect((await fsTools.lookup(ctx, "get_solution_article", {})).error).toMatch(/number/);
    expect(ctx.calls).toEqual([]);
    expect((await fsTools.lookup(ctx, "get_solution_article", { article_id: 9 })).error).toMatch(/no article/);
  });
});
