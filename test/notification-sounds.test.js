const N = require("../src/shared/notification-sounds");

describe("built-in sounds", () => {
  test("there are eight, each with a unique id", () => {
    expect(N.BUILT_IN.map((s) => s.name)).toEqual(["Chime", "Bell", "Two-tone", "Alert", "Knock", "Ping", "Soft", "Rise"]);
    expect(new Set(N.BUILT_IN.map((s) => s.id)).size).toBe(8);
  });

  test.each(N.BUILT_IN.map((s) => [s.id, s]))("%s is short, not too loud, and starts and ends silent", (id, sound) => {
    const samples = N.render(sound, 8000);
    expect(samples.length).toBeLessThanOrEqual(1.2 * 8000);
    let peak = 0;
    for (const v of samples) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(0.8001);
    expect(Math.abs(samples[0])).toBeLessThan(0.001);
    expect(Math.abs(samples[samples.length - 1])).toBeLessThan(0.001);
  });
});

const DUE = { key: "follow-ups:due", label: "Due", default: "bell", offSetting: "followUpSound" };
const TYPES = [...N.CORE_TYPES, DUE];
const ADDED = "custom-0123456789abcdef";

describe("listTypes", () => {
  test("adds the types of loaded plugins only", () => {
    const types = N.listTypes([
      { id: "a", loaded: true, notificationSounds: [{ key: "a:x" }] },
      { id: "b", loaded: false, notificationSounds: [{ key: "b:x" }] },
    ]);
    expect(types.map((t) => t.key)).toEqual(["app:tab-stopped", "app:update", "app:plugins", "app:other", "a:x"]);
  });
});

describe("resolve", () => {
  const resolve = (settings, ids = [ADDED], key = DUE.key) => N.resolve(key, settings, TYPES, ids);

  test("the default, unless sounds are off", () => {
    expect(resolve({})).toBe("bell");
    expect(resolve({ notificationSoundsOn: false, notificationSounds: { [DUE.key]: "ping" } })).toBe("none");
  });

  test("the person's choice wins over the plugin's old switch", () => {
    expect(resolve({ followUpSound: false })).toBe("none");
    expect(resolve({ followUpSound: false, notificationSounds: { [DUE.key]: "ping" } })).toBe("ping");
    expect(resolve({ notificationSounds: { [DUE.key]: "none" } })).toBe("none");
    expect(resolve({ notificationSounds: { [DUE.key]: ADDED } })).toBe(ADDED);
  });

  test("a removed added sound or an unknown id falls back to the default", () => {
    expect(resolve({ notificationSounds: { [DUE.key]: ADDED } }, [])).toBe("bell");
    expect(resolve({ notificationSounds: { [DUE.key]: "from-a-newer-version" } })).toBe("bell");
  });

  test("an unknown type uses Other plugin messages", () => {
    expect(resolve({}, [], "gone:type")).toBe("ping");
  });
});

describe("validChoices", () => {
  test("accepts built-in, none, added and well-formed unknown ids", () => {
    expect(N.validChoices(undefined)).toBe(true);
    expect(N.validChoices({ "app:other": "none", "a:b": "chime", "a:c": ADDED, "a:d": "newsound" })).toBe(true);
  });

  test.each([
    ["not an object", "x"],
    ["an array", []],
    ["a bad key", { nocolon: "chime" }],
    ["a bad value", { "a:b": "../x" }],
    ["a number", { "a:b": 1 }],
    ["too many", Object.fromEntries(Array.from({ length: 201 }, (_, i) => ["a:t" + i, "ping"]))],
  ])("refuses %s", (_, value) => {
    expect(N.validChoices(value)).toBe(false);
  });
});

describe("pluginSoundType", () => {
  const type = (opts, isNew = true) => N.pluginSoundType(opts, isNew, TYPES);

  test("a declared sound plays even when the bell entry is already there", () => {
    expect(type({ type: "follow-up-1", sound: DUE.key }, false)).toBe(DUE.key);
  });

  test("other messages play Other plugin messages once", () => {
    expect(type({ type: "x-save-failed" })).toBe("app:other");
    expect(type({ type: "x-save-failed" }, false)).toBeNull();
    expect(type({ sound: "nobody:declared" })).toBe("app:other");
    expect(type({ sound: "app:tab-stopped" })).toBe("app:other");
    expect(type({ sound: "nobody:declared" }, false)).toBeNull();
  });

  test("older Ticket Notifications and Follow-ups keep their own pop-up sound", () => {
    expect(type({ type: "ticket-reply-12" })).toBeNull();
    expect(type({ type: "follow-up-abc" })).toBeNull();
    expect(type({ type: "follow-ups-save-failed" })).toBe("app:other");
  });

  test("quiet plays nothing", () => {
    expect(type({ sound: DUE.key, quiet: true })).toBeNull();
  });
});

describe("createLimiter", () => {
  test("one sound per two seconds, the first wins", () => {
    let t = 1000;
    const allow = N.createLimiter(() => t);
    expect(allow()).toBe(true);
    t += 1999;
    expect(allow()).toBe(false);
    t += 1;
    expect(allow()).toBe(true);
  });

  test("a clock set back doesn't silence sounds", () => {
    let t = 100000;
    const allow = N.createLimiter(() => t);
    allow();
    t = 5000;
    expect(allow()).toBe(true);
  });
});
