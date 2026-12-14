/* global Bikes, Physics, Viz, MapTool */
(function () {
  const $ = (id) => document.getElementById(id);
  const P = Physics, V = Viz;
  const GRADIENTS = [0, 3, 5, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45];
  const REFERENCES = [
    { deg: 2.9, label: '5% gentle' },
    { deg: 5.7, label: '10% steep street' },
    { deg: 11.3, label: '20% very steep' },
    { deg: 19.3, label: 'Baldwin St (NZ) max' }
  ];

  // Editable working copy of the catalogue
  const catalog = JSON.parse(JSON.stringify(Bikes.CATALOG));
  const original = JSON.parse(JSON.stringify(Bikes.CATALOG));

  const allModels = () => catalog.flatMap((b) => b.models);
  const rawBike = (id) => allModels().find((m) => m.id === id);
  const state = {
    brand: 'all',
    enOnly: false,
    motorFilter: 'all',
    aId: (rawBike('scrambler-v3-en15194') || allModels()[0]).id,
    bId: (rawBike('aventon-aventure-3') || allModels()[1] || allModels()[0]).id,
    riders: 1, w1: 85, w2: 65, cargo: 0, fitness: 100, surface: 'dry', drive: 'pedal', mode: 'class3',
    gradient: 10, playSpeed: 2, tab: 'race'
  };
  let hydrating = false;

  const matchesFilter = (m) => {
    if (state.enOnly && !/EN\s*15194/i.test(m.standard || '')) return false;
    if (state.motorFilter !== 'all') {
      const target = +state.motorFilter;
      if (target >= 1000) {
        if (m.ratedW < 1000) return false;
      } else if (m.ratedW !== target) {
        return false;
      }
    }
    return true;
  };
  const models = () => (state.brand === 'all' ? allModels() : catalog[state.brand].models).filter(matchesFilter);
  const bike = (id) => P.applyMode(rawBike(id), state.mode);
  const pair = () => [bike(state.aId), bike(state.bId)];
  const riderList = () => (state.riders === 2 ? [state.w1, state.w2] : [state.w1]);
  const setupFor = (b, over) => P.makeSetup(b, Object.assign({ riders: riderList(), cargoKg: state.cargo, fitnessW: state.fitness, surface: state.surface }, over || {}));
  const setupSummary = () => {
    const s = setupFor(pair()[0]);
    const who = state.riders === 2 ? `2 people (${s.payloadKg} kg)` : `1 person (${s.payloadKg} kg)`;
    return `${who} · ${state.fitness} W fitness · ${P.SURFACES[state.surface].label.toLowerCase()}`;
  };
  const fmt = (x, d = 0) => (x == null || !isFinite(x) ? '–' : Number(x).toFixed(d));
  const pctTxt = (deg) => `${fmt(P.degToPct(deg), deg < 10 ? 1 : 0)}%`;
  const pill = (e) => `<span class="pill" style="background:${e.color}">${V.faceSVG(e.level, 20)}${e.label}</span>`;

  const LAST_KEY = 'ebike_last_state_v1';
  const SAVED_COMPS_KEY = 'ebike_saved_bikes_v1';
  const readStorage = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || fallback; } catch (e) { return fallback; } };
  const writeStorage = (k, val) => { try { localStorage.setItem(k, JSON.stringify(val)); } catch (e) { /* ignore */ } };

  /* ---------------- URL state (shareable REST-style query params + localStorage auto-save) ---------------- */
  function loadFromUrl() {
    let qs = window.location.search;
    if (!qs) {
      try { qs = localStorage.getItem(LAST_KEY) || ''; } catch (e) { qs = ''; }
    }
    const q = new URLSearchParams(qs);
    const num = (k, lo, hi) => {
      const v = parseFloat(q.get(k));
      return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;
    };
    const bParam = q.get('brand');
    if (bParam === 'all') state.brand = 'all';
    else if (bParam != null) {
      const idx = catalog.findIndex((c, i) => String(i) === bParam || c.brand.toLowerCase() === bParam.toLowerCase());
      if (idx >= 0) state.brand = idx;
    }
    if (q.get('en') === '1' || q.get('en') === 'true') state.enOnly = true;
    const wf = q.get('watts');
    if (wf && ['all', '250', '500', '750', '1000'].includes(wf)) state.motorFilter = wf;
    if (q.get('a') && rawBike(q.get('a'))) state.aId = q.get('a');
    if (q.get('b') && rawBike(q.get('b'))) state.bId = q.get('b');
    const r = num('riders', 1, 2);
    if (r != null) state.riders = Math.round(r);
    const w1 = num('w1', 40, 150); if (w1 != null) state.w1 = Math.round(w1);
    const w2 = num('w2', 20, 130); if (w2 != null) state.w2 = Math.round(w2);
    const cargo = num('cargo', 0, 40); if (cargo != null) state.cargo = Math.round(cargo);
    if (q.get('fitness') && [...$('fitness').options].some((o) => o.value === q.get('fitness'))) state.fitness = +q.get('fitness');
    if (q.get('surface') && P.SURFACES[q.get('surface')]) state.surface = q.get('surface');
    if (q.get('drive') === 'pedal' || q.get('drive') === 'throttle') state.drive = q.get('drive');
    if (q.get('mode')) state.mode = q.get('mode');
    const grad = num('grad', 0, 45); if (grad != null) state.gradient = Math.round(grad * 2) / 2;
    const validTabs = ['race', 'climb', 'matrix', 'map', 'range', 'specs'];
    if (validTabs.includes(q.get('tab'))) state.tab = q.get('tab');
    [['cruise', 10, 25], ['hillFrac', 0, 50], ['hillDeg', 1, 15], ['elec', 0.1, 0.6]].forEach(([id, lo, hi]) => {
      const v = num(id, lo, hi);
      if (v != null && $(id)) $(id).value = v;
    });
    return q;
  }

  function syncUrl() {
    if (hydrating || !window.history || !window.history.replaceState) return;
    const q = new URLSearchParams();
    q.set('a', state.aId);
    q.set('b', state.bId);
    if (state.brand !== 'all') q.set('brand', String(state.brand));
    if (state.enOnly) q.set('en', '1');
    if (state.motorFilter !== 'all') q.set('watts', state.motorFilter);
    q.set('riders', String(state.riders));
    q.set('w1', String(state.w1));
    if (state.riders === 2) q.set('w2', String(state.w2));
    if (state.cargo > 0) q.set('cargo', String(state.cargo));
    if (state.fitness !== 100) q.set('fitness', String(state.fitness));
    if (state.surface !== 'dry') q.set('surface', state.surface);
    if (state.drive !== 'pedal') q.set('drive', state.drive);
    if (!$('modeWrap').hidden && state.mode) q.set('mode', state.mode);
    if (state.gradient !== 10) q.set('grad', String(state.gradient));
    if (state.tab !== 'race') q.set('tab', state.tab);
    if ($('cruise') && $('cruise').value !== '22') q.set('cruise', $('cruise').value);
    if ($('hillFrac') && $('hillFrac').value !== '20') q.set('hillFrac', $('hillFrac').value);
    if ($('hillDeg') && $('hillDeg').value !== '5') q.set('hillDeg', $('hillDeg').value);
    if ($('elec') && $('elec').value !== '0.33') q.set('elec', $('elec').value);
    const ms = MapTool.getUrlState ? MapTool.getUrlState() : {};
    Object.entries(ms).forEach(([k, v]) => q.set(k, v));
    const qs = '?' + q.toString();
    try { localStorage.setItem(LAST_KEY, qs); } catch (e) { /* ignore */ }
    window.history.replaceState(null, '', window.location.pathname + qs);
  }

  function renderSavedComps() {
    const ul = $('savedComps');
    if (!ul) return;
    const list = readStorage(SAVED_COMPS_KEY, []);
    if (!list.length) {
      ul.innerHTML = '<li class="hint" style="margin:2px 0">No saved comparisons yet.</li>';
      return;
    }
    ul.innerHTML = list.map((item) =>
      `<li><button type="button" class="load-btn" data-load-comp="${item.id}" title="Load ${V.esc(item.name)}">${V.esc(item.name)}</button>` +
      `<button type="button" class="del-btn" data-del-comp="${item.id}" aria-label="Delete ${V.esc(item.name)}" title="Delete">×</button></li>`
    ).join('');
    ul.querySelectorAll('[data-load-comp]').forEach((b) => { b.onclick = () => loadSavedComp(b.dataset.loadComp); });
    ul.querySelectorAll('[data-del-comp]').forEach((b) => { b.onclick = () => deleteSavedComp(b.dataset.delComp); });
  }

  function saveCurrentComp() {
    const [A, B] = pair();
    const rawName = $('saveCompName') ? $('saveCompName').value.trim() : '';
    const name = rawName || `${A.short} vs ${B.short} (${state.riders === 2 ? '2p ' + (state.w1 + state.w2) : state.w1}kg)`;
    const list = readStorage(SAVED_COMPS_KEY, []);
    const ms = MapTool.getUrlState ? MapTool.getUrlState() : {};
    list.unshift({
      id: 'cmp-' + Date.now(),
      name,
      brand: state.brand,
      enOnly: state.enOnly,
      motorFilter: state.motorFilter,
      aId: state.aId,
      bId: state.bId,
      riders: state.riders,
      w1: state.w1,
      w2: state.w2,
      cargo: state.cargo,
      fitness: state.fitness,
      surface: state.surface,
      drive: state.drive,
      mode: state.mode,
      gradient: state.gradient,
      mapFrom: ms.from || null,
      mapTo: ms.to || null,
      mapRoute: ms.route || null
    });
    writeStorage(SAVED_COMPS_KEY, list.slice(0, 25));
    if ($('saveCompName')) $('saveCompName').value = '';
    renderSavedComps();
  }

  function loadSavedComp(id) {
    const item = readStorage(SAVED_COMPS_KEY, []).find((x) => x.id === id);
    if (!item) return;
    state.brand = item.brand === 'all' || catalog[item.brand] ? item.brand : 'all';
    state.enOnly = !!item.enOnly;
    state.motorFilter = item.motorFilter || 'all';
    if (rawBike(item.aId)) state.aId = item.aId;
    if (rawBike(item.bId)) state.bId = item.bId;
    state.riders = item.riders === 2 ? 2 : 1;
    state.w1 = item.w1 || 85;
    state.w2 = item.w2 || 65;
    state.cargo = item.cargo || 0;
    state.fitness = item.fitness || 100;
    state.surface = P.SURFACES[item.surface] ? item.surface : 'dry';
    state.drive = item.drive === 'throttle' ? 'throttle' : 'pedal';
    if (item.mode) state.mode = item.mode;
    if (isFinite(item.gradient)) state.gradient = item.gradient;

    $('brandSel').value = state.brand;
    if ($('enOnly')) $('enOnly').checked = state.enOnly;
    if ($('motorFilter')) $('motorFilter').value = state.motorFilter;
    document.querySelectorAll('[data-riders]').forEach((b) => {
      const on = +b.dataset.riders === state.riders;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
    [['w1', 'kg'], ['w2', 'kg'], ['cargo', 'kg']].forEach(([k, u]) => { $(k).value = state[k]; $(k + 'Out').textContent = `${state[k]} ${u}`; });
    $('fitness').value = String(state.fitness);
    $('surface').value = state.surface;
    $('drive').value = state.drive;
    $('gradSlider').value = String(state.gradient);
    fillBikeSelectors();
    renderAll();
    if (window._closeDrawer) window._closeDrawer();
    if (item.mapFrom && item.mapTo && MapTool.loadRouteCoords) {
      MapTool.loadRouteCoords(item.mapFrom.split(',').map(Number), item.mapTo.split(',').map(Number), item.mapRoute);
    }
  }

  function deleteSavedComp(id) {
    writeStorage(SAVED_COMPS_KEY, readStorage(SAVED_COMPS_KEY, []).filter((x) => x.id !== id));
    renderSavedComps();
  }

  /* ---------------- controls ---------------- */
  function initControls() {
    $('logoBike').innerHTML = V.bikeMarkup({ color: '#e9c46a', level: 0 });
    $('brandSel').innerHTML = `<option value="all">All brands</option>` + catalog.map((b, i) => `<option value="${i}">${V.esc(b.brand)}</option>`).join('');
    $('brandSel').value = state.brand;
    if ($('enOnly')) $('enOnly').checked = state.enOnly;
    if ($('motorFilter')) $('motorFilter').value = state.motorFilter;
    $('surface').innerHTML = Object.entries(P.SURFACES).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('');
    $('effortLegend').innerHTML = P.EFFORT.map((e) => `<li>${V.faceSVG(e.level, 34)}<span><b style="color:${e.color}">${e.label}</b>${e.desc}</span></li>`).join('');
    fillBikeSelectors();

    const onFilterChange = () => {
      const list = models();
      if (list.length) {
        if (!list.some((m) => m.id === state.aId)) state.aId = list[0].id;
        if (!list.some((m) => m.id === state.bId)) state.bId = (list.find((m) => m.id !== state.aId) || list[0]).id;
      }
      fillBikeSelectors();
      renderAll();
    };
    $('brandSel').onchange = (e) => {
      state.brand = e.target.value === 'all' ? 'all' : +e.target.value;
      onFilterChange();
    };
    if ($('enOnly')) $('enOnly').onchange = (e) => { state.enOnly = e.target.checked; onFilterChange(); };
    if ($('motorFilter')) $('motorFilter').onchange = (e) => { state.motorFilter = e.target.value; onFilterChange(); };
    $('bikeASel').onchange = (e) => { if (e.target.value) { state.aId = e.target.value; renderAll(); } };
    $('bikeBSel').onchange = (e) => { if (e.target.value) { state.bId = e.target.value; renderAll(); } };
    document.querySelectorAll('[data-riders]').forEach((btn) => {
      btn.onclick = () => {
        state.riders = +btn.dataset.riders;
        document.querySelectorAll('[data-riders]').forEach((b) => { b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', b === btn); });
        renderAll();
      };
    });
    const bindRange = (id, key, unit) => {
      const el = $(id);
      el.value = state[key];
      const upd = () => { state[key] = +el.value; $(id + 'Out').textContent = `${el.value} ${unit}`; };
      upd();
      el.oninput = () => { upd(); renderAll(); };
    };
    bindRange('w1', 'w1', 'kg');
    bindRange('w2', 'w2', 'kg');
    bindRange('cargo', 'cargo', 'kg');
    document.querySelectorAll('[data-riders]').forEach((b) => {
      const on = +b.dataset.riders === state.riders;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
    $('fitness').value = String(state.fitness);
    $('surface').value = state.surface;
    $('drive').value = state.drive;
    $('gradSlider').value = String(state.gradient);
    $('fitness').onchange = (e) => { state.fitness = +e.target.value; renderAll(); };
    $('surface').onchange = (e) => { state.surface = e.target.value; renderAll(); };
    $('drive').onchange = (e) => { state.drive = e.target.value; renderAll(); };
    $('modeSel').onchange = (e) => { state.mode = e.target.value; renderAll(); };
    const setDrawer = (open) => {
      if (!$('controlsPane')) return;
      $('controlsPane').classList.toggle('open', open);
      if ($('drawerBackdrop')) $('drawerBackdrop').hidden = !open;
      if ($('menuBtn')) $('menuBtn').setAttribute('aria-expanded', String(open));
      document.body.style.overflow = open ? 'hidden' : '';
    };
    window._closeDrawer = () => setDrawer(false);
    if ($('menuBtn')) $('menuBtn').onclick = () => setDrawer(!$('controlsPane').classList.contains('open'));
    if ($('drawerClose')) $('drawerClose').onclick = () => setDrawer(false);
    if ($('drawerBackdrop')) $('drawerBackdrop').onclick = () => setDrawer(false);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });
    if ($('filterToggle') && $('pickersBar')) {
      $('filterToggle').onclick = () => {
        const open = $('pickersBar').classList.toggle('filters-open');
        $('filterToggle').setAttribute('aria-expanded', String(open));
      };
    }
    if ($('saveCompBtn')) $('saveCompBtn').onclick = saveCurrentComp;
    if ($('saveCompName')) $('saveCompName').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); saveCurrentComp(); } };
    renderSavedComps();
    if ($('shareBtn')) {
      $('shareBtn').onclick = async () => {
        syncUrl();
        const url = window.location.href;
        try {
          await navigator.clipboard.writeText(url);
          $('shareBtn').textContent = '✓ Link copied';
          setTimeout(() => { $('shareBtn').textContent = '🔗 Share link'; }, 2000);
        } catch (err) {
          window.prompt('Copy this shareable link:', url);
        }
      };
    }

    $('gradBtns').innerHTML = GRADIENTS.map((g) => `<button data-g="${g}" class="${g > 20 ? 'unreal' : ''}">${g === 0 ? 'Flat' : g + '°'}<small>${g === 0 ? '0%' : pctTxt(g)}</small></button>`).join('');
    $('gradBtns').onclick = (e) => {
      const b = e.target.closest('button');
      if (b) setGradient(+b.dataset.g, true);
    };
    $('gradSlider').oninput = (e) => setGradient(+e.target.value, false);
    $('playBtn').onclick = () => race.play();
    $('playSpeed').onchange = (e) => { state.playSpeed = +e.target.value; };

    document.querySelectorAll('.tabs button').forEach((btn) => {
      btn.onclick = () => showTab(btn.dataset.tab);
    });

    ['cruise', 'hillFrac', 'hillDeg', 'elec'].forEach((id) => {
      const unit = { cruise: ' km/h', hillFrac: '%', hillDeg: '°', elec: ' $/kWh' }[id];
      const upd = () => { $(id + 'Out').textContent = $(id).value + unit; };
      upd();
      $(id).oninput = () => { upd(); renderRange(); syncUrl(); };
    });
  }

  function fillBikeSelectors() {
    const list = models();
    if ($('matchCount')) $('matchCount').textContent = `${list.length} ${list.length === 1 ? 'bike' : 'bikes'}`;
    let opts;
    if (!list.length) {
      opts = '<option value="" disabled selected>(No bikes match filters)</option>';
    } else if (state.brand === 'all') {
      opts = catalog
        .map((g) => {
          const ms = g.models.filter(matchesFilter);
          return ms.length ? `<optgroup label="${V.esc(g.brand)}">${ms.map((m) => `<option value="${m.id}">${V.esc(m.name)}</option>`).join('')}</optgroup>` : '';
        })
        .join('');
    } else {
      opts = list.map((m) => `<option value="${m.id}">${V.esc(m.name)}</option>`).join('');
    }
    $('bikeASel').innerHTML = opts;
    $('bikeBSel').innerHTML = opts;
    if (list.some((m) => m.id === state.aId)) $('bikeASel').value = state.aId;
    if (list.some((m) => m.id === state.bId)) $('bikeBSel').value = state.bId;
  }

  function showTab(name) {
    state.tab = name;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
    if (name === 'map') MapTool.show();
    renderVerdict();
    syncUrl();
  }

  function setGradient(deg, fromButton) {
    state.gradient = deg;
    if (fromButton) $('gradSlider').value = deg;
    renderVerdict();
    renderRace();
    syncUrl();
  }

  /* ---------------- verdict ---------------- */
  function renderVerdict() {
    const [A, B] = pair();
    const mapRoute = state.tab === 'map' && MapTool.getActiveRoute ? MapTool.getActiveRoute() : null;
    const deg = mapRoute ? mapRoute.maxDeg : state.gradient;
    const eA = P.effort(A, setupFor(A), deg), eB = P.effort(B, setupFor(B), deg);
    const s = setupFor(A);
    const who = state.riders === 2 ? `2 people (${s.payloadKg} kg incl. cargo)` : `1 adult (${s.payloadKg} kg incl. cargo)`;
    const card = (b, e) => `<div class="v-bike" style="border-color:${b.color}">${V.faceSVG(e.level, 56, e.label)}<div><div class="name">${V.esc(b.short)}</div><div class="lvl" style="color:${e.color}">${e.label}</div><small>${e.level < 5 ? `adds ~${fmt(e.riderW)} W pedalling · ~${fmt(e.steadyKmh)} km/h` : e.tractionLimited ? 'tyres lose grip – too steep' : `needs ~${fmt(e.riderW)} W from you`}</small></div></div>`;
    let rec;
    if (eA.level <= 2 && eB.level <= 2) {
      const [cheaper, pricier] = A.price <= B.price ? [A, B] : [B, A];
      const bothEN = /EN15194/.test(A.standard) && /EN15194/.test(B.standard);
      rec = bothEN
        ? `<b>Both bikes handle this comfortably</b> and both are EN15194 road‑legal. <b>${cheaper.short}</b> saves $${(pricier.price - cheaper.price).toLocaleString()}.`
        : `<b>Both bikes handle this comfortably.</b> <b>${cheaper.short}</b> is the cheaper${/EN15194/.test(cheaper.standard) ? ', road‑legal-everywhere' : ''} choice – the extra power of ${pricier.short} isn't needed for this hill.`;
    } else if (eA.level === eB.level) rec = `<b>Little difference here.</b> Both are rated “${eA.label}” – the hill, weight or surface is the limit, not the motor.`;
    else {
      const [lo, hi, eLo, eHi] = eA.level < eB.level ? [A, B, eA, eB] : [B, A, eB, eA];
      rec = eHi.level === 5
        ? `<b>${hi.short} will likely struggle</b> – expect to get off and push. <b>${lo.short}</b> gets up it (${eLo.label.toLowerCase()}).`
        : `<b>${hi.short} can do it but you'll work</b> (${eHi.label.toLowerCase()}, ~${fmt(eHi.riderW)} W). <b>${lo.short}</b> makes it ${eLo.label.toLowerCase()}.`;
    }
    if (eA.level === 5 && eB.level === 5) rec = `<b>Neither bike is likely to climb this</b> with this load – ${eA.tractionLimited ? 'the tyres run out of grip' : 'the motor plus your legs aren\'t enough'}. Plan to walk this section or choose a gentler route.`;
    const over = [A, B].filter((b) => setupFor(b).overloaded);
    if (over.length) rec += ` <br><span style="color:#b45309">⚠ Load exceeds the ${over[0].maxLoadKg} kg rating of ${over.map((b) => b.short).join(' & ')}.</span>`;
    const lenTxt = mapRoute ? (mapRoute.total >= 1000 ? `${(mapRoute.total / 1000).toFixed(2)} km` : `${Math.round(mapRoute.total)} m`) : '';
    const tag = mapRoute
      ? `Route on map (${lenTxt} · steepest ${mapRoute.maxPct.toFixed(1)}% / ${mapRoute.maxDeg.toFixed(1)}°) · ${who} · ${P.SURFACES[state.surface].label.toLowerCase()}`
      : `Take-off &amp; climb on ${deg === 0 ? 'flat road' : `${deg}° (${pctTxt(deg)})`} · ${who} · ${P.SURFACES[state.surface].label.toLowerCase()}`;
    $('verdict').innerHTML = `${card(A, eA)}${card(B, eB)}<div class="rec"><div class="tag">${tag}</div>${rec}</div>`;
  }

  /* ---------------- hill race ---------------- */
  const race = {
    sims: [], effs: [], bikes: [], raf: 0, geom: null,
    build() {
      cancelAnimationFrame(this.raf);
      const deg = state.gradient;
      this.bikes = pair();
      this.effs = this.bikes.map((b) => P.effort(b, setupFor(b), deg));
      // rider digs in as hard as needed on rideable hills, and gives a max short effort otherwise
      this.sims = this.bikes.map((b, i) => {
        const e = this.effs[i];
        const riderW = e.level < 5 ? Math.max(state.fitness, e.riderW * 1.05 + 5) : state.fitness * 1.6;
        return P.simulateTakeoff(b, setupFor(b), deg, { mode: state.drive, trackM: 100, maxT: 90, riderW });
      });
      const th = (deg * Math.PI) / 180;
      const laneH = 240, x0 = 70, avail = 105;
      const L = Math.min(830 / Math.cos(th), th > 0 ? avail / Math.sin(th) : Infinity);
      this.geom = { th, x0, L, laneH, pxPerM: L / 100 };
      let s = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfe3f5"/><stop offset="1" stop-color="#eef8fd"/></linearGradient>
        <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#00000014" stroke-width="4"/></pattern></defs>`;
      this.bikes.forEach((b, i) => {
        const y0 = i * laneH, base = y0 + laneH - 18;
        const x1 = x0 + L * Math.cos(th), y1 = base - L * Math.sin(th);
        s += `<rect x="0" y="${y0}" width="960" height="${laneH}" fill="url(#sky)"/>`;
        s += `<circle cx="900" cy="${y0 + 36}" r="18" fill="#ffd166" opacity=".8"/>`;
        s += `<polygon points="0,${base} ${x0},${base} ${x1},${y1} 960,${y1} 960,${y0 + laneH} 0,${y0 + laneH}" fill="#7fb069"/><polygon points="0,${base} ${x0},${base} ${x1},${y1} 960,${y1} 960,${y0 + laneH} 0,${y0 + laneH}" fill="url(#hatch)"/>`;
        s += `<polyline points="0,${base} ${x0},${base} ${x1},${y1} 960,${y1}" fill="none" stroke="#555" stroke-width="6"/>`;
        s += `<polyline points="0,${base} ${x0},${base} ${x1},${y1} 960,${y1}" fill="none" stroke="#fff" stroke-width="1.2" stroke-dasharray="10 10"/>`;
        for (let m = 25; m <= 100; m += 25) {
          const tx = x0 + m * this.geom.pxPerM * Math.cos(th), ty = base - m * this.geom.pxPerM * Math.sin(th);
          s += `<line x1="${tx}" y1="${ty}" x2="${tx + 8 * Math.sin(th)}" y2="${ty + 8 * Math.cos(th)}" stroke="#fff" stroke-width="2"/><text x="${tx + 14 * Math.sin(th)}" y="${ty + 18 * Math.cos(th) + 2}" font-size="10" fill="#fff" text-anchor="middle">${m} m</text>`;
        }
        s += `<g transform="translate(${x1} ${y1})"><line x1="0" y1="0" x2="0" y2="-40" stroke="#333" stroke-width="2"/><path d="M0 -40 h18 v12 h-18z" fill="#fff" stroke="#333"/><path d="M0 -40 h6 v6 h-6z M12 -40 h6 v6 h-6z M6 -34 h6 v6 h-6z" fill="#333"/></g>`;
        s += `<text x="950" y="${y0 + laneH - 4}" text-anchor="end" font-size="14" font-weight="700" fill="#fff">${V.esc(b.short)} · ${deg === 0 ? 'flat' : deg + '° / ' + pctTxt(deg)}</text>`;
        s += `<rect x="0" y="${y0}" width="6" height="${laneH}" fill="${b.color}"/>`;
        s += `<g id="rb${i}"></g><g id="stall${i}"></g>`;
      });
      $('raceSvg').setAttribute('viewBox', `0 0 960 ${laneH * 2}`);
      $('raceSvg').innerHTML = s;
      this.draw(0);
      renderRaceResults();
    },
    draw(t) {
      const g = this.geom;
      this.bikes.forEach((b, i) => {
        const sim = this.sims[i];
        const idx = Math.min(sim.samples.length - 1, Math.floor(t * 20));
        const smp = sim.samples[Math.max(0, idx)] || { x: 0, v: 0, t: 0, motorW: 0, riderW: 0 };
        const base = i * g.laneH + g.laneH - 18;
        const px = g.x0 + smp.x * g.pxPerM * Math.cos(g.th), py = base - smp.x * g.pxPerM * Math.sin(g.th);
        const done = idx >= sim.samples.length - 1 && t > 0;
        const lvl = sim.stalled && done ? 5 : this.effs[i].level;
        const crawl = !sim.stalled && done && this.effs[i].level === 5;
        const deg = (g.th * 180) / Math.PI;
        $('rb' + i).innerHTML = `<g transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${-deg}) scale(1.45)">${V.bikeMarkup({ color: b.color, riders: state.riders, level: lvl, crank: smp.x * 1.9 })}</g>`;
        const noThrottle = state.drive === 'throttle' && (!b.throttleOnlyMaxKmh || b.throttleOnlyMaxKmh <= 0);
        $('stall' + i).innerHTML = sim.stalled && done
          ? `<g transform="translate(${Math.min(px + 60, 640)} ${i * g.laneH + 30})"><rect width="310" height="44" rx="8" fill="#9b2c2c" opacity=".92"/><text x="12" y="19" fill="#fff" font-weight="700" font-size="14">${noThrottle ? 'No throttle fitted' : this.effs[i].tractionLimited ? 'Wheel spins – too steep for grip' : 'Stalled – get off and push'}</text><text x="12" y="36" fill="#ffd" font-size="12">${noThrottle ? 'Australian spec is pedal-assist only' : state.drive === 'throttle' ? 'No pedalling: motor alone can\'t hold this' : 'Motor + your legs can\'t keep it moving'}</text></g>`
          : crawl
            ? `<g transform="translate(20 ${i * g.laneH + 12})"><rect width="330" height="44" rx="8" fill="#9b2c2c" opacity=".92"/><text x="12" y="19" fill="#fff" font-weight="700" font-size="14">Made it – but only with an all-out effort</text><text x="12" y="36" fill="#ffd" font-size="12">~${fmt(this.effs[i].riderW)} W needed – most riders would get off and push</text></g>`
            : '';
        const liveId = i ? 'liveB' : 'liveA';
        $(liveId).style.borderColor = b.color;
        $(liveId).innerHTML = `<div class="top">${V.faceSVG(lvl, 52, P.EFFORT[lvl].label)}<div><div class="nm">${V.esc(b.short)}</div><div class="lv" style="color:${P.EFFORT[lvl].color}">${P.EFFORT[lvl].label}</div></div></div>
          <dl><dt>Time</dt><dd>${fmt(smp.t, 1)} s</dd><dt>Speed</dt><dd>${fmt(smp.v, 1)} km/h</dd><dt>Distance</dt><dd>${fmt(Math.min(smp.x, 100), 0)} m</dd><dt>Motor</dt><dd>${fmt(smp.motorW)} W</dd><dt>Your legs</dt><dd>${fmt(smp.riderW)} W</dd></dl>`;
      });
    },
    play() {
      cancelAnimationFrame(this.raf);
      const total = Math.max(...this.sims.map((s) => s.time)) + 0.3;
      const start = performance.now();
      const step = (now) => {
        const t = ((now - start) / 1000) * state.playSpeed;
        this.draw(Math.min(t, total));
        if (t < total) this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    }
  };

  function renderRace() {
    const deg = state.gradient;
    $('gradOut').textContent = `${deg}° (${pctTxt(deg)})`;
    document.querySelectorAll('#gradBtns button').forEach((b) => b.classList.toggle('active', +b.dataset.g === deg));
    $('gradHint').innerHTML = deg > 20
      ? `⚠ ${deg}° is a ${pctTxt(deg)} grade – steeper than any public road (the world's steepest street, Baldwin St NZ, peaks near 19° / 35%). Shown for comparison only.`
      : deg >= 10
        ? `${deg}° = ${pctTxt(deg)} grade – a very steep street. Most Australian residential streets are under 10% (≈6°); short driveways and ramps can reach 20–25% (11–14°).`
        : `${deg}° = ${pctTxt(deg)} grade. Hint: gradient % = rise ÷ run × 100. 10% ≈ 5.7°.`;
    race.build();
  }

  function renderRaceResults() {
    const [A, B] = race.bikes, [sA, sB] = race.sims, [eA, eB] = race.effs;
    const tm = (x) => (x == null ? '<span style="color:#9b2c2c">never</span>' : fmt(x, 1) + ' s');
    const better = (a, b, lowIsBetter) => {
      if (a == null || b == null || a === b) return ['', ''];
      return (lowIsBetter ? a < b : a > b) ? ['better', ''] : ['', 'better'];
    };
    const row = (label, a, b, va, vb, low) => {
      const [ca, cb] = better(va, vb, low);
      return `<tr><th>${label}</th><td class="${ca}">${a}</td><td class="${cb}">${b}</td></tr>`;
    };
    const finish = (s) => (s.finished ? s.time : null);
    let h = `<table class="cmp"><tr><th></th><th style="color:${A.color}">${V.esc(A.short)}</th><th style="color:${B.color}">${V.esc(B.short)}</th></tr>`;
    h += row('Gets going from standstill', sA.stalled && sA.distance < 1 ? '❌ No' : '✅ Yes', sB.stalled && sB.distance < 1 ? '❌ No' : '✅ Yes');
    h += row('0 → 6 km/h', tm(sA.t6), tm(sB.t6), sA.t6, sB.t6, true);
    h += row('0 → 15 km/h', tm(sA.t15), tm(sB.t15), sA.t15, sB.t15, true);
    h += row('0 → 25 km/h', tm(sA.t25), tm(sB.t25), sA.t25, sB.t25, true);
    h += row('Distance after 10 s', fmt(sA.x10s) + ' m', fmt(sB.x10s) + ' m', sA.x10s, sB.x10s, false);
    h += row('Time for 100 m', tm(finish(sA)), tm(finish(sB)), finish(sA), finish(sB), true);
    h += row('Steady climbing speed', eA.level < 5 ? fmt(eA.steadyKmh, 1) + ' km/h' : 'walk', eB.level < 5 ? fmt(eB.steadyKmh, 1) + ' km/h' : 'walk', eA.steadyKmh, eB.steadyKmh, false);
    h += row('Your pedal power to keep going', fmt(eA.riderW) + ' W', fmt(eB.riderW) + ' W', eA.riderW, eB.riderW, true);
    h += row('How it feels', pill(eA), pill(eB));
    const load = (b, e) => `${fmt(e.motorLoadPct)}% of ${b.ratedW} W${e.motorLoadPct > 110 ? ' <span title="Above continuous rating – fine for short hills, motor heats up on long climbs">🔥</span>' : ''}`;
    h += row('Motor load vs continuous rating', load(A, eA), load(B, eB));
    h += '</table>';
    const thrTxt = (b) => (!b.throttleOnlyMaxKmh ? 'no throttle (pedal assist only)' : `throttle limit ${b.throttleOnlyMaxKmh} km/h${b.throttleOnlyMaxKmh > 6 ? ' (private-property only above 6 km/h)' : ''}`);
    if (state.drive === 'throttle') h += `<p class="hint">Throttle-only: ${A.short} ${thrTxt(A)}; ${B.short} ${thrTxt(B)}.</p>`;
    $('raceTable').innerHTML = h;

    const tMax = Math.min(60, Math.max(10, ...race.sims.map((s) => s.time)));
    $('speedChart').innerHTML = V.lineChart({
      title: 'Speed vs time', xLabel: 'seconds from standstill', yLabel: 'km/h', xMax: Math.ceil(tMax), yMax: 30,
      series: race.sims.map((s, i) => ({ name: race.bikes[i].short, color: race.bikes[i].color, points: s.samples.filter((p) => p.t <= tMax).map((p) => [p.t, p.v]) })),
      bands: [{ y0: 25, y1: 30, color: '#999', label: 'above 25 km/h assist limit' }, { y0: 0, y1: 6, color: '#2a9d8f', label: 'throttle-only zone (EN15194)' }]
    });
  }

  /* ---------------- climbing ability ---------------- */
  function renderClimb() {
    const bikes = pair();
    const degs = [];
    for (let d = 0; d <= 25; d += 0.5) degs.push(d);
    const data = bikes.map((b) => { const s = setupFor(b); return degs.map((d) => [d, P.effort(b, s, d)]); });
    $('climbSpeed').innerHTML = V.lineChart({
      title: 'Climbing speed', xLabel: 'gradient (degrees)', yLabel: 'km/h', xMax: 25, yMax: 27,
      series: bikes.map((b, i) => ({ name: b.short, color: b.color, points: data[i].map(([d, e]) => [d, e.level < 5 ? e.steadyKmh : 0]) })),
      vlines: REFERENCES.map((r) => ({ x: r.deg, label: r.label })),
      points: bikes.flatMap((b, i) => data[i].filter(([d]) => d % 5 === 0).map(([d, e]) => ({ x: d, y: e.level < 5 ? e.steadyKmh : 0, level: e.level, title: `${b.short} ${d}°: ${e.label}` })))
    });
    $('climbPower').innerHTML = V.lineChart({
      title: 'Rider power needed', xLabel: 'gradient (degrees)', yLabel: 'watts from your legs', xMax: 25, yMax: 450,
      series: bikes.map((b, i) => ({ name: b.short, color: b.color, points: data[i].map(([d, e]) => [d, e.riderW]) })),
      bands: P.EFFORT.map((e, i) => ({ y0: i ? P.EFFORT[i - 1].maxW : 0, y1: Math.min(e.maxW, 450), color: e.color, label: e.label })),
      vlines: [{ x: 0, label: '' }]
    });
    const stripDegs = [];
    for (let d = 0; d <= 30; d++) stripDegs.push(d);
    let h = '';
    bikes.forEach((b) => {
      const s = setupFor(b);
      const es = stripDegs.map((d) => P.effort(b, s, d));
      const comfy = stripDegs.filter((d, i) => es[i].level <= 2).pop();
      const ride = stripDegs.filter((d, i) => es[i].level <= 4).pop();
      h += `<div class="strip-row"><b style="color:${b.color}">${V.esc(b.short)}</b><div class="strip">${es.map((e, i) => `<div style="background:${e.color}" title="${stripDegs[i]}° (${pctTxt(stripDegs[i])}): ${e.label}, ~${fmt(e.riderW)} W">${i % 5 === 0 ? V.faceSVG(e.level, 22) : ''}</div>`).join('')}</div></div>`;
      h += `<p class="summary-line" style="margin-left:118px">Comfortable up to <b>${comfy != null ? comfy + '° (' + pctTxt(comfy) + ')' : 'n/a'}</b> · rideable with hard effort up to <b>${ride != null ? ride + '° (' + pctTxt(ride) + ')' : 'n/a'}</b></p>`;
    });
    h += `<div class="strip-axis">${stripDegs.filter((d) => d % 5 === 0).map((d) => `<span>${d}°</span>`).join('')}</div>`;
    $('effortStrip').innerHTML = h;
  }

  /* ---------------- weight matrix ---------------- */
  function renderMatrix() {
    const degs = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
    const loads = [60, 80, 100, 120, 140, 160, 180, 200];
    const curLoad = setupFor(pair()[0]).payloadKg;
    const nearestLoad = loads.reduce((a, b) => (Math.abs(b - curLoad) < Math.abs(a - curLoad) ? b : a));
    const nearestDeg = degs.reduce((a, b) => (Math.abs(b - state.gradient) < Math.abs(a - state.gradient) ? b : a));
    const cw = 54, ch = 34, ml = 70, mt = 28;
    $('matrix').innerHTML = pair().map((b) => {
      let s = `<svg class="chart" viewBox="0 0 ${ml + cw * loads.length + 10} ${mt + ch * degs.length + 40}"><defs><pattern id="ov${b.id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#000" stroke-opacity=".25" stroke-width="2"/></pattern></defs>`;
      loads.forEach((kg, c) => {
        s += `<text x="${ml + c * cw + cw / 2}" y="${mt - 8}" text-anchor="middle" class="tick">${kg} kg</text>`;
      });
      degs.forEach((d, r) => {
        s += `<text x="${ml - 6}" y="${mt + r * ch + ch / 2 + 4}" text-anchor="end" class="tick">${d}° (${pctTxt(d)})</text>`;
        loads.forEach((kg, c) => {
          const setup = setupFor(b, { riders: [kg], cargoKg: 0, cda: 0.6 + 0.25 * (state.riders - 1) });
          const e = P.effort(b, setup, d);
          const x = ml + c * cw, y = mt + r * ch;
          s += `<g><title>${b.short}: ${kg} kg on ${d}° – ${e.label} (~${fmt(e.riderW)} W)</title><rect x="${x}" y="${y}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${e.color}"/>`;
          if (kg > b.maxLoadKg) s += `<rect x="${x}" y="${y}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="url(#ov${b.id})"/>`;
          s += `<g transform="translate(${x + cw / 2 - 14} ${y + 2})">${V.faceSVG(e.level, 28)}</g></g>`;
        });
      });
      const cc = loads.indexOf(nearestLoad), rr = degs.indexOf(nearestDeg);
      s += `<rect x="${ml + cc * cw - 2}" y="${mt - 2}" width="${cw + 2}" height="${ch * degs.length + 2}" fill="none" stroke="#111" stroke-width="2.5" rx="5"/>`;
      s += `<rect x="${ml - 2}" y="${mt + rr * ch - 2}" width="${cw * loads.length + 2}" height="${ch + 2}" fill="none" stroke="#111" stroke-width="1.5" stroke-dasharray="4 3" rx="5"/>`;
      s += `<text x="${ml + (cw * loads.length) / 2}" y="${mt + ch * degs.length + 26}" text-anchor="middle" class="axis-label">total weight on bike (riders + cargo) – yours ≈ ${curLoad} kg</text></svg>`;
      return `<div class="card"><h3 style="color:${b.color}">${V.esc(b.name)}</h3>${s}</div>`;
    }).join('');
  }

  /* ---------------- range ---------------- */
  function renderRange() {
    const route = { cruiseKmh: +$('cruise').value, hillFrac: +$('hillFrac').value / 100, hillDeg: +$('hillDeg').value };
    const elec = +$('elec').value;
    const bikes = pair();
    const res = bikes.map((b) => P.rangeEstimate(b, setupFor(b), route));
    const maxR = Math.max(...res.map((r) => r.rangeKm), 1);
    const [A, B] = bikes;
    let h = `<div class="card"><h3>Estimated range per charge</h3><p class="hint">Rider contributes ~60% of their sustained power; ${route.hillFrac * 100}% of the trip climbs ${route.hillDeg}° and the same descends.</p>`;
    bikes.forEach((b, i) => {
      h += `<div><b style="color:${b.color}">${V.esc(b.short)}</b> – ${fmt(res[i].rangeKm)} km · ${fmt(res[i].whPerKm, 1)} Wh/km · ${fmt(res[i].batteryWh)} Wh usable</div><div class="bar" style="width:${Math.max(8, (res[i].rangeKm / maxR) * 100)}%;background:${b.color}">${fmt(res[i].rangeKm)} km</div>`;
    });
    h += `<p class="hint">More power means faster climbs but more energy per km – the higher-powered bike can show less range on hilly trips.</p></div>`;
    h += `<div class="card"><h3>Cost</h3><table class="cmp"><tr><th></th><th style="color:${A.color}">${V.esc(A.short)}</th><th style="color:${B.color}">${V.esc(B.short)}</th></tr>
      <tr><th>Purchase price</th><td>$${A.price.toLocaleString()}</td><td>$${B.price.toLocaleString()}</td></tr>
      <tr><th>Price difference</th><td colspan="2">$${Math.abs(A.price - B.price).toLocaleString()} more for ${A.price > B.price ? A.short : B.short}</td></tr>
      <tr><th>Full charge</th><td>$${fmt((res[0].batteryWh / 0.9 / 1000 / 0.85) * elec, 2)}</td><td>$${fmt((res[1].batteryWh / 0.9 / 1000 / 0.85) * elec, 2)}</td></tr>
      <tr><th>Electricity per 100 km</th><td>$${fmt((res[0].whPerKm * 100) / 1000 / 0.85 * elec, 2)}</td><td>$${fmt((res[1].whPerKm * 100) / 1000 / 0.85 * elec, 2)}</td></tr>
      </table><p class="hint">Includes ~85% charger efficiency.</p></div>`;
    $('rangeOut').innerHTML = h;
  }

  /* ---------------- specs, assumptions & legal ---------------- */
  const SPEC_ROWS = [
    ['price', 'Price (AUD)', (v) => '$' + v.toLocaleString()],
    ['standard', 'Certification'],
    ['ratedW', 'Continuous rated power', (v) => v + ' W', 'high'],
    ['peakW', 'Peak motor output', (v) => fmt(v) + ' W', 'high'],
    ['torqueNm', 'Torque', (v) => fmt(v) + ' Nm', 'high'],
    ['assistCutoffKmh', 'Assist cut-off (public)', (v) => v + ' km/h'],
    ['unlockKmh', 'Private-property unlock', (v) => (v ? v + ' km/h' : 'Not unlockable')],
    ['throttle', 'Throttle'],
    ['batteryV', 'Battery voltage', (v) => v + ' V'],
    ['batteryAh', 'Battery capacity', (v) => v + ' Ah'],
    ['bikeKg', 'Bike weight', (v) => v + ' kg', 'low'],
    ['maxLoadKg', 'Max carrying weight', (v) => v + ' kg', 'high'],
    ['gears', 'Gears'],
    ['sensor', 'Pedal sensor'],
    ['publicLegal', 'Public road use']
  ];

  function renderSpecs() {
    const [rA, rB] = [rawBike(state.aId), rawBike(state.bId)];
    const [A, B] = pair();
    const est = (b, k) => (b.assumed && b.assumed.includes(k) ? '<span class="badge">est.</span>' : '');
    let h = `<table class="cmp"><tr><th></th><th style="color:${A.color}"><a href="${A.url}" target="_blank" rel="noopener">${V.esc(A.name)}</a></th><th style="color:${B.color}"><a href="${B.url}" target="_blank" rel="noopener">${V.esc(B.name)}</a></th></tr>`;
    SPEC_ROWS.forEach(([k, label, f, pref]) => {
      const fa = f || ((v) => V.esc(v == null ? '–' : v));
      const a = A[k], b = B[k];
      const diff = JSON.stringify(a) !== JSON.stringify(b);
      let ca = '', cb = '';
      if (diff && pref && typeof a === 'number' && typeof b === 'number') {
        const aBetter = pref === 'high' ? a > b : a < b;
        ca = aBetter ? 'better' : '';
        cb = aBetter ? '' : 'better';
      }
      h += `<tr class="${diff ? 'diff' : ''}"><th>${label}</th><td class="${ca}">${fa(a)}${est(rA, k)}</td><td class="${cb}">${fa(b)}${est(rB, k)}</td></tr>`;
    });
    h += `<tr><th>Notes</th><td>${rA.notes.map(V.esc).join('<br>')}</td><td>${rB.notes.map(V.esc).join('<br>')}</td></tr></table>`;
    if (rA.modes || rB.modes) h += `<p class="hint">Power values reflect the selected power mode (${V.esc(state.mode)}). Highlighted rows differ.</p>`;
    $('specTable').innerHTML = h;

    const FIELDS = [['ratedW', 'Rated power (W)'], ['peakW', 'Peak output (W)'], ['torqueNm', 'Torque (Nm)'], ['bikeKg', 'Bike weight (kg)'], ['wheelDiaM', 'Wheel diameter (m)'], ['batteryAh', 'Battery (Ah)'], ['batteryV', 'Battery (V)'], ['maxLoadKg', 'Max load (kg)']];
    if (rA.assistRatio || rB.assistRatio) FIELDS.push(['assistRatio', 'Torque boost (×)']);
    let a = `<div class="assume-grid"><span></span><span class="h" style="color:${rA.color}">${V.esc(rA.short)}</span><span class="h" style="color:${rB.color}">${V.esc(rB.short)}</span>`;
    FIELDS.forEach(([k, label]) => {
      a += `<span>${label}</span>${[rA, rB].map((b) => (b[k] == null ? `<span class="hint">n/a</span>` : `<span><input type="number" step="any" data-bike="${b.id}" data-k="${k}" value="${b[k]}" />${est(b, k)}</span>`)).join('')}`;
    });
    a += `</div><p><button id="resetAssume">Reset to defaults</button></p>`;
    $('assumptions').innerHTML = a;
    $('assumptions').querySelectorAll('input').forEach((inp) => {
      inp.onchange = () => {
        const v = parseFloat(inp.value);
        if (isFinite(v) && v > 0) { rawBike(inp.dataset.bike)[inp.dataset.k] = v; renderAll(); }
      };
    });
    $('resetAssume').onclick = () => {
      catalog.forEach((g, gi) => g.models.forEach((m, i) => Object.assign(m, JSON.parse(JSON.stringify(original[gi].models[i])))));
      renderAll();
    };

    const enBike = [A, B].find((b) => /EN15194/.test(b.standard)) || A;
    const other = enBike === A ? B : A;
    const bothEN = /EN15194/.test(A.standard) && /EN15194/.test(B.standard);
    const s = setupFor(enBike);
    const degs = [];
    for (let d = 0; d <= 25; d += 0.5) degs.push(d);
    const comfy = degs.filter((d) => P.effort(enBike, s, d).level <= 2).pop();
    const ride = degs.filter((d) => P.effort(enBike, s, d).level <= 4).pop();
    const otherComfy = degs.filter((d) => P.effort(other, setupFor(other), d).level <= 2).pop();
    const secondBullet = bothEN
      ? `<li><b>Both ${V.esc(A.short)} and ${V.esc(B.short)} are EN15194 certified</b> (250 W continuous, 25 km/h cut-off) and road-legal across Australia. The difference comes down to peak torque/power, bike weight, and sensor feel: ${V.esc(other.short)} is comfortable up to ~<b>${otherComfy}° (${pctTxt(otherComfy)})</b>.</li>`
      : `<li><b>Consider the higher-powered ${V.esc(other.short)} if</b> you carry a passenger or heavy cargo, regularly climb steeper streets, or want a quicker take-off – and check your state's rules: higher continuous power limits are not accepted everywhere.</li>`;
    const torqueBullet = [A, B].some((b) => b.sensorType === 'torque')
      ? `<li><b>Torque vs cadence sensor:</b> a torque sensor multiplies your own pedal pressure for a natural cycling feel (you always contribute a share of the power, with instant response from standstill), while a cadence sensor delivers full assist as soon as the cranks turn.</li>`
      : '';
    $('legal').innerHTML = `<p>With your current setup (${s.payloadKg} kg, ${state.riders === 2 ? 'two people' : 'one adult'}, ${P.SURFACES[state.surface].label.toLowerCase()}) the <b>${V.esc(enBike.short)}</b> is comfortable up to about <b>${comfy}° (${pctTxt(comfy)})</b> and rideable with hard pedalling up to <b>${ride}° (${pctTxt(ride)})</b>.</p>
      <ul>
        <li><b>An EN15194 bike suits you if</b> your regular routes stay under ~${comfy}° (${pctTxt(comfy)}), you're happy to pedal and you want a bike that's legal on public roads in every state.</li>
        ${secondBullet}
        ${torqueBullet}
        <li>Both are limited to <b>25 km/h</b> of motor assistance on public roads. Throttle use beyond 6 km/h without pedalling is for private property only.</li>
        <li>Carrying a passenger requires a proper passenger seat and footrests, and the total load must stay under the bike's ${Math.min(A.maxLoadKg, B.maxLoadKg)} kg rating. Check local rules on carrying passengers and helmets.</li>
        <li>Use the <b>🗺️ Routes &amp; Map</b> tab to measure the actual hills on your commute.</li>
      </ul>
      <p class="hint">Not legal advice – e-bike rules differ between Australian states and change over time. Check your state transport authority before buying.</p>`;
  }

  /* ---------------- glue ---------------- */
  function renderAll() {
    const [A, B] = pair();
    $('dotA').style.background = A.color;
    $('dotB').style.background = B.color;
    const anyModes = [rawBike(state.aId), rawBike(state.bId)].find((b) => b.modes);
    $('modeWrap').hidden = !anyModes;
    if (anyModes) {
      const cur = $('modeSel').value || state.mode;
      $('modeSel').innerHTML = Object.entries(anyModes.modes).map(([k, m]) => `<option value="${k}">${V.esc(anyModes.short)}: ${m.label}</option>`).join('');
      $('modeSel').value = anyModes.modes[cur] ? cur : Object.keys(anyModes.modes)[0];
      state.mode = $('modeSel').value;
    }
    $('w2Wrap').hidden = state.riders !== 2;
    const over = [A, B].filter((b) => setupFor(b).overloaded);
    $('loadWarn').hidden = !over.length;
    if (over.length) $('loadWarn').textContent = `Total ${setupFor(A).payloadKg} kg exceeds the ${over[0].maxLoadKg} kg rider/cargo limit.`;
    renderVerdict();
    renderRace();
    renderClimb();
    renderMatrix();
    renderRange();
    renderSpecs();
    MapTool.refresh();
    syncUrl();
  }

  window.App = {
    pair, setupFor, setupSummary, syncUrl, showTab, closeDrawer: () => { if (window._closeDrawer) window._closeDrawer(); }, refreshVerdict: renderVerdict, pctTxt, fmt,
    effortAt: (b, deg) => P.effort(b, setupFor(b), deg),
    useGradient(deg) {
      const d = Math.round(deg * 2) / 2;
      $('gradSlider').value = d;
      setGradient(d, false);
      showTab('race');
      race.play();
    }
  };

  hydrating = true;
  const initParams = loadFromUrl();
  initControls();
  MapTool.init();
  if (MapTool.applyUrlState) MapTool.applyUrlState(initParams);
  renderAll();
  if (state.tab !== 'race') showTab(state.tab);
  hydrating = false;
  syncUrl();
})();
