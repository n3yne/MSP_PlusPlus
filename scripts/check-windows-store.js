"use strict";

// CI smoke test for the Store update addon: it loads and refuses a bad window
// handle. A build server has no Store package, so a failed or unanswered check
// is only printed. Run after "node scripts/build-native.js --node".

const store = require("../native/windows-store");

if (process.platform !== "win32") {
  console.log("[check-windows-store] Not Windows: nothing to check.");
  process.exit(0);
}
if (!store.available) {
  console.error("[check-windows-store] The addon didn't load:", store.loadError && store.loadError.message);
  process.exit(1);
}
if (typeof store.native.hasUpdate !== "function") {
  console.error("[check-windows-store] Missing export: hasUpdate");
  process.exit(1);
}

for (const bad of [42, "window", Buffer.alloc(2), Buffer.alloc(16)]) {
  try {
    store.native.hasUpdate(bad);
    console.error("[check-windows-store] A bad window handle was accepted:", bad);
    process.exit(1);
  } catch (e) {
    console.log("[check-windows-store] Bad handle refused:", e.message);
  }
}

// The timer also keeps Node running: a pending check doesn't.
const timer = setTimeout(() => {
  console.log("[check-windows-store] Loaded. The check didn't answer here.");
  process.exit(0);
}, 20000);
store.native.hasUpdate().then(
  (result) => console.log("[check-windows-store] Loaded. hasUpdate:", result),
  (e) => console.log("[check-windows-store] Loaded. No Store here:", e.message)
).finally(() => clearTimeout(timer));
