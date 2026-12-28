// The rays that only bound what a vantage point can see are traced to a looser tolerance: they stay well within the slack of those bounds, and
// the best time stays the one of every point traced, from calm air to a duct.
// Run: node --test _tests/refraction/bound-rays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { default: ROYSPACalculator } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');

let seed = 1;
const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
/** points around (40.8, -73.7), across the 0.01 deg latitude steps, each with its own ridges */
const points = Array.from({ length: 14 }, () => {
	const ground = 5 + 60 * random(), lift = 60 * random();
	const horizon = (from) => Array.from({ length: 350 }, (_, i) => {
		const distanceKm = 1.5 + 25 * random();
		return { azimuthDeg: from + i / 5, distanceKm, heightM: ground + lift + 40 * random(), floorM: 0,
			...(i % 5 ? {} : { alternates: [[distanceKm + 20, ground + lift + 90 * random()]] }) };
	});
	return { lat: 40.79 + 0.02 * random(), lon: -73.71 + 0.02 * random(), ground, height: ground + 1.8, sunrise: horizon(55), sunset: horizon(235) };
});
const column = (distanceKm, temps) => ({ distanceKm, levels: [2, 25, 50, 100, 200, 500, 1000, 3000, 9000].map((h, i) => ({ h, t: temps[i], p: 1016 * Math.exp(-h / 8200) })) });
const airs = {
	standard: null,
	inversion: [column(0, [4, 6, 8, 9.5, 10, 8, 5, -8, -47]), column(60, [6, 8, 10, 11, 11.5, 9.5, 6, -7, -46])],
	// air over hot ground: rays near it bend away from the Earth
	hot: [column(0, [34, 32, 31, 30, 29, 26, 21, 5, -35]), column(60, [36, 33, 31.5, 30.5, 29, 26, 21, 5, -35])]
};

const geo = new GeoLocation('test', 40.8, -73.7, 0, 'America/New_York');
const inAir = (name, path) => {
	const c = new ROYSPACalculator();
	c.setAtmosphereProvider((date, event) => ({ key: `${name}|${date.toString()}|${event}`, path }));
	return c;
};
/** the lowest 40 to 200 m warming with height by up to 0.13 C a metre */
const sweep = [0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.12, 0.13].map((rise, k) => {
	const warm = [2, 25, 50, 100, 200].map(h => 4 + rise * Math.min(h, 40 + 20 * k)), top = [500, 1000, 3000, 9000].map(h => warm[4] - 0.0065 * (h - 200));
	return { name: `${rise} C/m`, path: [column(0, [...warm, ...top]), column(60, [...warm, ...top].map(t => t + 1))] };
});
const mediumOf = ({ name, path }) => inAir(name, path)._mediumFrom({ key: name, path }, Temporal.PlainDate.from('2027-01-15'), 'sunrise', geo, 0);
const R = new ROYSPACalculator().getEarthRadius() * 1000;

test('the best time is that of every point traced, up to a duct', () => {
	assert.ok(mediumOf(sweep.at(-1)).sharpest() * R > 1, 'the last air is a duct');
	const set = { mode: 'vantage', fullHorizons: true, points };
	for (const [k, { name, path }] of sweep.entries()) {
		const [day, event, get] = k % 2 ? ['2027-06-21', 'sunset', 'getVisibleSunset'] : ['2027-01-15', 'sunrise', 'getVisibleSunrise'];
		const date = Temporal.PlainDate.from(day);
		assert.equal(inAir(name, path)[get](date, geo, set, {averageIfHeld:false}), inAir(name, path).getVisibleEvents(date, geo, set, event, {})[0].epochMs, `${name} ${day} ${event}`);
	}
});

test('a bounding ray leads to within a fifth of THRESHOLD_SLACK_DEG of the exact one, and leaves exact ones as they were', () => {
	for (const air of sweep) {
		const m = mediumOf(air);
		if (m.sharpest() * R > 1) continue;                    // (a ray held in a duct takes seconds)
		for (const ho of [2, 30, 120, 900]) for (let i = 0; i <= 12; i++) {
			// from the straight line to a surface at sea level, up past level; let down to as far below it
			const a = (1 - i / 10) * -Math.sqrt(2 * ho / R) * 180 / Math.PI, exact = m.refraction(ho, a, R, -ho / 2);
			const bound = m.boundRefraction(ho, a, R, -ho / 2);
			assert.ok(Number.isNaN(exact) ? Number.isNaN(bound) : Math.abs(bound - exact) < 0.01 / 5, `${air.name}, ${ho} m, ${a} deg: ${bound} ${exact}`);
			assert.equal(m.refraction(ho, a, R, -ho / 2), exact);
		}
	}
});
