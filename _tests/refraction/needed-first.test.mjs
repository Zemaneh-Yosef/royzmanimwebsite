// Days asked for ahead (prefetchAround) wait until every day needed now has its visible sunrise (load-invariants.md).
// Run: node --test _tests/refraction/needed-first.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const pool = await import('../../assets/js/astro/visible-horizon-client.js');
const { default: VisibleSunriseClient } = await import('../../assets/js/astro/visible-sunrise-client.js');
const { loadVisibleSunriseStore } = await import('../../assets/js/core/visible-sunrise-store.js');

const today = Temporal.PlainDate.from('2027-01-10'), day = (/** @type {number} */ k) => today.add({ days: k }).toString();
const geo = new GeoLocation('t', 40, -74, 0, 'America/New_York');
const horizon = { mode: 'vantage', fullHorizons: true, id: 'h', points: [1, 2].map(k => ({ lat: 40, lon: -74, k, sunrise: [{ azimuthDeg: 90, distanceKm: 9, heightM: 50 }], sunset: [] })) };
let stamp = 0;
/** two workers, kept from test to test as the page keeps them, that answer only when told to */
const workers = [];
pool.setWorkerFactory(() => {
	const w = { got: [], on: {}, postMessage(m) { this.got.push(m); }, addEventListener(t, f) { this.on[t] = f; }, terminate() {} };
	workers.push(w); return w;
}, 2);

/** a page's client */
async function setUp(/** @type {import("node:test").TestContext} */ t) {
	for (const w of workers) w.got = [];
	await loadVisibleSunriseStore();
	const shown = [], client = new VisibleSunriseClient((d) => shown.push(d.toString()));
	client.configure({ horizon, atmosphereProvider: null }, geo, 'needed' + stamp++);
	t.after(() => client.terminate());
	return {
		client, shown,
		/** the days sent to be computed, in order */
		sent: () => workers[0].got.filter(m => m.type === 'compute').map(m => m.date),
		answer(date, more = {}) {
			for (const w of workers) {
				const { slot, gen } = w.got.findLast(m => m.type === 'compute' && m.date === date);
				w.on.message({ data: { job: 'sunrise', slot, gen, date, ms: 1000, ...more } });
			}
		}
	};
}

test('days asked for ahead start once the day on screen has its time, nearest first', async (t) => {
	const s = await setUp(t);
	s.client.request(today);
	s.client.prefetchAround(today, 2);
	assert.deepEqual(s.sent(), [day(0)]);
	s.answer(day(0));
	assert.deepEqual(s.sent(), [day(0), day(1), day(-1), day(2), day(-2)]);
	for (const k of [1, -1, 2, -2]) s.answer(day(k));
	assert.deepEqual(s.shown.toSorted(), [day(-2), day(-1), day(0), day(1), day(2)], 'every day is answered');
	assert.equal(s.client.pending.size, 0);
});

test('several days needed now are computed together, and the others wait for all of them', async (t) => {
	const s = await setUp(t);
	s.client.request(today);
	s.client.request(today.add({ days: 1 }));
	s.client.prefetchAround(today, 1);
	assert.deepEqual(s.sent(), [day(0), day(1)]);
	s.answer(day(0));
	assert.deepEqual(s.sent(), [day(0), day(1)]);
	s.answer(day(1));
	assert.deepEqual(s.sent(), [day(0), day(1), day(-1)]);
});

test('going to a waiting day, or to one not asked for yet, starts it at once', async (t) => {
	const s = await setUp(t);
	s.client.request(today);
	s.client.prefetchAround(today, 2);
	s.client.request(today.add({ days: 2 }));
	assert.deepEqual(s.sent(), [day(0), day(2)]);
	assert.equal(workers[0].got.findLast(m => m.type === 'compute').priority, 0);
	s.client.request(today.add({ days: 30 }));
	assert.deepEqual(s.sent(), [day(0), day(2), day(30)]);
	for (const k of [0, 2, 30]) s.answer(day(k));
	assert.deepEqual(s.sent(), [day(0), day(2), day(30), day(1), day(-1), day(-2)], 'none is asked for twice');
});

test('a day needed now that fails is tried again before the others start, and they start even if it fails for good', async (t) => {
	const s = await setUp(t);
	s.client.request(today);
	s.client.prefetchAround(today, 1);
	s.answer(day(0), { ms: NaN, failed: true });
	assert.deepEqual(s.sent(), [day(0), day(0)]);
	s.answer(day(0), { ms: NaN, failed: true });
	assert.deepEqual(s.sent(), [day(0), day(0), day(1), day(-1)]);
});

test('on the calendar only the day on screen is needed now, not the days the "up next" marker looks at', async () => {
	const { default: ZmanimList } = await import('../../assets/js/ui/zmanim-list.js');
	const now = Temporal.Now.plainDateISO('UTC'), asked = [];
	for (const onScreen of [now, now.add({ days: 40 })]) {
		asked.length = 0;
		let date = onScreen, config;
		const list = Object.assign(Object.create(ZmanimList.prototype), {
			geoLocation: { getTimeZone: () => 'UTC' }, _shownDate: null,
			netzWorker: { configure() {}, request: (/** @type {Temporal.PlainDate} */ d, /** @type {number} */ priority) => asked.push([d.toString(), priority]) },
			zemanimConfig: () => ({ config: config = {}, inIsrael: false }),
			ZemanClass: class { setDate() {} getHatzoth() { return Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO('UTC'); } },
			jCal: { setInIsrael() {}, setDate(d) { date = d; }, getDate: () => date, getZmanimInfo() { config.deferVisibleSunrise(date); return {}; } },
			upcomingExtras: () => [], upcomingRows() {}, _scheduleUpcoming() {}
		});
		list._setupZmanCalc({ horizon });
		list.setNextUpcomingZman();
		const shown = onScreen.equals(now);
		assert.deepEqual(asked, [[now.toString(), shown ? 0 : 1], [now.add({ days: 1 }).toString(), 1]]);
		assert.ok(date.equals(onScreen), 'back on the day on screen');
		config.deferVisibleSunrise(onScreen);
		assert.deepEqual(asked.at(-1), [onScreen.toString(), 0]);
	}
});

test('waiting days are dropped with their place, and when the workers are lost', async (t) => {
	const s = await setUp(t);
	s.client.request(today);
	s.client.prefetchAround(today, 1);
	s.client.configure({ horizon, atmosphereProvider: null }, geo, 'needed' + stamp++);
	s.client.request(today);
	s.answer(day(0));
	assert.deepEqual(s.sent(), [day(0), day(0)], "the old place's days are not computed for the new one");

	s.client.request(today.add({ days: 5 }));
	s.client.prefetchAround(today.add({ days: 5 }), 1);
	const quiet = [console.error, console.warn];
	console.error = console.warn = () => {};
	try { workers[0].on.error(new Event('error')); } finally { [console.error, console.warn] = quiet; }
	assert.equal(s.client.pending.size, 0);
	assert.equal(s.client.busy, false);
});
