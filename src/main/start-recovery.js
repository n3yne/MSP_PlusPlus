"use strict";

// A plugin that crashes or hangs MSP++ at start would also keep the user from
// reaching Settings to remove it. A marker file is written before plugins load
// and removed once MSP++ has started properly; when two starts in a row leave
// it behind, the next one skips repository and imported plugins.

const fs = require("fs");
const path = require("path");

const FILE_NAME = "plugin-start.json";
const STEADY_MS = 15000;
const FAILED_STARTS = 2;

function createStartRecovery(userData) {
  const file = path.join(userData, FILE_NAME);
  let armed = false; // this process wrote the marker and hasn't removed it
  let answered = false; // the main window has run code
  let checking = false; // waiting for it to answer again
  let steady = false; // and it did, STEADY_MS after it was ready
  let unresponsive = false;
  let broken = false; // its page crashed
  let timer = null;

  // Call before plugins load. True: skip them this time.
  function begin() {
    let failed = 0;
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf-8")).starts;
      failed = Number.isInteger(saved) && saved > 0 ? saved : 1;
    } catch (err) {
      // There but unreadable still means a start didn't finish.
      if (err.code !== "ENOENT") failed = 1;
    }
    try {
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ starts: failed + 1 }));
      armed = true;
    } catch (err) {
      console.warn("[Start] Couldn't write the start marker:", err.message);
    }
    return failed >= FAILED_STARTS;
  }

  function clear() {
    clearTimeout(timer);
    if (!armed) return;
    try {
      fs.rmSync(file, { force: true });
      armed = false;
    } catch (err) {
      console.warn("[Start] Couldn't remove the start marker:", err.message);
    }
  }

  // Call when the main window is ready. isAlive resolves once the window runs
  // code, so a hung page keeps the marker.
  function windowReady(isAlive) {
    if (!armed || timer) return;
    const ask = () => Promise.resolve().then(isAlive);
    ask().then(() => { answered = true; }, () => {});
    timer = setTimeout(async () => {
      checking = true;
      try {
        await ask();
      } catch {
        return;
      }
      checking = false;
      steady = true;
      if (!unresponsive && !broken) clear();
    }, STEADY_MS);
  }

  // A normal quit. Quitting before the window has worked, or closing one that
  // crashed or hung, isn't one.
  function quitting() {
    if (answered && !checking && !unresponsive && !broken) clear();
  }

  function setUnresponsive(value) {
    unresponsive = value === true;
    // Slow to start, but fine now: a shutdown wouldn't call quitting().
    if (!unresponsive && steady && !broken) clear();
  }

  function pageCrashed() {
    broken = true;
  }

  return { begin, windowReady, quitting, setUnresponsive, pageCrashed };
}

module.exports = { createStartRecovery, FILE_NAME, STEADY_MS };
