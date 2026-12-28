// The copy of a horizon a print worker is sent: only what its zemanim read, with the same times, and an error rather than
// a wrong time where something else is asked for.
// Run: node --test _tests/refraction/horizon-for-worker.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { default: ROYSPACalculator, LeftOutError } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');
const { ZemanFunctions, methodNames, visibleHorizonsOf, zDTFromFunc } = await import('../../assets/js/core/ROYZmanim.js');
const { horizonForWorker } = await import('../../assets/js/core/refraction-snapshot.js');

const flat = (from, heightM) => Array.from({ length: 700 }, (_, i) =>
	({ azimuthDeg: from + i / 10, distanceKm: 9, heightM, baseCandidates: [[9, 12], [30, 5]] }));
const point = (k, wins) => ({ lat: 40.8 + k / 500, lon: -73.7, ground: 20, height: 21.8, wins,
	sunrise: flat(55, 100 - 10 * k), sunset: flat(235, 100 - 10 * k) });
const geo = new GeoLocation('test', 40.8, -73.7, 25, 'America/New_York');
const own = { asked: { lat: 40.8, lon: -73.7, heightM: 25 }, lat: 40.8, lon: -73.7, height: 25, ground: 23, base: 'b',
	sunrise: flat(55, 0), sunset: flat(235, 0) };
const whole = { mode: 'vantage', fullHorizons: true, params: { minKm: 1 }, terrain: { algo: 8 }, moon: { moonrise: [], moonset: [] },
	own, points: [point(0, { sunrise: [[60, 90]] }), point(1, { sunset: [[240, 270]] }), point(2, { sunrise: [[90, 120]], sunset: [[270, 300]] })] };
const needs = { events: new Set(['sunrise']), base: true, moon: false, geo };
const dates = ['2027-01-05', '2027-03-20', '2027-06-21', '2027-09-30'].map(d => Temporal.PlainDate.from(d));

const config = horizon => ({ elevation: true, baseLevel: true, fixedMil: false, rtKulah: true, melakha: { minutes: 30, degree: 7.165 }, candleLighting: 20, horizon });
const times = (horizon, date) => {
	const calc = new ZemanFunctions(geo, config(horizon), date);
	return ['getNetz', 'testSunriseHBWorking', 'getShkiya', 'getAlotHashahar', 'getTzet'].map(z => zDTFromFunc(calc[z]()).epochMilliseconds)
		.concat(calc.timeRange.current.base.sunrise, calc.timeRange.current.base.sunset);
};

test('sunrise only: the same times and base levels, without the rest', () => {
	const sent = horizonForWorker(whole, needs);
	assert.deepEqual(sent.leftOut, ['sunset', 'base']);
	assert.deepEqual(sent.points.map(p => [p.sunrise.length, p.sunset.length]), [[700, 0], [0, 0], [700, 0]]);
	assert.ok(!sent.points[0].sunrise.some(e => 'baseCandidates' in e));
	assert.equal(sent.moon, undefined);
	assert.equal(sent.own, own);
	assert.equal(whole.points[0].sunset.length, 700, 'the page keeps its own');
	for (const date of dates) assert.deepEqual(times(sent, date), times(whole, date), date.toString());
});

test('the moon only where it is wanted', () => assert.equal(horizonForWorker(whole, { ...needs, moon: true }).moon, whole.moon));

test('a visible sunset is refused, not answered as if there were none, unless it was asked for', () => {
	const calc = new ROYSPACalculator();
	assert.throws(() => calc.getVisibleSunset(dates[1], geo, horizonForWorker(whole, needs)), LeftOutError);
	const both = horizonForWorker(whole, { ...needs, events: new Set(['sunrise', 'sunset']) });
	assert.deepEqual(both.leftOut, ['base']);
	const ms = calc.getVisibleSunset(dates[1], geo, both);
	assert.ok(Number.isFinite(ms));
	assert.equal(ms, new ROYSPACalculator().getVisibleSunset(dates[1], geo, whole));
});

test('without base candidates of its own for this place, the points keep theirs', () => {
	const elsewhere = { ...own, asked: { ...own.asked, heightM: 3 } };
	for (const o of [null, elsewhere, { ...own, sunset: [] }]) {
		const horizon = { ...whole, own: o }, sent = horizonForWorker(horizon, needs);
		assert.equal(sent.points, whole.points);
		assert.equal(sent.leftOut, undefined);
		assert.deepEqual(times(sent, dates[0]), times(horizon, dates[0]));
	}
	assert.deepEqual(horizonForWorker({ ...whole, own: null }, { ...needs, base: false }).leftOut, ['sunset', 'base'], 'base level off: not needed');
});

test('a base level left out by mistake stops the calculator', () => {
	const sent = { ...horizonForWorker(whole, needs), own: null };
	assert.throws(() => new ZemanFunctions(geo, config(sent), dates[0]), LeftOutError);
});

test('the zemanim say which horizons they need', () => {
	assert.deepEqual([...visibleHorizonsOf(['getNetz', 'date', 'getShkiya', 'constructor'])], ['sunrise']);
	assert.deepEqual([...visibleHorizonsOf(['getTzet'])], []);
	// a method that looks for a visible time itself and isn't listed would only be found out by a print that stops
	for (const name of methodNames) {
		const body = String(ZemanFunctions.prototype[name]);
		if (name === 'constructor' || name === 'getVisibleSunriseEpochMs') continue;
		if (/\.getVisibleSunrise(EpochMs)?\(/.test(body) && /^get|^test/.test(name)) assert.ok(visibleHorizonsOf([name]).has('sunrise'), name);
		if (/\.getVisibleSunset\(/.test(body)) assert.ok(visibleHorizonsOf([name]).has('sunset'), name);
	}
});

test('no horizon', () => assert.equal(horizonForWorker(null, needs), null));
