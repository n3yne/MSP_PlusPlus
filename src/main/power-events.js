"use strict";

// Turns the OS power events (Electron's powerMonitor) into plugin events:
// power:suspend, power:resume, power:lock and power:unlock, each with
// { at: <ms since the epoch the event happened> }. `emit(name, data)` delivers
// them (to the main-process plugin bus and the renderer bus). Site-agnostic.

const EVENTS = {
  suspend: "power:suspend",
  resume: "power:resume",
  "lock-screen": "power:lock",
  "unlock-screen": "power:unlock",
};

function watchPower(powerMonitor, emit, now) {
  const clock = typeof now === "function" ? now : Date.now;
  if (!powerMonitor || typeof powerMonitor.on !== "function") return;
  Object.keys(EVENTS).forEach(function (osName) {
    powerMonitor.on(osName, function () {
      try { emit(EVENTS[osName], { at: clock() }); } catch (err) {
        console.error("[power-events] " + EVENTS[osName] + " handler threw:", err);
      }
    });
  });
}

module.exports = { watchPower, EVENTS };
