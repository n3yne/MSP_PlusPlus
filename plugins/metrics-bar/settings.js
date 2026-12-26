// Metrics Bar plugin — settings window
// Adds the Metrics Bar configuration panel to the settings window.
(function () {
  if (!window.pluginSettingsAPI) return;

  // ==================== Picker overlay (full-screen, outside .settings-content) ====================

  const metricsPickerOverlay = document.createElement("div");
  metricsPickerOverlay.id = "metrics-picker-overlay";
  metricsPickerOverlay.className = "metrics-picker-overlay";
  metricsPickerOverlay.innerHTML =
    '<div class="metrics-picker-header">' +
    '<span class="metrics-picker-instruction">Hover and click any value on the dashboard to track it</span>' +
    '<button type="button" id="btn-metrics-picker-cancel" class="btn btn-secondary">Cancel</button>' +
    '</div>' +
    '<webview id="metrics-picker-webview" class="metrics-picker-webview" src="about:blank"></webview>' +
    '<div id="metrics-picker-capture-bar" class="metrics-picker-capture-bar">' +
    '<div class="metrics-picker-capture-row">' +
    '<span class="metrics-picker-capture-label">Value:</span>' +
    '<code id="metrics-picker-value-preview" class="metrics-picker-value-preview"></code>' +
    '<input type="text" id="metrics-picker-label-input" class="settings-text-input metrics-picker-label-input" placeholder="Label (e.g. Closed Tickets)" maxlength="50" />' +
    '<button type="button" id="btn-metrics-picker-save" class="btn btn-primary">Add Metric</button>' +
    '<button type="button" id="btn-metrics-picker-reselect" class="btn btn-secondary">Re-select</button>' +
    '</div>' +
    '<div class="metrics-picker-selector-row">' +
    '<span class="metrics-picker-capture-label">CSS selector:</span>' +
    '<input type="text" id="metrics-picker-selector-input" class="settings-text-input metrics-picker-selector-input" spellcheck="false" placeholder="auto-generated — edit if needed" />' +
    '</div>' +
    '</div>';
  document.body.appendChild(metricsPickerOverlay);

  // Off-screen scraper webview used by "Test selectors"
  // Both it and the picker read the dashboard in the sign-in profile chosen for
  // it (app 0.8.13+), so they're made again when the partition differs.
  function dashboardPartition(db) {
    const id = db && db.profile;
    const P = window.Profiles;
    if (!id || id === "temp" || !P || typeof P.partitionFor !== "function" || typeof P.exists !== "function") return "";
    return P.exists(window.pluginSettingsAPI.getSettings(), id) ? P.partitionFor(id) : "";
  }
  function makeWebview(oldView, partition, id, className) {
    if (oldView) oldView.remove();
    const view = document.createElement("webview");
    view.id = id;
    view.className = className;
    if (partition) view.setAttribute("partition", partition);
    view.src = "about:blank";
    return view;
  }
  let metricsScraperWebview = makeWebview(null, "", "metrics-scraper-webview", "metrics-scraper-webview");
  let metricsScraperPartition = "";
  document.body.appendChild(metricsScraperWebview);

  // ==================== Picker element refs ====================

  let metricsPickerWebview = document.getElementById("metrics-picker-webview");
  let metricsPickerPartition = "";
  const metricsPickerCaptureBar = document.getElementById("metrics-picker-capture-bar");
  const metricsPickerValuePreview = document.getElementById("metrics-picker-value-preview");
  const metricsPickerSelectorInput = document.getElementById("metrics-picker-selector-input");
  const metricsPickerLabelInput = document.getElementById("metrics-picker-label-input");
  const btnMetricsPickerSave = document.getElementById("btn-metrics-picker-save");
  const btnMetricsPickerReselect = document.getElementById("btn-metrics-picker-reselect");
  const btnMetricsPickerCancel = document.getElementById("btn-metrics-picker-cancel");

  // ==================== State ====================

  let appSettings = window.pluginSettingsAPI.getSettings();
  let metricsScraperBusy = false;
  let metricsPickerViewOnly = false;
  const metricsValues = {};
  const metricsTestStatuses = {};
  let metricsPickerPendingSelector = null;
  let metricsPickerDashboardId = null;
  let metricsPickerTargetFieldId = null;
  // The status part of the API query hint: the account's statuses once the
  // Freshservice plugin has listed them (custom ones included).
  let apiStatusHint = "2 Open, 3 Pending, 4 Resolved, 5 Closed; custom statuses have higher numbers";
  let apiStatusHintAsked = false;

  // Panel element refs — set after addPanel() creates the DOM
  let metricsDashboardsList = null;
  let metricsApiList = null;
  let metricsPlacesList = null;
  let settingMetricsEnabled = null;
  let settingMetricsInterval = null;
  let settingMetricsProgressEnabled = null;
  let metricsProgressConfig = null;
  let metricsWorkDayCheckboxes = null;
  let settingMetricsWeekEndDay = null;
  let settingMetricsWorkStart = null;
  let settingMetricsWorkEnd = null;
  let settingMetricsLunchMinutes = null;
  let settingMetricsTargetRounding = null;
  let metricsPtoDateInput = null;
  let metricsPtoHoursInput = null;
  let btnMetricsAddPto = null;
  let metricsPtoList = null;
  let metricsBlockDayInput = null;
  let metricsBlockHoursInput = null;
  let metricsBlockLabelInput = null;
  let btnMetricsAddBlock = null;
  let metricsBlockList = null;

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

  // ==================== Utilities ====================

  function debounce(fn, ms) {
    let t = null;
    return function () {
      const args = arguments;
      const ctx = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, ms);
    };
  }

  // Saves this plugin's own settings only (they all start with "metrics"). The
  // rest of this copy can be out of date and must not overwrite newer values.
  function saveSettings() {
    const patch = {};
    Object.keys(appSettings).forEach(function (key) {
      // API keys are saved on their own (saveApiKeys), so a stale copy of
      // anything about them is never sent back.
      // The API connections have their own save path too (commitConnections).
      // So does the layout (saveLayout), which the main window also changes.
      if (key.indexOf("metrics") === 0 && key.indexOf("metricsApiKey") !== 0 && key !== "metricsApiConnections" &&
          key !== "metricsLayout") {
        patch[key] = appSettings[key];
      }
    });
    window.pluginSettingsAPI.saveSettings(patch);
  }

  // Dashboards are web pages. Anything else (a file on this PC, a script) is never loaded.
  function isWebAddress(url) {
    try {
      const protocol = new URL(String(url)).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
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

  // ==================== Picker inject script ====================

  const METRICS_PICKER_INJECT_SCRIPT = `(function() {
    if (window.__mpInject) return;
    window.__mpInject = true;
    var hi = document.createElement('div');
    hi.style.cssText = 'position:fixed;outline:3px solid #e67e22;background:rgba(230,126,34,0.12);pointer-events:none;border-radius:2px;z-index:999999;display:none;box-sizing:border-box;';
    document.body.appendChild(hi);

    function getTableCellExpr(cellEl) {
      var tr = cellEl.parentElement;
      while (tr && tr.tagName !== 'TR') tr = tr.parentElement;
      if (!tr || !tr.cells) return null;
      var colIdx = Array.from(tr.cells).indexOf(cellEl);
      if (colIdx < 0) return null;
      var anchorIdx = -1;
      var anchorText = '';
      for (var k = 0; k < tr.cells.length; k++) {
        if (k === colIdx) continue;
        var ct = tr.cells[k] ? tr.cells[k].textContent.trim() : '';
        if (ct && isNaN(parseFloat(ct))) { anchorIdx = k; anchorText = ct; break; }
      }
      if (anchorIdx < 0) return null;
      var tbl = tr.closest ? tr.closest('table') : null;
      if (!tbl) return null;
      var tblClasses = tbl.classList ? Array.from(tbl.classList).slice(0, 2) : [];
      var tblSel = tblClasses.length > 0 ? ('table.' + tblClasses.join('.')) : 'table';
      var tblIdx = Array.from(document.querySelectorAll(tblSel)).indexOf(tbl);
      if (tblIdx < 0) tblIdx = 0;
      return '(function(){' +
        'var tbls=Array.from(document.querySelectorAll(' + JSON.stringify(tblSel) + '));' +
        'var tbl=tbls[' + tblIdx + ']||null;' +
        'if(!tbl)return null;' +
        'var rows=Array.from(tbl.querySelectorAll("tbody tr"));' +
        'var row=rows.find(function(r){return r.cells&&r.cells[' + anchorIdx + ']&&r.cells[' + anchorIdx + '].textContent.trim()===' + JSON.stringify(anchorText) + ';});' +
        'return row&&row.cells[' + colIdx + ']?row.cells[' + colIdx + '].textContent.trim():null;' +
        '})()';
    }

    function getPath(el) {
      function qsaLen(sel) {
        try { return document.querySelectorAll(sel).length; } catch(err) { return -1; }
      }
      function buildPart(node) {
        var elId = node.getAttribute('id');
        if (elId) return '#' + elId;
        var tag = node.tagName.toLowerCase();
        var classes = Array.from(node.classList || []);
        if (classes.length > 0) {
          var cls = '.' + classes.slice(0, 2).join('.');
          var sameCls = Array.from(node.parentNode ? node.parentNode.children : []).filter(function(s) {
            return s.tagName === node.tagName && s.className === node.className;
          });
          if (sameCls.length > 1) {
            var idx = Array.from(node.parentNode.children).indexOf(node) + 1;
            return tag + cls + ':nth-child(' + idx + ')';
          }
          return tag + cls;
        }
        var tagSiblings = Array.from(node.parentNode ? node.parentNode.children : []).filter(function(s) {
          return s.tagName === node.tagName;
        });
        if (tagSiblings.length > 1) {
          var idx = Array.from(node.parentNode.children).indexOf(node) + 1;
          return tag + ':nth-child(' + idx + ')';
        }
        return tag;
      }
      if (el.id) return '#' + el.id;
      var parts = [];
      var cur = el;
      while (cur && cur !== document.body) {
        var part = buildPart(cur);
        if (part.startsWith('#')) { parts.unshift(part); break; }
        parts.unshift(part);
        cur = cur.parentElement;
        if (parts.length >= 2 && qsaLen(parts.join(' > ')) === 1) break;
      }
      return parts.join(' > ');
    }

    document.addEventListener('mouseover', function(e) {
      var r = e.target.getBoundingClientRect();
      hi.style.display = 'block';
      hi.style.top = r.top + 'px';
      hi.style.left = r.left + 'px';
      hi.style.width = r.width + 'px';
      hi.style.height = r.height + 'px';
    }, true);
    document.addEventListener('mouseout', function() { hi.style.display = 'none'; }, true);
    document.addEventListener('click', function(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      var target = e.target;
      var cellEl = target;
      while (cellEl && cellEl !== document.body && cellEl.tagName !== 'TD' && cellEl.tagName !== 'TH') {
        cellEl = cellEl.parentElement;
      }
      if (cellEl && (cellEl.tagName === 'TD' || cellEl.tagName === 'TH')) {
        var expr = getTableCellExpr(cellEl);
        if (expr) {
          var cellText = (cellEl.innerText || cellEl.textContent || '').trim().replace(/\\s+/g, ' ').substring(0, 100);
          console.log('[METRICS-PICK] ' + JSON.stringify({selector: expr, text: cellText}));
          return;
        }
      }
      var sel = getPath(target);
      var text = (target.innerText || target.textContent || '').trim().replace(/\\s+/g, ' ').substring(0, 100);
      console.log('[METRICS-PICK] ' + JSON.stringify({selector: sel, text: text}));
    }, true);
  })()`;

  // ==================== Render helpers ====================

  function renderMetricsFieldsConfig(dbId, containerEl) {
    containerEl.innerHTML = "";
    const db = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
    const fields = db ? (db.fields || []) : [];
    if (fields.length === 0) {
      const p = document.createElement("p");
      p.className = "metrics-fields-empty";
      p.textContent = "No fields configured. Click \"+ Add Field\" to pick values from the dashboard.";
      containerEl.appendChild(p);
      return;
    }
    fields.forEach(function (f) {
      const wrap = document.createElement("div");
      wrap.className = "metrics-field-config-wrap";

      const row = document.createElement("div");
      row.className = "metrics-field-config-row";

      const info = document.createElement("div");
      info.className = "metrics-field-config-info";
      const lbl = document.createElement("span");
      lbl.className = "metrics-field-config-label";
      lbl.textContent = f.label;
      const found = metricsValues[f.id];
      const badge = document.createElement("span");
      badge.className = "metrics-field-config-found";
      badge.textContent = found !== undefined
        ? (found !== null ? "→ " + found : "(not found — check selector)")
        : "(not yet scraped)";
      info.appendChild(lbl);
      info.appendChild(badge);

      const btns = document.createElement("div");
      btns.className = "metrics-field-config-btns";

      const repick = document.createElement("button");
      repick.type = "button";
      repick.className = "btn btn-small btn-secondary";
      repick.textContent = "Re-pick";
      repick.title = "Re-open dashboard and click a new element for this field";
      repick.addEventListener("click", function () {
        const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
        if (!db_ || !db_.url) return;
        openMetricsPicker(dbId, f.id);
      });

      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-small";
      del.style.color = "var(--warning, #e74c3c)";
      del.textContent = "Remove";
      del.addEventListener("click", function () {
        const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
        if (db_) db_.fields = (db_.fields || []).filter(function (x) { return x.id !== f.id; });
        saveSettings();
        renderDashboardList();
      });

      btns.appendChild(repick);
      btns.appendChild(del);
      row.appendChild(info);
      row.appendChild(btns);

      const selRow = document.createElement("div");
      selRow.className = "metrics-field-selector-row";
      const selLabel = document.createElement("span");
      selLabel.className = "metrics-field-selector-label";
      selLabel.textContent = "Selector:";
      const selInput = document.createElement("input");
      selInput.type = "text";
      selInput.className = "settings-text-input metrics-field-selector-input";
      selInput.value = f.selector;
      selInput.spellcheck = false;
      selInput.title = "CSS selector used to find this value. Edit manually if needed.";
      selInput.addEventListener("change", function () {
        const updated = selInput.value.trim();
        if (!updated) return;
        const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
        if (db_) db_.fields = (db_.fields || []).map(function (x) {
          return x.id === f.id ? Object.assign({}, x, { selector: updated }) : x;
        });
        saveSettings();
      });
      selRow.appendChild(selLabel);
      selRow.appendChild(selInput);

      wrap.appendChild(row);
      wrap.appendChild(selRow);
      wrap.appendChild(buildApiQueryRow(dbId, f));
      // The weekly target row (below) is hidden while "Resets every week" is
      // unticked: pace against a weekly target means nothing for such a value.
      let targetRowEl = null;
      wrap.appendChild(buildResetsWeeklyRow(dbId, f, function (resets) {
        if (targetRowEl) targetRowEl.style.display = resets ? "" : "none";
      }));

      if (appSettings.metricsProgressEnabled) {
        const targetRow = document.createElement("div");
        targetRow.className = "metrics-field-target-row";
        const targetLabel = document.createElement("span");
        targetLabel.className = "metrics-field-target-label";
        targetLabel.textContent = "Weekly target:";
        const targetInput = document.createElement("input");
        targetInput.type = "text";
        targetInput.className = "settings-text-input metrics-field-target-input";
        targetInput.value = f.weeklyTarget !== undefined ? String(f.weeklyTarget) : "";
        targetInput.placeholder = "e.g. 40";
        targetInput.title = "Minimum value to reach by end of work week";
        targetInput.addEventListener("change", function () {
          const updated = targetInput.value.trim();
          const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
          if (db_) db_.fields = (db_.fields || []).map(function (x) {
            return x.id === f.id ? Object.assign({}, x, { weeklyTarget: updated }) : x;
          });
          saveSettings();
        });
        targetRow.appendChild(targetLabel);
        targetRow.appendChild(targetInput);
        wrap.appendChild(targetRow);
        targetRowEl = targetRow;
        if (f.resetsWeekly === false) targetRow.style.display = "none";
      }

      containerEl.appendChild(wrap);
    });
  }

  function localDateString(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // Same dates the metrics bar passes for {today}, {weekStart} and {monthStart}.
  function metricsDateVars(settings) {
    const now = new Date();
    const workDays = settings.metricsWorkDays || [1, 2, 3, 4, 5];
    const weekEndDay = typeof settings.metricsWorkWeekEndDay === "number" ? settings.metricsWorkWeekEndDay : 5;
    let weekStartDay = 1;
    for (let i = 1; i <= 7; i++) {
      const c = (weekEndDay + i) % 7;
      if (workDays.includes(c)) { weekStartDay = c; break; }
    }
    const weekStart = new Date(now);
    weekStart.setDate(weekStart.getDate() - (now.getDay() - weekStartDay + 7) % 7);
    return {
      today: localDateString(now),
      weekStart: localDateString(weekStart),
      monthStart: localDateString(new Date(now.getFullYear(), now.getMonth(), 1)),
    };
  }

  // "Resets every week" (default on). Untick it for values that keep counting
  // across weeks, so the bar doesn't show 0 or hold back the value at week start.
  function buildResetsWeeklyRow(dbId, f, onChange) {
    const row = document.createElement("div");
    row.className = "metrics-field-selector-row";
    const label = document.createElement("label");
    label.className = "metrics-field-selector-label metrics-field-resets-label";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = f.resetsWeekly !== false;
    label.title =
      "Ticked: this value counts from the start of the work week, so it shows 0 until the " +
      "first refresh of the new week, and last week's number is held back for an hour.\n" +
      "Unticked: the value doesn't reset (for example open tickets or a running total), " +
      "so the bar keeps showing it at the start of the week, and its weekly target is not used.";
    box.addEventListener("change", function () {
      const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
      if (db_) db_.fields = (db_.fields || []).map(function (x) {
        if (x.id !== f.id) return x;
        const next = Object.assign({}, x);
        if (box.checked) delete next.resetsWeekly; else next.resetsWeekly = false;
        return next;
      });
      saveSettings();
      if (typeof onChange === "function") onChange(box.checked);
    });
    label.appendChild(box);
    label.appendChild(document.createTextNode(" Resets every week"));
    row.appendChild(label);
    return row;
  }

  // Optional Freshservice ticket filter query for a field. When set, the
  // metrics bar shows the query's ticket count and only scrapes the dashboard
  // for this field if the API call fails.
  function apiQueryTitle() {
    return "Freshservice ticket filter query. When set, the bar shows how many tickets match it, " +
      "and reads the dashboard only if the API call fails.\n" +
      "Fields: agent_id, group_id, status (" + apiStatusHint + "), priority, " +
      "tag, created_at, updated_at, due_by and custom fields. Use single quotes for text and dates.\n" +
      "Placeholders: {today}, {weekStart}, {monthStart}, e.g. updated_at:>'{weekStart}'. They are your local dates, " +
      "but Freshservice reads a date as a whole day in UTC, so tickets from the first or last few hours of a day " +
      "can count on the neighbouring day.\n" +
      "Needs the API key in Settings → Freshservice.";
  }

  // Asks the Freshservice plugin (0.8.8.7+) for the account's statuses once,
  // then updates every API query box's hint. Older plugins keep the standard hint.
  async function loadApiStatusHint() {
    if (apiStatusHintAsked) return;
    apiStatusHintAsked = true;
    let res;
    try { res = await window.backupAPI.pluginInvoke("plugin:freshservice:ticket-statuses", {}); } catch { return; }
    const list = res && Array.isArray(res.statuses) ? res.statuses : [];
    if (!list.length || !res.fromAccount && !list.some(function (st) { return st.value > 5; })) return;
    apiStatusHint = list.slice(0, 40).map(function (st) { return st.value + " " + st.label; }).join(", ");
    document.querySelectorAll(".metrics-api-query-input").forEach(function (el) { el.title = apiQueryTitle(); });
  }

  function buildApiQueryRow(dbId, f) {
    const apiRow = document.createElement("div");
    apiRow.className = "metrics-field-selector-row";
    const apiLabel = document.createElement("span");
    apiLabel.className = "metrics-field-selector-label";
    apiLabel.textContent = "API query:";
    const apiInput = document.createElement("input");
    apiInput.type = "text";
    apiInput.className = "settings-text-input metrics-field-selector-input";
    apiInput.value = f.apiQuery || "";
    apiInput.maxLength = 500;
    apiInput.spellcheck = false;
    apiInput.placeholder = "optional, e.g. agent_id:123 AND status:2";
    apiInput.classList.add("metrics-api-query-input");
    apiInput.title = apiQueryTitle();
    loadApiStatusHint();
    const apiTest = document.createElement("button");
    apiTest.type = "button";
    apiTest.className = "btn btn-small btn-secondary";
    apiTest.textContent = "Test";
    const apiResult = document.createElement("span");
    apiResult.className = "metrics-field-selector-label";

    apiInput.addEventListener("change", function () {
      const updated = apiInput.value.replace(/\s+/g, " ").trim();
      const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
      if (db_) db_.fields = (db_.fields || []).map(function (x) {
        if (x.id !== f.id) return x;
        const next = Object.assign({}, x);
        if (updated) next.apiQuery = updated; else delete next.apiQuery;
        return next;
      });
      apiResult.textContent = "";
      saveSettings();
    });

    apiTest.addEventListener("click", async function () {
      const query = apiInput.value.trim();
      if (!query) { apiInput.focus(); return; }
      apiTest.disabled = true;
      apiResult.textContent = "Testing…";
      try {
        const res = await window.backupAPI.pluginInvoke("plugin:freshservice:count-tickets", {
          query: query,
          vars: metricsDateVars(appSettings),
        });
        apiResult.textContent = res && typeof res.count === "number"
          ? "→ " + res.count + " tickets"
          : "✗ " + ((res && res.error) || "No count returned");
        apiResult.title = res && res.query ? "Sent: " + res.query : "";
      } catch {
        apiResult.textContent = "✗ The Freshservice plugin isn't available";
      } finally {
        apiTest.disabled = false;
      }
    });

    apiRow.appendChild(apiLabel);
    apiRow.appendChild(apiInput);
    apiRow.appendChild(apiTest);
    apiRow.appendChild(apiResult);
    return apiRow;
  }

  function renderDashboardList() {
    if (!metricsDashboardsList) return;
    metricsDashboardsList.innerHTML = "";
    const dashboards = appSettings.metricsBarDashboards || [];
    dashboards.forEach(function (db, dbIdx) {
      const section = document.createElement("div");
      section.className = "metrics-dashboard-section";

      const header = document.createElement("div");
      header.className = "metrics-dashboard-header";
      const title = document.createElement("span");
      title.className = "metrics-dashboard-title";
      title.textContent = "Dashboard " + (dbIdx + 1);
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-small";
      removeBtn.style.color = "var(--warning, #e74c3c)";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", function () {
        (db.fields || []).forEach(function (f) { delete metricsValues[f.id]; });
        delete metricsTestStatuses[db.id];
        appSettings.metricsBarDashboards = (appSettings.metricsBarDashboards || []).filter(function (d) { return d.id !== db.id; });
        saveSettings();
        renderDashboardList();
      });
      header.appendChild(title);
      header.appendChild(removeBtn);

      const urlWrap = document.createElement("div");
      urlWrap.className = "settings-field settings-field-column";
      const urlLabel = document.createElement("label");
      urlLabel.className = "settings-field-label";
      urlLabel.textContent = "Dashboard URL";
      const urlInput = document.createElement("input");
      urlInput.type = "text";
      urlInput.className = "settings-text-input";
      urlInput.placeholder = "https://contoso.brightgauge.co/public/dashboards/…";
      urlInput.maxLength = 500;
      urlInput.spellcheck = false;
      urlInput.autocomplete = "off";
      urlInput.value = db.url || "";
      const urlSave = debounce(function () {
        const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === db.id; });
        if (db_) { db_.url = urlInput.value.trim(); saveSettings(); }
      }, 800);
      urlInput.addEventListener("input", urlSave);
      urlWrap.appendChild(urlLabel);
      urlWrap.appendChild(urlInput);

      // Which sign-in profile reads the dashboard (app 0.8.13+, only when profiles exist).
      const profileWrap = document.createElement("div");
      const P = window.Profiles;
      const profileList = P && typeof P.profilesOf === "function" ? P.profilesOf(appSettings) : [];
      if (profileList.length || db.profile) {
        profileWrap.className = "settings-field settings-field-column";
        const profileLabel = document.createElement("label");
        profileLabel.className = "settings-field-label";
        profileLabel.textContent = "Read the dashboard with profile";
        const profileSelect = document.createElement("select");
        profileSelect.className = "settings-select-input";
        profileSelect.title = "The sign-in profile the dashboard is opened in, here and in the background. Choose the one you signed in to the dashboard site with.";
        const known = new Set(profileList.map(function (p) { return p.id; }));
        const choices = [{ id: "", name: "Default" }].concat(profileList);
        if (db.profile && !known.has(db.profile)) choices.push({ id: db.profile, name: "(deleted profile, using Default)" });
        choices.forEach(function (c) {
          const opt = document.createElement("option");
          opt.value = c.id;
          opt.textContent = c.name;
          profileSelect.appendChild(opt);
        });
        profileSelect.value = db.profile || "";
        profileSelect.addEventListener("change", function () {
          const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === db.id; });
          if (!db_) return;
          if (profileSelect.value) db_.profile = profileSelect.value; else delete db_.profile;
          saveSettings();
        });
        profileWrap.appendChild(profileLabel);
        profileWrap.appendChild(profileSelect);
      }

      const fieldsWrap = document.createElement("div");
      fieldsWrap.className = "settings-field-column";

      const fieldsHeader = document.createElement("div");
      fieldsHeader.className = "metrics-fields-header";
      const fieldsLabel = document.createElement("span");
      fieldsLabel.className = "settings-field-label";
      fieldsLabel.textContent = "Tracked Fields";

      const headerBtns = document.createElement("div");
      headerBtns.className = "metrics-fields-header-btns";

      const testBtn = document.createElement("button");
      testBtn.type = "button";
      testBtn.className = "btn btn-small btn-secondary";
      testBtn.textContent = "Test selectors";
      testBtn.title = "Reload the dashboard and re-run selectors to verify they find the right values";
      testBtn.addEventListener("click", function () { scrapeMetrics(db.id); });

      const addFieldBtn = document.createElement("button");
      addFieldBtn.type = "button";
      addFieldBtn.className = "btn btn-small btn-secondary";
      addFieldBtn.textContent = "+ Add Field";
      addFieldBtn.addEventListener("click", function () {
        const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === db.id; });
        if (!db_ || !db_.url) { urlInput.focus(); return; }
        openMetricsPicker(db.id, null);
      });

      headerBtns.appendChild(testBtn);
      headerBtns.appendChild(addFieldBtn);
      fieldsHeader.appendChild(fieldsLabel);
      fieldsHeader.appendChild(headerBtns);

      const testStatus = document.createElement("span");
      testStatus.className = "metrics-test-status";
      testStatus.id = "metrics-test-status-" + db.id;
      testStatus.textContent = metricsTestStatuses[db.id] || "";

      const fieldsList = document.createElement("div");
      fieldsList.className = "metrics-fields-config-list";

      fieldsWrap.appendChild(fieldsHeader);
      fieldsWrap.appendChild(testStatus);
      fieldsWrap.appendChild(fieldsList);

      section.appendChild(header);
      section.appendChild(urlWrap);
      if (profileWrap.firstChild) section.appendChild(profileWrap);
      section.appendChild(fieldsWrap);
      metricsDashboardsList.appendChild(section);

      renderMetricsFieldsConfig(db.id, fieldsList);
    });
    renderPlaces();
  }

  // ==================== Where metrics show ====================

  function saveLayout(next) {
    appSettings.metricsLayout = next;
    window.pluginSettingsAPI.saveSettings({ metricsLayout: next });
  }

  // Every defined metric by id: its label and the dashboard or connection it is from.
  function metricNames() {
    const names = new Map();
    (appSettings.metricsBarDashboards || []).forEach(function (db, i) {
      (db.fields || []).forEach(function (f) { names.set(f.id, [f.label, "Dashboard " + (i + 1)]); });
    });
    (appSettings.metricsApiConnections || []).forEach(function (c) {
      (c.metrics || []).forEach(function (m) { names.set(m.id, [m.label, c.name || "API connection"]); });
    });
    return names;
  }

  // focusKey: the button to focus again after a move redrew the list.
  function renderPlaces(focusKey) {
    if (!metricsPlacesList) return;
    metricsPlacesList.innerHTML = "";
    const names = metricNames();
    const layout = resolveLayout(appSettings.metricsLayout, definedMetricIds(appSettings));
    let focus = null;
    if (!names.size) {
      metricsPlacesList.appendChild(el("div", "metrics-fields-empty", "No metrics yet."));
      return;
    }
    [["bar", "Metrics Bar"], ["panel", "Side panel tab"]].forEach(function (group) {
      const place = group[0];
      metricsPlacesList.appendChild(el("div", "settings-field-label metrics-places-title", group[1]));
      if (place === "panel" && layout.panel.length && appSettings.sidePanelEnabled === false) {
        metricsPlacesList.appendChild(el("p", "settings-description",
          "The tab won't show until the Side Panel setting is on."));
      }
      if (!layout[place].length) metricsPlacesList.appendChild(el("div", "metrics-fields-empty", "Nothing here."));
      layout[place].forEach(function (id, index) {
        const name = names.get(id);
        const label = name[0] || "(no label)";
        const row = el("div", "metrics-places-row");
        const info = el("div", "metrics-field-config-info");
        info.appendChild(el("span", "metrics-field-config-label", label));
        info.appendChild(el("span", "metrics-field-config-found", name[1]));
        row.appendChild(info);

        const inBar = layout.bar.includes(id);
        const inPanel = layout.panel.includes(id);
        const select = el("select", "settings-select-input settings-select-sm");
        select.setAttribute("aria-label", "Show " + label + " in");
        [["bar", "Metrics Bar"], ["panel", "Side panel tab"], ["both", "Both"]].forEach(function (choice) {
          const option = el("option", "", choice[1]);
          option.value = choice[0];
          select.appendChild(option);
        });
        select.value = inBar && inPanel ? "both" : inBar ? "bar" : "panel";
        select.addEventListener("change", function () {
          const now = resolveLayout(appSettings.metricsLayout, definedMetricIds(appSettings));
          // Add before removing, so the metric is never in neither place.
          let next = now;
          ["bar", "panel"].forEach(function (p) {
            if (select.value === p || select.value === "both") next = setPlace(next, p, id, true);
          });
          ["bar", "panel"].forEach(function (p) {
            if (select.value !== p && select.value !== "both") next = setPlace(next, p, id, false);
          });
          saveLayout(next);
          renderPlaces();
        });
        row.appendChild(select);

        [["up", "↑", "Move " + label + " up", index - 1], ["down", "↓", "Move " + label + " down", index + 1]]
          .forEach(function (move) {
            const button = el("button", "btn btn-small btn-secondary", move[1]);
            button.type = "button";
            button.setAttribute("aria-label", move[2]);
            button.disabled = move[3] < 0 || move[3] >= layout[place].length;
            const key = place + ":" + id + ":" + move[0];
            button.addEventListener("click", function () {
              const now = resolveLayout(appSettings.metricsLayout, definedMetricIds(appSettings));
              const list = now[place].slice();
              const at = list.indexOf(id);
              const to = at + (move[0] === "up" ? -1 : 1);
              if (at === -1 || to < 0 || to >= list.length) return;
              const next = { bar: now.bar, panel: now.panel };
              // Moving down is moving the next one in front of this one.
              next[place] = move[0] === "up" ? moveBefore(list, id, list[to]) : moveBefore(list, list[to], id);
              saveLayout(next);
              renderPlaces(key);
            });
            if (key === focusKey && !button.disabled) focus = button;
            // At the end of the list, focus the other arrow.
            else if (focusKey && focusKey.indexOf(place + ":" + id + ":") === 0 && !button.disabled && !focus) focus = button;
            row.appendChild(button);
          });
        metricsPlacesList.appendChild(row);
      });
    });
    if (focus && focus.focus) focus.focus();
  }

  // ==================== API connections ====================

  const API_MAX_CONNECTIONS = 5;
  const API_MAX_METRICS = 10;
  const API_AUTH_CHOICES = [
    ["none", "No sign-in"],
    ["bearer", "Bearer token"],
    ["header", "API key in a header"],
    ["basic", "User name and password"],
    ["query", "Key in the address"],
    ["oauth", "OAuth client ID and secret"],
  ];
  // Matches NINJAONE_REGIONS and ninjaOne() in rest.js (this page can't require it).
  const API_NINJAONE_REGIONS = [
    ["app", "app.ninjarmm.com"],
    ["us2", "us2.ninjarmm.com"],
    ["eu", "eu.ninjarmm.com"],
    ["ca", "ca.ninjarmm.com"],
    ["oc", "oc.ninjarmm.com"],
  ];

  // Choosing NinjaOne (or its region) fills in its addresses and scope.
  function useNinjaOne(connection, region) {
    const host = "https://" + region + ".ninjarmm.com";
    connection.baseUrl = host + "/v2";
    Object.assign(connection.auth, { preset: "ninjaone", region: region, tokenUrl: host + "/ws/oauth/token", scope: "monitoring" });
  }
  // Changes are saved one after another, so none overwrites the one before.
  let apiSaving = Promise.resolve();
  // The message shown under each connection, kept across redraws.
  const apiMessages = {};

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function apiInvoke(action, data) {
    return window.backupAPI.pluginInvoke("plugin:metrics-bar:" + action, data);
  }

  const RESTART_HINT = "Restart MSP++ to finish updating the Metrics Bar.";

  // change(list) edits a copy of the connections. It is saved only when the
  // result is valid; otherwise say(why) shows the reason and the page goes back
  // to what is saved. Resolves to true when saved.
  function commitConnections(change, say) {
    const refuse = function (why) {
      say(why);
      renderApiList();
      return false;
    };
    const run = apiSaving.then(async function () {
      const list = JSON.parse(JSON.stringify(appSettings.metricsApiConnections || []));
      change(list);
      let checked;
      try { checked = await apiInvoke("api-check", { connections: list }); } catch { checked = { error: RESTART_HINT }; }
      if (checked && checked.error) return refuse("✗ " + checked.error);
      const result = await window.pluginSettingsAPI.saveSettings({ metricsApiConnections: list });
      if (result && result.success === false) return refuse("✗ " + (result.error || "That change couldn't be saved."));
      appSettings.metricsApiConnections = list;
      renderPlaces();
      say("");
      return true;
    }).catch(function () {
      return refuse("✗ That change couldn't be saved.");
    });
    apiSaving = run;
    return run;
  }

  function commitConnection(id, change, say) {
    return commitConnections(function (list) {
      const found = list.find(function (c) { return c.id === id; });
      if (found) change(found);
    }, say);
  }

  function commitMetric(connectionId, metricId, change, say) {
    return commitConnection(connectionId, function (c) {
      const found = c.metrics.find(function (m) { return m.id === metricId; });
      if (found) change(found);
    }, say);
  }

  function apiField(labelText, control) {
    const row = el("div", "metrics-field-selector-row metrics-api-row");
    row.appendChild(el("span", "metrics-field-selector-label metrics-api-label", labelText));
    row.appendChild(control);
    return row;
  }

  function apiInput(value, maxLength, placeholder, onChange) {
    const input = el("input", "settings-text-input metrics-field-selector-input");
    input.type = "text";
    input.value = value || "";
    input.maxLength = maxLength;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.placeholder = placeholder || "";
    if (onChange) input.addEventListener("change", function () { onChange(input.value.trim(), input); });
    return input;
  }

  function apiSelect(choices, value, onChange) {
    const select = el("select", "settings-select-input settings-select-sm");
    choices.forEach(function (c) {
      const option = el("option", "", c[1]);
      option.value = c[0];
      select.appendChild(option);
    });
    select.value = value;
    select.addEventListener("change", function () { onChange(select.value); });
    return select;
  }

  function apiButton(text, onClick, danger) {
    const button = el("button", "btn btn-small" + (danger ? "" : " btn-secondary"), text);
    button.type = "button";
    if (danger) button.style.color = "var(--warning, #e74c3c)";
    button.addEventListener("click", onClick);
    return button;
  }

  function show(node, visible) {
    node.style.display = visible ? "" : "none";
  }

  // Saves a key (secret) or removes it (null). The key goes straight to the
  // app, on its own, and is never kept in this page's settings.
  async function saveApiKey(connectionId, secret) {
    await apiSaving;
    const hosts = Object.assign({}, appSettings.metricsApiKeyHosts);
    const patch = {};
    if (secret !== null) patch.metricsApiKey = JSON.stringify({ [connectionId]: secret });
    else if (Object.keys(hosts).some(function (id) { return id !== connectionId; })) {
      patch.metricsApiKey = JSON.stringify({ [connectionId]: null });
    } else patch.metricsApiKeyRemove = true;
    let result;
    try { result = await window.backupAPI.saveSettings(patch); } catch { result = { success: false }; }
    if (result && result.success === false) return result.error || "The key couldn't be saved.";
    if (secret === null) delete hosts[connectionId];
    else {
      const c = (appSettings.metricsApiConnections || []).find(function (x) { return x.id === connectionId; });
      hosts[connectionId] = { origin: originOf(c && c.baseUrl), savedAt: Date.now() };
      if (c && c.auth.type === "oauth") hosts[connectionId].tokenOrigin = originOf(c.auth.tokenUrl);
    }
    appSettings.metricsApiKeyHosts = hosts;
    return null;
  }

  function originOf(url) {
    try { return new URL(String(url)).origin; } catch { return ""; }
  }

  function keyStateText(connectionId) {
    const c = (appSettings.metricsApiConnections || []).find(function (x) { return x.id === connectionId; });
    const saved = (appSettings.metricsApiKeyHosts || {})[connectionId];
    const oauth = Boolean(c && c.auth.type === "oauth");
    const what = oauth ? "secret" : "key";
    if (!saved) return "No " + what + " saved.";
    if (c && saved.origin !== originOf(c.baseUrl)) {
      return "The saved " + what + " was entered for " + saved.origin + ". Enter it again.";
    }
    if (c && (saved.tokenOrigin || "") !== (oauth ? originOf(c.auth.tokenUrl) : "")) {
      return "The saved " + what + " was entered for a different sign-in. Enter it again.";
    }
    return oauth ? "Secret saved." : "Key saved.";
  }

  function buildApiConnection(c, index) {
    const section = el("div", "metrics-dashboard-section");
    const status = el("span", "metrics-test-status", apiMessages[c.id] || "");
    const say = function (text) {
      apiMessages[c.id] = text;
      status.textContent = text;
    };

    const header = el("div", "metrics-dashboard-header");
    header.appendChild(el("span", "metrics-dashboard-title", "API connection " + (index + 1)));
    header.appendChild(apiButton("Remove", async function () {
      const removed = await commitConnections(function (list) {
        list.splice(list.findIndex(function (x) { return x.id === c.id; }), 1);
      }, say);
      if (!removed) return;
      if ((appSettings.metricsApiKeyHosts || {})[c.id]) await saveApiKey(c.id, null);
      renderApiList();
    }, true));
    section.appendChild(header);

    const keyState = el("span", "metrics-field-selector-label");
    const refreshKeyState = function () { keyState.textContent = keyStateText(c.id); };

    section.appendChild(apiField("Name:", apiInput(c.name, 50, "e.g. Phone system", function (value) {
      commitConnection(c.id, function (x) { x.name = value; }, say);
    })));
    const baseInput = apiInput(c.baseUrl, 500, "https://api.example.com/v1", async function (value) {
      await commitConnection(c.id, function (x) { x.baseUrl = value; }, say);
      refreshKeyState();
    });
    section.appendChild(apiField("Base address:", baseInput));

    const known = API_AUTH_CHOICES.some(function (a) { return a[0] === c.auth.type; });
    const choices = known ? API_AUTH_CHOICES : API_AUTH_CHOICES.concat([[c.auth.type, "Needs a newer Metrics Bar"]]);
    const nameRow = apiField("Header name:", apiInput(c.auth.name, 100, "X-API-Key", function (value) {
      commitConnection(c.id, function (x) { x.auth.name = value; }, say);
    }));
    const userRow = apiField("User name:", apiInput(c.auth.username, 200, "", function (value) {
      commitConnection(c.id, function (x) { x.auth.username = value; }, say);
    }));

    const keyInput = el("input", "settings-text-input metrics-field-selector-input");
    keyInput.type = "password";
    keyInput.autocomplete = "off";
    keyInput.placeholder = "Paste the key, token or password";
    const keyRow = apiField("Key:", keyInput);
    keyRow.appendChild(apiButton("Save key", async function () {
      const secret = keyInput.value.trim();
      if (!secret) { keyInput.focus(); return; }
      await apiSaving;
      const now = (appSettings.metricsApiConnections || []).find(function (x) { return x.id === c.id; });
      if (!now || !originOf(now.baseUrl)) { say("✗ Enter the base address first."); return; }
      if (now.auth.type === "oauth" && !originOf(now.auth.tokenUrl)) { say("✗ Enter the token address first."); return; }
      if (originOf(now.baseUrl).indexOf("https:") !== 0) { say("✗ A key is only sent over https. Use an https:// address."); return; }
      if (now.auth.type === "none") { say("✗ Choose a sign-in type first."); return; }
      const error = await saveApiKey(c.id, secret);
      if (error) say("✗ " + error);
      else { keyInput.value = ""; say(""); }
      refreshKeyState();
    }));
    keyRow.appendChild(apiButton("Remove key", async function () {
      if (!(appSettings.metricsApiKeyHosts || {})[c.id]) return;
      const error = await saveApiKey(c.id, null);
      say(error ? "✗ " + error : "");
      refreshKeyState();
    }));
    const keyStateRow = apiField("", keyState);

    // OAuth client credentials. NinjaOne only needs a region, ID and secret.
    const oauthSet = function (key) {
      return async function (value) {
        await commitConnection(c.id, function (x) { x.auth[key] = value; }, say);
        refreshKeyState();
      };
    };
    // Shows what is saved after NinjaOne has filled fields in.
    const applyNinjaOne = async function (region) {
      await commitConnection(c.id, function (x) { useNinjaOne(x, region); }, say);
      const now = (appSettings.metricsApiConnections || []).find(function (x) { return x.id === c.id; });
      if (!now) return;
      baseInput.value = now.baseUrl;
      tokenRow.lastChild.value = now.auth.tokenUrl || "";
      scopeRow.lastChild.value = now.auth.scope || "";
      showAuthRows(now.auth.type, now.auth.preset);
      refreshKeyState();
    };
    const serviceRow = apiField("Service:", apiSelect([["other", "Other"], ["ninjaone", "NinjaOne"]],
      c.auth.preset === "ninjaone" ? "ninjaone" : "other", async function (value) {
        if (value === "ninjaone") { await applyNinjaOne(c.auth.region || "app"); return; }
        showAuthRows("oauth", value);
        await oauthSet("preset")(value);
      }));
    const regionRow = apiField("Region:", apiSelect(API_NINJAONE_REGIONS, c.auth.region || "app", applyNinjaOne));
    regionRow.lastChild.title = "The address you sign in to NinjaOne on.";
    const tokenRow = apiField("Token address:", apiInput(c.auth.tokenUrl, 500, "https://api.example.com/oauth/token", oauthSet("tokenUrl")));
    const clientRow = apiField("Client ID:", apiInput(c.auth.clientId, 200, "", oauthSet("clientId")));
    const scopeRow = apiField("Scope:", apiInput(c.auth.scope, 300, "optional", oauthSet("scope")));

    const showAuthRows = function (type, preset) {
      const oauth = type === "oauth";
      const ninja = oauth && preset === "ninjaone";
      show(serviceRow, oauth);
      show(regionRow, ninja);
      show(tokenRow, oauth && !ninja);
      show(clientRow, oauth);
      show(scopeRow, oauth && !ninja);
      keyRow.firstChild.textContent = oauth ? "Client secret:" : "Key:";
      keyInput.placeholder = oauth ? "Paste the client secret" : "Paste the key, token or password";
      show(nameRow, type === "header" || type === "query");
      nameRow.firstChild.textContent = type === "query" ? "Parameter name:" : "Header name:";
      nameRow.lastChild.placeholder = type === "query" ? "api_key" : "X-API-Key";
      show(userRow, type === "basic");
      const hasKey = type === "bearer" || type === "header" || type === "basic" || type === "query" || oauth;
      show(keyRow, hasKey);
      show(keyStateRow, hasKey);
    };

    section.appendChild(apiField("Sign-in:", apiSelect(choices, c.auth.type, async function (value) {
      showAuthRows(value, "other");
      await commitConnection(c.id, function (x) {
        x.auth = value === "oauth"
          ? { type: value, preset: "other", region: "app", tokenUrl: "", clientId: "", scope: "" }
          : { type: value };
      }, say);
      nameRow.lastChild.value = "";
      userRow.lastChild.value = "";
      tokenRow.lastChild.value = "";
      clientRow.lastChild.value = "";
      scopeRow.lastChild.value = "";
      serviceRow.lastChild.value = "other";
      regionRow.lastChild.value = "app";
      refreshKeyState();
    })));
    section.appendChild(nameRow);
    section.appendChild(userRow);
    section.appendChild(serviceRow);
    section.appendChild(regionRow);
    section.appendChild(tokenRow);
    section.appendChild(clientRow);
    section.appendChild(scopeRow);
    section.appendChild(keyRow);
    section.appendChild(keyStateRow);
    showAuthRows(c.auth.type, c.auth.preset);
    refreshKeyState();

    const every = apiSelect([["15", "Every 15 minutes"], ["30", "Every 30 minutes"], ["60", "Every hour"], ["240", "Every 4 hours"]],
      String(c.intervalMinutes), function (value) {
        commitConnection(c.id, function (x) { x.intervalMinutes = parseInt(value, 10); }, say);
      });
    every.title = "How often the API is called. The bar's own refresh interval is when it checks, so a longer " +
      "bar interval makes the calls less frequent.";
    section.appendChild(apiField("Call it:", every));

    const metricsHeader = el("div", "metrics-fields-header");
    metricsHeader.appendChild(el("span", "settings-field-label", "Metrics"));
    metricsHeader.appendChild(apiButton("+ Add Metric", async function () {
      const now = (appSettings.metricsApiConnections || []).find(function (x) { return x.id === c.id; });
      if (now && now.metrics.length >= API_MAX_METRICS) { say("✗ At most " + API_MAX_METRICS + " metrics."); return; }
      const added = await commitConnection(c.id, function (x) {
        x.metrics.push({
          id: "am-" + Date.now(), label: "New metric", path: "", pick: "", mode: "value", sumField: "",
          decimals: 0, prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
        });
      }, say);
      if (added) renderApiList();
    }));
    section.appendChild(metricsHeader);
    section.appendChild(status);

    const list = el("div", "metrics-fields-config-list");
    c.metrics.forEach(function (m) { list.appendChild(buildApiMetric(c, m, say)); });
    section.appendChild(list);
    return section;
  }

  function buildApiMetric(c, m, say) {
    const wrap = el("div", "metrics-field-config-wrap metrics-api-metric");
    const set = function (key) {
      return function (value) { commitMetric(c.id, m.id, function (x) { x[key] = value; }, say); };
    };

    const labelRow = apiField("Label:", apiInput(m.label, 50, "e.g. Calls today", set("label")));
    labelRow.appendChild(apiButton("Remove", async function () {
      const removed = await commitConnection(c.id, function (x) {
        x.metrics = x.metrics.filter(function (y) { return y.id !== m.id; });
      }, say);
      if (removed) renderApiList();
    }, true));
    wrap.appendChild(labelRow);

    const results = el("div", "metrics-api-results");
    const testStatus = el("span", "metrics-test-status");
    const pathInput = apiInput(m.path, 1000, "/stats?from={weekStart}", set("path"));
    pathInput.title = "Added to the base address. {today}, {weekStart} and {monthStart} are filled in with your local dates.";
    const pathRow = apiField("Address:", pathInput);
    const testButton = apiButton("Test", async function () {
      testButton.disabled = true;
      results.innerHTML = "";
      testStatus.textContent = "Testing…";
      await apiSaving;
      let res;
      try {
        res = await apiInvoke("api-test", { connectionId: c.id, path: pathInput.value.trim(), vars: metricsDateVars(appSettings) });
      } catch {
        res = { error: RESTART_HINT };
      }
      testButton.disabled = false;
      if (!res || res.error) {
        testStatus.textContent = "✗ " + ((res && res.error) || "No answer");
        return;
      }
      testStatus.textContent = "Click the value you want." +
        (res.truncated ? " Only the first values are listed." : "") +
        (res.more ? " ⚠ This list has more pages, so counting or adding up covers only the first one." : "");
      res.rows.forEach(function (row) {
        const item = el("button", "metrics-api-result");
        item.type = "button";
        item.appendChild(el("code", "", row.path || "(whole answer)"));
        item.appendChild(el("span", "", row.text));
        item.addEventListener("click", function () {
          pickInput.value = row.path;
          if (row.kind === "list" && modeSelect.value === "value") modeSelect.value = "count";
          showModeRows(modeSelect.value);
          const mode = modeSelect.value;
          commitMetric(c.id, m.id, function (x) { x.pick = row.path; x.mode = mode; }, say);
        });
        results.appendChild(item);
      });
    });
    pathRow.appendChild(testButton);
    wrap.appendChild(pathRow);
    wrap.appendChild(testStatus);
    wrap.appendChild(results);

    const pickInput = apiInput(m.pick, 300, "e.g. data.total (Test fills this in)", set("pick"));
    wrap.appendChild(apiField("Value:", pickInput));

    const sumRow = apiField("Field to add up:", apiInput(m.sumField, 100, "e.g. amount", set("sumField")));
    const decimalsRow = apiField("Decimals:", apiSelect([["0", "0"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]],
      String(m.decimals), function (value) { set("decimals")(parseInt(value, 10)); }));
    const showModeRows = function (mode) {
      show(sumRow, mode === "sum");
      show(decimalsRow, mode !== "count");
    };
    const modeSelect = apiSelect([["value", "The value"], ["count", "Number of items in a list"], ["sum", "Sum of a field in a list"]],
      m.mode, function (value) {
        showModeRows(value);
        set("mode")(value);
      });
    wrap.appendChild(apiField("Show:", modeSelect));
    wrap.appendChild(sumRow);
    wrap.appendChild(decimalsRow);
    showModeRows(m.mode);

    wrap.appendChild(apiField("Before it:", apiInput(m.prefix, 10, "e.g. $", set("prefix"))));
    wrap.appendChild(apiField("After it:", apiInput(m.suffix, 10, "e.g. %", set("suffix"))));
    wrap.appendChild(apiField("Opens:", apiInput(m.clickUrl, 500, "web page opened by clicking the card (optional)", set("clickUrl"))));

    const targetRow = apiField("Weekly target:", apiInput(m.weeklyTarget, 20, "e.g. 40", set("weeklyTarget")));
    const resetsLabel = el("label", "metrics-field-selector-label metrics-field-resets-label");
    const resets = el("input");
    resets.type = "checkbox";
    resets.checked = m.resetsWeekly === true;
    resets.addEventListener("change", function () {
      show(targetRow, Boolean(appSettings.metricsProgressEnabled) && resets.checked);
      set("resetsWeekly")(resets.checked);
    });
    resetsLabel.appendChild(resets);
    resetsLabel.appendChild(document.createTextNode(" Resets every week"));
    wrap.appendChild(apiField("", resetsLabel));
    wrap.appendChild(targetRow);
    show(targetRow, Boolean(appSettings.metricsProgressEnabled) && m.resetsWeekly === true);
    return wrap;
  }

  function renderApiList() {
    if (!metricsApiList) return;
    metricsApiList.innerHTML = "";
    (appSettings.metricsApiConnections || []).forEach(function (c, i) {
      metricsApiList.appendChild(buildApiConnection(c, i));
    });
    renderPlaces();
  }

  function renderPtoList() {
    if (!metricsPtoList) return;
    metricsPtoList.innerHTML = "";
    const entries = appSettings.metricsTimeOff || [];
    entries.forEach(function (entry) {
      const row = document.createElement("div");
      row.className = "metrics-pto-entry";
      const label = document.createElement("span");
      label.className = "metrics-pto-entry-label";
      const d = new Date(entry.date + "T12:00:00");
      const formatted = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
      label.textContent = formatted + " — " + entry.hours + " hr" + (entry.hours !== 1 ? "s" : "");
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-small metrics-pto-delete-btn";
      del.title = "Remove";
      del.textContent = "×";
      del.addEventListener("click", function () {
        appSettings.metricsTimeOff = (appSettings.metricsTimeOff || []).filter(function (e) {
          return e.date !== entry.date;
        });
        saveSettings();
        renderPtoList();
      });
      row.appendChild(label);
      row.appendChild(del);
      metricsPtoList.appendChild(row);
    });
  }

  const BLOCK_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function renderBlockList() {
    if (!metricsBlockList) return;
    metricsBlockList.innerHTML = "";
    const entries = appSettings.metricsRecurringBlocks || [];
    entries.forEach(function (entry) {
      const row = document.createElement("div");
      row.className = "metrics-pto-entry";
      const label = document.createElement("span");
      label.className = "metrics-pto-entry-label";
      const dayName = BLOCK_DAY_NAMES[entry.dayOfWeek] || "Day " + entry.dayOfWeek;
      label.textContent = dayName + " — " + entry.hours + " hr" + (entry.hours !== 1 ? "s" : "") +
        (entry.label ? " (" + entry.label + ")" : "");
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-small metrics-pto-delete-btn";
      del.title = "Remove";
      del.textContent = "×";
      del.addEventListener("click", function () {
        appSettings.metricsRecurringBlocks = (appSettings.metricsRecurringBlocks || []).filter(function (b) {
          return b.id !== entry.id;
        });
        saveSettings();
        renderBlockList();
      });
      row.appendChild(label);
      row.appendChild(del);
      metricsBlockList.appendChild(row);
    });
  }

  async function scrapeMetrics(dbId) {
    if (metricsScraperBusy) return;
    const db = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
    if (!db || !db.url || !(db.fields || []).length) return;

    metricsScraperBusy = true;
    metricsTestStatuses[dbId] = "Testing…";
    const statusEl = document.getElementById("metrics-test-status-" + dbId);
    if (statusEl) statusEl.textContent = "Testing…";

    try {
      const wantPartition = dashboardPartition(db);
      if (wantPartition !== metricsScraperPartition) {
        metricsScraperWebview = makeWebview(metricsScraperWebview, wantPartition, "metrics-scraper-webview", "metrics-scraper-webview");
        metricsScraperPartition = wantPartition;
        document.body.appendChild(metricsScraperWebview);
      }
      await new Promise(function (resolve, reject) {
        const loadTimer = setTimeout(function () { reject(new Error("load timeout")); }, 30000);
        function handler() {
          metricsScraperWebview.removeEventListener("did-finish-load", handler);
          clearTimeout(loadTimer);
          resolve();
        }
        metricsScraperWebview.addEventListener("did-finish-load", handler);
        if (!isWebAddress(db.url)) {
          metricsScraperWebview.removeEventListener("did-finish-load", handler);
          clearTimeout(loadTimer);
          reject(new Error("the dashboard address is not a web address"));
          return;
        }
        const sep = db.url.includes("?") ? "&" : "?";
        metricsScraperWebview.src = db.url + sep + "_ms=" + Date.now();
      });

      await new Promise(function (resolve) { setTimeout(resolve, 5000); });

      const db_ = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
      const currentFields = db_ ? (db_.fields || []) : [];
      const results = await metricsScraperWebview.executeJavaScript(
        buildMetricsScrapeScript(currentFields)
      );
      Object.assign(metricsValues, results || {});
      const now = new Date();
      metricsTestStatuses[dbId] = "Tested " + now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const statusEl2 = document.getElementById("metrics-test-status-" + dbId);
      if (statusEl2) statusEl2.textContent = metricsTestStatuses[dbId];
      renderDashboardList();
    } catch {
      metricsTestStatuses[dbId] = "Test failed";
      const statusEl3 = document.getElementById("metrics-test-status-" + dbId);
      if (statusEl3) statusEl3.textContent = "Test failed";
    }

    metricsScraperBusy = false;
  }

  // ==================== Picker logic ====================

  // The picker page loads in the dashboard's sign-in profile, so its webview is
  // replaced when the partition differs from the one it was made with.
  function usePickerWebviewFor(db) {
    const partition = dashboardPartition(db);
    if (partition === metricsPickerPartition) return;
    const view = document.createElement("webview");
    view.id = "metrics-picker-webview";
    view.className = "metrics-picker-webview";
    if (partition) view.setAttribute("partition", partition);
    view.src = "about:blank";
    metricsPickerWebview.replaceWith(view);
    metricsPickerWebview = view;
    metricsPickerPartition = partition;
    wirePickerWebview(view);
  }

  function openMetricsPicker(dbId, targetFieldId) {
    metricsPickerViewOnly = false;
    metricsPickerDashboardId = dbId;
    metricsPickerTargetFieldId = targetFieldId || null;
    const instr = metricsPickerOverlay.querySelector(".metrics-picker-instruction");
    if (instr) instr.textContent = "Hover and click any value on the dashboard to track it";
    btnMetricsPickerCancel.textContent = "Cancel";
    metricsPickerPendingSelector = null;
    if (targetFieldId) {
      const db = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
      const target = db ? (db.fields || []).find(function (f) { return f.id === targetFieldId; }) : null;
      metricsPickerLabelInput.value = target ? target.label : "";
    } else {
      metricsPickerLabelInput.value = "";
    }
    metricsPickerCaptureBar.classList.remove("visible");
    metricsPickerOverlay.classList.add("visible");
    const db = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === dbId; });
    usePickerWebviewFor(db);
    metricsPickerWebview.src = db && isWebAddress(db.url) ? db.url : "about:blank";
  }

  function closeMetricsPicker() {
    metricsPickerViewOnly = false;
    metricsPickerOverlay.classList.remove("visible");
    metricsPickerWebview.src = "about:blank";
    metricsPickerPendingSelector = null;
    metricsPickerDashboardId = null;
    metricsPickerTargetFieldId = null;
  }

  function wirePickerWebview(view) {
    view.addEventListener("did-finish-load", function () {
      if (metricsPickerViewOnly) return;
      setTimeout(function () {
        if (!metricsPickerViewOnly) {
          metricsPickerWebview.executeJavaScript(METRICS_PICKER_INJECT_SCRIPT).catch(function () { /* ignore */ });
        }
      }, 2000);
    });

    view.addEventListener("console-message", function (e) {
      const msg = e.message || "";
      const PREFIX = "[METRICS-PICK] ";
      if (!msg.startsWith(PREFIX)) return;
      try {
        const data = JSON.parse(msg.slice(PREFIX.length));
        metricsPickerPendingSelector = data.selector;
        metricsPickerValuePreview.textContent = data.text || "(no text)";
        metricsPickerSelectorInput.value = data.selector;
        metricsPickerCaptureBar.classList.add("visible");
        metricsPickerLabelInput.focus();
      } catch { /* ignore malformed messages */ }
    });

  }
  wirePickerWebview(metricsPickerWebview);

  btnMetricsPickerCancel.addEventListener("click", closeMetricsPicker);

  btnMetricsPickerReselect.addEventListener("click", function () {
    metricsPickerCaptureBar.classList.remove("visible");
    metricsPickerSelectorInput.value = "";
    metricsPickerPendingSelector = null;
  });

  btnMetricsPickerSave.addEventListener("click", function () {
    const label = metricsPickerLabelInput.value.trim();
    const selector = metricsPickerSelectorInput.value.trim() || metricsPickerPendingSelector;
    if (!label || !selector) return;
    const db = (appSettings.metricsBarDashboards || []).find(function (d) { return d.id === metricsPickerDashboardId; });
    if (!db) return;
    const pickedText = metricsPickerValuePreview.textContent;
    const initialValue = (pickedText && pickedText !== "(no text)") ? pickedText : null;
    if (metricsPickerTargetFieldId) {
      db.fields = (db.fields || []).map(function (f) {
        return f.id === metricsPickerTargetFieldId ? Object.assign({}, f, { label, selector, initialValue }) : f;
      });
    } else {
      db.fields = (db.fields || []).concat([{ id: "mf-" + Date.now(), label, selector, initialValue }]);
    }
    saveSettings();
    closeMetricsPicker();
    renderDashboardList();
  });

  metricsPickerLabelInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") btnMetricsPickerSave.click();
  });

  // ==================== Form population ====================

  function populateForm(settings) {
    appSettings = settings;
    if (settingMetricsEnabled) settingMetricsEnabled.checked = !!settings.metricsBarEnabled;
    if (settingMetricsInterval) settingMetricsInterval.value = String(settings.metricsBarInterval || 15);
    if (settingMetricsProgressEnabled) settingMetricsProgressEnabled.checked = !!settings.metricsProgressEnabled;
    if (metricsProgressConfig) {
      if (settings.metricsProgressEnabled) metricsProgressConfig.classList.add("visible");
      else metricsProgressConfig.classList.remove("visible");
    }
    const workDays = settings.metricsWorkDays || [1, 2, 3, 4, 5];
    if (metricsWorkDayCheckboxes) {
      metricsWorkDayCheckboxes.forEach(function (cb) {
        cb.checked = workDays.includes(parseInt(cb.value, 10));
      });
    }
    if (settingMetricsWeekEndDay) settingMetricsWeekEndDay.value = String(settings.metricsWorkWeekEndDay !== undefined ? settings.metricsWorkWeekEndDay : 5);
    if (settingMetricsWorkStart) settingMetricsWorkStart.value = settings.metricsWorkHoursStart || "08:00";
    if (settingMetricsWorkEnd) settingMetricsWorkEnd.value = settings.metricsWorkHoursEnd || "17:00";
    if (settingMetricsLunchMinutes) settingMetricsLunchMinutes.value = String(settings.metricsLunchMinutes || 0);
    if (settingMetricsTargetRounding) settingMetricsTargetRounding.value = settings.metricsTargetRounding || "none";
    renderPtoList();
    renderBlockList();
    renderDashboardList();
    renderApiList();
  }

  // ==================== Panel setup ====================

  window.pluginSettingsAPI.addPanel("metrics", "Metrics Bar", function (panel) {
    panel.innerHTML =
      '<div class="settings-section">' +
      '<h3 class="settings-section-title">Metrics Bar</h3>' +
      '<label class="settings-toggle settings-toggle-spaced">' +
      '<input type="checkbox" id="plugin-setting-metrics-enabled" />' +
      '<span class="settings-toggle-slider"></span>' +
      '<span class="settings-toggle-label">Show Metrics Bar</span>' +
      '</label>' +
      '<p class="settings-description">Show live stats from one or more dashboards (e.g. BrightGauge) above the tab bar. Turning this off hides only the bar; metrics in the side panel tab keep updating.</p>' +
      '<div id="plugin-metrics-bar-config" class="metrics-bar-config">' +
      '<div class="settings-field">' +
      '<label class="settings-field-label" for="plugin-setting-metrics-interval">Refresh interval</label>' +
      '<div class="settings-field-row">' +
      '<select id="plugin-setting-metrics-interval" class="settings-select-input">' +
      '<option value="5">Every 5 minutes</option>' +
      '<option value="15">Every 15 minutes</option>' +
      '<option value="30">Every 30 minutes</option>' +
      '<option value="60">Every hour</option>' +
      '</select>' +
      '</div>' +
      '</div>' +
      '<label class="settings-toggle settings-toggle-spaced">' +
      '<input type="checkbox" id="plugin-setting-metrics-progress-enabled" />' +
      '<span class="settings-toggle-slider"></span>' +
      '<span class="settings-toggle-label">Progress Tracking</span>' +
      '</label>' +
      '<div id="plugin-metrics-progress-config" class="metrics-progress-config">' +
      '<div class="settings-field">' +
      '<span class="settings-field-label">Work days</span>' +
      '<div class="metrics-work-days">' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="1"> Mon</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="2"> Tue</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="3"> Wed</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="4"> Thu</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="5"> Fri</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="6"> Sat</label>' +
      '<label class="metrics-work-day-label"><input type="checkbox" class="metrics-work-day" value="0"> Sun</label>' +
      '</div>' +
      '</div>' +
      '<div class="settings-field">' +
      '<label class="settings-field-label" for="plugin-setting-metrics-week-end-day">Week ends on</label>' +
      '<select id="plugin-setting-metrics-week-end-day" class="settings-select-input settings-select-sm">' +
      '<option value="0">Sunday</option>' +
      '<option value="1">Monday</option>' +
      '<option value="2">Tuesday</option>' +
      '<option value="3">Wednesday</option>' +
      '<option value="4">Thursday</option>' +
      '<option value="5">Friday</option>' +
      '<option value="6">Saturday</option>' +
      '</select>' +
      '</div>' +
      '<div class="settings-field">' +
      '<span class="settings-field-label">Work hours</span>' +
      '<div class="metrics-work-hours-row">' +
      '<label class="metrics-work-hours-label" for="plugin-setting-metrics-work-start">Start</label>' +
      '<input type="time" id="plugin-setting-metrics-work-start" class="settings-time-input" />' +
      '<label class="metrics-work-hours-label" for="plugin-setting-metrics-work-end">End</label>' +
      '<input type="time" id="plugin-setting-metrics-work-end" class="settings-time-input" />' +
      '</div>' +
      '</div>' +
      '<div class="settings-field">' +
      '<span class="settings-field-label">Lunch break</span>' +
      '<div class="metrics-work-hours-row">' +
      '<input type="number" id="plugin-setting-metrics-lunch-mins" class="settings-text-input metrics-lunch-input" min="0" max="480" step="5" />' +
      '<span class="metrics-work-hours-label">minutes</span>' +
      '</div>' +
      '</div>' +
      '<div class="settings-field">' +
      '<label class="settings-field-label" for="plugin-setting-metrics-target-rounding">Adjusted target rounding</label>' +
      '<div class="settings-field-row">' +
      '<select id="plugin-setting-metrics-target-rounding" class="settings-select-input settings-select-sm">' +
      '<option value="none">No rounding (e.g. 22.5)</option>' +
      '<option value="floor">Round down (e.g. 22)</option>' +
      '<option value="ceil">Round up (e.g. 23)</option>' +
      '</select>' +
      '</div>' +
      '</div>' +
      '<div class="settings-field settings-field-column">' +
      '<span class="settings-field-label">Time Off</span>' +
      '<div class="metrics-pto-add-row">' +
      '<input type="date" id="plugin-metrics-pto-date" class="settings-text-input metrics-pto-date-input" />' +
      '<input type="number" id="plugin-metrics-pto-hours" class="settings-text-input metrics-pto-hours-input" min="0" max="24" step="0.5" placeholder="hrs" />' +
      '<button type="button" id="plugin-btn-metrics-add-pto" class="btn btn-small btn-secondary">+ Add PTO</button>' +
      '</div>' +
      '<div id="plugin-metrics-pto-list" class="metrics-pto-list"></div>' +
      '</div>' +
      '<div class="settings-field settings-field-column">' +
      '<span class="settings-field-label">Weekly Blocks</span>' +
      '<p class="settings-description">Time reserved each week (meetings, etc.) that reduces on-track hours without affecting the weekly target.</p>' +
      '<div class="metrics-pto-add-row">' +
      '<select id="plugin-metrics-block-day" class="settings-select-input settings-select-sm">' +
      '<option value="0">Sunday</option>' +
      '<option value="1">Monday</option>' +
      '<option value="2">Tuesday</option>' +
      '<option value="3">Wednesday</option>' +
      '<option value="4">Thursday</option>' +
      '<option value="5">Friday</option>' +
      '<option value="6">Saturday</option>' +
      '</select>' +
      '<input type="number" id="plugin-metrics-block-hours" class="settings-text-input metrics-pto-hours-input" min="0.25" max="24" step="0.25" placeholder="hrs" />' +
      '<input type="text" id="plugin-metrics-block-label" class="settings-text-input metrics-block-label-input" placeholder="Label (optional)" maxlength="50" />' +
      '<button type="button" id="plugin-btn-metrics-add-block" class="btn btn-small btn-secondary">+ Add</button>' +
      '</div>' +
      '<div id="plugin-metrics-block-list" class="metrics-pto-list"></div>' +
      '</div>' +
      '</div>' +
      '<div id="plugin-metrics-dashboards-list"></div>' +
      '<button type="button" id="plugin-btn-metrics-add-dashboard" class="btn btn-small btn-secondary metrics-add-dashboard-btn">+ Add Dashboard</button>' +
      '<h4 class="settings-field-label metrics-api-title">API connections</h4>' +
      '<p class="settings-description">Show numbers from any web API that answers in JSON.</p>' +
      '<div id="plugin-metrics-api-list"></div>' +
      '<button type="button" id="plugin-btn-metrics-add-api" class="btn btn-small btn-secondary metrics-add-dashboard-btn">+ Add API Connection</button>' +
      '<span id="plugin-metrics-api-status" class="metrics-test-status"></span>' +
      '<h4 class="settings-field-label metrics-api-title">Where metrics show</h4>' +
      '<p class="settings-description">Put each metric in the Metrics Bar, in a Metrics side panel tab, or both, and set the order. You can also drag cards, or right-click one.</p>' +
      '<div id="plugin-metrics-places-list"></div>' +
      '</div>' +
      '</div>';

    settingMetricsEnabled         = panel.querySelector("#plugin-setting-metrics-enabled");
    settingMetricsInterval        = panel.querySelector("#plugin-setting-metrics-interval");
    settingMetricsProgressEnabled = panel.querySelector("#plugin-setting-metrics-progress-enabled");
    metricsProgressConfig         = panel.querySelector("#plugin-metrics-progress-config");
    metricsWorkDayCheckboxes      = Array.from(panel.querySelectorAll(".metrics-work-day"));
    settingMetricsWeekEndDay      = panel.querySelector("#plugin-setting-metrics-week-end-day");
    settingMetricsWorkStart       = panel.querySelector("#plugin-setting-metrics-work-start");
    settingMetricsWorkEnd         = panel.querySelector("#plugin-setting-metrics-work-end");
    settingMetricsLunchMinutes    = panel.querySelector("#plugin-setting-metrics-lunch-mins");
    settingMetricsTargetRounding  = panel.querySelector("#plugin-setting-metrics-target-rounding");
    metricsPtoDateInput           = panel.querySelector("#plugin-metrics-pto-date");
    metricsPtoHoursInput          = panel.querySelector("#plugin-metrics-pto-hours");
    btnMetricsAddPto              = panel.querySelector("#plugin-btn-metrics-add-pto");
    metricsPtoList                = panel.querySelector("#plugin-metrics-pto-list");
    metricsBlockDayInput          = panel.querySelector("#plugin-metrics-block-day");
    metricsBlockHoursInput        = panel.querySelector("#plugin-metrics-block-hours");
    metricsBlockLabelInput        = panel.querySelector("#plugin-metrics-block-label");
    btnMetricsAddBlock            = panel.querySelector("#plugin-btn-metrics-add-block");
    metricsBlockList              = panel.querySelector("#plugin-metrics-block-list");
    metricsDashboardsList         = panel.querySelector("#plugin-metrics-dashboards-list");
    const btnMetricsAddDashboard   = panel.querySelector("#plugin-btn-metrics-add-dashboard");
    metricsApiList                = panel.querySelector("#plugin-metrics-api-list");
    metricsPlacesList             = panel.querySelector("#plugin-metrics-places-list");
    const btnMetricsAddApi        = panel.querySelector("#plugin-btn-metrics-add-api");
    const metricsApiStatus        = panel.querySelector("#plugin-metrics-api-status");
    if (btnMetricsAddApi) {
      btnMetricsAddApi.addEventListener("click", async function () {
        const say = function (text) { if (metricsApiStatus) metricsApiStatus.textContent = text; };
        if ((appSettings.metricsApiConnections || []).length >= API_MAX_CONNECTIONS) {
          say("✗ At most " + API_MAX_CONNECTIONS + " API connections.");
          return;
        }
        const added = await commitConnections(function (list) {
          list.push({ id: "ac-" + Date.now(), name: "", baseUrl: "", auth: { type: "none" }, intervalMinutes: 30, metrics: [] });
        }, say);
        if (added) renderApiList();
      });
    }

    settingMetricsEnabled.addEventListener("change", function () {
      appSettings.metricsBarEnabled = settingMetricsEnabled.checked;
      saveSettings();
    });

    settingMetricsInterval.addEventListener("change", function () {
      const val = parseInt(settingMetricsInterval.value, 10);
      appSettings.metricsBarInterval = [5, 15, 30, 60].includes(val) ? val : 15;
      saveSettings();
    });

    settingMetricsProgressEnabled.addEventListener("change", function () {
      appSettings.metricsProgressEnabled = settingMetricsProgressEnabled.checked;
      if (appSettings.metricsProgressEnabled) metricsProgressConfig.classList.add("visible");
      else metricsProgressConfig.classList.remove("visible");
      saveSettings();
      renderDashboardList();
      renderApiList();
    });

    metricsWorkDayCheckboxes.forEach(function (cb) {
      cb.addEventListener("change", function () {
        appSettings.metricsWorkDays = metricsWorkDayCheckboxes
          .filter(function (c) { return c.checked; })
          .map(function (c) { return parseInt(c.value, 10); });
        saveSettings();
      });
    });

    settingMetricsWeekEndDay.addEventListener("change", function () {
      appSettings.metricsWorkWeekEndDay = parseInt(settingMetricsWeekEndDay.value, 10);
      saveSettings();
    });

    settingMetricsWorkStart.addEventListener("change", function () {
      appSettings.metricsWorkHoursStart = settingMetricsWorkStart.value;
      saveSettings();
    });

    settingMetricsWorkEnd.addEventListener("change", function () {
      appSettings.metricsWorkHoursEnd = settingMetricsWorkEnd.value;
      saveSettings();
    });

    settingMetricsLunchMinutes.addEventListener("change", function () {
      const val = parseInt(settingMetricsLunchMinutes.value, 10);
      appSettings.metricsLunchMinutes = (isNaN(val) || val < 0) ? 0 : Math.min(val, 480);
      saveSettings();
    });

    settingMetricsTargetRounding.addEventListener("change", function () {
      const val = settingMetricsTargetRounding.value;
      appSettings.metricsTargetRounding = ["none", "floor", "ceil"].includes(val) ? val : "none";
      saveSettings();
    });

    btnMetricsAddPto.addEventListener("click", function () {
      const date = metricsPtoDateInput.value;
      const hours = parseFloat(metricsPtoHoursInput.value);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(hours) || hours <= 0 || hours > 24) return;
      if (!appSettings.metricsTimeOff) appSettings.metricsTimeOff = [];
      const existing = appSettings.metricsTimeOff.findIndex(function (e) { return e.date === date; });
      if (existing >= 0) {
        appSettings.metricsTimeOff[existing].hours = hours;
      } else {
        appSettings.metricsTimeOff.push({ date: date, hours: hours });
        appSettings.metricsTimeOff.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      }
      saveSettings();
      metricsPtoDateInput.value = "";
      metricsPtoHoursInput.value = "";
      renderPtoList();
    });

    btnMetricsAddBlock.addEventListener("click", function () {
      const dayOfWeek = parseInt(metricsBlockDayInput.value, 10);
      const hours = parseFloat(metricsBlockHoursInput.value);
      const label = metricsBlockLabelInput.value.trim();
      if (isNaN(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || isNaN(hours) || hours <= 0 || hours > 24) return;
      if (!appSettings.metricsRecurringBlocks) appSettings.metricsRecurringBlocks = [];
      appSettings.metricsRecurringBlocks.push({ id: "rb-" + Date.now(), dayOfWeek: dayOfWeek, hours: hours, label: label || null });
      saveSettings();
      metricsBlockHoursInput.value = "";
      metricsBlockLabelInput.value = "";
      renderBlockList();
    });

    if (btnMetricsAddDashboard) {
      btnMetricsAddDashboard.addEventListener("click", function () {
        if (!appSettings.metricsBarDashboards) appSettings.metricsBarDashboards = [];
        appSettings.metricsBarDashboards.push({ id: "db-" + Date.now(), url: "", fields: [] });
        saveSettings();
        renderDashboardList();
      });
    }

    populateForm(appSettings);
  });

  window.pluginSettingsAPI.onSettingsChanged(function (settings) {
    populateForm(settings);
  });

})();
