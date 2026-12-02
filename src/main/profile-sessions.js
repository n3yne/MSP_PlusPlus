"use strict";

// The browser sessions that tabs and pop-out windows use: Electron's default
// session for the Default profile, plus one per sign-in profile and Temporary
// session (see shared/profiles.js). Each one gets the same setup as the default
// session (site user agent, device sign-on, host redirects, downloads, passkey
// chooser) the first time a page uses it, through setup(session, partition).
//
// options: { defaultSession, fromPartition(name) => session, setup(session, partition) }

const Profiles = require("../shared/profiles");

function createProfileSessions(options) {
  const o = options || {};
  if (!o.defaultSession || typeof o.fromPartition !== "function" || typeof o.setup !== "function") {
    throw new Error("createProfileSessions: defaultSession, fromPartition and setup are required");
  }
  const byPartition = new Map(); // partition ("" = default) -> session
  const partitionBySession = new Map();

  function add(partition, ses) {
    byPartition.set(partition, ses);
    partitionBySession.set(ses, partition);
    try {
      o.setup(ses, partition);
    } catch (err) {
      console.error("[Profiles] Setting up session " + (partition || "default") + " failed:", err);
    }
  }

  add("", o.defaultSession);

  // The session for a tab partition, set up on first use. Throws for anything
  // that isn't Default, a profile's or a Temporary partition.
  function ensure(partition) {
    const p = partition || "";
    if (byPartition.has(p)) return byPartition.get(p);
    if (!Profiles.isTabPartition(p)) throw new Error("Not a tab partition: " + p);
    const ses = o.fromPartition(p);
    add(p, ses);
    return ses;
  }

  // The partition a session belongs to ("" for the default session), or null
  // for a session that isn't a tab's (such as the Copilot window's).
  function partitionOf(ses) {
    return partitionBySession.has(ses) ? partitionBySession.get(ses) : null;
  }

  function get(partition) {
    return byPartition.get(partition || "") || null;
  }

  // Calls fn(session, partition) for every session set up so far, Default first.
  function forEach(fn) {
    for (const [partition, ses] of byPartition) fn(ses, partition);
  }

  // Stops tracking a profile's or Temporary session (it is being wiped). The
  // default session is never forgotten. Returns the session, or null.
  function forget(partition) {
    if (!partition) return null;
    const ses = byPartition.get(partition);
    if (!ses) return null;
    byPartition.delete(partition);
    partitionBySession.delete(ses);
    return ses;
  }

  return { ensure, partitionOf, get, forEach, forget };
}

module.exports = { createProfileSessions };
