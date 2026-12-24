// Metrics Bar plugin — main window renderer
// Injects the metrics bar above the tab strip and handles all polling/scraping.
(function () {
  const webviewArea = document.getElementById("webview-area");
  const tabBar = document.getElementById("tab-bar");
  if (!webviewArea || !tabBar) return;

  // --- Inject metrics bar HTML above the tab bar ---
  const metricsBar = document.createElement("div");
  metricsBar.id = "metrics-bar";
  metricsBar.className = "metrics-bar";
  metricsBar.innerHTML =
    '<div id="metrics-bar-items" class="metrics-bar-items"></div>' +
    '<div class="metrics-bar-end">' +
    '<span id="metrics-bar-status" class="metrics-bar-status"></span>' +
    '<button type="button" id="btn-metrics-refresh" class="metrics-bar-btn" title="Refresh metrics now">&#8635;</button>' +
    '<button type="button" id="btn-metrics-hide" class="metrics-bar-btn" title="Hide metrics bar">&#10005;</button>' +
    '</div>';
  // In the bar strip (app 0.8.14 and later) the bar shares the row with other
  // plugins' slots, such as the Time Tracker's running timer. On an older app it
  // sits above the tab bar on its own, as before.
  const stripUi = window.pluginAPI && window.pluginAPI.ui;
  const stripSlot = stripUi && typeof stripUi.addStripSlot === "function"
    ? stripUi.addStripSlot({ id: "metrics", label: "Metrics Bar", order: 10, minWidth: 220, defaultWeight: 3 })
    : null;
  if (stripSlot) {
    metricsBar.classList.add("in-strip");
    stripSlot.element.appendChild(metricsBar);
  } else {
    webviewArea.insertBefore(metricsBar, tabBar);
  }

  const metricsBarItems = document.getElementById("metrics-bar-items");
  const metricsBarStatus = document.getElementById("metrics-bar-status");
  const btnMetricsRefresh = document.getElementById("btn-metrics-refresh");
  const btnMetricsHide = document.getElementById("btn-metrics-hide");

  // Off-screen webview for background polling scrapes. It reads the dashboard in
  // the sign-in profile chosen for that dashboard (app 0.8.13+), so a webview is
  // made with that profile's partition, and replaced when the next dashboard
  // uses another one. The partition has to be set before the first page loads.
  let metricsScraperWebview = null;
  let metricsScraperPartition = null;
  function useScraperFor(db) {
    const partition = partitionForDashboard(db);
    if (metricsScraperWebview && partition === metricsScraperPartition) return metricsScraperWebview;
    if (metricsScraperWebview && typeof metricsScraperWebview.remove === "function") metricsScraperWebview.remove();
    const view = document.createElement("webview");
    view.id = "metrics-scraper-webview";
    view.className = "metrics-scraper-webview";
    // Keep the hidden dashboard rendering at full speed even when MSP++ is
    // minimized or behind other windows. Without this Chromium pauses animation
    // frames and slows timers in the page, and widgets that draw their numbers
    // that way can still show an old value or a placeholder when we read them.
    view.setAttribute("webpreferences", "backgroundThrottling=no");
    if (partition) view.setAttribute("partition", partition);
    view.src = "about:blank";
    document.body.appendChild(view);
    metricsScraperWebview = view;
    metricsScraperPartition = partition;
    return view;
  }
  // The partition of the dashboard's sign-in profile: Default ("") unless a
  // profile that still exists was chosen (never the Temporary one) and the app
  // knows about profiles.
  function partitionForDashboard(db) {
    const id = db && db.profile;
    const P = window.Profiles;
    if (!id || id === "temp" || !P || typeof P.partitionFor !== "function" || typeof P.exists !== "function") return "";
    if (!P.exists(window.pluginAPI.getSettings(), id)) return "";
    return P.partitionFor(id);
  }
  useScraperFor(null);

  // --- State ---
  // The side panel tab's elements, once it exists (app versions with tabs).
  let panelTab = null;
  const hasSidePanel = Boolean(stripUi && typeof stripUi.addSidePanelTab === "function");
  let statusText = "";
  let appSettings = window.pluginAPI.getSettings();
  let metricsPollTimer = null;
  let metricsScraperBusy = false;
  let metricsRescheduleNeeded = false;
  let metricsRefreshQueued = false;
  let metricsRefreshQueuedManual = false;
  const metricsStaleReason = {};
  // "api", "dashboard" or "rest": where each field's current value came from.
  const metricsSource = {};
  const metricsValues = {};
  const metricsCache = {};
  const metricsStale = new Set();
  const WEEK_RESET_STALE_WINDOW_MS = 60 * 60 * 1000;

  // Fields count from the start of the work week unless "Resets every week" is
  // unticked (resetsWeekly: false), e.g. a running total or an open-ticket count.
  // Those keep their value across the week boundary instead of starting at 0.
  function fieldResetsWeekly(id) {
    for (const db of appSettings.metricsBarDashboards || []) {
      for (const f of db.fields || []) {
        if (f.id === id) return f.resetsWeekly !== false;
      }
    }
    for (const c of appSettings.metricsApiConnections || []) {
      for (const m of c.metrics || []) {
        if (m.id === id) return m.resetsWeekly === true;
      }
    }
    return true;
  }

  // ===================== API connections =====================
  // When each connection was last asked, kept across restarts so starting the
  // app doesn't call an API early: { id: { at, sig, errors: { metricId: why } } }.
  const API_STATE_KEY = "fspp-metrics-api";
  // A timer that fires a little early still counts as due.
  const API_DUE_SLACK_MS = 30 * 1000;
  let apiState = {};
  try {
    const stored = JSON.parse(localStorage.getItem(API_STATE_KEY) || "{}");
    if (stored && typeof stored === "object") apiState = stored;
  } catch { /* start fresh */ }

  function saveApiState() {
    try { localStorage.setItem(API_STATE_KEY, JSON.stringify(apiState)); } catch { /* storage unavailable */ }
  }

  // --- Layout helpers (the same block is in renderer.js and settings.js) ---
  // ids: every defined metric, in definition order (dashboards, then API connections).
  function resolveLayout(layout, ids) {
    const known = new Set(ids);
    const pick = function (list) {
      return Array.from(new Set(Array.isArray(list) ? list : [])).filter(function (id) { return known.has(id); });
    };
    const bar = pick(layout && layout.bar);
    const panel = pick(layout && layout.panel);
    ids.forEach(function (id) {
      if (!bar.includes(id) && !panel.includes(id)) bar.push(id);
    });
    return { bar: Array.from(new Set(bar)), panel: panel };
  }
  // Puts id before beforeId, or at the end when beforeId is null.
  function moveBefore(list, id, beforeId) {
    if (id === beforeId) return list.slice();
    const out = list.filter(function (x) { return x !== id; });
    const at = beforeId === null ? -1 : out.indexOf(beforeId);
    out.splice(at === -1 ? out.length : at, 0, id);
    return out;
  }
  // Adds to or removes from one place; a metric always keeps at least one.
  function setPlace(layout, place, id, on) {
    const other = place === "bar" ? "panel" : "bar";
    const has = layout[place].includes(id);
    if (on === has || (!on && !layout[other].includes(id))) return layout;
    const next = { bar: layout.bar.slice(), panel: layout.panel.slice() };
    next[place] = on ? next[place].concat(id) : next[place].filter(function (x) { return x !== id; });
    return next;
  }
  function definedMetricIds(settings) {
    const ids = [];
    (settings.metricsBarDashboards || []).forEach(function (db) {
      (db.fields || []).forEach(function (f) { ids.push(f.id); });
    });
    (settings.metricsApiConnections || []).forEach(function (c) {
      (c.metrics || []).forEach(function (m) { ids.push(m.id); });
    });
    return ids;
  }
  // --- End of layout helpers ---

  function layoutOf(settings) {
    return resolveLayout(settings.metricsLayout, definedMetricIds(settings));
  }

  // The metrics on show somewhere, so worth reading: the bar's while the bar is
  // on, and the side panel tab's while the side panel is.
  function wantedIds(settings) {
    const layout = layoutOf(settings);
    const wanted = new Set(settings.metricsBarEnabled ? layout.bar : []);
    if (settings.sidePanelEnabled !== false && hasSidePanel) layout.panel.forEach(function (id) { wanted.add(id); });
    return wanted;
  }

  // A metric just added, with nothing filled in yet, isn't shown or read.
  function readyMetrics(c) {
    return (c.metrics || []).filter(function (m) { return m.path || m.pick || m.mode !== "value"; });
  }

  // Connections and dashboards with only the metrics in `wanted` (all of them
  // when it is left out).
  function apiConnections(settings, wanted) {
    return (settings.metricsApiConnections || []).map(function (c) {
      const ready = readyMetrics(c).filter(function (m) { return !wanted || wanted.has(m.id); });
      return Object.assign({}, c, { metrics: ready });
    }).filter(function (c) {
      return c.baseUrl && c.metrics.length > 0;
    });
  }

  // Everything that decides what is asked for and how the answer is read. Label,
  // colour and target edits aren't in it, so they cause no call.
  function connectionSignature(settings, c) {
    const key = (settings.metricsApiKeyHosts || {})[c.id];
    // All of the connection's metrics, not only the ones on show, so hiding the
    // bar or moving a card doesn't look like an edit.
    const full = (settings.metricsApiConnections || []).find(function (x) { return x.id === c.id; }) || c;
    return JSON.stringify([c.baseUrl, c.auth, key ? key.savedAt : 0, readyMetrics(full).map(function (m) {
      return [m.id, m.path, m.pick, m.mode, m.sumField, m.decimals, m.prefix, m.suffix];
    })]);
  }

  function isDue(c, manual) {
    if (manual) return true;
    const last = apiState[c.id];
    if (!last || last.sig !== connectionSignature(appSettings, c)) return true;
    // A metric that wasn't on show at the last read.
    if (last.ids && c.metrics.some(function (m) { return !last.ids.includes(m.id); })) return true;
    return Date.now() - last.at >= (c.intervalMinutes || 30) * 60 * 1000 - API_DUE_SLACK_MS;
  }

  function dashboardsWithFields(settings, wanted) {
    return (settings.metricsBarDashboards || []).map(function (db) {
      const fields = (db.fields || []).filter(function (f) { return !wanted || wanted.has(f.id); });
      return Object.assign({}, db, { fields: fields });
    }).filter(function (db) {
      return db.url && db.fields.length > 0;
    });
  }

  // Whether there is anything to read, or with `wanted` left out, anything set up.
  function hasSources(settings, wanted) {
    return dashboardsWithFields(settings, wanted).length > 0 || apiConnections(settings, wanted).length > 0;
  }

  try {
    const _c = JSON.parse(localStorage.getItem("fspp-metrics-cache") || "{}");
    Object.keys(_c).forEach(function (id) {
      if (_c[id] && _c[id].value !== null && _c[id].value !== undefined) {
        metricsCache[id] = _c[id];
        metricsValues[id] = _c[id].value;
      }
    });
  } catch { /* start fresh */ }
  // An error from before a restart still shows until the next read.
  Object.keys(apiState).forEach(function (connectionId) {
    Object.entries((apiState[connectionId] || {}).errors || {}).forEach(function (entry) {
      metricsStale.add(entry[0]);
      metricsStaleReason[entry[0]] = entry[1];
      metricsSource[entry[0]] = "rest";
    });
  });

  // The day the work week starts on (0 = Sunday … 6 = Saturday): the first work
  // day after the configured week-end day, or -1 when no work days are set.
  function weekStartDayOf(settings) {
    const workDays = settings.metricsWorkDays || [1, 2, 3, 4, 5];
    const weekEndDay = typeof settings.metricsWorkWeekEndDay === "number" ? settings.metricsWorkWeekEndDay : 5;
    for (let i = 1; i <= 7; i++) {
      const c = (weekEndDay + i) % 7;
      if (workDays.includes(c)) return c;
    }
    return -1;
  }

  // Midnight at the start of the current work week, or null when no work days
  // are set.
  function weekStartDate(settings, now) {
    const startDay = weekStartDayOf(settings);
    if (startDay === -1) return null;
    const d = new Date(now || new Date());
    d.setDate(d.getDate() - (d.getDay() - startDay + 7) % 7);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  // Zero out cached values from a previous work week so stale numbers don't
  // persist into the new week before the first successful read. Runs at startup
  // and before every refresh, so an app left open over the weekend resets too.
  // Returns true when anything was reset.
  function resetForNewWeek() {
    const weekStart = weekStartDate(appSettings);
    if (!weekStart) return false;
    const weekStartMs = weekStart.getTime();
    let changed = false;
    Object.keys(metricsCache).forEach(function (id) {
      if (metricsCache[id].ts < weekStartMs && fieldResetsWeekly(id)) {
        metricsValues[id] = "0";
        metricsCache[id] = { value: "0", ts: Date.now(), prevValue: metricsCache[id].value };
        metricsStale.delete(id);
        delete metricsStaleReason[id];
        // Read an API metric again now that its week has started.
        (appSettings.metricsApiConnections || []).forEach(function (c) {
          if ((c.metrics || []).some(function (m) { return m.id === id; })) delete apiState[c.id];
        });
        changed = true;
      }
    });
    if (changed) {
      try { localStorage.setItem("fspp-metrics-cache", JSON.stringify(metricsCache)); } catch { /* storage unavailable */ }
    }
    return changed;
  }
  resetForNewWeek();

  // Timing for reading a dashboard after it loads. Dashboards such as
  // Freshservice's are single-page apps: the page "finishes loading" first and
  // the widgets fetch and draw their numbers afterwards, sometimes well after.
  // Instead of reading once after a fixed pause, read repeatedly until every
  // field has a value that held steady across two reads, or the time runs out.
  const SCRAPE_TIMING = {
    loadTimeoutMs: 30000,
    firstReadMs: 2000,
    pollMs: 1000,
    settleTimeoutMs: 30000,
  };

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  // Loads url in the scraper webview. Resolves when the main frame finishes
  // loading; rejects on a load error or after the timeout.
  // Dashboards are web pages. Anything else (a file on this PC, a script) is never loaded.
  function isWebAddress(url) {
    try {
      const protocol = new URL(String(url)).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }

  function loadScraperPage(webview, url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (!isWebAddress(url)) {
        reject(new Error("the dashboard address is not a web address"));
        return;
      }
      let timer = null;
      function cleanup() {
        clearTimeout(timer);
        webview.removeEventListener("did-finish-load", onFinish);
        webview.removeEventListener("did-fail-load", onFail);
      }
      function onFinish() { cleanup(); resolve(); }
      function onFail(e) {
        // -3 (ABORTED) is a redirect or a newer navigation replacing this one;
        // the final page still raises did-finish-load.
        if (!e || e.isMainFrame === false || e.errorCode === -3) return;
        cleanup();
        reject(new Error("load failed: " + (e.errorDescription || e.errorCode)));
      }
      timer = setTimeout(function () { cleanup(); reject(new Error("load timeout")); }, timeoutMs);
      webview.addEventListener("did-finish-load", onFinish);
      webview.addEventListener("did-fail-load", onFail);
      webview.src = url;
    });
  }

  // Calls read() until all ids have a non-null value that matches the previous
  // read, or until timing.settleTimeoutMs passes. Returns the last read, which
  // may still contain nulls for fields that never appeared.
  async function readUntilSettled(read, ids, timing) {
    const deadline = Date.now() + timing.settleTimeoutMs;
    await sleep(timing.firstReadMs);
    let prev = null;
    let last = null;
    for (;;) {
      let current = null;
      try { current = await read(); } catch { current = null; }
      if (current && typeof current === "object") {
        last = current;
        const complete = ids.every(function (id) { return current[id] !== null && current[id] !== undefined; });
        const steady = prev !== null && ids.every(function (id) { return current[id] === prev[id]; });
        if (complete && steady) return current;
        prev = current;
      }
      if (Date.now() + timing.pollMs > deadline) return last;
      await sleep(timing.pollMs);
    }
  }

  function buildMetricsScrapeScript(fields) {
    const parts = fields.map(function (f) {
      const idJ = JSON.stringify(f.id);
      const sel = f.selector.trim();
      if (sel.startsWith("(")) {
        return "try{var _v=" + sel + ";r[" + idJ + "]=_v!=null?String(_v).trim():null;}catch(ex){r[" + idJ + "]=null;}";
      }
      const selJ = JSON.stringify(sel);
      return "try{var _el=document.querySelector(" + selJ + ");r[" + idJ + "]=_el?(_el.innerText||_el.textContent||'').trim().split('\\n')[0].trim():null;}catch(ex){r[" + idJ + "]=null;}";
    });
    return "(function(){var r={};" + parts.join("") + "return r;})()";
  }

  function getWeekProgress(settings) {
    const now = new Date();
    const nowDay = now.getDay();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const workDays = settings.metricsWorkDays || [1, 2, 3, 4, 5];
    const weekEndDay = typeof settings.metricsWorkWeekEndDay === "number" ? settings.metricsWorkWeekEndDay : 5;
    const startParts = (settings.metricsWorkHoursStart || "08:00").split(":").map(Number);
    const endParts   = (settings.metricsWorkHoursEnd   || "17:00").split(":").map(Number);
    const dayStartMins = startParts[0] * 60 + (startParts[1] || 0);
    const dayEndMins   = endParts[0]   * 60 + (endParts[1]   || 0);
    const lunchMins  = Math.max(0, parseInt(settings.metricsLunchMinutes || 0, 10));
    const dayMinutes = Math.max(0, dayEndMins - dayStartMins - lunchMins);
    if (dayMinutes <= 0 || workDays.length === 0) return { progress: 0, ptoRatio: 1 };

    const weekStartDay = weekStartDayOf(settings);
    if (weekStartDay === -1) return { progress: 0, ptoRatio: 1 };

    const orderedDays = [];
    for (let i = 0; i < 7; i++) {
      const d = (weekStartDay + i) % 7;
      if (workDays.includes(d)) orderedDays.push({ day: d, offset: i });
      if (d === weekEndDay) break;
    }

    // fullWeekMinutes is the base (no PTO). ptoRatio = totalWorkMinutes / fullWeekMinutes
    // is used to scale the weekly target down for weeks with PTO.
    const fullWeekMinutes = orderedDays.length * dayMinutes;
    if (fullWeekMinutes === 0) return { progress: 0, ptoRatio: 1 };

    const daysSinceStart = (nowDay - weekStartDay + 7) % 7;

    // Determine the calendar date of each work day so we can look up PTO entries.
    const weekStartDate = new Date(now);
    weekStartDate.setDate(weekStartDate.getDate() - daysSinceStart);
    weekStartDate.setHours(0, 0, 0, 0);
    const timeOff = settings.metricsTimeOff || [];
    const recurringBlocks = settings.metricsRecurringBlocks || [];

    function ptoMinsForOffset(offset) {
      const d = new Date(weekStartDate);
      d.setDate(d.getDate() + offset);
      const dateStr = d.getFullYear() + "-" +
        String(d.getMonth() + 1).padStart(2, "0") + "-" +
        String(d.getDate()).padStart(2, "0");
      const entry = timeOff.find(function (e) { return e.date === dateStr; });
      return entry ? Math.min((parseFloat(entry.hours) || 0) * 60, dayMinutes) : 0;
    }

    function meetingMinsForDay(dayOfWeek) {
      return recurringBlocks.reduce(function (sum, b) {
        return sum + (b.dayOfWeek === dayOfWeek ? Math.min((parseFloat(b.hours) || 0) * 60, dayMinutes) : 0);
      }, 0);
    }

    // Total available work minutes this week after subtracting PTO.
    let totalWorkMinutes = 0;
    orderedDays.forEach(function (od) {
      totalWorkMinutes += Math.max(0, dayMinutes - ptoMinsForOffset(od.offset));
    });

    let elapsed = 0;
    for (let i = 0; i < orderedDays.length; i++) {
      const od = orderedDays[i];
      const effectiveMins = Math.max(0, dayMinutes - ptoMinsForOffset(od.offset));
      const meetingMins = meetingMinsForDay(od.day);
      if (od.offset < daysSinceStart) {
        elapsed += Math.max(0, effectiveMins - meetingMins);
      } else if (od.offset === daysSinceStart) {
        if (nowMins >= dayEndMins)       elapsed += Math.max(0, effectiveMins - meetingMins);
        else if (nowMins > dayStartMins) elapsed += Math.max(0, Math.min(nowMins - dayStartMins, effectiveMins) - meetingMins);
        break;
      } else {
        break;
      }
    }

    // progress uses fullWeekMinutes so that target * progress gives the right
    // expected value — PTO days reduce what's expected, not inflate the ratio.
    // ptoRatio scales the target itself for the goal-met threshold.
    return {
      progress: Math.min(1, elapsed / fullWeekMinutes),
      ptoRatio: Math.min(1, totalWorkMinutes / fullWeekMinutes),
    };
  }

  // One card. item: { id, label, weeklyTarget, resetsWeekly }.
  function renderCard(container, item, sourceText, clickUrl, clickText) {
    const card = document.createElement("div");
    card.className = "metrics-card";
    card.setAttribute("data-id", item.id);
    card.setAttribute("draggable", "true");
    const valEl = document.createElement("span");
    valEl.className = "metrics-card-value";
    const val = metricsValues[item.id];
    valEl.textContent = (val !== null && val !== undefined) ? String(val) : "—";
    const lblEl = document.createElement("span");
    lblEl.className = "metrics-card-label";
    lblEl.textContent = item.label;
    card.appendChild(valEl);
    card.appendChild(lblEl);
    // An API metric that has never been read still says why.
    if (metricsStale.has(item.id) && (metricsCache[item.id] || metricsSource[item.id] === "rest")) {
      const staleEl = document.createElement("span");
      staleEl.className = "metrics-card-stale";
      staleEl.title = "Could not refresh" +
        (metricsStaleReason[item.id] ? " (" + metricsStaleReason[item.id] + ")" : "") +
        (metricsCache[item.id] ? " — last updated " + new Date(metricsCache[item.id].ts).toLocaleString() : "");
      card.appendChild(staleEl);
    }
    const tooltipLines = [];

    // A weekly target only means something for a value that counts up from 0
    // each week, so fields with "Resets every week" unticked skip it.
    if (appSettings.metricsProgressEnabled && item.weeklyTarget && item.resetsWeekly !== false) {
      const target = parseFloat(String(item.weeklyTarget).replace(/[^0-9.]/g, ""));
      if (!isNaN(target) && target > 0) {
        const currentNum = parseFloat(String(val || "0").replace(/[^0-9.]/g, ""));
        if (!isNaN(currentNum)) {
          const { progress, ptoRatio } = getWeekProgress(appSettings);
          const _rawAdjusted = target * ptoRatio;
          const _rounding = appSettings.metricsTargetRounding || "none";
          const adjustedTarget = _rounding === "floor" ? Math.floor(_rawAdjusted)
            : _rounding === "ceil" ? Math.ceil(_rawAdjusted)
            : Math.round(_rawAdjusted * 10) / 10;
          const expected = target * progress;
          const expectedRounded = Math.round(expected * 10) / 10;
          tooltipLines.push("On track: " + expectedRounded + " of " + adjustedTarget);
          if (adjustedTarget > 0 && currentNum >= adjustedTarget) {
            card.classList.add("metrics-progress-goal-met");
          } else if (expected > 0) {
            if (currentNum < expected * 0.9) {
              card.classList.add("metrics-progress-behind");
            } else if (currentNum < expected) {
              card.classList.add("metrics-progress-warning");
            }
          }
        }
      }
    }

    if (sourceText) tooltipLines.push(sourceText);

    if (clickUrl) {
      card.style.cursor = "pointer";
      tooltipLines.push(clickText);
      card.addEventListener("click", function () {
        window.pluginAPI.browser.newTab(clickUrl);
      });
    }

    if (tooltipLines.length) card.title = tooltipLines.join("\n");
    container.appendChild(card);
  }

  // Every card that can be drawn, by metric id.
  function cardsById() {
    const cards = new Map();
    (appSettings.metricsBarDashboards || []).forEach(function (db) {
      (db.fields || []).forEach(function (f) {
        const source = metricsSource[f.id] === "api" ? "From the Freshservice API"
          : metricsSource[f.id] === "dashboard" ? "From the dashboard" : "";
        cards.set(f.id, [f, source, db.url, "Click to open dashboard"]);
      });
    });
    apiConnections(appSettings).forEach(function (c) {
      c.metrics.forEach(function (m) {
        cards.set(m.id, [m, "From " + (c.name || "an API connection"),
          isWebAddress(m.clickUrl) ? m.clickUrl : "", "Click to open the page"]);
      });
    });
    return cards;
  }

  // The ids drawn in one place ("bar" or "panel"), in order.
  function shownIds(place, cards) {
    return layoutOf(appSettings)[place].filter(function (id) { return cards.has(id); });
  }

  // Draws the bar and the side panel tab. A redraw would end a drag, so one
  // that comes due during a drag waits for it to finish.
  function renderMetrics() {
    if (dragging) {
      redrawDue = true;
      return;
    }
    const cards = cardsById();
    const barIds = shownIds("bar", cards);
    metricsBarItems.innerHTML = "";
    barIds.forEach(function (id) { renderCard(metricsBarItems, ...cards.get(id)); });

    const barOn = Boolean(appSettings.metricsBarEnabled) && hasSources(appSettings) && barIds.length > 0;
    if (barOn) metricsBar.classList.add("visible");
    else metricsBar.classList.remove("visible");
    if (stripSlot) stripSlot.setVisible(barOn);

    const panelIds = shownIds("panel", cards);
    if (panelIds.length && !panelTab) createPanelTab();
    if (!panelTab) return;
    panelTab.items.innerHTML = "";
    panelIds.forEach(function (id) { renderCard(panelTab.items, ...cards.get(id)); });
    panelTab.empty.style.display = panelIds.length ? "none" : "";
  }

  function setStatus(text) {
    statusText = text;
    metricsBarStatus.textContent = text;
    if (panelTab) panelTab.status.textContent = text;
  }

  // ===================== Side panel tab =====================
  // Made the first time a metric is assigned to it; the app can't remove a tab,
  // so an emptied one says so until the next start.
  function createPanelTab() {
    if (!hasSidePanel) return;
    const tab = window.pluginAPI.ui.addSidePanelTab({
      id: "metrics", label: "Metrics", icon: "📊", title: "Your metrics", order: 18,
    });
    const root = document.createElement("div");
    root.className = "metrics-panel";
    const header = document.createElement("div");
    header.className = "metrics-panel-header";
    const status = document.createElement("span");
    status.className = "metrics-bar-status";
    status.textContent = statusText;
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "metrics-bar-btn";
    refresh.title = "Refresh metrics now";
    refresh.textContent = "↻";
    refresh.addEventListener("click", refreshNow);
    header.appendChild(status);
    header.appendChild(refresh);
    const items = document.createElement("div");
    items.className = "metrics-panel-items";
    const empty = document.createElement("div");
    empty.className = "metrics-panel-empty";
    empty.textContent = "No metrics here. Right-click a metric in the bar to show it in this tab.";
    root.appendChild(header);
    root.appendChild(empty);
    root.appendChild(items);
    tab.element.appendChild(root);
    panelTab = { items: items, empty: empty, status: status };
    wireCards(items, "panel");
  }

  // ===================== Layout: drag and menu =====================
  // Saves only the layout. The app doesn't send a save back to the window that
  // made it, so the local copy changes first; until the save answers, a
  // settings change from elsewhere may still carry the old layout.
  let pendingLayout = null;
  let savedLayout = null;
  let layoutSaves = 0;

  function saveLayout(next) {
    if (!layoutSaves) savedLayout = appSettings.metricsLayout;
    layoutSaves++;
    pendingLayout = next;
    applySettings(Object.assign({}, appSettings, { metricsLayout: next }));
    const done = function (ok) {
      layoutSaves--;
      if (ok) savedLayout = next;
      if (layoutSaves) return;
      pendingLayout = null;
      if (!ok) {
        applySettings(Object.assign({}, appSettings, { metricsLayout: savedLayout }));
        setStatus("Couldn't save the layout");
      }
    };
    let result;
    try { result = window.backupAPI.saveSettings({ metricsLayout: next }); } catch { result = Promise.reject(); }
    Promise.resolve(result).then(
      function (r) { done(!r || r.success !== false); },
      function () { done(false); }
    );
  }

  // Moves id before beforeId (null: to the end) in one place.
  function reorder(place, id, beforeId) {
    const layout = layoutOf(appSettings);
    const list = moveBefore(layout[place], id, beforeId);
    if (list.join("\n") === layout[place].join("\n")) return;
    const next = { bar: layout.bar, panel: layout.panel };
    next[place] = list;
    saveLayout(next);
  }

  let dragging = null; // { place, id }
  let redrawDue = false;

  function cardOf(e) {
    const t = e.target;
    return t && t.closest ? t.closest(".metrics-card") : null;
  }

  function endDrag() {
    clearMarker();
    if (!dragging) return;
    dragging = null;
    if (redrawDue) {
      redrawDue = false;
      renderMetrics();
    }
  }

  // The id a drop goes in front of (null: the end), or undefined for no move.
  // Worked out from where the cards are, so the gaps between them count too.
  function dropTarget(container, place, e) {
    const cards = Array.from(container.children);
    const bounds = container.getBoundingClientRect();
    const next = cards.find(function (card) {
      const box = card.getBoundingClientRect();
      // A narrow tab has one card per row, so above or below decides there.
      if (place === "panel" && bounds.width < box.width * 2) return e.clientY < box.top + box.height / 2;
      if (e.clientY < box.top) return true;
      return e.clientY <= box.top + box.height && e.clientX < box.left + box.width / 2;
    });
    const before = next ? next.getAttribute("data-id") : null;
    const at = cards.findIndex(function (c) { return c.getAttribute("data-id") === dragging.id; });
    // In front of itself or of the card already after it changes nothing.
    const following = cards[at + 1] ? cards[at + 1].getAttribute("data-id") : null;
    return before === dragging.id || (at !== -1 && before === following) ? undefined : before;
  }

  // A line on the card a drop would go in front of, or after the last card.
  let marked = null;

  function clearMarker() {
    if (!marked) return;
    marked.card.classList.remove(marked.className);
    marked = null;
  }

  function showMarker(container, before) {
    clearMarker();
    if (before === undefined) return;
    const cards = Array.from(container.children);
    const card = before === null ? cards[cards.length - 1]
      : cards.find(function (c) { return c.getAttribute("data-id") === before; });
    if (!card) return;
    marked = { card: card, className: before === null ? "metrics-drop-after" : "metrics-drop-before" };
    card.classList.add(marked.className);
  }

  function wireCards(container, place) {
    container.addEventListener("dragstart", function (e) {
      const card = cardOf(e);
      // Customize Layout drags the whole bar, not a card in it.
      if (!card || document.body.classList.contains("layout-editing")) return;
      dragging = { place: place, id: card.getAttribute("data-id") };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", dragging.id);
      }
    });
    container.addEventListener("dragover", function (e) {
      if (!dragging || dragging.place !== place) return;
      e.preventDefault();
      showMarker(container, dropTarget(container, place, e));
    });
    container.addEventListener("dragleave", function (e) {
      if (!e.relatedTarget || !container.contains(e.relatedTarget)) clearMarker();
    });
    container.addEventListener("drop", function (e) {
      if (!dragging || dragging.place !== place) return;
      e.preventDefault();
      const id = dragging.id;
      const before = dropTarget(container, place, e);
      clearMarker();
      // The redraw below replaces the card, so its dragend may never arrive.
      dragging = null;
      redrawDue = false;
      if (before !== undefined) reorder(place, id, before);
      renderMetrics();
    });
    container.addEventListener("dragend", endDrag);
    container.addEventListener("contextmenu", function (e) {
      const card = cardOf(e);
      if (!card || document.body.classList.contains("layout-editing")) return;
      e.preventDefault();
      e.stopPropagation();
      showMenu(place, card.getAttribute("data-id"), e.clientX, e.clientY);
    });
  }

  // Clicks in a web page never reach this document, so a backdrop over the
  // window catches the click that closes the menu.
  let menu = null;

  function hideMenu() {
    if (!menu) return;
    menu.backdrop.remove();
    menu.element.remove();
    menu = null;
  }

  function menuEntries(place, id) {
    const layout = layoutOf(appSettings);
    const toggle = function (target, label) {
      const on = layout[target].includes(id);
      const other = target === "bar" ? "panel" : "bar";
      return {
        label: (on ? "✓ " : "\u2003 ") + label,
        disabled: on && !layout[other].includes(id),
        run: function () { saveLayout(setPlace(layoutOf(appSettings), target, id, !on)); },
      };
    };
    const ids = shownIds(place, cardsById());
    const at = ids.indexOf(id);
    const entries = [toggle("bar", "Metrics bar")];
    if (hasSidePanel) entries.push(toggle("panel", "Side panel tab"));
    entries.push(null);
    entries.push({
      label: "Move earlier", disabled: at <= 0,
      run: function () { reorder(place, id, ids[at - 1]); },
    });
    entries.push({
      label: "Move later", disabled: at === -1 || at >= ids.length - 1,
      // The same as moving the next card in front of this one.
      run: function () { reorder(place, ids[at + 1], id); },
    });
    return entries;
  }

  function showMenu(place, id, x, y) {
    hideMenu();
    const backdrop = document.createElement("div");
    backdrop.className = "metrics-menu-backdrop";
    backdrop.addEventListener("mousedown", function (e) { e.preventDefault(); hideMenu(); });
    backdrop.addEventListener("contextmenu", function (e) { e.preventDefault(); hideMenu(); });
    const element = document.createElement("div");
    element.className = "context-menu visible metrics-menu";
    menuEntries(place, id).forEach(function (entry) {
      const item = document.createElement("div");
      if (!entry) {
        item.className = "context-menu-separator";
      } else {
        item.className = "context-menu-item" + (entry.disabled ? " disabled" : "");
        item.textContent = entry.label;
        if (!entry.disabled) item.addEventListener("click", function () { hideMenu(); entry.run(); });
      }
      element.appendChild(item);
    });
    document.body.appendChild(backdrop);
    document.body.appendChild(element);
    // Kept inside the window.
    const width = element.offsetWidth || 200;
    const height = element.offsetHeight || 130;
    element.style.left = Math.max(0, Math.min(x, (window.innerWidth || x + width) - width)) + "px";
    element.style.top = Math.max(0, Math.min(y, (window.innerHeight || y + height) - height)) + "px";
    menu = { backdrop: backdrop, element: element };
  }

  if (typeof document.addEventListener === "function") {
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") hideMenu(); });
  }

  function localDateString(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // Dates that API queries can use as {today}, {weekStart} and {monthStart}.
  // The work week starts on the first work day after the configured week-end day.
  function metricsDateVars(settings, now) {
    now = now || new Date();
    // With no work days set there is no work week; fall back to Monday.
    let weekStart = weekStartDate(settings, now);
    if (!weekStart) {
      weekStart = new Date(now);
      weekStart.setDate(weekStart.getDate() - (now.getDay() + 6) % 7);
    }
    return {
      today: localDateString(now),
      weekStart: localDateString(weekStart),
      monthStart: localDateString(new Date(now.getFullYear(), now.getMonth(), 1)),
    };
  }

  // Reads every field that has an API query through the Freshservice plugin.
  // Returns the ids it filled and the error for each one it couldn't, so the
  // dashboard scrape can cover those.
  async function readApiFields(dashboards) {
    const done = new Set();
    const errors = {};
    let anySuccess = false;
    const fields = [];
    dashboards.forEach(function (db) {
      (db.fields || []).forEach(function (f) {
        if (typeof f.apiQuery === "string" && f.apiQuery.trim()) fields.push(f);
      });
    });
    if (!fields.length) return { done, errors, anySuccess };
    const vars = metricsDateVars(appSettings);
    const now = Date.now();
    for (const f of fields) {
      let res;
      try {
        res = await window.pluginAPI.invoke("freshservice", "count-tickets", { query: f.apiQuery, vars: vars });
      } catch {
        res = { error: "the Freshservice plugin isn't available" };
      }
      if (res && typeof res.count === "number") {
        const value = String(res.count);
        metricsValues[f.id] = value;
        metricsCache[f.id] = { value: value, ts: now };
        metricsStale.delete(f.id);
        delete metricsStaleReason[f.id];
        metricsSource[f.id] = "api";
        done.add(f.id);
        anySuccess = true;
      } else {
        errors[f.id] = (res && res.error) || "no count returned";
      }
    }
    if (anySuccess) {
      try { localStorage.setItem("fspp-metrics-cache", JSON.stringify(metricsCache)); } catch { /* storage unavailable */ }
    }
    return { done, errors, anySuccess };
  }

  // Reads the API connections through the plugin's main process, which holds
  // the keys. Returns whether any value was read.
  async function readConnections(connections, manual) {
    let anySuccess = false;
    const vars = metricsDateVars(appSettings);
    for (const c of connections) {
      const sig = connectionSignature(appSettings, c);
      const startedAt = Date.now();
      let res;
      try {
        res = await window.pluginAPI.invoke("metrics-bar", "api-read", {
          connectionId: c.id, vars: vars, manual: manual,
          metricIds: c.metrics.map(function (m) { return m.id; }),
        });
      } catch {
        res = { requested: false, error: "restart MSP++ to finish updating the Metrics Bar" };
      }
      if (!res) continue;
      const results = res.results || {};
      const errors = {};
      c.metrics.forEach(function (m) {
        const result = results[m.id];
        metricsSource[m.id] = "rest";
        if (result && typeof result.value === "string") {
          metricsValues[m.id] = result.value;
          metricsCache[m.id] = { value: result.value, ts: Date.now() };
          metricsStale.delete(m.id);
          delete metricsStaleReason[m.id];
          anySuccess = true;
        } else {
          errors[m.id] = (result && result.error) || res.error || "no value returned";
          metricsStale.add(m.id);
          metricsStaleReason[m.id] = errors[m.id];
        }
      });
      // Only a real call starts the wait for the next one; a missing key, say,
      // is checked again on the next pass at no cost.
      if (res.requested) {
        // Errors of metrics that weren't read this time still stand.
        const kept = Object.assign({}, (apiState[c.id] || {}).errors);
        c.metrics.forEach(function (m) { delete kept[m.id]; });
        apiState[c.id] = {
          at: startedAt, sig: sig, errors: Object.assign(kept, errors),
          ids: c.metrics.map(function (m) { return m.id; }),
        };
      }
    }
    saveApiState();
    try { localStorage.setItem("fspp-metrics-cache", JSON.stringify(metricsCache)); } catch { /* storage unavailable */ }
    return anySuccess;
  }

  async function scrapeMetrics(manual) {
    if (metricsScraperBusy) return;
    const wanted = wantedIds(appSettings);
    if (!hasSources(appSettings, wanted)) return;
    const dashboards = dashboardsWithFields(appSettings, wanted);

    metricsScraperBusy = true;
    if (resetForNewWeek()) renderMetrics();
    const connections = apiConnections(appSettings, wanted).filter(function (c) { return isDue(c, manual); });
    if (!dashboards.length && !connections.length) {
      metricsScraperBusy = false;
      return;
    }
    setStatus("Refreshing…");
    let anySuccess = false;

    try {
      // API connections are quick, so their cards are drawn before any dashboard loads.
      if (connections.length) {
        if (await readConnections(connections, manual === true)) anySuccess = true;
        renderMetrics();
      }

      // 1. Fields with a Freshservice API query: ask the API first.
      const api = await readApiFields(dashboards);
      if (api.anySuccess) anySuccess = true;

      // 2. Everything else, and API fields whose query failed: scrape the dashboard.
      for (let i = 0; i < dashboards.length; i++) {
        const db = dashboards[i];
        const dbFieldIds = (db.fields || []).map(function (f) { return f.id; })
          .filter(function (id) { return !api.done.has(id); });
        if (!dbFieldIds.length) continue;
        const markStale = function (id, reason) {
          metricsStale.add(id);
          metricsStaleReason[id] = api.errors[id] ? "API: " + api.errors[id] + "; dashboard: " + reason : reason;
        };
        try {
          const sep = db.url.includes("?") ? "&" : "?";
          useScraperFor(db);
          await loadScraperPage(metricsScraperWebview, db.url + sep + "_ms=" + Date.now(), SCRAPE_TIMING.loadTimeoutMs);

          // Read the dashboard's current field list on every pass, so a field
          // added in Settings during a refresh is picked up.
          const currentFields = function () {
            const live = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === db.id; });
            const onShow = wantedIds(appSettings);
            // A metric hidden mid-pass is still read, or the read would wait for it.
            return (live ? (live.fields || []) : db.fields)
              .filter(function (f) { return (onShow.has(f.id) || wanted.has(f.id)) && !api.done.has(f.id); });
          };
          const results = await readUntilSettled(
            function () { return metricsScraperWebview.executeJavaScript(buildMetricsScrapeScript(currentFields())); },
            currentFields().map(function (f) { return f.id; }),
            SCRAPE_TIMING
          );
          const missingReason = describeMissingPage(metricsScraperWebview, db.url);

          if (results) {
            const now = Date.now();
            let hasNewValues = false;
            Object.keys(results).forEach(function (id) {
              if (results[id] !== null) {
                const cached = metricsCache[id];
                // If the entry was zeroed at week start and the dashboard still returns the old
                // value, the page hasn't refreshed yet — keep showing 0. Only for the first
                // hour after the reset, and not for 0 itself: a count that genuinely matches
                // last week's (e.g. still 0) would otherwise stay marked stale all week.
                if (cached && cached.prevValue !== undefined && results[id] === cached.prevValue &&
                    fieldResetsWeekly(id) &&
                    now - cached.ts < WEEK_RESET_STALE_WINDOW_MS &&
                    parseFloat(String(results[id]).replace(/[^0-9.]/g, "")) !== 0) {
                  markStale(id, "the dashboard still shows last week's value");
                } else {
                  metricsValues[id] = results[id];
                  metricsCache[id] = { value: results[id], ts: now };
                  metricsStale.delete(id);
                  delete metricsStaleReason[id];
                  metricsSource[id] = "dashboard";
                  hasNewValues = true;
                }
              } else {
                markStale(id, missingReason || "the value wasn't found on the dashboard");
              }
            });
            if (hasNewValues) {
              try { localStorage.setItem("fspp-metrics-cache", JSON.stringify(metricsCache)); } catch { /* storage unavailable */ }
            }
            anySuccess = true;
          } else {
            dbFieldIds.forEach(function (id) { markStale(id, missingReason || "the dashboard couldn't be read"); });
          }
        } catch (err) {
          const reason = err && /timeout/.test(err.message) ? "the dashboard took too long to load" : "the dashboard didn't load";
          dbFieldIds.forEach(function (id) { markStale(id, reason); });
        }
      }

      const now = new Date();
      const shown = dashboards.reduce(function (all, db) { return all.concat(db.fields || []); }, [])
        .concat(apiConnections(appSettings, wanted).reduce(function (all, c) { return all.concat(c.metrics); }, []));
      const staleCount = shown.filter(function (f) { return metricsStale.has(f.id); }).length;
      setStatus(anySuccess
        ? "Updated " + now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
          (staleCount ? " (" + staleCount + " not refreshed)" : "")
        : "Refresh failed");
      renderMetrics();
    } finally {
      metricsScraperBusy = false;
    }
    // Refresh was clicked while this pass was running: run once more so the
    // click isn't silently dropped.
    if (metricsRefreshQueued) {
      const queuedManual = metricsRefreshQueuedManual;
      metricsRefreshQueued = false;
      metricsRefreshQueuedManual = false;
      await scrapeMetrics(queuedManual);
    }
  }

  // When a dashboard read comes back empty, says why if the scraper ended up on
  // a sign-in page or another site instead of the dashboard.
  function describeMissingPage(webview, dashboardUrl) {
    let current;
    let expected;
    try {
      current = new URL(webview.getURL());
      expected = new URL(dashboardUrl);
    } catch {
      return null;
    }
    // A dashboard address on the Freshservice alias host (Settings → Freshservice →
    // Alias Host) is redirected to the Freshservice host, which is still the dashboard.
    const alias = String(appSettings.fsAliasHost || "").toLowerCase();
    const aliasTarget = String(appSettings.fsAliasTarget || "").toLowerCase();
    const expectedHost = alias && aliasTarget && expected.hostname.toLowerCase() === alias
      ? aliasTarget : expected.hostname.toLowerCase();
    if (/(^|\/)(login|signin|sign_in|sso)(\/|$)/i.test(current.pathname) || current.hostname.toLowerCase() !== expectedHost) {
      return "signed out of " + expectedHost + "? Open the dashboard in a tab and sign in";
    }
    return null;
  }

  // ===================== Locked screen and sleep =====================
  // App 0.8.20 and later tell plugins when the screen is locked or the computer
  // sleeps. Nobody is looking then, so the timed reads wait; the first read
  // after unlocking or waking catches up. (Focusing the window clears the wait,
  // in case an unlock or wake event was missed.)
  function createAwayGate(api, onBack) {
    const gate = { away: false };
    if (!api || !api.power || !api.power.supported || !api.events || typeof api.events.on !== "function") return gate;
    let locked = false;
    let asleep = false;
    function update() {
      const was = gate.away;
      gate.away = locked || asleep;
      if (was && !gate.away && onBack) onBack();
    }
    api.events.on("power:lock", function () { locked = true; update(); });
    api.events.on("power:unlock", function () { locked = false; update(); });
    api.events.on("power:suspend", function () { asleep = true; update(); });
    api.events.on("power:resume", function () { asleep = false; update(); });
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", function () { locked = false; asleep = false; update(); });
    }
    return gate;
  }

  let metricsReadMissed = false;
  const metricsAway = createAwayGate(window.pluginAPI, function () {
    if (metricsReadMissed) {
      metricsReadMissed = false;
      startMetricsPoll();
    }
  });

  function scheduleNextMetricsPoll() {
    clearTimeout(metricsPollTimer);
    const intervalMs = (appSettings.metricsBarInterval || 15) * 60 * 1000;
    metricsPollTimer = setTimeout(function () {
      if (hasSources(appSettings, wantedIds(appSettings))) {
        if (metricsAway.away) {
          // Locked or asleep: skip this read, keep the timer going, read once on return.
          metricsReadMissed = true;
          scheduleNextMetricsPoll();
          return;
        }
        scrapeMetrics().finally(afterPass);
      }
    }, intervalMs);
  }

  function startMetricsPoll() {
    stopMetricsPoll();
    if (metricsScraperBusy) {
      metricsRescheduleNeeded = true;
      return;
    }
    metricsRescheduleNeeded = false;
    scrapeMetrics().finally(afterPass);
  }

  // Every pass ends here: read again if something came on show while it ran,
  // otherwise wait for the next one.
  function afterPass() {
    if (metricsScraperBusy) return;
    if (metricsRescheduleNeeded) startMetricsPoll();
    else {
      stopMetricsPoll();
      if (hasSources(appSettings, wantedIds(appSettings))) scheduleNextMetricsPoll();
    }
  }

  function stopMetricsPoll() {
    clearTimeout(metricsPollTimer);
    metricsPollTimer = null;
  }

  function applyInitialValues(settings) {
    const now = Date.now();
    let changed = false;
    (settings.metricsBarDashboards || []).forEach(function (db) {
      (db.fields || []).forEach(function (f) {
        if (f.initialValue != null && metricsValues[f.id] == null) {
          metricsValues[f.id] = f.initialValue;
          metricsCache[f.id] = { value: f.initialValue, ts: now };
          changed = true;
        }
      });
    });
    if (changed) {
      try { localStorage.setItem("fspp-metrics-cache", JSON.stringify(metricsCache)); } catch { /* storage unavailable */ }
    }
  }

  function applyMetrics(settings) {
    applyInitialValues(settings);
    renderMetrics();
    if (hasSources(settings, wantedIds(settings))) startMetricsPoll();
    else stopMetricsPoll();
  }

  // The settings that decide how the numbers are read: the plugin's own (they
  // all start with "metrics") and the Freshservice API connection used for
  // counts. Where the cards go is not one of them.
  function metricsSettingsSignature(settings) {
    const relevant = {};
    Object.keys(settings || {}).sort().forEach(function (key) {
      if (key === "metricsLayout" || key === "metricsBarEnabled") return;
      if (key.indexOf("metrics") === 0 || key.indexOf("fsApi") === 0) relevant[key] = settings[key];
    });
    return JSON.stringify(relevant);
  }

  // Where the cards go and which places are on.
  function placesSignature(settings) {
    return JSON.stringify([settings.metricsLayout, settings.metricsBarEnabled, settings.sidePanelEnabled]);
  }

  // Takes new settings. Reads again only when what is read changed or a metric
  // came on show; a reorder or a hidden bar just redraws.
  function applySettings(settings) {
    const before = appSettings;
    appSettings = settings;
    const had = wantedIds(before);
    const wanted = wantedIds(settings);
    const gained = Array.from(wanted).some(function (id) { return !had.has(id); });
    if (gained || metricsSettingsSignature(settings) !== metricsSettingsSignature(before)) {
      applyMetrics(settings);
    } else if (placesSignature(settings) !== placesSignature(before)) {
      renderMetrics();
      if (!hasSources(settings, wanted)) stopMetricsPoll();
    }
  }

  window.pluginAPI.events.on("settings:changed", function (settings) {
    // Every settings save arrives here (theme, side panel, another plugin).
    // What a failed save goes back to: the layout the app has now.
    if (pendingLayout && settings.metricsLayout) savedLayout = settings.metricsLayout;
    applySettings(pendingLayout ? Object.assign({}, settings, { metricsLayout: pendingLayout }) : settings);
  });

  function refreshNow() {
    if (metricsScraperBusy) {
      metricsRefreshQueued = true;
      metricsRefreshQueuedManual = true;
      setStatus("Refreshing… (again after this pass)");
      return;
    }
    stopMetricsPoll();
    scrapeMetrics(true).finally(afterPass);
  }
  btnMetricsRefresh.addEventListener("click", refreshNow);

  btnMetricsHide.addEventListener("click", function () {
    // Send only the changed key: this copy of the settings can be out of date.
    window.backupAPI.saveSettings({ metricsBarEnabled: false });
    applySettings(Object.assign({}, appSettings, { metricsBarEnabled: false }));
  });

  wireCards(metricsBarItems, "bar");
  applyMetrics(appSettings);
})();
