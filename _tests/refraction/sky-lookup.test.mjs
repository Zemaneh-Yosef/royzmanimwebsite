// Past the last column and above the forecast, the rest of a ray's bending is looked up between a few traced rays (skyBend). The same air
// with one more, equal column farther than the ray goes never comes to that, so each ray is traced to the end: both must agree.
// Run: node --test _tests/refraction/sky-lookup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { createPathAtmosphere } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');
const EARTH_M = 6371000, FAR_KM = 5000;
/** 0.01 ms of sunrise: the Sun climbs at most 15" a second */
const AGREES_DEG = 1e-5 * 15 / 3600;

for (const humidity of [false, true])
	test(`looking up a ray's last stretch gives what tracing it gives: ${humidity ? 'moist' : 'dry'} air`, () => {
		const levels = [2, 110, 320, 760, 1500, 3000].map((h, i) => ({ h, t: [4, 9, 8, 6, 2, -8][i], p: 1016 * Math.exp(-h / 8200), rh: 60 }));
		const air = (/** @type {number[]} */ kms) => createPathAtmosphere(kms.map(distanceKm => ({ distanceKm, levels })), undefined, { surfaceLayer: false, humidity });
		const looked = air([0, 50, 150]), traced = air([0, 50, 150, FAR_KM]);
		let compared = 0;
		for (const eye of [2, 40, 800, 3500])
			for (let a = -0.2; a < 12; a += a < 2 ? 0.07 : 0.9) {
				const got = looked.refraction(eye, a, EARTH_M), want = traced.refraction(eye, a, EARTH_M);
				assert.equal(Number.isNaN(got), Number.isNaN(want), `${eye} m, ${a} deg`);
				if (Number.isNaN(want)) continue;
				compared++;
				assert.ok(Math.abs(got - want) < AGREES_DEG, `${eye} m, ${a} deg: ${got} against ${want}`);
			}
		assert.ok(compared > 100, `${compared} rays compared`);
	});

test('a ray almost straight up is hardly bent, looked up or traced', () => {
	// the rays it would be looked up between reach past straight up, where the bending has no smooth course
	const levels = [2, 110, 320, 760, 1500, 3000].map((h, i) => ({ h, t: [4, 9, 8, 6, 2, -8][i], p: 1016 * Math.exp(-h / 8200) }));
	const air = (/** @type {number[]} */ kms) => createPathAtmosphere(kms.map(distanceKm => ({ distanceKm, levels })), undefined, { surfaceLayer: false });
	const looked = air([0]), traced = air([0, FAR_KM]);
	for (const eye of [2, 2999.999, 3500])
		for (let i = 0; i < 100; i++) {
			const a = 89 + i / 100, got = looked.refraction(eye, a, EARTH_M), want = traced.refraction(eye, a, EARTH_M);
			assert.ok(Math.abs(got - want) < AGREES_DEG, `${eye} m, ${a} deg: ${got} against ${want}`);
		}
});
