// Reference values from 17bed61 on Node 26.13.1. Keep both the exact and bounding rays
// independent of the implementation under test, including rays that meet the surface.
import assert from 'node:assert/strict';
import test from 'node:test';
import { date, ductPath, EARTH_M, module as rays, place } from './duct-air.mjs';

const path = ductPath(1.5, [0, 17, 70]).map(({ distanceKm, levels }, i) => ({
	distanceKm,
	levels: levels.map(l => ({ ...l, t: l.t + i, rh: 65 - 5 * i }))
}));
path[1].levels.splice(1, 0, { h: 3.9, t: 6, p: 1013, rh: 60 });

function sample(humidity) {
	const m = rays.createPathAtmosphere(path, 'thin', { humidity, surfaceLayer: false, latitudeDeg: 45 });
	return [-0.5, -0.04, 0, 0.3, 2].flatMap(angle => [
		m.refraction(30, angle, EARTH_M, -30), m.boundRefraction(30, angle, EARTH_M, -30)
	]);
}

const ridge = (start, heightM) => Array.from({ length: 401 }, (_, i) => ({
	azimuthDeg: start + i / 10, heightM: heightM + i % 5, distanceKm: 9 + i % 7, floorM: 0
}));
const points = [55, 20, 34, 70].map((height, i) => ({
	lat: 45 + i / 1000, lon: 12, height: 30, ground: 28.2,
	sunrise: ridge(105, height), sunset: ridge(215, height)
}));

/** @param {typeof points} order */
function times(order) {
	const c = new rays.default();
	c.setAtmosphereProvider(() => ({ key: 'thin', path }));
	const set = { mode: /** @type {const} */ ('vantage'), fullHorizons: true, points: order };
	const geo = place(30);
	return [c.getVisibleSunrise(date, geo, set), c.getVisibleSunrise(date, geo, set, { limb: 'full' }),
		c.getVisibleSunset(date, geo, set)];
}

test('a thin layer between columns preserves dry and humid rays', () => {
	assert.deepEqual(sample(false), [NaN, NaN,
		0.6239955747986151, 0.6239956347608245, 0.612366957076421, 0.6123670237362229,
		0.5365027033609643, 0.5365027410662373, 0.3085603621536739, 0.30856033368628233]);
	assert.deepEqual(sample(true), [NaN, NaN,
		0.6233924226451791, 0.6233924828337638, 0.6117635402735456, 0.6117636071825094,
		0.5359185690221124, 0.5359186086054717, 0.3082507934260157, 0.30825076656126615]);
});

test('first limb, full disk and sunset keep their unrounded times in either vantage order', () => {
	const expected = [1798354089564.5225, 1798354313758.3494, 1798385876899.7];
	assert.deepEqual(times(points), expected);
	assert.deepEqual(times([...points].reverse()), expected);
});

test('the same bounded ray serves both limbs, even with a sea bound between them', () => {
	const c = new rays.default();
	const air = rays.createPathAtmosphere(path, 'same-ray', { surfaceLayer: false, latitudeDeg: 45 });
	const trace = air.boundRefraction;
	let calls = 0;
	air.boundRefraction = (...args) => { calls++; return trace(...args); };
	const { thrFloor } = c._computeThresholds(points[0].sunrise, air, 30, 0, EARTH_M, 1);
	const first = thrFloor(0.3);
	assert.ok(Number.isFinite(first));
	thrFloor(-Infinity);
	const before = calls;
	assert.ok(before > 0);
	assert.equal(thrFloor(0.3), first);
	assert.equal(calls, before);
	assert.notEqual(thrFloor(0.31), first);
	assert.equal(calls, before + 1);
});
