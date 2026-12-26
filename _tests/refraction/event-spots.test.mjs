// Run from the repository root:  node --test _tests/refraction/event-spots.test.mjs
// An area's spots are traced only for the event the server kept them for, and asked for that way.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';
import { eventSpots } from '../../assets/js/astro/event-spots.js';
import { fetchHorizonForArea, unpackHorizonSet } from '../../assets/js/astro/horizon-client.js';
import * as pool from '../../assets/js/astro/visible-horizon-client.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { default: ROYSPACalculator } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');

const flat = (from, heightM) => Array.from({ length: 700 }, (_, i) => ({ azimuthDeg: from + i / 10, distanceKm: 9, heightM }));
const spot = (k, wins) => ({ lat: 40.8 + k / 500, lon: -73.7, ground: 20, height: 21.8, wins, sunrise: flat(55, 100 - 10 * k), sunset: flat(235, 100 - 10 * k) });
const rise = { sunrise: [[60, 90]] }, down = { sunset: [[240, 270]] };
const area = (algo, points) => ({ mode: 'vantage', fullHorizons: true, params: { minKm: 1 }, terrain: { algo }, points });

test('which spots count for an event', () => {
	const points = [spot(0, rise), spot(1, down), spot(2, { ...rise, ...down })];
	assert.deepEqual(eventSpots(area(8, points), 'sunrise'), [points[0], points[2]]);
	assert.deepEqual(eventSpots(area(8, points), 'sunset'), [points[1], points[2]]);
	assert.deepEqual(eventSpots(area(7, points), 'sunrise'), points, 'an older shortlist: all of them');
	assert.deepEqual(eventSpots({ ...area(8, points), terrain: undefined }, 'sunrise'), points, 'a set that does not say');
	assert.deepEqual(eventSpots(area(8, [points[1]]), 'sunrise'), [points[1]], 'none marked: all of them');
	const cut = area(8, [{ ...points[0], sunset: [] }, { ...points[1], sunrise: [] }]);
	assert.deepEqual(eventSpots(cut, 'sunrise'), [cut.points[0]], 'as the server cuts them');
});

test('the times come from those spots alone, whole or cut by the server', () => {
	const geo = new GeoLocation('test', 40.8, -73.7, 0, 'America/New_York'), date = Temporal.PlainDate.from('2027-03-20');
	const points = [spot(0, rise), spot(1, down)];            // the second sees lower on both sides, but is kept for sunset
	const get = (set, event) => new ROYSPACalculator()[`getVisible${event}`](date, geo, set);
	const whole = area(8, points), cut = area(8, [{ ...points[0], sunset: [] }, { ...points[1], sunrise: [] }]);
	for (const [event, k] of [['Sunrise', 0], ['Sunset', 1]]) {
		const alone = get(area(8, [points[k]]), event);
		assert.ok(Number.isFinite(alone));
		assert.equal(get(whole, event), alone, event);
		assert.equal(get(cut, event), alone, `${event}, cut`);
	}
	assert.ok(get(area(7, points), 'Sunrise') < get(whole, 'Sunrise'), 'an older set is still traced whole');
});

test('asked for with needed=1; an empty profile unpacks as none', async () => {
	const asked = [];
	const fetch = async (u) => { asked.push(String(u)); return new Response(JSON.stringify({ mode: 'point', points: [{ lat: 1, lon: 2 }] })); };
	await fetchHorizonForArea('https://spots.test', 40, -74, { fetch });
	await fetchHorizonForArea('https://spots.test', 40, -74, { fetch, base: false, needed: true });
	assert.ok(!asked[0].includes('needed') && asked[1].endsWith('&packed=1&base=0&needed=1'), asked.join(' '));
	const columns = { count: [0, 1] };
	for (const event of ['sunrise', 'sunset']) for (const c of ['azimuth', 'distance', 'height', 'hasFloor', 'floor', 'alternates.count', 'alternates.distance', 'alternates.height'])
		columns[`${event}.${c}`] = event === 'sunset' && ['azimuth', 'distance', 'height', 'hasFloor', 'alternates.count'].includes(c) ? [0] : [];
	const set = unpackHorizonSet({ mode: 'vantage', packed: 1, needed: true, points: [{ lat: 1, lon: 2, height: 3, wins: down }], columns });
	assert.deepEqual(set.points[0].sunrise, []);
	assert.equal(set.points[0].sunset.length, 1);
});

test('only sunrise spots are shared out, and no worker is left without one', () => {
	const sent = [];
	pool.setWorkerFactory(() => { const w = { got: [], postMessage(m) { this.got.push(m); }, addEventListener() {}, terminate() {} }; sent.push(w); return w; }, 4);
	const slot = pool.registerSunriseSlot({ onAnswer() {}, pendingCount: () => 0, onWorkerLost() {} });
	const init = points => ({ type: 'init', gen: 1, horizon: area(8, points) });
	const shares = () => sent.map(w => w.got.filter(m => m.type === 'init').at(-1)).filter(Boolean).map(m => m.horizon.points);
	slot.send(init([0, 1, 2, 3, 4].map(k => spot(k, rise))));
	assert.equal(sent.length, 4);
	for (const w of sent) w.got.length = 0;
	const few = [spot(0, rise), spot(1, down), spot(2, rise), spot(3, down)];
	slot.send(init(few));
	assert.deepEqual(shares().flat().map(p => p.lat).sort(), [few[0].lat, few[2].lat]);
	assert.ok(shares().every(p => p.length));
	pool.setWorkerFactory(() => { throw new Error('done'); });
});
