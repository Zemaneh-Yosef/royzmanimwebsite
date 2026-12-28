// One night length serves every vantage point of a place when points that can't be first are left out (ray-invariants.md).
// It must never be shorter than a point's own, and the place's time must stay the one every point on its own gives.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ductPath, module as rays } from './duct-air.mjs';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const at = (lat, lon) => new GeoLocation('made up', lat, lon, 30, 'UTC');
/** monthly averages, to which the 15 s rule applies (a forecast's path has none) */
const average = () => ({ key: 'average', source: 'climatology', path: ductPath(-0.2) });
const calculator = () => { const c = new rays.default(); c.setAtmosphereProvider(average); return c; };

test('no point has a longer night than the one used for the place', () => {
	const c = calculator();
	for (const lat of [-52, 0, 31.8, 40.6, 60, 66])
		for (let day = Temporal.PlainDate.from('2026-09-05'); day.year < 2027 || day.month < 9; day = day.add({ days: 24 })) {
			const geos = [[0, 0], [0.12, 0.2], [-0.1, -0.2], [0.05, 0.3], [-0.02, -0.3]].map(([y, x]) => at(lat + y, 12 + x));
			const most = c._longestNight(day, geos);
			// NaN (the Sun does not rise or set at an end of the place) gets the whole 15 s
			for (const g of geos) assert.ok(!(c._nightHours(day, g) > most), `${lat} ${day}`);
		}
});

const ridge = heightM => Array.from({ length: 700 }, (_, i) => ({ azimuthDeg: 55 + i / 10, heightM: heightM + i % 5, distanceKm: 9 + i % 7, floorM: 0 }));
const points = [70, 24, 30, 22, 45, 26].map((height, i) => ({
	lat: 45 + i / 40, lon: 12 + i % 3 / 40, height: 30, ground: 28.2, sunrise: ridge(height), sunset: []
}));
const setOf = pts => ({ mode: /** @type {const} */ ('vantage'), fullHorizons: true, points: pts });

test('a place sharing one night has the first of its points\' own times, over the whole ramp of the 15 s rule', () => {
	// nights of about 11.5 to 15.5 hours: before, within and past the ramp
	for (const iso of ['2026-09-20', '2026-10-16', '2026-10-24', '2026-11-03', '2026-12-21']) {
		const date = Temporal.PlainDate.from(iso);
		for (const ramp of [true, false]) {
			const c = calculator();
			c.setInversionRamp(ramp);
			const own = points.map(p => c.getVisibleSunrise(date, at(45, 12), setOf([p]), { inversionCorrection: true }));
			for (const order of [points, [...points].reverse()]) {
				const fresh = calculator();
				fresh.setInversionRamp(ramp);
				assert.equal(fresh.getVisibleSunrise(date, at(45, 12), setOf(order), { inversionCorrection: true }), Math.min(...own), `${iso} ${ramp}`);
			}
		}
	}
});

test('the place\'s night is worked out once a day, from two points', () => {
	const c = calculator(), nights = c._nightHours;
	const seen = new Set();
	let shared = 0;
	const longest = c._longestNight;
	c._longestNight = function (...args) {
		shared++;
		this._nightHours = function (d, g) { seen.add(g.getLatitude()); return nights.call(this, d, g); };
		try { return longest.apply(this, args); } finally { this._nightHours = nights; }
	};
	c.getVisibleSunrise(Temporal.PlainDate.from('2026-12-21'), at(45, 12), setOf(points), { inversionCorrection: true });
	assert.equal(shared, 1);
	assert.deepEqual([...seen].sort(), [45, 45.125]);
});
