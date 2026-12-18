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
  let appSettings = window.pluginAPI.getSettings();
  let metricsPollTimer = null;
  let metricsScraperBusy = false;
  let metricsRescheduleNeeded = false;
  let metricsRefreshQueued = false;
  const metricsStaleReason = {};
  // "api" or "dashboard": where each field's current value came from.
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
    return true;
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

  function renderMetricsBar() {
    metricsBarItems.innerHTML = "";
    const dashboards = appSettings.metricsBarDashboards || [];
    dashboards.forEach(function (db) {
      (db.fields || []).forEach(function (f) {
        const card = document.createElement("div");
        card.className = "metrics-card";
        const valEl = document.createElement("span");
        valEl.className = "metrics-card-value";
        const val = metricsValues[f.id];
        valEl.textContent = (val !== null && val !== undefined) ? String(val) : "—";
        const lblEl = document.createElement("span");
        lblEl.className = "metrics-card-label";
        lblEl.textContent = f.label;
        card.appendChild(valEl);
        card.appendChild(lblEl);
        if (metricsStale.has(f.id) && metricsCache[f.id]) {
          const staleEl = document.createElement("span");
          staleEl.className = "metrics-card-stale";
          const ts = new Date(metricsCache[f.id].ts);
          staleEl.title = "Could not refresh" +
            (metricsStaleReason[f.id] ? " (" + metricsStaleReason[f.id] + ")" : "") +
            " — last updated " + ts.toLocaleString();
          card.appendChild(staleEl);
        }
        const tooltipLines = [];

        // A weekly target only means something for a value that counts up from 0
        // each week, so fields with "Resets every week" unticked skip it.
        if (appSettings.metricsProgressEnabled && f.weeklyTarget && f.resetsWeekly !== false) {
          const target = parseFloat(String(f.weeklyTarget).replace(/[^0-9.]/g, ""));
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

        if (metricsSource[f.id] === "api") tooltipLines.push("From the Freshservice API");
        else if (metricsSource[f.id] === "dashboard") tooltipLines.push("From the dashboard");

        if (db.url) {
          card.style.cursor = "pointer";
          tooltipLines.push("Click to open dashboard");
          card.addEventListener("click", function () {
            window.pluginAPI.browser.newTab(db.url);
          });
        }

        if (tooltipLines.length) card.title = tooltipLines.join("\n");
        metricsBarItems.appendChild(card);
      });
    });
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

  async function scrapeMetrics() {
    if (metricsScraperBusy) return;
    const dashboards = (appSettings.metricsBarDashboards || []).filter(function (db) {
      return db.url && (db.fields || []).length > 0;
    });
    if (!dashboards.length) return;

    metricsScraperBusy = true;
    if (resetForNewWeek()) renderMetricsBar();
    metricsBarStatus.textContent = "Refreshing…";
    let anySuccess = false;

    try {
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
            return (live ? (live.fields || []) : db.fields).filter(function (f) { return !api.done.has(f.id); });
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
      const staleCount = dashboards.reduce(function (n, db) {
        return n + (db.fields || []).filter(function (f) { return metricsStale.has(f.id); }).length;
      }, 0);
      metricsBarStatus.textContent = anySuccess
        ? "Updated " + now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
          (staleCount ? " (" + staleCount + " not refreshed)" : "")
        : "Refresh failed";
      renderMetricsBar();
    } finally {
      metricsScraperBusy = false;
    }
    // Refresh was clicked while this pass was running: run once more so the
    // click isn't silently dropped.
    if (metricsRefreshQueued) {
      metricsRefreshQueued = false;
      await scrapeMetrics();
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
      if (appSettings.metricsBarEnabled &&
          (appSettings.metricsBarDashboards || []).some(function (db) { return db.url && (db.fields || []).length > 0; })) {
        if (metricsAway.away) {
          // Locked or asleep: skip this read, keep the timer going, read once on return.
          metricsReadMissed = true;
          scheduleNextMetricsPoll();
          return;
        }
        scrapeMetrics().finally(scheduleNextMetricsPoll);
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
    scrapeMetrics().finally(function () {
      if (metricsRescheduleNeeded) {
        metricsRescheduleNeeded = false;
        startMetricsPoll();
      } else {
        scheduleNextMetricsPoll();
      }
    });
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
    const metricsActive = settings.metricsBarEnabled &&
      (settings.metricsBarDashboards || []).some(function (db) { return db.url && (db.fields || []).length > 0; });
    if (metricsActive) {
      metricsBar.classList.add("visible");
      if (stripSlot) stripSlot.setVisible(true);
      applyInitialValues(settings);
      renderMetricsBar();
      startMetricsPoll();
    } else {
      metricsBar.classList.remove("visible");
      if (stripSlot) stripSlot.setVisible(false);
      stopMetricsPoll();
    }
  }

  // The settings that decide what the bar shows and how it reads its numbers:
  // the plugin's own (they all start with "metrics") and the Freshservice API
  // connection used for counts.
  function metricsSettingsSignature(settings) {
    const relevant = {};
    Object.keys(settings || {}).sort().forEach(function (key) {
      if (key.indexOf("metrics") === 0 || key.indexOf("fsApi") === 0) relevant[key] = settings[key];
    });
    return JSON.stringify(relevant);
  }

  window.pluginAPI.events.on("settings:changed", function (settings) {
    const changed = metricsSettingsSignature(settings) !== metricsSettingsSignature(appSettings);
    appSettings = settings;
    // Every settings save arrives here (theme, side panel, another plugin). Only
    // reload the dashboards when something the bar uses actually changed.
    if (changed) applyMetrics(settings);
  });

  btnMetricsRefresh.addEventListener("click", function () {
    if (metricsScraperBusy) {
      metricsRefreshQueued = true;
      metricsBarStatus.textContent = "Refreshing… (again after this pass)";
      return;
    }
    stopMetricsPoll();
    scrapeMetrics().finally(function () {
      if (appSettings.metricsBarEnabled &&
          (appSettings.metricsBarDashboards || []).some(function (db) { return db.url && (db.fields || []).length > 0; })) {
        scheduleNextMetricsPoll();
      }
    });
  });

  btnMetricsHide.addEventListener("click", function () {
    const updated = Object.assign({}, appSettings, { metricsBarEnabled: false });
    // Send only the changed key: this copy of the settings can be out of date.
    window.backupAPI.saveSettings({ metricsBarEnabled: false });
    appSettings = updated;
    applyMetrics(updated);
  });

  applyMetrics(appSettings);
})();
