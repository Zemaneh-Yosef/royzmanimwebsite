// A place's first visit: what doesn't depend on each other is asked for together, and the time is drawn as soon as it is
// known (load-invariants.md). Made-up terrain and weather: no network.
// Run: node --test _tests/refraction/first-visit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import '../../assets/libraries/temporal-polyfill/global.min.js';

globalThis.requestIdleCallback = (/** @type {() => void} */ fn) => setTimeout(fn, 0);
const { loadRefraction } = await import('../../assets/js/astro/refraction-data.js');
const pool = await import('../../assets/js/astro/visible-horizon-client.js');
const { default: VisibleSunriseClient } = await import('../../assets/js/astro/visible-sunrise-client.js');
const { default: ZmanimList } = await import('../../assets/js/ui/zmanim-list.js');
const { loadVisibleSunriseStore } = await import('../../assets/js/core/visible-sunrise-store.js');
const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');

const json = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** lets every answer already given be taken in */
const settle = (ms = 0) => new Promise(r => setTimeout(r, ms));
const until = async (/** @type {() => any} */ done, /** @type {string} */ what) => {
	const end = performance.now() + 5000;
	while (!done()) { assert.ok(performance.now() < end, what); await settle(5); }
};

const flat = (from, to, heightM) => Array.from({ length: (to - from) * 10 + 1 }, (_, i) => ({ azimuthDeg: +(from + i / 10).toFixed(1), distanceKm: 30, heightM, baseCandidates: [[30, 100]] }));
const zOf = (/** @type {number} */ p) => 44330 * (1 - (p / 1013.25) ** 0.1903);
const groundOf = (/** @type {string} */ height) => height === 'nan' ? 200 : Number(height);
let towns = 0;
/**
 * A town of its own (nothing stored for it), its server and Open-Meteo. `hold`: the requests (by path) not answered until
 * let go; `asked`: what was asked for, in order.
 */
function world({ version = 'b1', sentVersion = 'b1', hold = [], fail = [] } = {}) {
	const lat = 31 + towns++, asked = [], held = new Map(), waiting = new Set(hold), failing = new Set(fail);
	const spot = { lat: lat + 0.03, lon: 35.24, ground: 700, height: 701.8, sunrise: flat(50, 130, 600), sunset: flat(230, 310, 900) };
	const horizon = { mode: 'vantage', fullHorizons: true, hasBase: true, params: { minKm: 1 }, terrain: { layers: 'L', fine: null, algo: 2, base: version },
		area: { id: 'town' + lat, name: 'town', kind: 'test', bbox: [lat - 0.1, 35.1, lat + 0.1, 35.3] }, points: [spot] };
	globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ input) => {
		const url = new URL(String(input)), q = url.searchParams, list = k => (q.get(k) ?? '').split(',');
		const las = list('latitude').map(Number), los = list('longitude').map(Number);
		const air = url.pathname.endsWith('/v1/forecast') && q.get('hourly')?.includes('hPa');
		// netz's own: asked at the vantage point's height
		const what = air ? (list('elevation').includes('700.0') ? 'netz' : 'place') : url.pathname.split('/').pop();
		asked.push({ what, q });
		if (waiting.has(what)) await new Promise(go => held.set(what, [...(held.get(what) ?? []), go]));
		if (failing.has(what)) return json({ error: true, reason: 'test' }, 400);
		if (what === 'elevation') return json({ elevation: las.map(() => 300) });
		if (air) {
			const t0 = Date.parse(q.get('start_date')) / 1000, n = (Date.parse(q.get('end_date')) / 1000 - t0) / 3600 + 24;
			const time = Array.from({ length: n }, (_, i) => t0 + i * 3600), heights = list('elevation');
			return json(las.map((la, i) => ({ latitude: la, longitude: los[i], elevation: groundOf(heights[i]),
				hourly: { time, ...Object.fromEntries(list('hourly').map(v => {
					const m = /^(temperature|geopotential_height)_(\d+)hPa$/.exec(v);
					const x = v === 'surface_pressure' ? 1013.25 * (1 - groundOf(heights[i]) / 44330) ** 5.255 : m?.[1] === 'temperature' ? 15 - 0.0065 * zOf(+m[2]) : m ? zOf(+m[2]) : 15 - 0.0065 * groundOf(heights[i]);
					return [v, time.map(() => x)];
				})) } })));
		}
		if (what === 'meta.json') return json({ last_run_availability_time: Math.floor(Date.now() / 1000) - 3600, update_interval_seconds: 21600 });
		if (what === 'horizon') return json(horizon);
		if (what === 'base') {
			const base = q.has('v') ? q.get('v') : sentVersion;
			return json({ mode: 'base', terrain: { base }, points: [{ lat: +q.get('lat'), lon: +q.get('lon'), height: +q.get('height'), ground: 300, sunrise: [{ azimuthDeg: 90, from: base }], sunset: [] }] });
		}
		return json({ error: 'not in this test' }, 404);
	});
	return {
		lat, asked, count: (/** @type {string} */ what) => asked.filter(a => a.what === what).length,
		letGo(/** @type {string} */ what) { waiting.delete(what); for (const go of held.get(what) ?? []) go(); },
		load: (more = {}) => loadRefraction(lat, 35.2, { haze: false, serverUrl: 'https://server.test', heightM: 310, ...more })
	};
}

test('the base level is asked for beside the horizon, once', async () => {
	const w = world({ hold: ['horizon'] }), loading = w.load();
	await until(() => w.count('horizon') === 1, 'the horizon is asked for');
	await settle(50);
	assert.equal(w.count('base'), 1, 'not after it');
	w.letGo('horizon');
	const { horizon } = await loading;
	assert.equal(horizon.own.base, 'b1');
	assert.deepEqual(horizon.own.asked, { lat: w.lat, lon: 35.2, heightM: 310 });
	assert.equal(w.count('base'), 1);
});

test('a base level of another version than the horizon\'s is not used', async () => {
	const w = world({ sentVersion: 'b0' }), { horizon } = await w.load();
	assert.equal(horizon.own.base, 'b1');
	assert.equal(horizon.own.sunrise[0].from, 'b1');
	assert.deepEqual(w.asked.filter(a => a.what === 'base').map(a => a.q.get('v')), [null, 'b1']);
});

test('without a height, or with a stored horizon, no base level is asked for ahead', async () => {
	const w = world();
	await w.load({ heightM: undefined });
	assert.equal(w.count('base'), 0);
	await settle(300);                                       // stored when the page is idle
	const { horizon } = await w.load();
	assert.equal(w.count('horizon'), 1, 'the stored one is used');
	assert.deepEqual(w.asked.filter(a => a.what === 'base').map(a => a.q.get('v')), ['b1'], 'its version is known');
	assert.equal(horizon.own.base, 'b1');
});

test('netz\'s own air does not wait for the base level', async () => {
	const w = world({ hold: ['base'] }), loading = w.load();
	await until(() => w.count('netz') > 0, "netz's air is asked for while the base level is on its way");
	w.letGo('base');
	const data = await loading;
	assert.equal(data.horizon.own.base, 'b1');
	assert.ok(data.provider.netz(Temporal.Now.plainDateISO('Asia/Jerusalem'))?.key.includes(`@${(w.lat + 0.03).toFixed(5)}`));
});

test('ground heights and the forecast are asked for together where the height is known, with the same air', async () => {
	const { createOpenMeteoSpotsAtmosphere } = await import('../../assets/js/astro/open-meteo-path.js');
	const today = Temporal.Now.plainDateISO('UTC');
	// a place of its own each time: the module remembers the heights
	const ask = (w, groundM) => createOpenMeteoSpotsAtmosphere([{ lat: w.lat, lon: 35.2, ...(groundM ? { groundM } : {}), dates: [today] }], 'sunrise', { fallbackModel: null, models: 'icon_seamless' });
	const w = world({ hold: ['elevation'] }), loading = ask(w, 700);
	await until(() => w.count('netz') > 0, 'the forecast is asked for while the heights are on their way');
	w.letGo('elevation');
	const together = (await loading).ofDay(today);
	assert.equal(together.path.length > 1, true);
	assert.deepEqual((await ask(w, 700)).ofDay(today).path, together.path, 'as with the heights at hand');

	const unknown = world({ hold: ['elevation'] }), later = ask(unknown, null);
	await until(() => unknown.count('elevation') === 1, 'asked');
	await settle(50);
	assert.equal(unknown.count('place') + unknown.count('netz'), 0, "the observer's own height goes into the forecast's request");
	unknown.letGo('elevation');
	assert.ok((await later).ofDay(today));

	const broken = world({ fail: ['elevation'] }), atm = await ask(broken, 700);
	assert.ok(atm.ofDay(today) && atm.lastError, 'without the heights: the air, and the error told');
});

test('the whole horizon is loaded only once the time that came is drawn', async (t) => {
	const steps = [], /** @type {(() => void)[]} */ frames = [];
	const had = { raf: globalThis.requestAnimationFrame, doc: globalThis.document };
	t.after(() => { globalThis.requestAnimationFrame = had.raf; globalThis.document = had.doc; });
	globalThis.requestAnimationFrame = /** @type {any} */ ((/** @type {() => void} */ f) => { frames.push(f); });
	for (const hidden of [false, true]) {
		steps.length = frames.length = 0;
		globalThis.document = /** @type {any} */ ({ hidden });
		const list = Object.assign(Object.create(ZmanimList.prototype), {
			_refractionToken: 1, _netzIdle: null, _refractionRefresh: null, netzWorker: { busy: true },
			_applyRefraction() { steps.push('applied'); }, refractionLoaded() {}
		});
		list._loadRest({}, async () => { steps.push('loaded'); return { points: [] }; }, 1);
		await settle(20);
		assert.deepEqual(steps, [], 'a time on screen is being computed');
		list.netzWorker.busy = false;
		list._netzIdle();
		await settle(20);
		if (!hidden) {
			assert.deepEqual(steps, [], 'computed, not drawn yet');
			while (frames.length) { frames.shift()?.(); await settle(20); }
		}
		await list.horizonComplete();
		assert.deepEqual(steps, ['loaded', 'applied'], hidden ? 'a hidden page draws nothing: not waited for' : 'drawn');
		assert.equal(list._wholeHorizon, null);
	}
});

test('another place meanwhile: the old one\'s whole horizon is not even asked for', async (t) => {
	const had = globalThis.document;
	t.after(() => { globalThis.document = had; });
	globalThis.document = /** @type {any} */ ({ hidden: true });
	let asked = 0;
	const list = Object.assign(Object.create(ZmanimList.prototype), { _refractionToken: 1, _netzIdle: null, netzWorker: { busy: true } });
	list._loadRest({}, async () => { asked++; return null; }, 1);
	const whole = list.horizonComplete();
	list._refractionToken++;
	list._netzIdle();
	await whole;
	assert.equal(asked, 0);
});

test('the workers a first sunrise will need are started ahead, up to the most, with nothing to compute', async (t) => {
	const workers = [];
	pool.setWorkerFactory(() => {
		if (workers.length === 3) throw new Error('no more');
		const w = { got: [], on: {}, postMessage(m) { this.got.push(m); }, addEventListener(k, f) { this.on[k] = f; }, terminate() {} };
		workers.push(w); return /** @type {any} */ (w);
	}, 3);
	const client = new VisibleSunriseClient(() => {});
	assert.equal(pool.workerCount(), 1);
	client.warm();
	client.warm();
	assert.equal(pool.workerCount(), 3);
	assert.ok(workers.every(w => w.got.length && w.got.every(m => m.job === 'sunrise' && m.type === 'drop' && m.slot !== client.slot)), 'only what loads the job');
	pool.setWorkerFactory(() => { throw new Error('refused'); }, 5);
	const warn = console.warn;
	console.warn = () => {};
	try { client.warm(); } finally { console.warn = warn; }
	assert.equal(pool.workerCount(), 3, 'the ones there are stay');
	// (its idle countdown would keep this process running)
	const quiet = console.error;
	console.error = () => {};
	workers[0].on.error(new Error('test over'));
	console.error = quiet;
	assert.equal(pool.workerCount(), 0);
});

test('they are started ahead only where the day on screen has no stored sunrise', async () => {
	const { persistVisibleSunrises, setCachedVisibleSunrise } = await import('../../assets/js/core/ROYZmanim.js');
	await loadVisibleSunriseStore();
	const date = Temporal.Now.plainDateISO('UTC'), geo = new GeoLocation('t', 40, -74, 0, 'America/New_York');
	const config = () => { const c = { horizon: { mode: 'vantage', id: 'warm', points: [] }, atmosphereProvider: null }; persistVisibleSunrises(c, geo, 'warm'); return c; };
	const list = (/** @type {any} */ c) => {
		const l = Object.assign(Object.create(ZmanimList.prototype), { warmed: 0, _resetGen: 1, _shownDate: date, zmanCalc: { config: c } });
		l.netzWorker = { warm: () => l.warmed++ };
		return l;
	};
	const none = list({ horizon: null }), known = config();
	await none._warmUp(1);
	assert.equal(none.warmed, 1, 'nothing stored for the place');
	setCachedVisibleSunrise(known, date, 1000);
	const again = list(config());
	await again._warmUp(1);
	assert.equal(again.warmed, 0, 'a returning visitor');
	const moved = list({ horizon: null });
	await moved._warmUp(0);
	assert.equal(moved.warmed, 0, 'another place meanwhile');
	none.netzWorker = null;
	await none._warmUp(1);
});
