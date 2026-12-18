"use strict";

const { watchPower, EVENTS } = require("../src/main/power-events");

describe("watchPower", () => {
  test("turns each OS power event into a power:* event with the time", () => {
    const handlers = {};
    const monitor = { on: (name, fn) => { handlers[name] = fn; } };
    const seen = [];
    watchPower(monitor, (name, data) => seen.push([name, data]), () => 1234);
    expect(Object.keys(handlers).sort()).toEqual(Object.keys(EVENTS).sort());
    handlers.suspend();
    handlers["unlock-screen"]();
    expect(seen).toEqual([["power:suspend", { at: 1234 }], ["power:unlock", { at: 1234 }]]);
  });

  test("a throwing emit doesn't escape, and a missing monitor is ignored", () => {
    const handlers = {};
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    watchPower({ on: (n, f) => { handlers[n] = f; } }, () => { throw new Error("x"); });
    expect(() => handlers.resume()).not.toThrow();
    spy.mockRestore();
    expect(() => watchPower(null, () => {})).not.toThrow();
  });
});
