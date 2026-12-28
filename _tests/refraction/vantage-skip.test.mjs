// A vantage set's best visible sunrise / sunset, found without tracing points that cannot win, is the one tracing every
// point gives; and it doesn't depend on the order of the points.
// Run: node --test _tests/refraction/vantage-skip.test.mjs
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
	const horizon = (from) => Array.from({ length: 700 }, (_, i) => {
		const distanceKm = 1.5 + 25 * random();
		return { azimuthDeg: from + i / 10, distanceKm, heightM: ground + lift + 40 * random(), floorM: 0,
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

for (const [name, path] of Object.entries(airs))
	test(`skipping points gives every point's best time: ${name} air`, () => {
		const calculator = () => {
			const c = new ROYSPACalculator();
			if (path) c.setAtmosphereProvider((date, event) => ({ key: `${name}|${date.toString()}|${event}`, path }));
			return c;
		};
		const geo = new GeoLocation('test', 40.8, -73.7, 0, 'America/New_York');
		const set = { mode: 'vantage', fullHorizons: true, points }, turned = { ...set, points: [...points].reverse() };
		const [skipping, reversed, every] = [calculator(), calculator(), calculator()];
		let traced = 0;
		const visible = skipping._visibleEvent.bind(skipping);
		skipping._visibleEvent = (...args) => { traced++; return visible(...args); };
		for (const day of ['2027-01-15', '2027-04-10', '2027-06-21', '2027-10-02']) {
			const date = Temporal.PlainDate.from(day);
			for (const [event, get] of [['sunrise', 'getVisibleSunrise'], ['sunset', 'getVisibleSunset']]) {
				const best = every.getVisibleEvents(date, geo, set, event, { inversionCorrection: true })[0].epochMs;
				assert.equal(skipping[get](date, geo, set, { inversionCorrection: true, averageIfHeld:false }), best, `${day} ${event}`);
				assert.equal(reversed[get](date, geo, turned, { inversionCorrection: true, averageIfHeld:false }), best, `${day} ${event}, points reversed`);
			}
		}
		assert.ok(traced < 8 * points.length, 'some points are skipped');
	});

// The whole Sun is up only once the lowest point of its edge is clear, straight below its centre: a horizon above that point
// hides it, though the Sun's top may long be seen there. So a point is left out as soon as that shows it can't be first.
for (const [name, path] of Object.entries(airs))
	test(`the whole Sun: only points that can be first are searched, and none is missed: ${name} air`, () => {
		const calculator = () => {
			const c = new ROYSPACalculator();
			if (path) c.setAtmosphereProvider((date, event) => ({ key: `${name}|${date.toString()}|${event}`, path }));
			return c;
		};
		const geo = new GeoLocation('test', 40.8, -73.7, 0, 'America/New_York'), options = { inversionCorrection: true, limb: 'full' };
		const set = { mode: 'vantage', fullHorizons: true, points }, days = ['2027-01-15', '2027-06-21'];
		const skipping = calculator(), every = calculator();
		let searched = 0;
		const visible = skipping._visibleEvent.bind(skipping);
		skipping._visibleEvent = (...args) => { searched++; return visible(...args); };
		for (const day of days) {
			const date = Temporal.PlainDate.from(day);
			for (const [event, get] of [['sunrise', 'getVisibleSunrise'], ['sunset', 'getVisibleSunset']])
				assert.equal(skipping[get](date, geo, set, { ...options, averageIfHeld: false }), every.getVisibleEvents(date, geo, set, event, options)[0].epochMs, `${day} ${event}`);
		}
		assert.ok(searched < days.length * 2 * points.length, `some points are skipped (${searched} searched)`);
	});

test('an inversion below a hill, where thresholds fall just above the sea horizon', () => {
	// hills of 700-900 m over a coastal plain under a strong inversion: just above the sea horizon the light bends
	// most, so a ridge seen a little higher can show the Sun longer. These sets (found by trying random ones) gave a
	// sunset 1 to 9 s early while points were skipped as if a higher ridge always hid the Sun sooner
	const path = [column(0, [4, 6, 8, 9.5, 10, 8, 5, -8, -47]), column(40, [5.5, 7.5, 9.5, 11, 11.5, 9.5, 6.5, -6.5, -45.5])];
	const geo = new GeoLocation('test', 31.78, 35.2, 0, 'Asia/Jerusalem'), date = Temporal.PlainDate.from('2027-03-19');
	for (const [start, highest] of [[2174218, 60], [3039595, 120], [3752305, 120]]) {
		seed = start;
		const hills = Array.from({ length: 4 }, () => {
			const ground = 700 + 200 * random();
			return { lat: 31.75 + 0.08 * random(), lon: 35.15 + 0.05 * random(), ground, height: ground + 1.8,
				sunset: Array.from({ length: 40 }, (_, i) => ({ azimuthDeg: 267 + i / 10, distanceKm: 60 + 50 * random(), heightM: highest * random(), floorM: 0 })) };
		});
		const set = { mode: 'vantage', fullHorizons: true, points: hills };
		const calculator = () => {
			const c = new ROYSPACalculator();
			c.setAtmosphereProvider(() => ({ key: 'hills', path }));
			return c;
		};
		assert.equal(calculator().getVisibleSunset(date, geo, set, {}), calculator().getVisibleEvents(date, geo, set, 'sunset', {})[0].epochMs, `set ${start}`);
	}
});
