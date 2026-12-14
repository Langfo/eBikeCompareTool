const test = require('node:test');
const assert = require('node:assert');
const P = require('../js/physics.js');
const { CATALOG } = require('../js/bikes.js');

const all = CATALOG.flatMap((g) => g.models);
const byId = (id) => all.find((m) => m.id === id);
const en = byId('scrambler-v3-en15194');
const ultra = byId('scrambler-v3-ultra');
const aventure = byId('aventon-aventure-3');
const solo = (b) => P.makeSetup(b, { riders: [85], fitnessW: 100, surface: 'dry' });
const duo = (b) => P.makeSetup(b, { riders: [85, 70], fitnessW: 100, surface: 'dry' });

test('gradient conversions', () => {
  assert.ok(Math.abs(P.degToPct(45) - 100) < 1e-9);
  assert.ok(Math.abs(P.pctToDeg(P.degToPct(10)) - 10) < 1e-9);
});

test('higher-powered bike needs less rider effort on a hill', () => {
  const u = P.applyMode(ultra, 'class3');
  assert.ok(P.effort(u, solo(u), 10).riderW < P.effort(en, solo(en), 10).riderW);
});

test('Ultra in Class 2 (250 W) performs no better than EN15194', () => {
  const u2 = P.applyMode(ultra, 'class2');
  assert.ok(P.effort(u2, solo(u2), 8).riderW >= P.effort(en, solo(en), 8).riderW - 1);
});

test('a passenger makes hills harder', () => {
  assert.ok(P.effort(en, duo(en), 8).level > P.effort(en, solo(en), 8).level);
});

test('flat take-off reaches the 25 km/h assist limit but not beyond', () => {
  const sim = P.simulateTakeoff(en, solo(en), 0, { trackM: 300, maxT: 40 });
  assert.ok(sim.t25 !== null && sim.t25 < 20);
  assert.ok(sim.topKmh < 28);
});

test('EN15194 throttle-only stops assisting above 6 km/h', () => {
  const sim = P.simulateTakeoff(en, solo(en), 0, { mode: 'throttle', trackM: 100, maxT: 20 });
  assert.ok(sim.topKmh < 7.5);
});

test('extreme gradients are unclimbable (traction-limited)', () => {
  const u = P.applyMode(ultra, 'class3');
  const e = P.effort(u, solo(u), 45);
  assert.strictEqual(e.level, 5);
  assert.ok(e.tractionLimited);
  assert.ok(P.simulateTakeoff(u, solo(u), 45).stalled);
});

test('payload over the rated limit is flagged', () => {
  assert.ok(P.makeSetup(en, { riders: [110, 80] }).overloaded);
});

test('no-throttle bike produces zero motor force and stalls in throttle-only mode', () => {
  assert.strictEqual(P.motorForce(aventure, 0, 'throttle'), 0);
  const sim = P.simulateTakeoff(aventure, solo(aventure), 0, { mode: 'throttle', trackM: 100, maxT: 10 });
  assert.ok(sim.stalled);
  assert.strictEqual(sim.distance, 0);
});

test('torque-sensor bike requires proportional pedal input on hills', () => {
  const e = P.effort(aventure, solo(aventure), 5);
  assert.ok(e.riderW > 20, `expected proportional pedal power, got ${e.riderW}`);
  assert.strictEqual(P.motorForce(aventure, 2, 'pedal', 0), 0);
  assert.ok(P.motorForce(aventure, 2, 'pedal', 120) > P.motorForce(aventure, 2, 'pedal', 40));
});

test('Aventure 3 climbs a steep 15° hill with less rider power than Fatboy EN15194', () => {
  assert.ok(P.effort(aventure, solo(aventure), 15).riderW < P.effort(en, solo(en), 15).riderW);
});

test('all catalogue bikes are sorted alphabetically, have valid specs and simulate cleanly', () => {
  const brands = CATALOG.map((g) => g.brand);
  assert.deepStrictEqual(brands, [...brands].sort((a, b) => a.localeCompare(b)));
  for (const g of CATALOG) {
    const names = g.models.map((m) => m.name);
    assert.deepStrictEqual(names, [...names].sort((a, b) => a.localeCompare(b)), `models not sorted in ${g.brand}`);
  }
  assert.ok(all.length >= 66, `expected at least 66 models, got ${all.length}`);
  for (const b of all) {
    assert.ok(b.id && b.name && b.short && b.price > 0, `invalid metadata for ${b.id}`);
    assert.ok(b.ratedW > 0 && b.peakW >= b.ratedW && b.torqueNm > 0 && b.bikeKg > 0 && b.maxLoadKg > 0, `invalid numbers for ${b.id}`);
    const e = P.effort(b, solo(b), 10);
    assert.ok(e.level >= 0 && e.level <= 5);
  }
});
