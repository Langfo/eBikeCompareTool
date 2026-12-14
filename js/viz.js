/* SVG drawing helpers: effort faces, bikes with riders, charts. All functions return SVG markup strings. */
(function (root) {
  const SKIN = ['#ffe0b2', '#ffd49c', '#ffc38c', '#ffa585', '#ff8672', '#e8625e'];
  const DROP_POS = [[16, 32], [84, 30], [10, 56], [90, 54], [24, 12], [76, 10]];
  const DROP_COUNT = [0, 0, 1, 2, 4, 6];

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function drop(x, y, i) {
    return `<path class="drip" style="animation-delay:${(i * 0.27).toFixed(2)}s" d="M${x} ${y - 8} C${x + 6} ${y}, ${x + 6} ${y + 7}, ${x} ${y + 7} C${x - 6} ${y + 7}, ${x - 6} ${y}, ${x} ${y - 8} Z" fill="#6cc4ff" stroke="#2b7bbf" stroke-width="1.5"/>`;
  }

  /** Face drawn in a 100x100 box. level 0 (happy) .. 5 (exhausted). */
  function faceInner(level) {
    level = Math.max(0, Math.min(5, level | 0));
    let s = `<circle cx="50" cy="50" r="40" fill="${SKIN[level]}" stroke="#7a4a2a" stroke-width="3"/>`;
    if (level >= 3) s += `<circle cx="28" cy="60" r="7" fill="#ff4d4d" opacity=".35"/><circle cx="72" cy="60" r="7" fill="#ff4d4d" opacity=".35"/>`;
    const st = 'stroke="#3b2414" stroke-width="4" stroke-linecap="round" fill="none"';
    if (level <= 2) {
      s += `<circle cx="36" cy="44" r="4.5" fill="#3b2414"/><circle cx="64" cy="44" r="4.5" fill="#3b2414"/>`;
      if (level === 2) s += `<path d="M28 34 L42 31 M58 31 L72 34" ${st}/>`;
    } else if (level === 3) {
      s += `<path d="M29 45 Q36 39 43 45 M57 45 Q64 39 71 45" ${st}/><path d="M28 32 L42 36 M58 36 L72 32" ${st}/>`;
    } else if (level === 4) {
      s += `<path d="M30 38 L41 44 L30 50 M70 38 L59 44 L70 50" ${st}/>`;
    } else {
      s += `<path d="M30 38 L42 50 M42 38 L30 50 M58 38 L70 50 M70 38 L58 50" ${st}/>`;
    }
    const mouths = [
      `<path d="M30 60 Q50 84 70 60 Z" fill="#7a2e2e" stroke="#3b2414" stroke-width="3"/>`,
      `<path d="M34 62 Q50 76 66 62" ${st}/>`,
      `<path d="M37 66 Q50 72 63 66" ${st}/>`,
      `<path d="M36 68 Q43 64 50 68 T64 68" ${st}/>`,
      `<ellipse cx="50" cy="69" rx="9" ry="11" fill="#5a1e1e" stroke="#3b2414" stroke-width="3"/><ellipse cx="50" cy="75" rx="5" ry="4" fill="#ff7b9c"/>`,
      `<path d="M32 70 q4.5 -6 9 0 t9 0 t9 0 t9 0" ${st}/>`
    ];
    s += mouths[level];
    for (let i = 0; i < DROP_COUNT[level]; i++) s += drop(DROP_POS[i][0], DROP_POS[i][1], i);
    if (level >= 4) s += `<path class="steam" d="M38 6 q-5 -6 0 -12 M50 4 q-5 -6 0 -12 M62 6 q-5 -6 0 -12" stroke="#bbb" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    return s;
  }

  function faceSVG(level, size, title) {
    size = size || 48;
    return `<svg class="face" width="${size}" height="${size}" viewBox="-6 -14 112 120" role="img" aria-label="${esc(title || 'effort level ' + level)}">${title ? `<title>${esc(title)}</title>` : ''}${faceInner(level)}</svg>`;
  }

  /** Bike + rider(s) drawn with ground at y=0, facing right, roughly 80 px long. crank: radians. */
  function bikeMarkup(opts) {
    const { color, riders = 1, level = 0, crank = 0, passengerLevel } = opts;
    const BB = [-2, -18];
    const pd = [BB[0] + 7 * Math.cos(crank), BB[1] + 7 * Math.sin(crank)];
    const pd2 = [BB[0] - 7 * Math.cos(crank), BB[1] - 7 * Math.sin(crank)];
    const knee = (hip, p) => [(hip[0] + p[0]) / 2 + 7, (hip[1] + p[1]) / 2 - 5];
    let s = '';
    // wheels (fat tyres) + rear hub motor
    s += `<circle cx="-24" cy="-17" r="15" fill="none" stroke="#1d1d1d" stroke-width="7"/><circle cx="24" cy="-17" r="15" fill="none" stroke="#1d1d1d" stroke-width="7"/>`;
    s += `<circle cx="-24" cy="-17" r="5.5" fill="${color}" stroke="#222" stroke-width="1.5"/><circle cx="24" cy="-17" r="2.5" fill="#555"/>`;
    // frame
    s += `<path d="M-24 -17 L-2 -18 L-10 -40 Z M-10 -40 L15 -38 M-2 -18 L16 -33 M16 -33 L24 -17 M14 -42 L16 -33" stroke="${color}" stroke-width="4.5" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<rect x="1" y="-33" width="14" height="6" rx="2" transform="rotate(-40 8 -30)" fill="#333"/>`;
    s += `<path d="M14 -42 L12 -49 L20 -49" stroke="#222" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    s += `<path d="M-16 -42 L-4 -42" stroke="#222" stroke-width="4.5" stroke-linecap="round"/>`;
    if (riders > 1) s += `<path d="M-32 -38 L-14 -38" stroke="#222" stroke-width="5" stroke-linecap="round"/><path d="M-24 -17 L-24 -38" stroke="${color}" stroke-width="3"/>`;
    // far-side leg
    const hip = [-9, -45];
    const k2 = knee(hip, pd2);
    s += `<path d="M${hip} L${k2} L${pd2}" stroke="#2c3e50" stroke-width="5" fill="none" stroke-linecap="round" opacity=".7"/>`;
    // passenger
    if (riders > 1) {
      const ph = [-24, -42];
      s += `<path d="M${ph} L-30 -30 L-26 -20" stroke="#34495e" stroke-width="5.5" fill="none" stroke-linecap="round"/>`;
      s += `<path d="M${ph} L-17 -64" stroke="#8e44ad" stroke-width="9" stroke-linecap="round"/>`;
      s += `<path d="M-17 -62 L-6 -56" stroke="#8e44ad" stroke-width="4" stroke-linecap="round"/>`;
      s += `<g transform="translate(-23 -84) scale(0.16)">${faceInner(passengerLevel != null ? passengerLevel : Math.min(level, 1))}</g>`;
    }
    // rider body
    const k1 = knee(hip, pd);
    s += `<path d="M${hip} L${k1} L${pd}" stroke="#2c3e50" stroke-width="5.5" fill="none" stroke-linecap="round"/>`;
    s += `<path d="M${hip} L1 -66" stroke="${color}" stroke-width="10" stroke-linecap="round"/>`;
    s += `<path d="M0 -63 L9 -55 L17 -49" stroke="${color}" stroke-width="4" fill="none" stroke-linecap="round"/>`;
    s += `<g transform="translate(-3 -88) scale(0.17)">${faceInner(level)}</g>`;
    // body sweat flying off the back when working hard
    if (level >= 3) {
      for (let i = 0; i < level - 2; i++) s += `<g class="fly" style="animation-delay:${(i * 0.3).toFixed(1)}s">${drop(-10 - i * 6, -60 + i * 7, 0).replace('class="drip" ', '')}</g>`;
    }
    return s;
  }

  function niceStep(range, ticks) {
    const raw = range / ticks;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  }

  /** Generic line chart. series: [{name,color,points:[[x,y]],dash}], bands: [{y0,y1,color,label}], vlines: [{x,label}] */
  function lineChart(o) {
    const W = o.width || 640, H = o.height || 300;
    const m = { l: 56, r: 16, t: 24, b: 44 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const xMax = o.xMax, yMax = o.yMax, xMin = o.xMin || 0, yMin = o.yMin || 0;
    const X = (x) => m.l + ((x - xMin) / (xMax - xMin)) * pw;
    const Y = (y) => m.t + ph - ((Math.min(y, yMax) - yMin) / (yMax - yMin)) * ph;
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.title || 'chart')}">`;
    (o.bands || []).forEach((b) => {
      const y0 = Y(Math.min(b.y1, yMax)), y1 = Y(Math.max(b.y0, yMin));
      if (y1 > y0) s += `<rect x="${m.l}" y="${y0}" width="${pw}" height="${y1 - y0}" fill="${b.color}" opacity=".18"/><text x="${m.l + pw - 4}" y="${y0 + 12}" text-anchor="end" class="band-label">${esc(b.label)}</text>`;
    });
    const xs = niceStep(xMax - xMin, 8), ys = niceStep(yMax - yMin, 6);
    for (let x = Math.ceil(xMin / xs) * xs; x <= xMax + 1e-9; x += xs) s += `<line x1="${X(x)}" x2="${X(x)}" y1="${m.t}" y2="${m.t + ph}" class="grid"/><text x="${X(x)}" y="${m.t + ph + 16}" text-anchor="middle" class="tick">${+x.toFixed(2)}</text>`;
    for (let y = Math.ceil(yMin / ys) * ys; y <= yMax + 1e-9; y += ys) s += `<line x1="${m.l}" x2="${m.l + pw}" y1="${Y(y)}" y2="${Y(y)}" class="grid"/><text x="${m.l - 6}" y="${Y(y) + 4}" text-anchor="end" class="tick">${+y.toFixed(2)}</text>`;
    (o.vlines || []).forEach((v) => {
      if (v.x < xMin || v.x > xMax) return;
      s += `<line x1="${X(v.x)}" x2="${X(v.x)}" y1="${m.t}" y2="${m.t + ph}" stroke="${v.color || '#555'}" stroke-dasharray="4 3"/><text x="${X(v.x) + 3}" y="${m.t + 10}" class="vlabel">${esc(v.label)}</text>`;
    });
    s += `<line x1="${m.l}" x2="${m.l + pw}" y1="${m.t + ph}" y2="${m.t + ph}" class="axis"/><line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${m.t + ph}" class="axis"/>`;
    s += `<text x="${m.l + pw / 2}" y="${H - 6}" text-anchor="middle" class="axis-label">${esc(o.xLabel || '')}</text>`;
    s += `<text transform="translate(14 ${m.t + ph / 2}) rotate(-90)" text-anchor="middle" class="axis-label">${esc(o.yLabel || '')}</text>`;
    o.series.forEach((se) => {
      if (!se.points.length) return;
      const d = se.points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');
      s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="3" ${se.dash ? `stroke-dasharray="${se.dash}"` : ''} stroke-linejoin="round"/>`;
    });
    (o.points || []).forEach((p) => {
      s += `<g transform="translate(${X(p.x) - 11} ${Y(p.y) - 11})">${faceSVG(p.level, 22, p.title)}</g>`;
    });
    // legend
    let lx = m.l + 8;
    o.series.forEach((se) => {
      if (!se.name) return;
      s += `<rect x="${lx}" y="6" width="14" height="4" fill="${se.color}"/><text x="${lx + 18}" y="12" class="legend">${esc(se.name)}</text>`;
      lx += 26 + se.name.length * 6.6;
    });
    return s + '</svg>';
  }

  root.Viz = { faceInner, faceSVG, bikeMarkup, lineChart, esc };
})(window);
