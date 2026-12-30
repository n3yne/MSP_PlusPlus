const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStartRecovery, FILE_NAME, STEADY_MS } = require("../src/main/start-recovery");

describe("start recovery", () => {
  let dir;
  const marker = () => path.join(dir, FILE_NAME);
  // One launch: the marker is written as it would be before plugins load.
  const start = () => {
    const recovery = createStartRecovery(dir);
    return { recovery, skip: recovery.begin() };
  };

  beforeEach(() => {
    jest.useFakeTimers();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-recovery-"));
  });
  afterEach(() => {
    jest.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("one crash doesn't skip anything", () => {
    start();
    expect(start().skip).toBe(false);
  });

  test("two crashes in a row skip on the next start", () => {
    start();
    start();
    expect(start().skip).toBe(true);
  });

  const ready = async (recovery, isAlive = async () => true) => {
    recovery.windowReady(isAlive);
    await jest.advanceTimersByTimeAsync(0);
  };

  test("a normal quit removes the marker", async () => {
    start();
    const { recovery } = start();
    await ready(recovery);
    recovery.quitting();
    expect(fs.existsSync(marker())).toBe(false);
    expect(start().skip).toBe(false);
  });

  test("quitting before the window is ready keeps the marker", () => {
    start().recovery.quitting();
    start().recovery.quitting();
    expect(start().skip).toBe(true);
  });

  test("a page that crashes and is closed at 10 s keeps the marker", async () => {
    const { recovery } = start();
    await ready(recovery);
    recovery.pageCrashed();
    await jest.advanceTimersByTimeAsync(10000);
    recovery.quitting();
    expect(fs.existsSync(marker())).toBe(true);
  });

  test("a window that's slow at 15 s clears the marker once it responds", async () => {
    const { recovery } = start();
    await ready(recovery);
    recovery.setUnresponsive(true);
    await jest.advanceTimersByTimeAsync(STEADY_MS);
    expect(fs.existsSync(marker())).toBe(true);
    recovery.setUnresponsive(false);
    expect(fs.existsSync(marker())).toBe(false);
  });

  test("a recovery start that works goes back to normal", async () => {
    start();
    start();
    const { recovery, skip } = start();
    expect(skip).toBe(true);
    recovery.windowReady(async () => true);
    await jest.advanceTimersByTimeAsync(STEADY_MS);
    expect(start().skip).toBe(false);
  });

  test("the marker stays until the window has been up for a while", async () => {
    const { recovery } = start();
    recovery.windowReady(async () => true);
    await jest.advanceTimersByTimeAsync(STEADY_MS - 1);
    expect(fs.existsSync(marker())).toBe(true);
    await jest.advanceTimersByTimeAsync(1);
    expect(fs.existsSync(marker())).toBe(false);
  });

  test.each([
    ["never answers", () => new Promise(() => {})],
    ["has crashed", () => Promise.reject(new Error("gone"))],
  ])("a window that %s keeps the marker, even when closed", async (_name, isAlive) => {
    const { recovery } = start();
    recovery.windowReady(isAlive);
    await jest.advanceTimersByTimeAsync(STEADY_MS);
    recovery.quitting();
    expect(fs.existsSync(marker())).toBe(true);
  });

  test("closing an unresponsive window isn't a normal quit", async () => {
    const { recovery } = start();
    await ready(recovery);
    recovery.setUnresponsive(true);
    recovery.quitting();
    expect(fs.existsSync(marker())).toBe(true);
    recovery.setUnresponsive(false);
    recovery.quitting();
    expect(fs.existsSync(marker())).toBe(false);
  });

  test("a damaged marker counts as one failed start", () => {
    fs.writeFileSync(marker(), "{");
    expect(start().skip).toBe(false);
    expect(start().skip).toBe(true);
  });
});
