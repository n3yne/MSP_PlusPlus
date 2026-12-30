"use strict";

// What the plugin directory scripts (upload-plugin-packages.js and
// archive-plugin-packages.js) need from GitHub releases, through the gh
// command line tool that the workflow runners have. No npm packages.

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PAGE_SIZE = 100;

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// The asset's SHA-256 as GitHub reports it ("sha256:<hex>"), or "" when it doesn't.
function digestOf(asset) {
  const m = /^sha256:([0-9a-f]{64})$/i.exec((asset && asset.digest) || "");
  return m ? m[1].toLowerCase() : "";
}

// The package file names an index.json lists.
function indexedNames(index) {
  const names = new Set();
  for (const e of (index && Array.isArray(index.plugins) ? index.plugins : [])) {
    if (e && typeof e.url === "string") names.add(e.url.slice(e.url.lastIndexOf("/") + 1));
  }
  return names;
}

function readIndex(file) {
  return file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

function github(repo) {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo || "")) throw new Error("Set GH_REPO to owner/name");
  const run = (args, options = {}) => execFileSync("gh", args,
    Object.assign({ encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }, options));
  const json = (args) => JSON.parse(run(args));

  const api = {
    // null when there is no such release; any other failure throws.
    getRelease(tag) {
      try {
        return json(["api", `repos/${repo}/releases/tags/${tag}`]);
      } catch (err) {
        if (String(err.stderr).includes("HTTP 404")) return null;
        throw err;
      }
    },
    listAssets(releaseId) {
      const assets = [];
      for (let page = 1; ; page++) {
        const batch = json(["api", `repos/${repo}/releases/${releaseId}/assets?per_page=${PAGE_SIZE}&page=${page}`]);
        assets.push(...batch);
        if (batch.length < PAGE_SIZE) return assets;
      }
    },
    getAsset(id) {
      return json(["api", `repos/${repo}/releases/assets/${id}`]);
    },
    download(asset) {
      return run(["api", "-H", "Accept: application/octet-stream", `repos/${repo}/releases/assets/${asset.id}`],
        { encoding: "buffer" });
    },
    // Uploads bytes as a new asset and returns what GitHub says about it.
    upload(releaseId, name, data) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-asset-"));
      try {
        const file = path.join(dir, "asset");
        fs.writeFileSync(file, data);
        return json(["api", "--method", "POST", "-H", "Content-Type: application/octet-stream",
          `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
          "--input", file]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    // `gh release upload`, which with clobber deletes an asset of the same name first.
    uploadFile(tag, file, clobber) {
      run(["release", "upload", tag, file, "--repo", repo].concat(clobber ? ["--clobber"] : []));
    },
    deleteAsset(id) {
      run(["api", "--method", "DELETE", `repos/${repo}/releases/assets/${id}`]);
    },
    createRelease(tag, title, notes) {
      run(["release", "create", tag, "--repo", repo, "--prerelease", "--latest=false", "--title", title, "--notes", notes]);
      const release = api.getRelease(tag);
      if (!release) throw new Error(`Created ${tag} but can't read it back`);
      return release;
    },
  };
  return api;
}

module.exports = { sha256, digestOf, indexedNames, readIndex, github };
