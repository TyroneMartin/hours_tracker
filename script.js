  const DAYS   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  let use12 = true;
  let periodOffset = 0;
  const weekData = {};   // key = ISO date string, value = [{start, end, breakIncluded}]

  /* ── Pay period helpers ── */

  // Pay period: Saturday 21:45 to next Saturday 21:44:59
  // Shift starts before 21:45 on Saturday = this period; at or after = next period.
  const CUTOFF_MINS = 21 * 60 + 45; // 1305 minutes

  function getCurrentPeriodStart() {
    const now = new Date();
    const base = new Date(now);
    // Days since last Saturday (0 if today is Saturday)
    const dow = base.getDay(); // 0=Sun,6=Sat
    const daysSinceSat = (dow + 1) % 7;
    base.setDate(base.getDate() - daysSinceSat);
    base.setHours(21, 45, 0, 0);
    if (now < base) base.setDate(base.getDate() - 7);
    return base;
  }

  function getPeriodByOffset(offset) {
    const base = getCurrentPeriodStart();
    base.setDate(base.getDate() + offset * 7);
    return base;
  }

  function fmtDate(d) {
    return MONTHS[d.getMonth()] + ' ' + d.getDate();
  }

  function periodLabel(start) {
    const end = new Date(start);
    end.setDate(end.getDate() + 7); // next Saturday
    return fmtDate(start) + ' (Sat) – ' + fmtDate(end) + ' (Sat)';
  }

  function shiftPeriod(delta) {
    periodOffset = delta === 0 ? 0 : periodOffset + delta;
    renderAll();
  }

  /* ── Time parsing ── */

  function parseTime(str) {
    if (!str) return null;
    str = str.trim().toLowerCase().replace(/\s+/g, '');
    let h, m = 0, pm = false, am = false;
    if (str.endsWith('pm')) { pm = true; str = str.slice(0, -2); }
    else if (str.endsWith('am')) { am = true; str = str.slice(0, -2); }
    const parts = str.split(':');
    h = parseInt(parts[0], 10);
    if (parts[1]) m = parseInt(parts[1], 10);
    if (isNaN(h) || isNaN(m) || m < 0 || m > 59 || h < 0) return null;
    if (use12) {
      if (h > 12) { /* treat as 24-hr input */ }
      else {
        if (pm && h < 12) h += 12;
        if (am && h === 12) h = 0;
        if (!pm && !am && h < 6) h += 12; // heuristic: 1–5 without suffix = PM
      }
    }
    if (h > 23) return null;
    return h * 60 + m;
  }

  /* ── Break calculation (Idaho law) ── */

  function calcBreakDeduction(rawMins) {
    if (rawMins < 360) return 0;             // < 6 hrs: no deduction
    const overEight = rawMins - 480;
    if (overEight < 0)  return 30;           // 6–8 hrs: one 30-min meal
    if (overEight < 30) return 0;            // worked through the break
    const meals = 1 + Math.floor((rawMins - 480) / 240);
    return meals * 30;
  }

  function fmtMins(min, forceSign) {
    const sign = forceSign ? (min < 0 ? '−' : '+') : (min < 0 ? '−' : '');
    const abs  = Math.abs(min);
    const h    = Math.floor(abs / 60);
    const m    = abs % 60;
    return sign + h + 'h ' + String(m).padStart(2, '0') + 'm';
  }

  /* ── Data helpers ── */

  function ensureDay(key) {
    if (!weekData[key]) weekData[key] = [{ start: '', end: '', breakIncluded: false }];
  }

  function dayRawMins(key) {
    return (weekData[key] || []).reduce((acc, e) => {
      const s = parseTime(e.start), en = parseTime(e.end);
      if (s === null || en === null) return acc;
      let d = en - s;
      if (d < 0) d += 1440;
      return acc + d;
    }, 0);
  }

  function dayNetMins(key) {
    const raw = dayRawMins(key);
    if (raw === 0) return 0;
    const deduction = calcBreakDeduction(raw);
    const hasManual = (weekData[key] || []).some(e => e.breakIncluded);
    return hasManual ? raw : raw - deduction;
  }

  /* ── Rendering ── */

  function entryHTML(key, idx, e, isSatDay) {
    const ph   = use12 ? '1:00pm' : '13:00';
    const s    = parseTime(e.start);
    const en   = parseTime(e.end);
    let rawDiff = 0;
    if (s !== null && en !== null) {
      rawDiff = en - s;
      if (rawDiff < 0) rawDiff += 1440;
    }
    const deduction = rawDiff > 0 ? calcBreakDeduction(rawDiff) : 0;

    // Saturday: if shift starts at or after 21:45 it belongs to the NEXT period
    const outOfPeriod = isSatDay && s !== null && s >= CUTOFF_MINS;

    let badgeHTML;
    if (deduction === 0) {
      badgeHTML = `<span class="break-badge" title="No break deduction for this shift length">
        <i class="ti ti-circle-check" aria-hidden="true" style="font-size:12px"></i> No break due
      </span>`;
    } else if (e.breakIncluded) {
      badgeHTML = `<span class="break-badge included clickable" onclick="toggleBreak('${key}',${idx})"
        title="Break already excluded from end time — click to undo">
        <i class="ti ti-check" aria-hidden="true" style="font-size:12px"></i> Break incl.
      </span>`;
    } else {
      badgeHTML = `<span class="break-badge clickable" onclick="toggleBreak('${key}',${idx})"
        title="${fmtMins(deduction)} will be deducted — click if break is already excluded from your end time">
        <i class="ti ti-coffee" aria-hidden="true" style="font-size:12px"></i> −${fmtMins(deduction)}
      </span>`;
    }

    const startInvalid = e.start && s === null ? ' invalid' : '';
    const endInvalid   = e.end   && en === null ? ' invalid' : '';

    const dimStyle = outOfPeriod ? 'opacity:0.4;' : '';
    const outNote  = outOfPeriod ? `<span style="font-size:11px;color:var(--color-red-text);white-space:nowrap">⚠️ next period</span>` : '';
    return `<div class="entry-row" id="entry-${key}-${idx}" style="${dimStyle}">
      <input type="text" class="${startInvalid}" placeholder="${ph}" value="${e.start}"
        oninput="updateEntry('${key}',${idx},'start',this.value)"
        aria-label="Shift start time">
      <span class="sep">→</span>
      <input type="text" class="${endInvalid}" placeholder="${ph}" value="${e.end}"
        oninput="updateEntry('${key}',${idx},'end',this.value)"
        aria-label="Shift end time">
      ${badgeHTML}
      <button class="remove-btn" onclick="removeEntry('${key}',${idx})"
        title="Remove this time range" aria-label="Remove time range">
        <i class="ti ti-x" aria-hidden="true" style="font-size:14px"></i>
      </button>
      ${outNote}
    </div>`;
  }

  // Returns raw minutes for a day, only counting shifts that start before CUTOFF_MINS (for Saturdays)
  function dayRawMinsPeriod(key) {
    return (weekData[key] || []).reduce((acc, e) => {
      const s = parseTime(e.start), en = parseTime(e.end);
      if (s === null || en === null) return acc;
      if (s >= CUTOFF_MINS) return acc; // shift starts at/after 21:45 → belongs to next period
      let d = en - s;
      if (d < 0) d += 1440;
      return acc + d;
    }, 0);
  }

  function dayNetMinsPeriod(key) {
    const raw = dayRawMinsPeriod(key);
    if (raw === 0) return 0;
    const deduction = calcBreakDeduction(raw);
    const hasManual = (weekData[key] || []).some(e => {
      const s = parseTime(e.start);
      return e.breakIncluded && (s === null || s < CUTOFF_MINS);
    });
    return hasManual ? raw : raw - deduction;
  }

  function renderDays() {
    const periodStart = getPeriodByOffset(periodOffset);
    document.getElementById('period-label').textContent = periodLabel(periodStart);
    const container = document.getElementById('days-container');
    let html = '';

    // Period: Sat 21:45 through next Sat 21:44
    // d=0: opening Saturday (only shifts before 21:45 count)
    // d=1..6: Sun–Fri (all shifts count)
    // d=7: closing Saturday (only shifts before 21:45 count; >=21:45 → next period)
    for (let d = 0; d <= 7; d++) {
      const dayDate = new Date(periodStart);
      dayDate.setDate(dayDate.getDate() + d);
      const key       = dayDate.toISOString().split('T')[0];
      const isSatDay  = (d === 0 || d === 7);
      ensureDay(key);

      const rawMins  = isSatDay ? dayRawMinsPeriod(key) : dayRawMins(key);
      const netMins  = isSatDay ? dayNetMinsPeriod(key) : dayNetMins(key);
      const dateStr  = MONTHS[dayDate.getMonth()] + ' ' + dayDate.getDate();
      const totalStr = rawMins > 0 ? fmtMins(netMins) + ' net' : '\u2014';
      const satNote  = isSatDay
        ? `<span style="font-size:11px;color:var(--color-text-tertiary);margin-left:4px">before 9:45 pm only</span>`
        : '';

      html += `<div class="card">
        <div class="day-header">
          <div class="day-name">
            ${DAYS[dayDate.getDay()]}
            <span class="day-badge">${dateStr}</span>
            ${satNote}
          </div>
          <div class="day-total" id="day-total-${key}">${totalStr}</div>
        </div>
        <div class="entries" id="entries-${key}">
          ${weekData[key].map((e, i) => entryHTML(key, i, e, isSatDay)).join('')}
        </div>
        <button class="add-entry-btn" onclick="addEntry('${key}')">
          <i class="ti ti-plus" aria-hidden="true" style="font-size:12px"></i> Add time range
        </button>
      </div>`;

      if (d === 0) html += `<div style="text-align:center;font-size:11px;color:var(--color-text-tertiary);margin:-4px 0 8px">\u2014 period opens —</div>`;
      if (d === 6) html += `<div style="text-align:center;font-size:11px;color:var(--color-text-tertiary);margin:-4px 0 8px">\u2014 period closes at 9:45 pm Sat —</div>`;
    }
    container.innerHTML = html;
  }

  function renderPeriodList() {
    const curStart = getCurrentPeriodStart();
    const el = document.getElementById('period-list');
    let html = '';
    for (let i = -3; i <= 5; i++) {
      const s = new Date(curStart);
      s.setDate(s.getDate() + i * 7);
      const e = new Date(s); e.setDate(e.getDate() + 7); // Sat → next Sat
      const isCurrent  = i === 0;
      const isSelected = i === periodOffset;
      html += `<div class="period-item${isCurrent ? ' current' : ''}${isSelected ? ' selected' : ''}"
        onclick="periodOffset=${i};renderAll()">
        <span class="range">Sat ${fmtDate(s)} – Sat ${fmtDate(e)}</span>
        ${isCurrent ? '<span class="curr-badge">Current</span>' : '<span></span>'}
      </div>`;
    }
    el.innerHTML = html;
  }

  function renderAll() {
    renderDays();
    renderPeriodList();
    document.getElementById('stats-wrap').style.display = 'none';
  }

  /* ── Interaction handlers ── */

  function setFormat(f) {
    use12 = f === 12;
    document.getElementById('btn12').classList.toggle('active', use12);
    document.getElementById('btn24').classList.toggle('active', !use12);
    renderDays();
  }

  function updateEntry(key, idx, field, val) {
    weekData[key][idx][field] = val;
    refreshDay(key);
  }

  function toggleBreak(key, idx) {
    weekData[key][idx].breakIncluded = !weekData[key][idx].breakIncluded;
    refreshDay(key);
  }

  function addEntry(key) {
    weekData[key].push({ start: '', end: '', breakIncluded: false });
    refreshDay(key);
  }

  function removeEntry(key, idx) {
    weekData[key].splice(idx, 1);
    if (weekData[key].length === 0) weekData[key].push({ start: '', end: '', breakIncluded: false });
    refreshDay(key);
  }

  function refreshDay(key) {
    const container = document.getElementById('entries-' + key);
    if (!container) return;
    // Check if this day is a Saturday in the current period view
    const periodStart = getPeriodByOffset(periodOffset);
    let isSatDay = false;
    for (let d of [0, 7]) {
      const dd = new Date(periodStart);
      dd.setDate(dd.getDate() + d);
      if (dd.toISOString().split('T')[0] === key) { isSatDay = true; break; }
    }
    container.innerHTML = weekData[key].map((e, i) => entryHTML(key, i, e, isSatDay)).join('');
    const rawMins = isSatDay ? dayRawMinsPeriod(key) : dayRawMins(key);
    const netMins = isSatDay ? dayNetMinsPeriod(key) : dayNetMins(key);
    const el = document.getElementById('day-total-' + key);
    if (el) el.textContent = rawMins > 0 ? fmtMins(netMins) + ' net' : '\u2014';
  }

  /* ── Calculate ── */

  function calculate() {
    const periodStart = getPeriodByOffset(periodOffset);
    let totalRaw = 0, totalNet = 0;
    for (let d = 0; d <= 7; d++) {
      const dayDate = new Date(periodStart);
      dayDate.setDate(dayDate.getDate() + d);
      const key      = dayDate.toISOString().split('T')[0];
      const isSatDay = (d === 0 || d === 7);
      totalRaw += isSatDay ? dayRawMinsPeriod(key) : dayRawMins(key);
      totalNet += isSatDay ? dayNetMinsPeriod(key) : dayNetMins(key);
    }
    const target = parseFloat(document.getElementById('targetHrs').value) * 60 || 0;
    const diff   = target - totalNet;

    const statsEl = document.getElementById('stats');
    const wrap    = document.getElementById('stats-wrap');
    wrap.style.display = 'block';

    let diffClass = diff <= 0 ? 'good' : diff < 120 ? 'warn' : 'bad';
    let html = `
      <div class="stat-card">
        <div class="stat-label">Gross hours</div>
        <div class="stat-value">${fmtMins(totalRaw)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Net (after breaks)</div>
        <div class="stat-value">${fmtMins(totalNet)}</div>
      </div>`;

    if (target > 0) {
      html += `
      <div class="stat-card">
        <div class="stat-label">Target</div>
        <div class="stat-value">${fmtMins(target)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${diff <= 0 ? 'Over target' : 'Still needed'}</div>
        <div class="stat-value ${diffClass}">${fmtMins(Math.abs(diff), true)}</div>
      </div>`;
    }
    statsEl.innerHTML = html;
    wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ── Init ── */
  renderAll();