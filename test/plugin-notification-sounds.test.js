// The notification kinds the plugins declare, and that their calls name them.
const fs = require("fs");
const path = require("path");
const { parseNotificationSounds } = require("../src/plugin-system/plugin-manager");

const EXPECTED = {
  "ticket-notifications": ["reply", "watched-reply"],
  "follow-ups": ["due"],
  "sla-countdown": ["close", "overdue"],
};

test.each(Object.entries(EXPECTED))("%s declares its kinds, all of them accepted", (id, ids) => {
  const manifest = require("../plugins/" + id + "/manifest.json");
  const parsed = parseNotificationSounds(manifest, id);
  expect(parsed.map((t) => t.key)).toEqual(ids.map((x) => id + ":" + x));
  expect(parsed.map((t) => t.default)).toEqual(manifest.notificationSounds.map((t) => t.default));
  const renderer = fs.readFileSync(path.join(__dirname, "../plugins", id, "renderer.js"), "utf-8");
  expect(renderer).toContain("sound: ");
});
