/* Simple longitudinal e-bike physics model.
 * Forces: gravity, rolling resistance, aerodynamic drag, hub-motor drive (torque- and power-limited,
 * fading out at the assist cut-off) and rider pedalling (power-limited). Traction is limited by
 * tyre grip on the rear (driven) wheel. */
(function (root) {
  const G = 9.81;
  const RHO = 1.2;
  const MIN_RIDE_KMH = 7;       // slowest speed most people can comfortably balance while climbing
  const MOTOR_EFF = 0.78;       // battery -> wheel efficiency for a hub motor
  const REAR_SHARE = 0.62;      // share of weight on the driven (rear) wheel

  const SURFACES = {
    dry: { label: 'Dry bitumen', crr: 0.012, mu: 0.8 },
    wet: { label: 'Wet bitumen', crr: 0.013, mu: 0.5 },
    gravel: { label: 'Gravel / compacted dirt', crr: 0.025, mu: 0.55 },
    grass: { label: 'Grass / loose dirt', crr: 0.04, mu: 0.45 }
  };

  const EFFORT = [
    { level: 0, maxW: 15, label: 'Effortless', desc: 'Motor does the work – just spin the pedals', color: '#3fb950' },
    { level: 1, maxW: 60, label: 'Easy', desc: 'Light pedalling, like a stroll', color: '#9ccc42' },
    { level: 2, maxW: 120, label: 'Moderate', desc: 'Breathing harder, a light sweat', color: '#f2c94c' },
    { level: 3, maxW: 200, label: 'Hard', desc: 'Sweating, legs burning on longer hills', color: '#f2994a' },
    { level: 4, maxW: 320, label: 'Very hard', desc: 'Fit riders only, short hills', color: '#eb5757' },
    { level: 5, maxW: Infinity, label: 'Walk it', desc: 'Most riders will stop and push', color: '#9b2c2c' }
  ];

  const deg2rad = (d) => (d * Math.PI) / 180;
  const degToPct = (d) => Math.tan(deg2rad(d)) * 100;
  const pctToDeg = (p) => (Math.atan(p / 100) * 180) / Math.PI;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /** Returns a copy of the bike with the selected power mode applied (controller limits scale torque & peak). */
  function applyMode(bike, modeKey) {
    const b = Object.assign({}, bike);
    if (bike.modes && modeKey && bike.modes[modeKey]) {
      const ratio = bike.modes[modeKey].ratedW / bike.ratedW;
      b.ratedW = bike.modes[modeKey].ratedW;
      b.peakW = bike.peakW * ratio;
      b.torqueNm = bike.torqueNm * Math.min(1, ratio);
    }
    return b;
  }

  /** opts: { riders: [kg], cargoKg, fitnessW, surface, crr?, mu?, cda? } */
  function makeSetup(bike, opts) {
    const surf = SURFACES[opts.surface] || SURFACES.dry;
    const riders = opts.riders && opts.riders.length ? opts.riders : [80];
    const riderKg = riders.reduce((a, b) => a + b, 0);
    const payloadKg = riderKg + (opts.cargoKg || 0);
    return {
      mass: bike.bikeKg + payloadKg,
      payloadKg,
      riderCount: riders.length,
      crr: opts.crr != null ? opts.crr : surf.crr,
      mu: opts.mu != null ? opts.mu : surf.mu,
      cda: opts.cda != null ? opts.cda : 0.6 + 0.25 * (riders.length - 1),
      fitnessW: opts.fitnessW || 100,
      overloaded: payloadKg > bike.maxLoadKg
    };
  }

  function resistForce(setup, deg, v) {
    const th = deg2rad(deg);
    return setup.mass * G * Math.sin(th) + setup.crr * setup.mass * G * Math.cos(th) + 0.5 * RHO * setup.cda * v * v;
  }

  function tractionLimit(setup, deg) {
    return setup.mu * setup.mass * G * Math.cos(deg2rad(deg)) * REAR_SHARE;
  }

  /** mode: 'pedal' (pedal assist) or 'throttle' (throttle only, no pedalling).
   * Torque-sensor bikes multiply rider pedal force up to bike.assistRatio (capped by motor torque/power). */
  function motorForce(bike, v, mode, riderW) {
    const cutoff = mode === 'throttle' ? bike.throttleOnlyMaxKmh : bike.assistCutoffKmh;
    if (!cutoff || cutoff <= 0) return 0;
    const fade = clamp(cutoff + 0.5 - v * 3.6, 0, 1);
    if (fade <= 0) return 0;
    const r = bike.wheelDiaM / 2;
    const hwF = Math.min(bike.torqueNm / r, bike.peakW / Math.max(v, 0.05)) * fade;
    if (mode !== 'throttle' && bike.sensorType === 'torque' && bike.assistRatio > 0 && riderW != null) {
      return Math.min(hwF, riderForce(riderW, v) * bike.assistRatio * fade);
    }
    return hwF;
  }

  function riderForce(riderW, v) {
    return Math.min(riderW / Math.max(v, 0.5), 350);
  }

  /** Steady (equilibrium) speed in km/h on a gradient with the rider producing riderW, or 0 if it can't hold MIN_RIDE_KMH. */
  function steadySpeed(bike, setup, deg, riderW, mode) {
    mode = mode || 'pedal';
    const rw = mode === 'throttle' ? 0 : riderW;
    const net = (v) => Math.min(motorForce(bike, v, mode, rw) + riderForce(rw, v), tractionLimit(setup, deg)) - resistForce(setup, deg, v);
    const vMin = MIN_RIDE_KMH / 3.6;
    if (net(vMin) < 0) return 0;
    let lo = vMin, hi = 60 / 3.6;
    if (net(hi) > 0) return hi * 3.6;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (net(mid) > 0) lo = mid; else hi = mid;
    }
    return lo * 3.6;
  }

  /** How hard the rider must pedal to hold MIN_RIDE_KMH on this gradient. */
  function effort(bike, setup, deg) {
    const v = MIN_RIDE_KMH / 3.6;
    const resist = resistForce(setup, deg, v);
    const motorF = motorForce(bike, v, 'pedal');
    const traction = tractionLimit(setup, deg);
    const tractionLimited = resist > traction;
    const totalW = resist * v;
    // Torque-sensor bikes deliver proportional assist, so the rider always supplies a share of total power.
    const minPedalW = bike.sensorType === 'torque' && bike.assistRatio > 0 ? totalW / (1 + bike.assistRatio) : 0;
    const riderW = Math.max(0, totalW - motorF * v, minPedalW);
    let lvl = EFFORT.find((e) => riderW <= e.maxW).level;
    // beyond what this rider can sustain for a short hill -> walk
    const beyondRider = riderW > setup.fitnessW * 1.6;
    if (tractionLimited || beyondRider) lvl = 5;
    const motorOutW = Math.min(motorF * v, Math.max(0, totalW - riderW));
    // if the hill is rideable, assume the rider digs in as hard as needed to keep moving
    const cruiseKmh = lvl < 5 ? steadySpeed(bike, setup, deg, Math.max(setup.fitnessW, riderW * 1.02 + 1), 'pedal') : 0;
    return {
      level: lvl,
      ...EFFORT[lvl],
      riderW,
      tractionLimited,
      beyondRider,
      motorOutW,
      motorLoadPct: (motorOutW / bike.ratedW) * 100,
      steadyKmh: cruiseKmh
    };
  }

  /** Time-step simulation of a standing start on a gradient. */
  function simulateTakeoff(bike, setup, deg, opts) {
    opts = opts || {};
    const mode = opts.mode || 'pedal';
    const trackM = opts.trackM || 100;
    const maxT = opts.maxT || 40;
    const dt = 0.02;
    const riderW = mode === 'throttle' ? 0 : opts.riderW != null ? opts.riderW : setup.fitnessW;
    const mEff = setup.mass + 2.5; // rotating inertia of fat wheels
    const traction = tractionLimit(setup, deg);
    const samples = [];
    let t = 0, v = 0, x = 0;
    let stalled = false;
    const marks = { t6: null, t15: null, t25: null, x10s: null };
    let lastLog = -1;
    while (t <= maxT && x < trackM) {
      const fm = motorForce(bike, v, mode, riderW);
      const fr = riderForce(riderW, v);
      const drive = Math.min(fm + fr, traction);
      const net = drive - resistForce(setup, deg, v);
      if (v <= 0 && net <= 0) {
        stalled = true;
        v = 0;
      } else {
        v = Math.max(0, v + (net / mEff) * dt);
        x += v * dt;
        if (v === 0 && t > 0.5) stalled = true;
      }
      const kmh = v * 3.6;
      if (marks.t6 === null && kmh >= 6) marks.t6 = t;
      if (marks.t15 === null && kmh >= 15) marks.t15 = t;
      if (marks.t25 === null && kmh >= 23.5) marks.t25 = t;
      if (marks.x10s === null && t >= 10) marks.x10s = x;
      if (Math.floor(t * 20) !== lastLog) {
        lastLog = Math.floor(t * 20);
        const share = fm + fr > 0 ? Math.min(1, drive / (fm + fr)) : 0;
        samples.push({ t, v: kmh, x, motorW: fm * share * v, riderW: fr * share * v });
      }
      if (stalled) break;
      t += dt;
    }
    if (marks.x10s === null) marks.x10s = x;
    return { samples, stalled, finished: x >= trackM, time: t, distance: x, topKmh: Math.max(0, ...samples.map((s) => s.v)), ...marks };
  }

  /** Battery range estimate. route: { cruiseKmh, hillFrac (0..0.5), hillDeg } – hills are climbed and descended equally. */
  function rangeEstimate(bike, setup, route) {
    const batteryWh = bike.batteryV * bike.batteryAh * 0.9; // ~90% usable
    const legWhPerKm = (deg, targetKmh) => {
      const vMax = steadySpeed(bike, setup, deg, setup.fitnessW, 'pedal');
      const kmh = Math.max(MIN_RIDE_KMH, Math.min(targetKmh, vMax || MIN_RIDE_KMH));
      const v = kmh / 3.6;
      const need = resistForce(setup, deg, v) * v;
      const riderAvgW = setup.fitnessW * 0.6;
      const motorOut = clamp(need - riderAvgW, 0, motorForce(bike, v, 'pedal', riderAvgW) * v);
      return motorOut / MOTOR_EFF / kmh;
    };
    const h = clamp(route.hillFrac, 0, 0.5);
    const flat = legWhPerKm(0, route.cruiseKmh);
    const climb = legWhPerKm(route.hillDeg, route.cruiseKmh);
    const whPerKm = (1 - 2 * h) * flat + h * climb; // descents ~0 Wh
    return { batteryWh, whPerKm, rangeKm: whPerKm > 0 ? batteryWh / whPerKm : Infinity };
  }

  const api = {
    G, MIN_RIDE_KMH, SURFACES, EFFORT, degToPct, pctToDeg, applyMode, makeSetup, resistForce,
    tractionLimit, motorForce, steadySpeed, effort, simulateTakeoff, rangeEstimate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Physics = api;
})(typeof window !== 'undefined' ? window : globalThis);
