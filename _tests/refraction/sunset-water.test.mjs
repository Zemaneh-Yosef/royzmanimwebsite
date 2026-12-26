// Run from the repository root:  node --test _tests/refraction/sunset-water.test.mjs
// The sunset correction by the share of land among the weather model's own cells (sunset-air.js, open-meteo-path.js), against
// made-up weather: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { correctSunsetColumn, correctSunsetPath, SUNSET_AIR_COEFFICIENTS } from '../../assets/js/astro/sunset-air.js';
import { modelCellDeg } from '../../assets/js/astro/open-meteo-path.js';

/** a page of its own each time: the module remembers the points' heights */
let pages = 0;
const createOpenMeteoPathAtmosphere = async (...args) =>
	(await import(`../../assets/js/astro/open-meteo-path.js?page=${pages++}`)).createOpenMeteoPathAtmosphere(...args);

const pressure = h => 1013.25 * (1 - h / 44330) ** 5.255;
const level = (h, t) => ({ h, t, p: pressure(h) });
/** an evening inversion, with a level below 200 m that the correction's own heights leave out */
const column = (more = {}) => ({ distanceKm: 50, levels: [level(2, 10), level(110, 14), level(330, 13), level(760, 10), level(1500, 5)], ...more });
const tempAt = (prof, z) => {
	const l = prof.levels, i = l.findIndex((q, k) => k + 1 < l.length && z <= l[k + 1].h);
	return l[i].t + (l[i + 1].t - l[i].t) * (z - l[i].h) / (l[i + 1].h - l[i].h);
};

test('all land is corrected as before, all water is left alone', () => {
	for (const model of Object.keys(SUNSET_AIR_COEFFICIENTS)) {
		const land = correctSunsetColumn(column(), model);
		assert.deepEqual(correctSunsetColumn(column(), model, 0), land);
		assert.notDeepEqual(land, column());
		assert.deepEqual(correctSunsetColumn(column(), model, 1), column());
	}
});

test('without a share, the water mark decides (columns from the refraction server)', () => {
	const sea = column({ water: true });
	assert.equal(correctSunsetColumn(sea, 'gfs'), sea);
	assert.deepEqual(correctSunsetPath([sea, column()], 'gfs'), [sea, correctSunsetColumn(column(), 'gfs', 0)]);
	// a share says more than the mark
	assert.deepEqual(correctSunsetColumn(sea, 'gfs', 0).levels, correctSunsetColumn(column(), 'gfs', 0).levels);
});

test('in between: the temperatures in proportion at every height, the pressures from them', () => {
	const land = correctSunsetColumn(column(), 'gfs', 0);
	for (const share of [0.001, 0.25, 0.5, 0.9, 0.999]) {
		const mixed = correctSunsetColumn(column(), 'gfs', share);
		for (const z of [2, 27, 52, 80, 102, 110, 150, 202, 330, 500, 1000])
			assert.ok(Math.abs(tempAt(mixed, z) - (share * tempAt(column(), z) + (1 - share) * tempAt(land, z))) < 1e-9, `${share} at ${z} m`);
		mixed.levels.forEach((l, i) => {
			if (!i) return;
			const below = mixed.levels[i - 1];
			assert.ok(l.h > below.h && l.p < below.p, `levels in order, ${share}`);
			if (l.h <= 202) assert.ok(Math.abs(l.p - below.p * Math.exp(-9.80665 * (l.h - below.h) / (287.05 * ((l.t + below.t) / 2 + 273.15)))) < 1e-9);
		});
	}
});

// ── the path: which cells are water comes from the forecast's own answers ──
/** a land cell's height: next to nothing, so that being land is all that tells it from water */
const LAND = 1e-6;
const LAT = 45, LON = 12, DAY = Date.parse('2026-12-24T00:00:00Z');
const LEVELS = { 1000: 110, 975: 330, 950: 540, 925: 760, 900: 990, 850: 1460, 800: 1950, 700: 3010 };
/** @param {(lat: number, lon: number, model: string) => number} cellHeight @param {number | ((lat: number, lon: number) => number)} pointHeight */
function weather(cellHeight, pointHeight) {
	return async input => {
		const url = new URL(String(input)), q = url.searchParams, list = k => (q.get(k) ?? '').split(',');
		const las = list('latitude').map(Number), los = list('longitude').map(Number);
		const height = (a, o) => typeof pointHeight === 'function' ? pointHeight(a, o) : pointHeight;
		if (url.pathname.endsWith('/v1/elevation')) return Response.json({ elevation: las.map((a, i) => height(a, los[i])) });
		const t0 = Date.parse(q.get('start_date')) / 1000, hours = (Date.parse(q.get('end_date')) / 1000 - t0) / 3600 + 24;
		const time = Array.from({ length: hours }, (_, i) => t0 + i * 3600);
		return Response.json(las.map((a, i) => {
			const asked = list('elevation')[i], hourly = { time };
			for (const v of q.get('hourly').split(',')) {
				const m = /^(temperature|geopotential_height)_(\d+)hPa$/.exec(v);
				hourly[v] = time.map(() => v === 'temperature_2m' ? 10 : v === 'surface_pressure' ? 1013.25
					: m[1] === 'temperature' ? 14 - 0.004 * LEVELS[m[2]] : LEVELS[m[2]]);
			}
			return { latitude: a, longitude: los[i], elevation: asked === 'nan' ? cellHeight(a, los[i], q.get('models')) : Number(asked), hourly };
		}));
	};
}
const date = { year: 2026, month: 12, day: 26 };
async function sunsetAir(cellHeight, pointHeight, options = {}) {
	const now = Date.now;
	Date.now = () => DAY + 6 * 3600e3;
	try {
		const atm = await createOpenMeteoPathAtmosphere(LAT, LON, { fetch: weather(cellHeight, pointHeight), models: 'icon_seamless', fallbackModel: null, ...options });
		return { atm, path: atm.provider(date, 'sunset').path };
	} finally { Date.now = now; }
}
const temperatures = path => path.map(p => p.levels.map(l => [l.h, l.t, l.p]));

test("a point's own height no longer decides: the same air whatever the terrain model says", async () => {
	const land = await sunsetAir(() => LAND, 7), flipped = await sunsetAir(() => LAND, (a, o) => a === LAT && o === LON ? 7 : 0);
	assert.deepEqual(temperatures(flipped.path), temperatures(land.path));
	assert.ok(flipped.path.every((p, i) => i === 0 || p.water), 'still marked for the sea surface layer');
});

test("over the model's water nothing is corrected, but the observer's own column is", async () => {
	const sea = await sunsetAir(() => 0, 7), raw = await sunsetAir(() => 0, 7, { sunsetAirCorrection: false });
	assert.deepEqual(temperatures(sea.path).slice(1), temperatures(raw.path).slice(1));
	assert.notDeepEqual(temperatures(sea.path)[0], temperatures(raw.path)[0]);
	const beach = await sunsetAir(() => 0, 0), rawBeach = await sunsetAir(() => 0, 0, { sunsetAirCorrection: false });
	assert.notDeepEqual(temperatures(beach.path)[0], temperatures(rawBeach.path)[0], 'at height 0 too');
});

test('a coast moved across the path in small steps: no jump where points are blended', async () => {
	const step = modelCellDeg('icon_seamless', LAT, LON);
	const at = async x => (await sunsetAir((_, lon) => lon < x ? 0 : LAND, 7)).path.filter(p => p.distanceKm >= 10 && p.distanceKm < 200);
	const all = (await sunsetAir(() => LAND, 7)).path, none = (await sunsetAir(() => 0, 7)).path;
	const t = (p) => tempAt(p, p.levels[0].h + 100);
	let between = 0;
	for (let k = 0; k <= 12; k++) {
		for (const p of await at(LON - 0.7 + k * step)) {
			const i = all.findIndex(q => q.distanceKm === p.distanceKm), [a, b] = [t(all[i]), t(none[i])].sort((x, y) => x - y);
			assert.ok(t(p) >= a - 1e-9 && t(p) <= b + 1e-9);
			if (t(p) > a + 1e-6 && t(p) < b - 1e-6) between++;
		}
	}
	assert.ok(between > 0, 'some points are part land, part water');
});

test("each model by its own cells", async () => {
	// icon's cells are water and the fallback's land: past icon's end the air is the fallback's, corrected as land
	const far = { year: 2027, month: 1, day: 2 };
	const now = Date.now;
	Date.now = () => DAY + 6 * 3600e3;
	try {
		const get = async heights => {
			const base = weather(heights, 7), end = Date.parse('2026-12-29T00:00:00Z') / 1000;
			const f = async u => {
				const r = await base(u);
				if (!String(u).includes('models=icon_seamless')) return r;
				const j = await r.json();                      // icon ends here
				for (const one of j) for (const k of Object.keys(one.hourly)) if (k !== 'time') one.hourly[k] = one.hourly[k].map((v, i) => one.hourly.time[i] > end ? null : v);
				return Response.json(j);
			};
			return createOpenMeteoPathAtmosphere(LAT, LON, { fetch: f, models: 'icon_seamless', days: 11 });
		};
		const mixed = await get((a, o, m) => m === 'icon_seamless' ? 0 : LAND), land = await get(() => LAND), sea = await get(() => 0);
		const air = (atm, d) => temperatures(atm.provider(d, 'sunset').path);
		assert.deepEqual(air(mixed, date), air(sea, date));
		assert.equal(mixed.modelOf(date, 'sunset'), 'icon_seamless');
		assert.deepEqual(air(mixed, far), air(land, far));
		assert.equal(mixed.modelOf(far, 'sunset'), 'gfs_seamless');
		const t100 = (atm, d) => atm.provider(d, 'sunset').path.slice(1).map(p => tempAt(p, p.levels[0].h + 100));
		for (const d of [date, far]) t100(land, d).forEach((t, i) => assert.ok(Math.abs(t - t100(sea, d)[i]) > 0.5, 'land and water differ'));
	} finally { Date.now = now; }
});
