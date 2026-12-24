const { createPlayer, createNotifier } = require("../src/windows/sound-player");

function fakeContext() {
  const context = {
    sampleRate: 8000,
    destination: {},
    started: [],
    resume: jest.fn(async () => {}),
    suspend: jest.fn(async () => {}),
    createBuffer: (ch, length) => ({ getChannelData: () => new Float32Array(length) }),
    createGain: () => ({ gain: { value: 0 }, connect() {} }),
    createBufferSource: () => {
      const source = { connect() {}, start() { context.started.push(source); } };
      return source;
    },
    decodeAudioData: jest.fn(async (buffer) => {
      if (new Uint8Array(buffer)[0] !== 1) throw new Error("can't decode");
      return { duration: 2 };
    }),
  };
  return context;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("createPlayer", () => {
  test("closes the audio stream once the last sound has ended", async () => {
    const context = fakeContext();
    const player = createPlayer({ getVolume: () => 50, createContext: () => context });
    await player.play("chime");
    await player.play("ping");
    context.started[0].onended();
    jest.advanceTimersByTime(1000);
    expect(context.suspend).not.toHaveBeenCalled();
    context.started[1].onended();
    jest.advanceTimersByTime(1000);
    expect(context.suspend).toHaveBeenCalledTimes(1);
  });

  test("reads an added sound once, until the cache is cleared", async () => {
    const readSound = jest.fn(async () => new Uint8Array([1, 2]));
    const player = createPlayer({ readSound, getVolume: () => 70, createContext: fakeContext });
    await player.play("custom-0123456789abcdef");
    await player.play("custom-0123456789abcdef");
    expect(readSound).toHaveBeenCalledTimes(1);
    player.clearCache();
    await player.play("custom-0123456789abcdef");
    expect(readSound).toHaveBeenCalledTimes(2);
  });

  test("a sound that fails is a warning, never a throw", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const player = createPlayer({ readSound: async () => null, getVolume: () => 70, createContext: fakeContext });
    await expect(player.play("custom-0123456789abcdef")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test("a failed decode still closes the audio stream", async () => {
    const context = fakeContext();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const player = createPlayer({ readSound: async () => new Uint8Array([9]), getVolume: () => 70, createContext: () => context });
    await player.play("custom-0123456789abcdef");
    jest.advanceTimersByTime(1000);
    expect(context.suspend).toHaveBeenCalled();
    warn.mockRestore();
  });

  test("a sound over 30 seconds is not played, or decoded again", async () => {
    const context = fakeContext();
    context.decodeAudioData = jest.fn(async () => ({ duration: 31 }));
    const player = createPlayer({ readSound: async () => new Uint8Array([1]), getVolume: () => 70, createContext: () => context });
    await player.play("custom-0123456789abcdef");
    await player.play("custom-0123456789abcdef");
    expect(context.started).toHaveLength(0);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  test("check gives the length, and rejects what can't be decoded", async () => {
    const player = createPlayer({ getVolume: () => 70, createContext: fakeContext });
    await expect(player.check(new Uint8Array([1]))).resolves.toEqual({ duration: 2 });
    await expect(player.check(new Uint8Array([9]))).rejects.toThrow();
  });
});

describe("createNotifier", () => {
  function setup(settings) {
    let t = 0;
    const player = { play: jest.fn(async () => {}) };
    const notifier = createNotifier({
      player,
      getSettings: () => settings,
      getPluginInfo: async () => [{ loaded: true, notificationSounds: [{ key: "a:x", default: "alert" }] }],
      listSounds: async () => [],
      now: () => t,
    });
    return { player, notifier, wait: (ms) => { t += ms; } };
  }

  test("plays a type's sound, one per burst", async () => {
    const { player, notifier, wait } = setup({});
    await notifier.notify("a:x");
    await notifier.notify("app:update");
    expect(player.play.mock.calls).toEqual([["alert"]]);
    wait(2000);
    await notifier.notify("app:update");
    expect(player.play).toHaveBeenLastCalledWith("rise");
  });

  test("a type set to None doesn't use up the burst", async () => {
    const { player, notifier } = setup({ notificationSounds: { "a:x": "none" } });
    await notifier.notify("a:x");
    await notifier.notify("app:other");
    expect(player.play.mock.calls).toEqual([["ping"]]);
  });

  test("a plugin call follows the ui.notify rules", async () => {
    const { player, notifier } = setup({});
    await notifier.notifyPlugin({ type: "follow-up-1" }, true);
    expect(player.play).not.toHaveBeenCalled();
    await notifier.notifyPlugin({ type: "follow-up-1", sound: "a:x" }, false);
    expect(player.play.mock.calls).toEqual([["alert"]]);
  });
});
