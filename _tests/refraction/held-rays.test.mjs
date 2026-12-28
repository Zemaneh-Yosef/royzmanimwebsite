// Rays a duct holds: found out in few steps, never given a value, and never confused with running out of steps (ray-invariants.md).
// Run: node --test _tests/refraction/held-rays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { EARTH_M, calculator, date, ductPath, flat, medium, module, place, within } from './duct-air.mjs';

/** slopes a held ray may take: 3,000 steps of seven (a millimetre off the level took 2,259) */
const FEW = 7 * 3000;
/** and one that starts a hair off the level it is held at, where it crosses it back and forth before it is taken along */
const HAIR = 7 * 600_000;

test('a level ray held by a duct leads nowhere, and that is soon known', () => {
	for (const eye of [1.8, 1.999, 2, 2.001]) for (const rise of [3, 5])
		assert.ok(Number.isNaN(within(FEW, () => medium(rise).refraction(eye, 0, EARTH_M))), `${eye} m, ${rise} C`);
});

test('an eye a hair above or below the level', () => {
	for (const rise of [3, 5]) for (const off of [1e-14, 1e-12, 1e-10, 1e-8, 1e-6, 1e-4]) for (const side of [1, -1])
		assert.ok(Number.isNaN(within(HAIR, () => medium(rise).refraction(2 + side * off, 0, EARTH_M))), `${side * off} m, ${rise} C`);
});

test('a ray along the level is still there far off', () => {
	for (const rise of [3, 5]) for (const km of [10, 50, 400])
		assert.ok(Math.abs(within(FEW, () => medium(rise).heightAt(2, 0, EARTH_M, km * 1000)) - 2) < 1e-6);
});

test('held up to the angle Bouguer\'s invariant gives, free above it', () => {
	// the angle whose cosine is the least M above over M at the eye: 0.04361 deg for 3 C, 0.12296 deg for 5 C
	for (const [rise, held, free] of [[3, 0.0430, 0.0442], [5, 0.1215, 0.1235]]) {
		assert.ok(Number.isNaN(medium(rise).refraction(1.999, held, EARTH_M)), `${rise} C`);
		assert.ok(Number.isFinite(medium(rise).refraction(1.999, free, EARTH_M)), `${rise} C`);
	}
});

test('a duct that ends along the way lets its rays out', () => {
	const inside = medium(3, [0, 10, 25]).refraction(1.8, 0, EARTH_M);
	assert.ok(Number.isNaN(inside), 'one that does not end');
	// a duct for 25 km, and plain air from 50 km on
	const ends = [...ductPath(3, [0, 10, 25]), ...ductPath(-1, [50, 100, 400])];
	const path = module.createPathAtmosphere(ends, 'ends', { surfaceLayer: false, latitudeDeg: 45 });
	for (const eye of [1.8, 2]) assert.ok(Number.isFinite(within(HAIR, () => path.refraction(eye, 0.03, EARTH_M))), `${eye} m`);
});

test('a flat horizon has no visible time of its own in such air, a higher one does', () => {
	for (const eye of [1.8, 2]) for (const [el, seen] of [[0, false], [0.2, true]]) {
		const get = (/** @type {string} */ f, /** @type {number} */ from) => within(100 * FEW, () => calculator(3)[f](date, place(eye), flat(el, from), { observerHeightM: eye, averageIfHeld: false }));
		assert.equal(Number.isFinite(get('getVisibleSunrise', 105)), seen);
		assert.equal(Number.isFinite(get('getVisibleSunset', 215)), seen);
	}
});

/** steps kept to millimetres, so that no ray gets anywhere @param {() => any} f */
const crawling = f => {
	const pow = Math.pow;
	let n = 0;
	// the step's length is multiplied by 0.9 pow(error, -0.2), at least 0.2: twelve times that least, then kept
	Math.pow = (x, y) => y === -0.2 ? (n++ < 12 ? 0 : 1 / 0.9) : pow(x, y);
	try { return f(); } finally { Math.pow = pow; }
};

test('running out of steps is an error of its own, not a held ray', () => {
	const atm = medium(1);
	assert.throws(() => within(7 * 4e6, () => crawling(() => atm.refraction(1.8, 1, EARTH_M))), { name: 'RayWorkError' });
	assert.ok(Number.isFinite(atm.refraction(1.8, 1, EARTH_M)), 'and nothing is kept of it');
});

test('a vantage point that ran out of steps fails the time: it could have been the first', () => {
	const ridge = Array.from({ length: 200 }, (_, i) => ({ azimuthDeg: 100 + i / 5, elevationDeg: 0.5 }));
	const point = (/** @type {number} */ lat) => ({ lat, lon: 12, ground: 10, height: 11.8, sunrise: ridge, sunset: [] });
	const set = { mode: 'vantage', fullHorizons: true, points: [point(45), point(45.001)] };
	const failing = (/** @type {Error} */ error) => {
		const c = calculator(1), visible = c._visibleEvent.bind(c);
		let n = 0;
		c._visibleEvent = (...args) => { if (n++ === 0) throw error; return visible(...args); };
		return c.getVisibleSunrise(date, place(0), set, {});
	};
	assert.throws(() => failing(new module.RayWorkError()), { name: 'RayWorkError' });
	const log = console.error;
	console.error = () => {};
	try { assert.ok(Number.isFinite(failing(new Error('other'))), 'other failures as before'); } finally { console.error = log; }
});

test('the listed sunrise falls back to the standard horizon', () => {
	const c = calculator(1), geo = place(0), log = console.warn;
	const from = c._mediumFrom.bind(c);
	c._mediumFrom = (...args) => { const atm = from(...args); return atm && { ...atm, seaHorizon: () => { throw new module.RayWorkError(); } }; };
	console.warn = () => {};
	try {
		const plain = new module.default();
		plain.configureForLocation(geo);
		assert.equal(c.getSunrises(date, geo).seaLevel, plain.getSunrises(date, geo).seaLevel);
	} finally { console.warn = log; }
});
