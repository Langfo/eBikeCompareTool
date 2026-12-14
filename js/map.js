/* global L, App, Physics, Viz */
/* "My street": pick the bottom and top of a hill on a map, snap to roads, look up elevations and
 * rate every section for both bikes. */
window.MapTool = (function () {
  const $ = (id) => document.getElementById(id);
  const GRADE_COLORS = [[3, '#3fb950'], [6, '#9ccc42'], [10, '#f2c94c'], [15, '#f2994a'], [20, '#eb5757'], [Infinity, '#7b1e1e']];
  const gradeColor = (pct) => (GRADE_COLORS.find(([max]) => Math.abs(pct) < max) || GRADE_COLORS[0])[1];
  const WALK_KMH = 4;
  const ROUTES_KEY = 'ebike_saved_routes_v1';
  let map, markers = [], pts = [], segLayer, pinMarker = null, selectedSeg = null, route = null, activeRouteId = null, reqSeq = 0;

  function readSavedRoutes() {
    try { return JSON.parse(localStorage.getItem(ROUTES_KEY) || '[]'); } catch (e) { return []; }
  }
  function writeSavedRoutes(list) {
    try { localStorage.setItem(ROUTES_KEY, JSON.stringify(list)); } catch (e) { /* storage full/disabled */ }
  }

  function haversine(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function resample(coords, maxPts) {
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
    const total = cum[cum.length - 1];
    const n = Math.max(2, Math.min(maxPts, Math.floor(total / 10) + 1));
    const out = [], dist = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const d = (total * k) / (n - 1);
      while (j < cum.length - 2 && cum[j + 1] < d) j++;
      const segLen = cum[j + 1] - cum[j] || 1;
      const f = Math.min(1, Math.max(0, (d - cum[j]) / segLen));
      out.push([coords[j][0] + (coords[j + 1][0] - coords[j][0]) * f, coords[j][1] + (coords[j + 1][1] - coords[j][1]) * f]);
      dist.push(d);
    }
    return { coords: out, dist, total };
  }

  async function fetchJSON(url, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 12000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally {
      clearTimeout(t);
    }
  }

  async function brouterRoute(points, profile, how) {
    const lonlats = points.map((p) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`).join('|');
    const j = await fetchJSON(`https://brouter.de/brouter?lonlats=${lonlats}&profile=${profile}&alternativeidx=0&format=geojson`, 12000);
    const feat = j.features && j.features[0];
    if (!feat || !feat.geometry || !feat.geometry.coordinates.length) throw new Error('No BRouter route');
    const coords = feat.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    const fallbackElev = feat.geometry.coordinates.every((c) => c.length >= 3 && isFinite(c[2]))
      ? feat.geometry.coordinates.map((c) => c[2])
      : null;
    let pathM = 0, roadM = 0, unpavedM = 0;
    const msgs = feat.properties && feat.properties.messages;
    if (Array.isArray(msgs) && msgs.length > 1) {
      for (let i = 1; i < msgs.length; i++) {
        const d = parseFloat(msgs[i][3]) || 0;
        const tags = String(msgs[i][9] || '');
        if (/highway=(cycleway|path|footway|track|bridleway)/.test(tags)) pathM += d;
        else roadM += d;
        if (/surface=(gravel|unpaved|dirt|ground|compacted|sand|grass|fine_gravel)|tracktype=/.test(tags)) unpavedM += d;
      }
    }
    const breakdown = pathM + roadM > 0 ? { pathM, roadM, unpavedM } : null;
    return { coords, how, breakdown, fallbackElev };
  }

  async function osrmRoute(points, base, how) {
    const q = points.map((p) => `${p[1]},${p[0]}`).join(';') + '?overview=full&geometries=geojson';
    const j = await fetchJSON(base + q, 10000);
    if (!j.routes || !j.routes[0]) throw new Error('No OSRM route');
    return { coords: j.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]), how, breakdown: null, fallbackElev: null };
  }

  async function routeCoords(points) {
    const mode = $('routeMode') ? $('routeMode').value : 'trekking';
    if (mode === 'straight') return { coords: points.slice(), how: 'straight line', breakdown: null, fallbackElev: null };
    const plan = mode === 'mtb'
      ? [
          () => brouterRoute(points, 'mtb', 'bike & bush paths'),
          () => brouterRoute(points, 'trekking', 'bike paths & roads'),
          () => osrmRoute(points, 'https://routing.openstreetmap.de/routed-bike/route/v1/bike/', 'bike route')
        ]
      : mode === 'road'
        ? [
            () => osrmRoute(points, 'https://routing.openstreetmap.de/routed-bike/route/v1/bike/', 'bike road route'),
            () => osrmRoute(points, 'https://router.project-osrm.org/route/v1/driving/', 'road route')
          ]
        : [
            () => brouterRoute(points, 'trekking', 'bike paths & roads'),
            () => osrmRoute(points, 'https://routing.openstreetmap.de/routed-bike/route/v1/bike/', 'bike route'),
            () => osrmRoute(points, 'https://router.project-osrm.org/route/v1/driving/', 'road route')
          ];
    for (const attempt of plan) {
      try {
        return await attempt();
      } catch (e) { /* try next router */ }
    }
    return { coords: points.slice(), how: 'straight line (routing unavailable)', breakdown: null, fallbackElev: null };
  }

  async function elevations(coords) {
    const lat = coords.map((c) => c[0].toFixed(5)).join(',');
    const lon = coords.map((c) => c[1].toFixed(5)).join(',');
    const j = await fetchJSON(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`, 15000);
    if (!j.elevation || j.elevation.length !== coords.length) throw new Error('Elevation service returned no data');
    return j.elevation;
  }

  function computeGrades(r) {
    const n = r.coords.length;
    const spacing = r.total / (n - 1);
    // Scale DEM smoothing to point spacing so long routes (~50 m/pt) don't smear hills over 250 m
    const sWin = spacing < 18 ? 2 : spacing < 35 ? 1 : 0;
    const e = sWin === 0
      ? r.elev.slice()
      : r.elev.map((_, i) => {
          const w = r.elev.slice(Math.max(0, i - sWin), Math.min(n, i + sWin + 1));
          return w.reduce((a, b) => a + b, 0) / w.length;
        });
    r.elevS = e;
    r.grades = [];
    if (spacing >= 35) {
      for (let i = 0; i < n - 1; i++) {
        r.grades.push(((e[i + 1] - e[i]) / Math.max(1, r.dist[i + 1] - r.dist[i])) * 100);
      }
    } else {
      const k = Math.max(1, Math.round(25 / spacing));
      for (let i = 0; i < n - 1; i++) {
        const a = Math.max(0, i + 1 - k), b = Math.min(n - 1, i + k);
        r.grades.push(((e[b] - e[a]) / Math.max(1, r.dist[b] - r.dist[a])) * 100);
      }
    }
    let climb = 0;
    for (let i = 1; i < n; i++) climb += Math.max(0, e[i] - e[i - 1]);
    r.climb = climb;
    r.avgPct = ((e[n - 1] - e[0]) / r.total) * 100;
    r.maxPct = Math.max(...r.grades);
  }

  async function analyse() {
    if (pts.length < 2) return;
    const mySeq = ++reqSeq;
    $('mapResult').innerHTML = '<div class="card">⏳ Finding route and looking up elevations…</div>';
    try {
      const rc = await routeCoords(pts);
      if (mySeq !== reqSeq) return;
      const r = resample(rc.coords, 100);
      if (r.total > 25000) throw new Error('Route is longer than 25 km – pick a shorter stretch.');
      try {
        r.elev = await elevations(r.coords);
      } catch (elevErr) {
        if (rc.fallbackElev && rc.fallbackElev.length === rc.coords.length) {
          r.elev = resampleElev(rc.coords, rc.fallbackElev, r.dist);
        } else {
          throw elevErr;
        }
      }
      if (mySeq !== reqSeq) return;
      r.elev = r.elev.map((v) => (Number.isFinite(v) ? v : 0));
      r.how = rc.how;
      r.breakdown = rc.breakdown;
      route = r;
      computeGrades(route);
      draw();
      renderResult();
      $('mapHint').innerHTML = 'Done – hover the coloured route for gradients, drag Start/Finish to adjust, or click the map for a new route.';
    } catch (e) {
      if (mySeq !== reqSeq) return;
      $('mapResult').innerHTML = `<div class="card warn">Couldn't analyse this route: ${Viz.esc(e.message)}. Check your internet connection and try again, or enter a known gradient below.</div>${manualForm()}`;
      bindManual();
    }
  }

  function resampleElev(coords, elevs, targetDist) {
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
    let j = 0;
    return targetDist.map((d) => {
      while (j < cum.length - 2 && cum[j + 1] < d) j++;
      const seg = cum[j + 1] - cum[j] || 1;
      const f = Math.min(1, Math.max(0, (d - cum[j]) / seg));
      return elevs[j] + (elevs[j + 1] - elevs[j]) * f;
    });
  }

  function draw() {
    if (pinMarker) { pinMarker.remove(); pinMarker = null; }
    selectedSeg = null;
    if (segLayer) segLayer.remove();
    segLayer = L.layerGroup().addTo(map);
    const r = route;
    for (let i = 0; i < r.coords.length - 1; i++) {
      const g = r.grades[i];
      L.polyline([r.coords[i], r.coords[i + 1]], { color: gradeColor(g), weight: 7, opacity: 0.9 })
        .bindTooltip(`${g >= 0 ? '↗' : '↘'} ${Math.abs(g).toFixed(1)}% (${Physics.pctToDeg(Math.abs(g)).toFixed(1)}°) at ${Math.round(r.dist[i])} m`)
        .addTo(segLayer);
    }
    map.fitBounds(L.latLngBounds(r.coords).pad(0.25));
  }

  function evaluate(b) {
    const r = route;
    const segs = r.grades.map((g, i) => {
      const deg = Physics.pctToDeg(Math.max(0, g));
      const e = App.effortAt(b, deg);
      const len = r.dist[i + 1] - r.dist[i];
      const kmh = e.level === 5 ? WALK_KMH : g < 0 ? Math.min(25, e.steadyKmh || 25) : Math.max(Physics.MIN_RIDE_KMH, e.steadyKmh);
      return { e, len, sec: (len / 1000 / kmh) * 3600 };
    });
    const byLevel = [0, 0, 0, 0, 0, 0];
    segs.forEach((s) => (byLevel[s.e.level] += s.len));
    const worst = segs.reduce((a, s) => (s.e.level > a.e.level || (s.e.level === a.e.level && s.e.riderW > a.e.riderW) ? s : a), segs[0]);
    const worstIdx = segs.indexOf(worst);
    return { segs, byLevel, worst, worstIdx, time: segs.reduce((a, s) => a + s.sec, 0), walkM: byLevel[5] };
  }

  function profileSVG(bikes, evals) {
    const r = route, W = 900, H = 230 + bikes.length * 40, ml = 124, mr = 14, mt = 14, ph = 170;
    const pw = W - ml - mr;
    const eMin = Math.min(...r.elevS), eMax = Math.max(...r.elevS);
    // keep vertical exaggeration honest-ish: at least 20 m range
    const span = Math.max(20, eMax - eMin);
    const X = (d) => ml + (d / r.total) * pw;
    const Y = (e) => mt + ph - ((e - eMin) / span) * ph;
    let s = `<svg id="profileSvg" class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Elevation profile – click any bar to locate on map">`;
    for (let i = 0; i < r.coords.length - 1; i++) {
      s += `<polygon class="prof-seg" data-seg="${i}" points="${X(r.dist[i])},${mt + ph} ${X(r.dist[i])},${Y(r.elevS[i])} ${X(r.dist[i + 1])},${Y(r.elevS[i + 1])} ${X(r.dist[i + 1])},${mt + ph}" fill="${gradeColor(r.grades[i])}" opacity=".85"><title>${Math.round(r.dist[i])} m · ${r.grades[i].toFixed(1)}% (click to show on map)</title></polygon>`;
    }
    s += `<polyline points="${r.elevS.map((e, i) => `${X(r.dist[i])},${Y(e)}`).join(' ')}" fill="none" stroke="#333" stroke-width="2" pointer-events="none"/>`;
    s += `<line x1="${ml}" x2="${ml + pw}" y1="${mt + ph}" y2="${mt + ph}" class="axis"/>`;
    s += `<text x="${ml - 6}" y="${mt + 10}" text-anchor="end" class="tick">${Math.round(eMin + span)} m</text><text x="${ml - 6}" y="${mt + ph}" text-anchor="end" class="tick">${Math.round(eMin)} m</text>`;
    const step = r.total > 8000 ? 2000 : r.total > 3000 ? 1000 : r.total > 1500 ? 500 : r.total > 600 ? 200 : 100;
    for (let d = 0; d <= r.total; d += step) s += `<text x="${X(d)}" y="${mt + ph + 14}" text-anchor="middle" class="tick">${d >= 1000 ? (d / 1000).toFixed(d % 1000 ? 1 : 0) + ' km' : d + ' m'}</text>`;
    const mi = r.grades.indexOf(r.maxPct);
    s += `<text x="${X(r.dist[mi])}" y="${Y(r.elevS[mi]) - 8}" text-anchor="middle" font-size="12" font-weight="700" pointer-events="none">▼ ${r.maxPct.toFixed(1)}%</text>`;
    bikes.forEach((b, k) => {
      const y = mt + ph + 26 + k * 40;
      s += `<text x="${ml - 6}" y="${y + 20}" text-anchor="end" font-size="11" font-weight="700" fill="${b.color}">${Viz.esc(b.short)}</text>`;
      evals[k].segs.forEach((sg, i) => {
        s += `<rect class="prof-seg" data-seg="${i}" x="${X(r.dist[i])}" y="${y + 6}" width="${Math.max(0.5, X(r.dist[i + 1]) - X(r.dist[i]) + 0.3)}" height="20" fill="${sg.e.color}"><title>${b.short}: ${sg.e.label} – ${r.grades[i].toFixed(1)}% (click to show on map)</title></rect>`;
      });
      const wx = X((r.dist[evals[k].worstIdx] + r.dist[evals[k].worstIdx + 1]) / 2);
      s += `<g pointer-events="none" transform="translate(${Math.min(W - 40, Math.max(ml, wx - 17))} ${y - 2})">${Viz.faceSVG(evals[k].worst.e.level, 34, 'Hardest part: ' + evals[k].worst.e.label)}</g>`;
    });
    const cx = selectedSeg != null && selectedSeg < r.grades.length ? X((r.dist[selectedSeg] + r.dist[selectedSeg + 1]) / 2) : -10;
    s += `<line id="profCursor" x1="${cx}" x2="${cx}" y1="${mt}" y2="${H - 8}" stroke="#111" stroke-width="2" stroke-dasharray="4 3" pointer-events="none" visibility="${selectedSeg != null ? 'visible' : 'hidden'}"/>`;
    return s + '</svg>';
  }

  function highlightSegment(idx, pan) {
    if (!route || !map || idx < 0 || idx >= route.grades.length) return;
    selectedSeg = idx;
    const r = route;
    const mid = [(r.coords[idx][0] + r.coords[idx + 1][0]) / 2, (r.coords[idx][1] + r.coords[idx + 1][1]) / 2];
    const distM = (r.dist[idx] + r.dist[idx + 1]) / 2;
    const elevM = (r.elevS[idx] + r.elevS[idx + 1]) / 2;
    const g = r.grades[idx];
    const deg = Physics.pctToDeg(Math.abs(g));
    const bikes = App.pair();
    const lines = bikes.map((b) => {
      const e = App.effortAt(b, g > 0 ? deg : 0);
      return `<span style="color:${b.color};font-weight:700">${Viz.esc(b.short)}</span>: <b style="color:${e.color}">${e.label}</b> (~${Math.round(e.riderW)} W)`;
    });
    const distTxt = distM >= 1000 ? `${(distM / 1000).toFixed(2)} km` : `${Math.round(distM)} m`;
    const html = `<b>${distTxt}</b> · ${Math.round(elevM)} m elev · <b>${g >= 0 ? '↗' : '↘'} ${Math.abs(g).toFixed(1)}% (${deg.toFixed(1)}°)</b><br>${lines.join('<br>')}`;
    if (!pinMarker) {
      const pinIcon = L.divIcon({
        className: '',
        html: '<div class="map-pin" aria-label="Selected profile location"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 22],
        popupAnchor: [0, -22]
      });
      pinMarker = L.marker(mid, { icon: pinIcon, zIndexOffset: 900 }).addTo(map);
    } else {
      pinMarker.setLatLng(mid);
    }
    pinMarker.bindPopup(html, { closeButton: true, autoPan: false }).openPopup();
    if (pan) map.panTo(mid, { animate: true });
    const cur = $('profCursor');
    if (cur) {
      const ml = 124, pw = 900 - ml - 14;
      const cx = ml + (distM / r.total) * pw;
      cur.setAttribute('x1', cx);
      cur.setAttribute('x2', cx);
      cur.setAttribute('visibility', 'visible');
    }
  }

  function manualForm() {
    return `<div class="card"><h3>Already know the gradient?</h3><form id="manualForm" class="search" style="max-width:420px"><input id="manualPct" type="number" min="0" max="100" step="0.5" placeholder="e.g. 12 (%)" aria-label="Gradient in percent" /><button class="primary">Race it</button></form><p class="hint">Road signs in Australia show gradient in % (e.g. “Steep descent 12%”). 12% ≈ 6.8°.</p></div>`;
  }

  function bindManual() {
    const f = $('manualForm');
    if (f) f.onsubmit = (ev) => {
      ev.preventDefault();
      const p = parseFloat($('manualPct').value);
      if (isFinite(p) && p >= 0) App.useGradient(Physics.pctToDeg(p));
    };
  }

  function renderResult() {
    if (!route) {
      $('mapResult').innerHTML = manualForm();
      bindManual();
      if (App.refreshVerdict) App.refreshVerdict();
      return;
    }
    const r = route;
    const bikes = App.pair();
    const evals = bikes.map(evaluate);
    const maxDeg = Physics.pctToDeg(Math.max(0, r.maxPct));
    const mm = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
    const lenTxt = r.total >= 1000 ? `${(r.total / 1000).toFixed(2)} km` : `${Math.round(r.total)} m`;
    let bdTxt = '';
    if (r.breakdown) {
      const sum = r.breakdown.pathM + r.breakdown.roadM;
      const pathPct = Math.round((r.breakdown.pathM / sum) * 100);
      bdTxt = ` · <b>${pathPct}%</b> bike/shared paths`;
      if (r.breakdown.unpavedM > 50) bdTxt += ` (${Math.round(r.breakdown.unpavedM)} m unpaved)`;
    }
    let h = `<div class="card"><h3>Hill profile</h3><p class="summary-line">Length <b>${lenTxt}</b> · climb <b>${Math.round(r.climb)} m</b> · average <b>${r.avgPct.toFixed(1)}%</b> · steepest ~50 m section <b>${r.maxPct.toFixed(1)}% (${maxDeg.toFixed(1)}°)</b>${bdTxt} <span class="hint">(${Viz.esc(r.how)})</span></p>`;
    h += `<p class="hint" style="margin-top:-4px">Effort bars below rated for: <b>${Viz.esc(App.setupSummary())}</b> (top profile shows fixed road gradient %). <b>Click any bar</b> to pin that spot on the map.</p>`;
    h += profileSVG(bikes, evals);
    h += `<div class="route-actions"><button class="primary" id="raceSteepest">🏁 Race both bikes on the steepest section (${maxDeg.toFixed(1)}°)</button>`;
    h += `<form id="saveRouteForm" class="save-route-form"><input id="routeNameInput" placeholder="Name this route (e.g. Manly → Seaforth)" aria-label="Route name" /><button class="primary" type="submit">💾 Save route</button></form></div>`;
    h += `<p class="hint">Elevation comes from a ~30–90 m resolution terrain model, so short steep pitches (driveways, a kink in the road) are smoothed out – real gradients can be steeper. If you know the signposted gradient, enter it below.</p></div>`;
    h += '<div class="grid2">';
    bikes.forEach((b, k) => {
      const ev = evals[k];
      const tot = r.total;
      h += `<div class="card" style="border-top:5px solid ${b.color}"><div style="display:flex;gap:10px;align-items:center">${Viz.faceSVG(ev.worst.e.level, 60)}<div><h3 style="margin:0">${Viz.esc(b.name)}</h3>Hardest part: <b style="color:${ev.worst.e.color}">${ev.worst.e.label}</b> (needs ~${Math.round(ev.worst.e.riderW)} W from you)<br>Time to the top ≈ <b>${mm(ev.time)}</b>${ev.walkM > 0 ? ` · walking ≈ <b>${Math.round(ev.walkM)} m</b>` : ''}</div></div>`;
      h += `<div class="strip" style="margin-top:10px">${ev.byLevel.map((m, l) => (m > 0 ? `<div style="flex:${m};background:${Physics.EFFORT[l].color}" title="${Physics.EFFORT[l].label}: ${Math.round(m)} m">${m / tot > 0.12 ? Physics.EFFORT[l].label : ''}</div>` : '')).join('')}</div>`;
      h += `<p class="hint">Share of the route by effort level.</p></div>`;
    });
    h += '</div>' + manualForm();
    $('mapResult').innerHTML = h;
    $('raceSteepest').onclick = () => App.useGradient(maxDeg);
    const srf = $('saveRouteForm');
    if (srf) {
      srf.onsubmit = (ev) => {
        ev.preventDefault();
        saveCurrentRoute($('routeNameInput').value.trim());
        $('routeNameInput').value = '';
      };
    }
    const pSvg = $('profileSvg');
    if (pSvg) {
      pSvg.onclick = (ev) => {
        const seg = ev.target.closest('[data-seg]');
        if (seg) highlightSegment(+seg.dataset.seg, true);
      };
    }
    if (selectedSeg != null && selectedSeg < r.grades.length) highlightSegment(selectedSeg, false);
    bindManual();
    if (App.refreshVerdict) App.refreshVerdict();
  }

  function makeMarker(latlng, idx) {
    const isStart = idx === 0;
    const icon = L.divIcon({
      className: '',
      html: `<div class="map-dot" style="background:${isStart ? '#2a9d8f' : '#e63946'}"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9]
    });
    const m = L.marker(latlng, { icon, draggable: true })
      .bindTooltip(isStart ? 'Start' : 'Finish', { permanent: true, direction: 'top', offset: [0, -10] })
      .addTo(map);
    m.on('dragend', () => {
      const ll = m.getLatLng();
      pts[idx] = [ll.lat, ll.lng];
      if (App.syncUrl) App.syncUrl();
      if (pts.length === 2) analyse();
    });
    return m;
  }

  function setPoint(latlng) {
    if (pts.length >= 2) clear();
    const idx = pts.length;
    pts.push([latlng.lat, latlng.lng]);
    if (map) markers.push(makeMarker(latlng, idx));
    if (App.syncUrl) App.syncUrl();
    $('mapHint').innerHTML = idx === 0 ? 'Now click the <b>finish</b> (top of the hill).' : 'Analysing…';
    if (pts.length === 2) analyse();
  }

  function saveCurrentRoute(name) {
    if (!route || pts.length < 2) return;
    const lenTxt = route.total >= 1000 ? `${(route.total / 1000).toFixed(1)} km` : `${Math.round(route.total)} m`;
    const label = name || `Route (${lenTxt}, ${Math.round(route.climb)} m climb)`;
    const list = readSavedRoutes();
    const id = 'rt-' + Date.now();
    const entry = {
      id,
      name: label,
      from: pts[0].slice(),
      to: pts[1].slice(),
      routeMode: $('routeMode') ? $('routeMode').value : 'trekking',
      lenTxt,
      climb: Math.round(route.climb),
      maxPct: +route.maxPct.toFixed(1),
      cached: {
        coords: route.coords,
        dist: route.dist,
        total: route.total,
        elev: route.elev,
        how: route.how,
        breakdown: route.breakdown || null
      }
    };
    list.unshift(entry);
    writeSavedRoutes(list.slice(0, 25));
    activeRouteId = id;
    renderSavedRoutes();
    $('mapHint').innerHTML = `Saved <b>${Viz.esc(label)}</b> in your browser. Click it anytime above to view the map &amp; chart.`;
  }

  function toLatLngPair(p) {
    if (Array.isArray(p) && p.length >= 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1])) return [+p[0], +p[1]];
    if (p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng)) return [+p.lat, +p.lng];
    return null;
  }

  function loadSavedRoute(id) {
    const item = readSavedRoutes().find((x) => x.id === id);
    if (!item) return;
    const fromLL = toLatLngPair(item.from);
    const toLL = toLatLngPair(item.to);
    if (!fromLL || !toLL) return;
    reqSeq++;
    pendingPts = null;
    if (App.showTab) App.showTab('map');
    if (App.closeDrawer) App.closeDrawer();
    if (!map) show();
    if ($('routeMode') && item.routeMode) $('routeMode').value = item.routeMode;
    clear(true);
    activeRouteId = id;
    pts = [fromLL, toLL];
    if (map) {
      map.invalidateSize();
      markers = pts.map((p, i) => makeMarker({ lat: p[0], lng: p[1] }, i));
    }
    if (App.syncUrl) App.syncUrl();
    const c = item.cached;
    const validCache = c && Array.isArray(c.coords) && c.coords.length >= 2 && Array.isArray(c.elev) && c.elev.length === c.coords.length && Array.isArray(c.dist) && c.dist.length === c.coords.length && c.total > 0;
    let loadedFromCache = false;
    if (validCache) {
      try {
        route = JSON.parse(JSON.stringify(c));
        route.elev = route.elev.map((v) => (Number.isFinite(v) ? v : 0));
        computeGrades(route);
        if (map) {
          draw();
          setTimeout(() => { if (map && route) { map.invalidateSize(); map.fitBounds(L.latLngBounds(route.coords).pad(0.25)); } }, 100);
        }
        renderResult();
        $('mapHint').innerHTML = `Loaded saved route <b>${Viz.esc(item.name)}</b> – click any bar to pin on the map, or drag Start/Finish to adjust.`;
        loadedFromCache = true;
      } catch (err) {
        route = null;
      }
    }
    if (!loadedFromCache) analyse();
    renderSavedRoutes();
  }

  function loadRouteCoords(from, to, routeMode) {
    const fromLL = toLatLngPair(from);
    const toLL = toLatLngPair(to);
    if (!fromLL || !toLL) return;
    reqSeq++;
    pendingPts = null;
    if ($('routeMode') && routeMode) $('routeMode').value = routeMode;
    if (!map) {
      pendingPts = [fromLL, toLL];
      return;
    }
    clear(true);
    pts = [fromLL, toLL];
    markers = pts.map((p, i) => makeMarker({ lat: p[0], lng: p[1] }, i));
    if (App.syncUrl) App.syncUrl();
    analyse();
  }

  function deleteSavedRoute(id) {
    const list = readSavedRoutes().filter((x) => x.id !== id);
    writeSavedRoutes(list);
    if (activeRouteId === id) activeRouteId = null;
    renderSavedRoutes();
  }

  function renderSavedRoutes() {
    const list = readSavedRoutes();
    const bar = $('savedRoutesBar');
    if (bar) {
      if (!list.length) {
        bar.innerHTML = '';
      } else {
        bar.innerHTML = `<span class="lbl">⭐ Saved routes:</span>` + list.map((x) =>
          `<span class="route-chip ${x.id === activeRouteId ? 'active' : ''}" data-route-id="${x.id}">` +
          `<button type="button" data-load-route="${x.id}" title="Load ${Viz.esc(x.name)}">${Viz.esc(x.name)}<span class="meta">${Viz.esc(x.lenTxt || '')}${x.maxPct != null ? ' · ' + x.maxPct + '% max' : ''}</span></button>` +
          `<button type="button" class="del" data-del-route="${x.id}" aria-label="Delete ${Viz.esc(x.name)}" title="Delete">×</button></span>`
        ).join('');
        bar.onclick = (ev) => {
          const del = ev.target.closest('[data-del-route]');
          if (del) { ev.stopPropagation(); deleteSavedRoute(del.dataset.delRoute); return; }
          const load = ev.target.closest('[data-load-route]');
          if (load) { loadSavedRoute(load.dataset.loadRoute); return; }
          const chip = ev.target.closest('.route-chip[data-route-id]');
          if (chip) loadSavedRoute(chip.dataset.routeId);
        };
      }
    }
    const side = $('savedRoutesSide');
    if (side) {
      if (!list.length) {
        side.innerHTML = '<li class="hint" style="margin:2px 0">No saved routes yet. Plot a route in Routes &amp; Map to save it.</li>';
      } else {
        side.innerHTML = list.map((x) =>
          `<li><button type="button" class="load-btn" data-load-route="${x.id}" title="View ${Viz.esc(x.name)} on map">${Viz.esc(x.name)} (${Viz.esc(x.lenTxt || '')})</button>` +
          `<button type="button" class="del-btn" data-del-route="${x.id}" aria-label="Delete ${Viz.esc(x.name)}" title="Delete">×</button></li>`
        ).join('');
        side.onclick = (ev) => {
          const del = ev.target.closest('[data-del-route]');
          if (del) { ev.stopPropagation(); deleteSavedRoute(del.dataset.delRoute); return; }
          const load = ev.target.closest('[data-load-route]');
          if (load) loadSavedRoute(load.dataset.loadRoute);
        };
      }
    }
  }

  function clear(silent) {
    reqSeq++;
    pts = [];
    markers.forEach((m) => m.remove());
    markers = [];
    if (segLayer) segLayer.remove();
    segLayer = null;
    if (pinMarker) { pinMarker.remove(); pinMarker = null; }
    selectedSeg = null;
    route = null;
    activeRouteId = null;
    if (!silent) {
      if (App.syncUrl) App.syncUrl();
      $('mapHint').innerHTML = 'Click the <b>start</b> (bottom) and <b>finish</b> (top) on the map. Uses OpenStreetMap bike paths, shared footpaths &amp; bush tracks; drag markers to adjust.';
      renderResult();
      renderSavedRoutes();
    }
  }

  function reverse() {
    if (!route) return;
    ['coords', 'elev'].forEach((k) => route[k].reverse());
    route.dist = route.dist.map((d) => route.total - d).reverse();
    pts.reverse();
    markers.forEach((m) => m.remove());
    markers = pts.map((p, i) => makeMarker(p, i));
    if (App.syncUrl) App.syncUrl();
    computeGrades(route);
    draw();
    renderResult();
  }

  function parseGPX(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Invalid GPX / XML file.');
    let nodes = [...doc.getElementsByTagName('trkpt')];
    if (!nodes.length) nodes = [...doc.getElementsByTagName('rtept')];
    if (nodes.length < 2) throw new Error('GPX file contains fewer than 2 track or route points.');
    const coords = [];
    const elevs = [];
    let hasElevCount = 0;
    for (const pt of nodes) {
      const lat = parseFloat(pt.getAttribute('lat'));
      const lon = parseFloat(pt.getAttribute('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      coords.push([lat, lon]);
      const eleEl = pt.getElementsByTagName('ele')[0];
      const ele = eleEl ? parseFloat(eleEl.textContent) : NaN;
      if (Number.isFinite(ele)) {
        elevs.push(ele);
        hasElevCount++;
      } else {
        elevs.push(null);
      }
    }
    if (coords.length < 2) throw new Error('GPX file has fewer than 2 valid coordinates.');
    const nameEl = doc.querySelector('trk > name, rte > name, metadata > name');
    const name = nameEl ? nameEl.textContent.trim() : '';
    const hasElev = hasElevCount >= coords.length * 0.9;
    return { coords, elevs: hasElev ? elevs : null, name };
  }

  async function importGPX(xmlText, fileName) {
    const mySeq = ++reqSeq;
    pendingPts = null;
    if (App.showTab) App.showTab('map');
    if (!map) show();
    $('mapResult').innerHTML = '<div class="card">⏳ Importing GPX track…</div>';
    try {
      const parsed = parseGPX(xmlText);
      const maxPts = parsed.elevs ? 150 : 100;
      const r = resample(parsed.coords, maxPts);
      if (r.total < 5) throw new Error('GPX route is too short.');
      if (parsed.elevs) {
        // Fill any rare missing elevation from neighbours before resampling
        let last = parsed.elevs.find((v) => Number.isFinite(v)) || 0;
        const clean = parsed.elevs.map((v) => { if (Number.isFinite(v)) { last = v; return v; } return last; });
        r.elev = resampleElev(parsed.coords, clean, r.dist);
      } else {
        r.elev = await elevations(r.coords);
        if (mySeq !== reqSeq) return;
      }
      r.elev = r.elev.map((v) => (Number.isFinite(v) ? v : 0));
      r.how = parsed.elevs ? 'Strava / GPX file (embedded elevation)' : 'GPX file (Open-Meteo elevation)';
      r.breakdown = null;
      clear(true);
      pts = [r.coords[0].slice(), r.coords[r.coords.length - 1].slice()];
      if (map) {
        map.invalidateSize();
        markers = pts.map((p, i) => makeMarker({ lat: p[0], lng: p[1] }, i));
      }
      route = r;
      computeGrades(route);
      if (map) {
        draw();
        setTimeout(() => { if (map && route) { map.invalidateSize(); map.fitBounds(L.latLngBounds(route.coords).pad(0.2)); } }, 100);
      }
      renderResult();
      const suggested = parsed.name || (fileName ? fileName.replace(/\.gpx$/i, '') : '');
      if (suggested && $('routeNameInput')) $('routeNameInput').value = suggested;
      $('mapHint').innerHTML = `Imported GPX${suggested ? ` <b>${Viz.esc(suggested)}</b>` : ''} – click any bar on the chart to pin it on the map, or click <b>Save route</b> to keep it in your browser.`;
    } catch (e) {
      if (mySeq !== reqSeq) return;
      $('mapResult').innerHTML = `<div class="card warn">Couldn't import GPX: ${Viz.esc(e.message)}</div>${manualForm()}`;
      bindManual();
    }
  }

  function handleGPXFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => importGPX(String(reader.result || ''), file.name);
    reader.onerror = () => { $('mapHint').textContent = 'Could not read that GPX file.'; };
    reader.readAsText(file);
  }

  function init() {
    $('clearBtn').onclick = () => clear(false);
    $('reverseBtn').onclick = reverse;
    if ($('gpxBtn') && $('gpxInput')) {
      $('gpxBtn').onclick = () => $('gpxInput').click();
      $('gpxInput').onchange = (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (f) handleGPXFile(f);
        ev.target.value = '';
      };
    }
    const mapEl = $('map');
    if (mapEl) {
      mapEl.ondragover = (ev) => { ev.preventDefault(); };
      mapEl.ondrop = (ev) => {
        ev.preventDefault();
        const f = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        if (f && /\.gpx$/i.test(f.name)) handleGPXFile(f);
      };
    }
    if ($('routeMode')) $('routeMode').onchange = () => {
      if (App.syncUrl) App.syncUrl();
      if (pts.length === 2) analyse();
    };
    $('searchForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const q = $('searchInput').value.trim();
      if (!q || !map) return;
      try {
        const j = await fetchJSON(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`);
        if (j[0]) map.setView([+j[0].lat, +j[0].lon], 17);
        else $('mapHint').textContent = 'No match found – try adding the suburb or state.';
      } catch (e) {
        $('mapHint').textContent = 'Search unavailable right now.';
      }
    };
    $('locBtn').onclick = () => {
      if (!navigator.geolocation || !map) return;
      navigator.geolocation.getCurrentPosition((p) => map.setView([p.coords.latitude, p.coords.longitude], 17), () => ($('mapHint').textContent = 'Location permission denied.'));
    };
    renderResult();
    renderSavedRoutes();
  }

  let pendingPts = null;

  function show() {
    if (typeof L === 'undefined') {
      $('map').innerHTML = '<div class="card warn">The map library could not load (are you offline?). You can still enter a known gradient below.</div>';
      return;
    }
    if (!map) {
      map = L.map('map').setView([-33.8915, 151.2767], 15);
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors'
      });
      const cyclosm = L.tileLayer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap · CyclOSM'
      });
      osm.addTo(map);
      L.control.layers({ 'Street map (OSM)': osm, 'Bike paths (CyclOSM)': cyclosm }, null, { position: 'topright' }).addTo(map);
      map.on('click', (e) => setPoint(e.latlng));
      const legend = L.control({ position: 'bottomright' });
      legend.onAdd = () => {
        const d = L.DomUtil.create('div', 'map-legend');
        let lo = 0;
        d.innerHTML = '<b>Gradient</b><br>' + GRADE_COLORS.map(([max, c]) => { const t = `<i style="background:${c}"></i>${max === Infinity ? '≥ ' + lo : lo + '–' + max}%`; lo = max; return t; }).join('<br>');
        return d;
      };
      legend.addTo(map);
      // Centre on the user's current location on first load when no shared route is pending
      if (!pendingPts && pts.length === 0 && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (p) => {
            if (pts.length === 0 && !route) map.setView([p.coords.latitude, p.coords.longitude], 15);
          },
          () => { /* keep default view silently if denied/unavailable */ },
          { timeout: 8000, maximumAge: 300000 }
        );
      }
    }
    setTimeout(() => {
      map.invalidateSize();
      if (pendingPts && pendingPts.length === 2) {
        const pairPts = pendingPts;
        pendingPts = null;
        clear();
        pts = pairPts.map((p) => p.slice());
        markers = pts.map((p, i) => makeMarker({ lat: p[0], lng: p[1] }, i));
        if (App.syncUrl) App.syncUrl();
        analyse();
      }
    }, 80);
  }

  function getUrlState() {
    const out = {};
    if ($('routeMode') && $('routeMode').value !== 'trekking') out.route = $('routeMode').value;
    const p = pendingPts || pts;
    if (p.length >= 1) out.from = `${p[0][0].toFixed(5)},${p[0][1].toFixed(5)}`;
    if (p.length >= 2) out.to = `${p[1][0].toFixed(5)},${p[1][1].toFixed(5)}`;
    return out;
  }

  function applyUrlState(params) {
    const rm = params.get('route');
    if (rm && $('routeMode') && [...$('routeMode').options].some((o) => o.value === rm)) $('routeMode').value = rm;
    const parseLL = (s) => {
      if (!s) return null;
      const parts = s.split(',').map(Number);
      return parts.length === 2 && parts.every(isFinite) ? parts : null;
    };
    const f = parseLL(params.get('from'));
    const t = parseLL(params.get('to'));
    if (f && t) pendingPts = [f, t];
  }

  function getActiveRoute() {
    if (!route) return null;
    const maxPct = Math.max(0, route.maxPct);
    return { total: route.total, climb: route.climb, maxPct, maxDeg: Physics.pctToDeg(maxPct) };
  }

  function refresh() {
    if (route) renderResult();
  }

  return { init, show, refresh, getActiveRoute, loadRouteCoords, importGPX, getUrlState, applyUrlState, addPoint: (lat, lng) => setPoint({ lat, lng }), _test: { resample, haversine, computeGrades, parseGPX } };
})();
