// The visible sunrises a print traces ahead (print/sunrises.js): the times its pages would trace themselves, traced once,
// and kept for the next print of the same data only.
// Run: node --test _tests/refraction/print-sunrises.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import '../../assets/libraries/temporal-polyfill/global.min.js';

Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 4, deviceMemory: 8 }, configurable: true });
const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { ZemanFunctions, seedVisibleSunrises, sunriseKey, zDTFromFunc } = await import('../../assets/js/core/ROYZmanim.js');
const { zemanimConfigFrom } = await import('../../assets/js/core/zmanimSettings.js');

// print/sunrise-worker.js, run here: the tasks of all "workers" go through the one module
let receive, answer, traced = [], crash = false;
const addListener = globalThis.addEventListener;
globalThis.addEventListener = (type, f) => { if (type === 'message') receive = f; };
globalThis.postMessage = data => answer(data);
await import('../../assets/js/print/sunrise-worker.js');
globalThis.addEventListener = addListener;
let started = 0;
let queue = Promise.resolve();
globalThis.Worker = class extends EventTarget {
	constructor(_url, options) { super(); started++; options?.type; }
	terminate() { this.dead = true; }
	postMessage(message) {
		const data = structuredClone(message);
		queue = queue.then(async () => {
			if (this.dead) return;
			if (!Array.isArray(data)) { this.place = data; return; }
			traced.push(...data);
			await receive({ data: this.place });
			const result = crash ? { error: 'crashed' } : await new Promise(resolve => { answer = resolve; receive({ data }); });
			this.dispatchEvent(new MessageEvent('message', { data: result }));
		});
	}
};
const { printSunrises, daysBetween } = await import('../../assets/js/print/sunrises.js');

const flat = (from, heightM) => Array.from({ length: 700 }, (_, i) => ({ azimuthDeg: from + i / 10, distanceKm: 9, heightM }));
const horizon = { mode: 'vantage', fullHorizons: true, params: { minKm: 1 }, points: [60, 140].map((h, k) =>
	({ lat: 40.8 + k / 500, lon: -73.7, ground: 20, height: 21.8, sunrise: flat(55, h), sunset: flat(235, h) })) };
const geo = new GeoLocation('test', 40.8, -73.7, 25, 'America/New_York');
const zemanim = { elevation: true, baseLevel: false, fixedMil: false, rtKulah: true, melakha: { minutes: 30, degree: 7.165 }, candleLighting: 20 };
const dates = daysBetween(Temporal.PlainDate.from('2027-03-18'), Temporal.PlainDate.from('2027-03-24'));
const place = { geo, zemanim, horizon, tableJson: '{}', normals: null, dates, full: true };

test('each day once, the times the pages would trace themselves, and none again for the same data', async () => {
	assert.equal(dates.length, 7);
	const [sunrises] = await printSunrises([place]);
	assert.deepEqual(traced.sort(), dates.map(String));
	assert.equal(Object.keys(sunrises).length, 14);
	const plain = zemanimConfigFrom(zemanim, { horizon });
	// seeded and without a horizon that could be traced: the times can only be the ones given
	const seeded = seedVisibleSunrises(zemanimConfigFrom(zemanim, { horizon: { ...horizon, leftOut: ['sunrise'] } }), sunrises);
	for (const date of dates)
		for (const zeman of ['getNetz', 'testSunriseHBWorking'])
			assert.equal(zDTFromFunc(new ZemanFunctions(geo, seeded, date)[zeman]()).epochMilliseconds,
				zDTFromFunc(new ZemanFunctions(geo, plain, date)[zeman]()).epochMilliseconds, `${zeman} ${date}`);
	traced = [];
	assert.deepEqual(await printSunrises([place]), [sunrises]);
	assert.deepEqual(traced, []);
});

test('only the days not kept yet are traced', async () => {
	traced = [];
	const [sunrises] = await printSunrises([{ ...place, dates: [...dates, dates[6].add({ days: 1 })] }]);
	assert.deepEqual(traced, ['2027-03-25']);
	assert.ok(sunriseKey(dates[0]) in sunrises);
});

test('other air, place, eye or terrain: traced again', async () => {
	const higher = { ...horizon, points: horizon.points.map(p => ({ ...p, height: p.height + 1 })) };
	const other = { ...horizon, points: horizon.points.slice(1) };
	for (const change of [{ tableJson: '{"2027-03-18|sunrise":{"temperatureC":5}}' }, { geo: new GeoLocation('test', 40.8, -73.7, 30, 'America/New_York') },
		{ horizon: higher }, { horizon: other }]) {
		traced = [];
		await printSunrises([{ ...place, dates: dates.slice(0, 2), ...change }]);
		assert.equal(traced.length, 2, Object.keys(change)[0]);
	}
});

test('without a horizon, or when the workers fail, the print goes on without them and nothing is kept', async () => {
	traced = [];
	assert.deepEqual(await printSunrises([{ ...place, horizon: null }]), [{}]);
	assert.deepEqual(traced, []);
	crash = true;
	const failing = { ...place, tableJson: '{"other":1}' };
	assert.deepEqual(await printSunrises([failing]), [{}]);
	crash = false;
	traced = [];
	await printSunrises([failing]);
	assert.equal(traced.length, 7);
});

test('a large horizon caps worker starts before any copies are dispatched', async () => {
	// 300 profiles at 2 MiB each allow only one worker on the simulated 8 GB device.
	const point = { ...horizon.points[0], sunrise: horizon.points[0].sunrise.slice(0, 2), sunset: [] };
	const large = { ...horizon, points: Array(300).fill(point) };
	started = 0;
	crash = true; // test startup only, without tracing this synthetic horizon
	try {
		await printSunrises([{ ...place, horizon: large }]);
		assert.equal(started, 1);
	} finally {
		crash = false;
	}
});
