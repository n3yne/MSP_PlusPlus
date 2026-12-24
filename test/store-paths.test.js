const { packageFamilyName, realPath, install } = require("../src/main/store-paths");

const FAMILY = "Esscey.MSP_xj933ga3cdbrj";
const EXE = "C:\\Program Files\\WindowsApps\\Esscey.MSP_0.9.3.0_x64__xj933ga3cdbrj\\app\\MSP++.exe";
const appData = "C:\\Users\\me\\AppData\\Roaming";
const localAppData = "C:\\Users\\me\\AppData\\Local";
const cache = localAppData + "\\Packages\\" + FAMILY + "\\LocalCache";

const opts = (existing) => ({ family: FAMILY, appData, localAppData, exists: (p) => existing.includes(p) });

test("package family name comes from the WindowsApps folder", () => {
  expect(packageFamilyName(EXE)).toBe(FAMILY);
  expect(packageFamilyName("C:\\Users\\me\\AppData\\Local\\Programs\\MSP++\\MSP++.exe")).toBeNull();
});

test("a folder the Store copy created opens in the package folder", () => {
  const redirected = cache + "\\Roaming\\msp-pp\\note-backups";
  expect(realPath(appData + "\\msp-pp\\note-backups", opts([redirected]))).toBe(redirected);
});

test("a file under Local AppData is mapped too", () => {
  const redirected = cache + "\\Local\\Temp\\a.png";
  expect(realPath(localAppData + "\\Temp\\a.png", opts([redirected]))).toBe(redirected);
});

test("paths that only exist at the normal location are left alone", () => {
  const dir = appData + "\\msp-pp\\logs";
  expect(realPath(dir, opts([]))).toBe(dir);
});

test("paths outside AppData and package paths are left alone", () => {
  const exists = () => true;
  for (const p of ["C:\\Users\\me\\Downloads\\a.txt", cache + "\\Roaming\\msp-pp", appData, "relative\\x"]) {
    expect(realPath(p, { family: FAMILY, appData, localAppData, exists })).toBe(p);
  }
});

function fakeShell() {
  const opened = [];
  return {
    opened,
    openPath(p) { opened.push(p); return Promise.resolve(""); },
    showItemInFolder(p) { opened.push(p); },
  };
}

test("install redirects both shell calls in a Store copy", async () => {
  const shell = fakeShell();
  const installed = install({
    shell, app: { getPath: () => appData }, windowsStore: true, execPath: EXE,
    env: { LOCALAPPDATA: localAppData }, exists: () => true,
  });
  expect(installed).toBe(true);
  await shell.openPath(appData + "\\msp-pp\\logs");
  shell.showItemInFolder(appData + "\\msp-pp\\ai-attachments\\a.png");
  expect(shell.opened).toEqual([cache + "\\Roaming\\msp-pp\\logs", cache + "\\Roaming\\msp-pp\\ai-attachments\\a.png"]);
});

test("install does nothing outside the Store", () => {
  const shell = fakeShell();
  const before = shell.openPath;
  expect(install({ shell, app: {}, windowsStore: false, execPath: EXE, env: {} })).toBe(false);
  expect(shell.openPath).toBe(before);
});
