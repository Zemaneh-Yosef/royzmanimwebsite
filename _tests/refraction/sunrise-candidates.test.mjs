import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';
import { GeoLocation } from '../../assets/libraries/kosherZmanim/kosher-zmanim.js';
import Calculator from '../../assets/js/astro/royzmanim-spa-corrections.js';
import { workerHorizon, unpackSunrise } from '../../assets/js/astro/sunrise-candidates.js';
import { createVisibleSunriseEngine } from '../../assets/js/astro/visible-sunrise-worker.js';
import { horizonProblem } from '../../assets/js/astro/atmosphere-guard.js';

const geo = new GeoLocation('test', 40.8, -73.73, 0, 'America/New_York');
const date = Temporal.PlainDate.from('2027-05-12');
const profile = heightM => Array.from({ length: 700 }, (_, i) => ({
    azimuthDeg: 55 + i / 10, distanceKm: 10, heightM, floorM: 0, alternates: [[20, 4]]
}));
const west = { lat: 40.8, lon: -73.75, height: 1.8, ground: 0, sunrise: profile(15) };
const east = { ...west, lon: -73.71, sunrise: profile(16) };
const { sunrise, ...observer } = east;
const extra = { ...observer, rays: sunrise.flatMap(r => [r.azimuthDeg, 10, 16, 0, 1, 20, 4]) };
const ordinary = { mode: 'vantage', fullHorizons: true, points: [west] };
const packed = { ...ordinary, sunriseCandidates: [extra] };

test('an eastern observer with a higher ridge in every direction can see sunrise first', () => {
    const calc = new Calculator();
    const all = calc.getVisibleEvents(date, geo, { ...ordinary, points: [west, east] }, 'sunrise');
    assert.equal(all[0].lon, east.lon);
    assert.ok(all[0].epochMs < calc.getVisibleSunrise(date, geo, ordinary));
    assert.equal(calc.getVisibleSunrise(date, geo, packed), all[0].epochMs);
    assert.deepEqual(calc.getBestVisibleSunrise(date, geo, packed), all[0]);
    assert.deepEqual(unpackSunrise(extra.rays), sunrise);
    assert.deepEqual(calc.getVisibleEvents(date, geo, packed, 'sunrise'), all);
    assert.equal(horizonProblem(packed, 40.8, -73.73), null);
});

test('reject truncated alternate pairs and out-of-range extra observers', () => {
    for (const candidate of [{ ...extra, rays: extra.rays.slice(0, -1) }, { ...extra, lat: 99 }])
        assert.ok(horizonProblem({ ...ordinary, sunriseCandidates: [candidate] }, 40.8, -73.73));
});

test('split workers see each additional observer once and agree on the earliest time', () => {
    const set = { ...packed, points: [west, { ...west, lon: -73.74 }],
        sunriseCandidates: [{ ...extra, lon: -73.73 }, extra, { ...extra, lon: -73.72 }] };
    const parts = [0, 1].map(i => workerHorizon(set, i, 2));
    assert.deepEqual(parts.flatMap(p => p.sunriseCandidates.map(c => c.lon)).sort(),
        set.sunriseCandidates.map(c => c.lon).sort());
    const times = parts.map(horizon => {
        assert.equal(horizonProblem(horizon, 40.8, -73.73), null);
        const engine = createVisibleSunriseEngine();
        engine.init({ gen: 1, geo: ['test', 40.8, -73.73, 0, 'America/New_York'], horizon });
        return engine.compute({ gen: 1, date: date.toString(), table: {} }).ms;
    });
    const calc = new Calculator();
    calc.configureForLocation(geo);
    const every = calc.getVisibleEvents(date, geo, set, 'sunrise', { inversionCorrection: true });
    assert.equal(every.length, 5);
    assert.equal(Math.min(...times), every[0].epochMs);
    assert.equal(calc.getVisibleEvents(date, geo, packed, 'sunset').length, 0);
});
