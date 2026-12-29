const { createLinkResolver, MAX_HOPS } = require("../src/main/link-resolver");

const settings = { linkHosts: ["acme.freshservice.com"] };

// routes: address -> redirect target, or per method { HEAD, GET }.
function resolver(routes, extra = {}) {
  const asked = [];
  const lines = [];
  const fetch = async (url, { method, redirect }) => {
    asked.push(method + " " + url);
    expect(redirect).toBe("manual");
    const route = routes[url];
    if (route instanceof Error) throw route;
    const to = route && typeof route === "object" ? route[method] : route;
    return to ? { status: 302, redirectUrl: to } : { status: 200 };
  };
  const made = createLinkResolver(Object.assign({ fetch, logger: { log: (l) => lines.push(l) } }, extra));
  return { resolve: (url) => made.resolve(url, settings), asked, lines };
}

describe("link resolver", () => {
  test("follows several hops and stops at the listed site without asking it", async () => {
    const r = resolver({ "https://bit.ly/x": "http://t.example.com/a", "http://t.example.com/a": "http://ACME.freshservice.com/t/1" });
    expect(await r.resolve("https://bit.ly/x")).toEqual({ url: "https://acme.freshservice.com/t/1", host: "acme.freshservice.com" });
    expect(r.asked).toEqual(["HEAD https://bit.ly/x", "HEAD http://t.example.com/a"]);
    expect(r.lines).toEqual(["[Links] bit.ly: redirects to a listed site (2 redirects)"]);
  });

  test("keeps the fragment unless the redirect has its own", async () => {
    const r = resolver({ "https://bit.ly/x#note-5": "https://acme.freshservice.com/t/1" });
    expect((await r.resolve("https://bit.ly/x#note-5")).url).toBe("https://acme.freshservice.com/t/1#note-5");
    const own = resolver({ "https://bit.ly/x#a": "https://acme.freshservice.com/t/1#b" });
    expect((await own.resolve("https://bit.ly/x#a")).url).toBe("https://acme.freshservice.com/t/1#b");
  });

  test("an address too long to open is no match", async () => {
    const r = resolver({ "https://bit.ly/x": "https://acme.freshservice.com/" + "a".repeat(8200) });
    expect(await r.resolve("https://bit.ly/x")).toBeNull();
  });

  test("tries GET only on known redirect hosts", async () => {
    const known = resolver({ "https://bit.ly/x": { GET: "https://acme.freshservice.com/" } });
    expect(await known.resolve("https://bit.ly/x")).toMatchObject({ host: "acme.freshservice.com" });
    const other = resolver({ "https://example.com/x": { GET: "https://acme.freshservice.com/" } });
    expect(await other.resolve("https://example.com/x")).toBeNull();
    expect(other.asked).toEqual(["HEAD https://example.com/x"]);
  });

  test("gives up on a loop, too many hops, or an error", async () => {
    const loop = resolver({ "https://a.example.com/": "https://b.example.com/", "https://b.example.com/": "https://a.example.com/" });
    expect(await loop.resolve("https://a.example.com/")).toBeNull();
    expect(loop.asked).toHaveLength(2);
    const chain = {};
    for (let i = 0; i < 10; i++) chain["https://h.example.com/" + i] = "https://h.example.com/" + (i + 1);
    const long = resolver(chain);
    expect(await long.resolve("https://h.example.com/0")).toBeNull();
    expect(long.asked).toHaveLength(MAX_HOPS);
    expect(await resolver({ "https://bit.ly/x": new Error("offline") }).resolve("https://bit.ly/x")).toBeNull();
  });

  test("one time limit covers all the hops", async () => {
    let time = 0;
    const r = resolver({ "https://a.example.com/": "https://b.example.com/" }, { now: () => (time += 2000) });
    expect(await r.resolve("https://a.example.com/")).toBeNull();
    expect(r.asked).toHaveLength(1);
  });

  test("never contacts local addresses, or follows to a password or non-web address", async () => {
    for (const url of ["http://10.0.0.1/", "http://[::1]/", "http://localhost/", "http://intranet/", "http://nas.local/"]) {
      const r = resolver({ "https://a.example.com/": url });
      expect(await r.resolve("https://a.example.com/")).toBeNull();
      expect(r.asked).toHaveLength(1);
    }
    for (const url of ["https://u:p@acme.freshservice.com/", "file:///c:/x", "ms-settings:x"]) {
      expect(await resolver({ "https://a.example.com/": url }).resolve("https://a.example.com/")).toBeNull();
    }
  });
});
