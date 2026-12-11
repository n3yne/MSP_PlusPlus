// Where the side panel sits and how wide it is. Shared by the main process
// (settings validation, tests) and the renderer (loaded as a plain script).
//
// Settings:
//   sidePanelSide   "right" (default) or "left": the side of the window the
//                   side panel is on.
(function (root) {
  "use strict";

  const SIDES = ["right", "left"];
  const DEFAULT_SIDE = "right";
  const MIN_WIDTH = 280;
  const MAX_WIDTH = 700;
  const DEFAULT_WIDTH = 380;

  function validSide(value) {
    return value === "left" || value === "right";
  }

  // The side a settings object asks for; anything unexpected means right.
  function sideOf(settings) {
    return settings && settings.sidePanelSide === "left" ? "left" : DEFAULT_SIDE;
  }

  function otherSide(side) {
    return side === "left" ? "right" : "left";
  }

  // A panel width kept inside the allowed range (whole pixels).
  function clampWidth(px) {
    if (typeof px !== "number" || !isFinite(px)) return DEFAULT_WIDTH;
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(px)));
  }

  // The panel width for a drag to clientX, when the panel is on `side` of a
  // container that spans containerLeft..containerRight.
  function widthFromPointer(side, clientX, containerLeft, containerRight) {
    return clampWidth(side === "left" ? clientX - containerLeft : containerRight - clientX);
  }

  const api = { SIDES, DEFAULT_SIDE, MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, validSide, sideOf, otherSide, clampWidth, widthFromPointer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PanelLayout = api;
})(typeof window !== "undefined" ? window : globalThis);
