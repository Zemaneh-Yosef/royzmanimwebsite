// Run from the repository root:  node _tests/refraction/stored-path-429.test.mjs
// Needs the dev packages temporal-polyfill (in package.json) and fake-indexeddb:  pnpm add -D fake-indexeddb
// End-to-end: a stored Open-Meteo path forecast survives Open-Meteo's daily limit (HTTP 429).
//   1. load with Open-Meteo working -> a "path" forecast is stored
//   2. load again (forced) with Open-Meteo answering 429:
//      a) server run older than the stored forecast -> the stored path answers, storage unchanged
//      b) server run newer -> the server's forecast first for its days, the stored path past them
//   3. reload: the 429 is remembered (no Open-Meteo request at all)
import 'fake-indexeddb/auto';
import { Temporal } from 'temporal-polyfill';
globalThis.Temporal = Temporal;
// as on a Wednesday: only from then on does the forecast go past the server's 7 days (forecastDays)
const realNow = Date.now, toWednesday = (10 - new Date().getUTCDay()) % 7 * 86400e3;
Date.now = () => realNow() + toWednesday;
const store = new Map();
globalThis.localStorage = {
	getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)),
	removeItem: k => store.delete(k),
};

const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');
const LAT = 40.7222, LON = -73.8172;
const levelsHpa = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300];
const zOf = p => 44330 * (1 - (p / 1013) ** 0.1903);

let mode = 'ok';            // 'ok' | '429'
let serverCycle = '2000010100';
const calls = { om: 0, om429: 0 };

const json = (body, status = 200, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
	{ status, headers: { 'content-type': 'application/json', ...headers } });

/** a generic Open-Meteo answer: every hourly variable asked for, for every location */
function openMeteo(url, base) {
	const q = url.searchParams;
	const lats = q.get('latitude').split(',').map(Number), lons = q.get('longitude').split(',').map(Number);
	const vars = (q.get('hourly') ?? '').split(',').filter(Boolean);
	const t0 = Math.floor(Date.now() / 3600e3) * 3600 - 2 * 86400;
	const n = 24 * (2 + Number(q.get('forecast_days') ?? 16));
	const time = Array.from({ length: n }, (_, i) => t0 + i * 3600);
	const val = (v) => {
		const m = /^(temperature|geopotential_height|relative_humidity|dew_point)_(\d+)hPa$/.exec(v);
		if (m) { const p = +m[2]; return m[1] === 'temperature' ? base - 6.5 * zOf(p) / 1000 : m[1] === 'geopotential_height' ? zOf(p) : m[1] === 'relative_humidity' ? 60 : base - 8; }
		if (v === 'temperature_2m') return base;
		if (v === 'surface_pressure' || v === 'pressure_msl') return 1013;
		if (v === 'sea_surface_temperature') return base + 2;
		if (v.startsWith('dew_point')) return base - 8;
		if (v.startsWith('relative_humidity')) return 60;
		return 0;
	};
	const one = (la, lo) => {
		const hourly = { time };
		for (const v of vars) hourly[v] = time.map(() => val(v));
		return { latitude: la, longitude: lo, elevation: 10, hourly, hourly_units: { temperature_2m: '°C' } };
	};
	const out = lats.map((la, i) => one(la, lons[i]));
	return out.length === 1 ? out[0] : out;
}

/** the refraction server's path profiles: a GFS forecast for 7 days (warmer air, so it is told apart), then climatology */
function server(url) {
	const from = Temporal.PlainDate.from(url.searchParams.get('from')), days = +url.searchParams.get('days');
	const today = Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO('UTC').toPlainDate();
	const events = [];
	for (let i = 0; i < days; i++) {
		const date = from.add({ days: i });
		const ahead = date.since(today).days;
		const source = ahead <= 7 ? 'forecast' : 'climatology-gfs';
		const base = source === 'forecast' ? 20 : 12;
		for (const event of ['sunrise', 'sunset']) {
			const profiles = [0, 10, 25, 50, 100, 150, 200, 300, 400].map(distanceKm => ({
				distanceKm, levels: [{ h: 12, t: base, p: 1013 }, ...levelsHpa.map(p => ({ h: zOf(p), t: base - 6.5 * zOf(p) / 1000, p }))],
			}));
			events.push({ date: date.toString(), event, source, profiles });
		}
	}
	return { airVersion: 5, cycle: serverCycle, events };
}

globalThis.fetch = async (input) => {
	const url = new URL(typeof input === 'string' ? input : input.url);
	const h = url.hostname;
	if (h.endsWith('open-meteo.com') && url.pathname.startsWith('/v1/')) {
		calls.om++;
		if (mode === 'partial' && url.pathname === '/v1/elevation') return json({}, 400);
		if (mode === '429') { calls.om429++; return json({ error: true, reason: 'Daily API request limit exceeded' }, 429, { 'retry-after': '63851' }); }
		if (url.pathname === '/v1/elevation') return json({ elevation: url.searchParams.get('latitude').split(',').map(() => 10) });
		return json(openMeteo(url, 14));
	}
	if (h === 'hanetz.royzmanim.com' && url.pathname.endsWith('/v1/path-profiles')) return json(server(url));
	if (h === 'api.weather.gov' && url.pathname.startsWith('/points/'))
		return json({ properties: { forecastGridData: 'https://api.weather.gov/gridpoints/OKX/1,1' } });
	if (h === 'api.weather.gov' && url.pathname.startsWith('/gridpoints/')) {
		const start = new Date(Math.floor(Date.now() / 3600e3) * 3600e3 - 86400e3).toISOString().replace('.000', '');
		return json({ properties: { elevation: { unitCode: 'wmoUnit:m', value: 10 }, temperature: { uom: 'wmoUnit:degC', values: [{ validTime: `${start}/P8D`, value: 3 }] } } });
	}
	return json({ error: true, reason: 'not in this test' }, 404);
};

const rd = await import(`${REPO}/assets/js/astro/refraction-data.js`);
const { atmosphereSourceOf } = await import(`${REPO}/assets/js/core/refraction-snapshot.js`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = Temporal.Instant.fromEpochMilliseconds(Date.now()).toZonedDateTimeISO('UTC').toPlainDate();
const tomorrow = today.add({ days: 1 }), day10 = today.add({ days: 10 });
const who = (spec) => !spec ? 'none' : spec.key?.startsWith('om|') || /open-meteo/.test(spec.key ?? '') ? 'stored/om-path'
	: spec.key?.startsWith('srv|') ? `server(${atmosphereSourceOf(spec)})` : 'temperatureC' in spec ? `single ${spec.temperatureC}` : JSON.stringify(spec).slice(0, 60);
const keyOf = s => s?.key ?? '';
let failures = 0;
const check = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };

// No cache yet. Failed ground heights leave usable paths, but they must not suppress the retry.
mode = 'partial';
const partial = await rd.loadRefraction(LAT, LON, { haze: false, force: true });
await sleep(1500);
const saved = await rd.readCachedRefraction(LAT, LON);
check(!!saved?.forecast?.partial && !!partial.provider(tomorrow, 'sunrise', null), 'incomplete path retained offline');
const sent = calls.om;
mode = 'ok';
await rd.loadRefraction(LAT, LON, { haze: false });
check(calls.om > sent, 'ordinary load retries incomplete air');
await sleep(1500);

// 1. a working load stores the path forecast
const first = await rd.loadRefraction(LAT, LON, { haze: false, force: true });
await sleep(1500);
const stored1 = await rd.readCachedRefraction(LAT, LON);
check(stored1?.forecast?.kind === 'path', `first load stores kind "path" (got ${stored1?.forecast?.kind})`);
check(!stored1.forecast.partial, 'complete path replaces partial air');
const t1 = first.provider(tomorrow, 'sunrise', null);
console.log('     first load, tomorrow:', who(t1), keyOf(t1).slice(0, 40));

// 2a. Open-Meteo refuses; the server's run is older than the stored forecast
mode = '429';
serverCycle = '2000010100';
const a = await rd.loadRefraction(LAT, LON, { haze: false, force: true });
await sleep(1500);
const sa = await rd.readCachedRefraction(LAT, LON);
console.log('     notes:', a.notes.filter(n => /path|stored/.test(n)).join(' | '));
check(sa.forecast.fetchedAt === stored1.forecast.fetchedAt && sa.forecast.kind === 'path', 'stored path forecast kept (same fetchedAt, kind "path")');
const ta = a.provider(tomorrow, 'sunrise', null), da = a.provider(day10, 'sunrise', null);
check(keyOf(ta) === keyOf(t1), `old server run: tomorrow from the stored path (${who(ta)})`);
check(keyOf(da) === keyOf(first.provider(day10, 'sunrise', null)), `old server run: day 10 from the stored path (${who(da)})`);
check(a.forecastFetchedAt === stored1.forecast.fetchedAt && a.fromCache, 'times marked as resting on the stored forecast');

// 2b. the server has a run newer than the stored forecast
const now = new Date(Date.now() + 3600e3);
serverCycle = now.toISOString().slice(0, 13).replace(/[-T]/g, '');
const b = await rd.loadRefraction(LAT, LON, { haze: false, force: true });
await sleep(1500);
const sb = await rd.readCachedRefraction(LAT, LON);
const tb = b.provider(tomorrow, 'sunrise', null), db = b.provider(day10, 'sunrise', null);
check(keyOf(tb).startsWith('srv|') && atmosphereSourceOf(tb) === 'forecast-path', `newer server run: tomorrow from the server's forecast (${who(tb)})`);
check(keyOf(db) === keyOf(first.provider(day10, 'sunrise', null)), `newer server run: day 10 still from the stored path (${who(db)})`);
check(sb.forecast.fetchedAt === stored1.forecast.fetchedAt && sb.forecast.kind === 'path', 'stored path forecast still kept');

// 3. a reload (fresh module state is simulated by the stored key) asks Open-Meteo nothing while the wait runs
const before = calls.om;
check(!!store.get('openMeteo:blockedUntil'), 'the 429 is remembered in localStorage');
const c = await rd.loadRefraction(LAT, LON, { haze: false });
check(calls.om === before, `next load sends no Open-Meteo request (${calls.om - before} sent)`);
check(!!c.provider(tomorrow, 'sunrise', null), 'and still has air for tomorrow');

// 4. a forced load forgets the wait and asks again (one refused request)
const d = await rd.loadRefraction(LAT, LON, { haze: false, force: true });
check(calls.om > before, `forced load asks Open-Meteo again (${calls.om - before} sent)`);

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
