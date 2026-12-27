// Run from the repository root:  node --test _tests/refraction/incomplete-results.test.mjs
// A failure is not passed off as an answer: a long print never mixes the server's typical air with the monthly
// averages, and a visible sunrise whose calculation failed is tried again and never stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const { createServerPathAtmosphere } = await import('../../assets/js/astro/path-atmosphere.js');
const { oneTypicalSource } = await import('../../assets/js/astro/refraction-data.js');
const pool = await import('../../assets/js/astro/visible-horizon-client.js');
const { createVisibleSunriseEngine } = await import('../../assets/js/astro/visible-sunrise-worker.js');
const { default: VisibleSunriseClient } = await import('../../assets/js/astro/visible-sunrise-client.js');
const { loadVisibleSunriseStore, storedVisibleSunrise } = await import('../../assets/js/core/visible-sunrise-store.js');
const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');

const levels = [2, 100, 500, 1500, 5000, 9000].map(h => ({ h, t: 15 - 6.5 * h / 1000, p: 1013 * Math.exp(-h / 8200) }));
/** a server whose answers for a range starting on `bad` fail the first `times` times */
const server = (bad, times) => {
	const asked = [];
	return { asked, fetch: async (url) => {
		const q = new URL(url).searchParams, from = q.get('from'), days = +q.get('days');
		asked.push(from);
		if (from === bad && times-- > 0) return new Response('busy', { status: 503 });
		const events = Array.from({ length: days }, (_, k) => Temporal.PlainDate.from(from).add({ days: k }).toString())
			.flatMap(date => ['sunrise', 'sunset'].map(event => ({ date, event, source: 'climatology-ncep', profiles: [{ distanceKm: 0, levels }] })));
		return new Response(JSON.stringify({ airVersion: 5, events }));
	} };
};
const start = Temporal.PlainDate.from('2027-01-01'), middle = start.add({ days: 120 });
const load = async (s) => {
	const paths = await createServerPathAtmosphere('https://x.test', 40, -74, { days: 1, typical: true, fetch: s.fetch });
	return { paths, complete: await paths.prefetch(start, 241) };
};

test('a part of a long range that fails is asked for again', async () => {
	const s = server(middle.toString(), 1), { paths, complete } = await load(s);
	assert.equal(complete, true);
	assert.equal(paths.lastError, null);
	assert.equal(s.asked.filter(x => x === middle.toString()).length, 2);
	assert.ok(paths.provider(middle, 'sunrise'));
});

test('one that keeps failing is reported, though later parts succeed', async () => {
	const { paths, complete } = await load(server(middle.toString(), Infinity));
	assert.equal(complete, false);
	assert.match(paths.lastError.message, /503/);
	assert.ok(paths.provider(start, 'sunrise') && !paths.provider(middle, 'sunrise'));
});

test('typical air for a print is all from one source', () => {
	const server = (d) => ({ temperatureC: 1 }), monthly = { minC: Array(12).fill(2), meanC: Array(12).fill(3) };
	assert.equal(oneTypicalSource(server, true, monthly), server);
	assert.equal(oneTypicalSource(server, false, monthly), null, 'incomplete: the monthly averages alone');
	assert.equal(oneTypicalSource(server, false, null), server, 'no averages: what there is');
	assert.equal(oneTypicalSource(null, false, monthly), null);
});

test('the engine tells a failure from a sun that is not seen', () => {
	const engine = createVisibleSunriseEngine(), quiet = console.error;
	console.error = () => {};
	try {
		engine.init({ gen: 1, geo: ['t', 40, -74, 0, 'UTC'], horizon: { points: null, get mode() { throw new Error('broken'); } } });
		const got = engine.compute({ gen: 1, date: '2027-01-01', table: {} });
		assert.equal(got.failed, true);
		assert.ok(Number.isNaN(got.ms));
	} finally { console.error = quiet; }
});

test('a failed share is tried once more, and a failure is not stored', async () => {
	const workers = [];
	pool.setWorkerFactory(() => {
		const w = { got: [], on: {}, postMessage(m) { this.got.push(m); }, addEventListener(t, f) { this.on[t] = f; }, terminate() {} };
		workers.push(w); return w;
	}, 2);
	await loadVisibleSunriseStore();
	const shown = [], client = new VisibleSunriseClient((d) => shown.push(d.toString()));
	const geo = new GeoLocation('t', 40, -74, 0, 'America/New_York'), date = Temporal.Now.plainDateISO().add({ days: 1 }), iso = date.toString();
	const horizon = { mode: 'vantage', fullHorizons: true, id: 'h', points: [1, 2].map(k => ({ lat: 40, lon: -74, k, sunrise: [{ azimuthDeg: 90, distanceKm: 9, heightM: 50 }], sunset: [] })) };
	const config = { horizon, atmosphereProvider: null };
	client.configure(config, geo, 'stamp');
	const computes = () => workers.map(w => w.got.filter(m => m.type === 'compute').length);
	const answer = (k, ms, failed) => workers[k].on.message({ data: { job: 'sunrise', slot: 1, gen: client.gen, date: iso, ms, ...(failed ? { failed } : {}) } });
	const { hasCachedVisibleSunrise } = await import('../../assets/js/core/ROYZmanim.js');
	// The v4 storage key must not even supply a temporary result while the v5 trace runs.
	const key = ['air5', 40, -74, 0, 'America/New_York', JSON.stringify({ inversionCorrection: true })].join('|') + '|' + iso;

	client.request(date);
	assert.deepEqual(computes(), [1, 1]);
	answer(0, 1000); answer(1, NaN, true);
	assert.deepEqual(computes(), [2, 2], 'asked again');
	assert.deepEqual(shown, [], 'the other share alone is not the answer');
	answer(0, 1000); answer(1, NaN, true);
	assert.deepEqual(computes(), [2, 2], 'but only once');
	assert.deepEqual(shown, [iso], 'the page is told, and shows its fallback');
	assert.ok(hasCachedVisibleSunrise(config, date));
	assert.equal(storedVisibleSunrise(key), undefined, 'not kept for the next visit');

	client.configure(config, geo, 'stamp 2');
	client.request(date);
	answer(0, 1000); answer(1, 900);
	assert.equal(storedVisibleSunrise(key)?.ms, 900);
	client.terminate();
	pool.setWorkerFactory(() => { throw new Error('done'); });
});

test('a print asks for humidity when it is on', async () => {
	const { readFileSync } = await import('node:fs');
	for (const file of ['print/refraction.js', 'print/weekly/export.js'])
		assert.match(readFileSync(new URL(`../../assets/js/${file}`, import.meta.url), 'utf8'), /loadRefraction\(geo[\s\S]{0,400}humidity/, file);
});
