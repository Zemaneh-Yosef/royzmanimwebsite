// A sunrise whose horizon ray the forecast's air holds is worked out in the place's average air instead (ray-invariants.md).
// Run: node --test _tests/refraction/held-sunrise.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { calculator, date, ductPath, flat, module, place } from './duct-air.mjs';

const { createVisibleSunriseEngine } = await import('../../assets/js/astro/visible-sunrise-worker.js');
const { snapshotProvider } = await import('../../assets/js/core/refraction-snapshot.js');
const pool = await import('../../assets/js/astro/visible-horizon-client.js');
const { default: VisibleSunriseClient } = await import('../../assets/js/astro/visible-sunrise-client.js');
const { loadVisibleSunriseStore } = await import('../../assets/js/core/visible-sunrise-store.js');
const { default: ROYSPACalculator, chainProviders, monthlyClimate } = module;

// Force all forecast readings to be held here to isolate the fallback policy.
const exhausted = c => {
 const trace = c._visibleEvent.bind(c);
 c._visibleEvent = (...args) => {
  if(c._airIsPath(date,'sunrise',geo)){c.sunriseHeld=true; return NaN}
  return trace(...args);
 };
 return c;
};
const geo = place(1.8), options = { observerHeightM: 1.8, inversionCorrection: true };
const averages = monthlyClimate({ minC: Array(12).fill(-3), meanC: Array(12).fill(2) });
const forecast = (rise) => () => ({ key: 'duct' + rise, path: ductPath(rise) });
const inAir = (provider) => { const c = new ROYSPACalculator(); c.configureForLocation(geo); c.setAtmosphereProvider(provider); return c; };
/** a ridge all round the sunrise, close enough together for a horizon set */
const ridge = (elevationDeg) => Array.from({ length: 200 }, (_, i) => ({ azimuthDeg: 100 + i / 5, elevationDeg }));
const point = (lat, elevationDeg) => ({ lat, lon: 12, ground: 0, height: 1.8, sunrise: ridge(elevationDeg), sunset: [] });
const set = (...elevations) => ({ mode: 'vantage', fullHorizons: true, points: elevations.map((e, i) => point(45 + i / 1000, e)) });

test('in the monthly averages, or standard air without them', () => {
	for (const monthly of [averages, null]) {
		const c = exhausted(inAir(chainProviders(forecast(3), monthly))), average = inAir(monthly);
		const listed = c.getSunrises(date, geo).seaLevel;
		const got = c.getVisibleSunrise(date, geo, flat(0), options);
		assert.ok(Number.isFinite(got));
		assert.equal(got, average.getVisibleSunrise(date, geo, flat(0), options));
		assert.equal(c.getVisibleSunrise(date, geo, set(0, 0), options), average.getVisibleSunrise(date, geo, set(0, 0), options), 'a horizon set');
		assert.equal(c.getSunrises(date, geo).seaLevel, listed, 'the forecast is back after it');
	}
});

test('with the 15 s rule by its weight, not whole', () => {
	const c = exhausted(inAir(forecast(3))), at = (el, on) => c.getVisibleSunrise(date, geo, flat(el), { ...options, inversionCorrection: on });
	const sooner = (at(0, false) - at(0, true)) / 1000;
	assert.ok(Math.abs(sooner - 7.5) < 0.1, `${sooner} s over a level horizon on a long night`);
});

test('a finite forecast is an ordinary reading, from any vantage point', () => {
	for (const [rise, elevations] of [[2, [0, 0]], [3, [0.2, 0.2]], [3, [0, 0.2]]]) {
		const c = inAir(chainProviders(forecast(rise), averages)), own = { ...options, averageIfHeld: false };
		assert.ok(Number.isFinite(c.getVisibleSunrise(date, geo, set(...elevations), own)));
		assert.ok(Number.isFinite(c.getVisibleSunrise(date, geo, set(...elevations), options)));
	}
});

test('a Sun not seen for another reason stays not seen, and sunsets are as they were', () => {
	const elsewhere = flat(0.5, 200);                                // the Sun does not rise there
	assert.ok(Number.isNaN(inAir(forecast(1)).getVisibleSunrise(date, geo, ridge(0.5).map(p => ({ ...p, azimuthDeg: p.azimuthDeg + 200 })), { ...options, maxGapDeg: 0.5 })));
	assert.ok(Number.isNaN(inAir(forecast(1)).getVisibleSunrise(date, geo, elsewhere.slice(0, 2), { ...options, maxGapDeg: 5 })));
	assert.ok(Number.isNaN(inAir(forecast(3)).getVisibleSunset(date, geo, flat(0, 215), options)));
});

test('the worker says a ray was held, and gives the main thread\'s time once asked in average air', () => {
	const provider = chainProviders(forecast(3), averages), engine = createVisibleSunriseEngine(), horizon = set(0, 0), iso = date.toString();
	const table = (p) => JSON.parse(JSON.stringify(snapshotProvider(p, geo, date.subtract({ days: 1 }), 3)));
	engine.init({ gen: 1, geo: ['t', 45, 12, 1.8, 'Europe/Rome'], horizon });
	const first = engine.compute({ gen: 1, date: iso, table: table(provider) });
	assert.ok(Number.isNaN(first.ms) && first.held === true);
	const second = engine.compute({ gen: 1, date: iso, table: table(provider.monthly), average: true });
	assert.equal(second.held, undefined);
	assert.equal(second.ms, inAir(provider).getAverageSunrise(date, geo, horizon, { inversionCorrection: true }));
	assert.equal(engine.compute({ gen: 1, date: iso, table: {} }).held, true, 'the forecast is back after it');
});

test('shares are asked in average air only when none saw the Sun and a ray was held', async () => {
	const workers = [];
	pool.setWorkerFactory(() => {
		const w = { got: [], on: {}, postMessage(m) { this.got.push(m); }, addEventListener(t, f) { this.on[t] = f; }, terminate() {} };
		workers.push(w); return w;
	}, 2);
	await loadVisibleSunriseStore();
	const { hasCachedVisibleSunrise } = await import('../../assets/js/core/ROYZmanim.js');
	const shown = [], client = new VisibleSunriseClient((d) => shown.push(d.toString()));
	// Exercise the single-reading protocol independently of forecast chains.
	const config = { horizon: set(0, 0), atmosphereProvider: chainProviders(null, averages) };
	client.configure(config, geo, 'stamp');
	const computes = (k) => workers[k].got.filter(m => m.type === 'compute');
	const answer = (k, date, ms, more = {}) => workers[k].on.message({ data: { job: 'sunrise', slot: 1, gen: client.gen, date, ms, ...more } });
	const ask = (days) => { const d = date.add({ days }); client.request(d); return d.toString(); };

	const seen = ask(0);                                             // one share sees it: that is the time
	answer(0, seen, NaN, { held: true }); answer(1, seen, 5000);
	assert.deepEqual([computes(0).length, computes(1).length, shown], [1, 1, [seen]]);

	const none = ask(1);                                             // none held: not seen
	answer(0, none, NaN); answer(1, none, NaN);
	assert.deepEqual([computes(0).length, shown.at(-1)], [2, none]);

	const held = ask(2);
	answer(0, held, NaN, { held: true }); answer(1, held, NaN);
	assert.equal(shown.at(-1), none, 'not answered yet');
	for (const k of [0, 1]) {
		const m = computes(k).at(-1);
		assert.equal(m.average, true);
		assert.equal(m.table[`${held}|sunrise`].source, 'normals');
	}
	answer(0, held, NaN, { failed: true }); answer(1, held, 7000);     // one fails: asked again, in the same air
	assert.equal(computes(0).at(-1).average, true);
	assert.equal(computes(0).length, 5);
	answer(0, held, 8000); answer(1, held, 7000);
	assert.equal(shown.at(-1), held);
	assert.ok(hasCachedVisibleSunrise(config, date.add({ days: 2 })));
	client.terminate();
	pool.setWorkerFactory(() => { throw new Error('done'); });
});
