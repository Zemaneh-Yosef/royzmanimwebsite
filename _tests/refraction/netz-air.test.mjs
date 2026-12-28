// Run from the repository root:  node _tests/refraction/netz-air.test.mjs
// Needs the dev packages temporal-polyfill (in package.json) and fake-indexeddb:  pnpm add -D fake-indexeddb
// The path forecast blended between the weather model's cells, its days, and netz's and the visible sunset's own air from the vantage
// point each is seen from (open-meteo-path.js, netz-air.js, refraction-data.js), against made-up weather: no network.
import 'fake-indexeddb/auto';
import { Temporal } from 'temporal-polyfill';
globalThis.Temporal = Temporal;
globalThis.requestIdleCallback = fn => setTimeout(fn, 0);
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');

let failures = 0;
const check = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };
const realNow = Date.now;
/** make it `iso` now */
const setNow = iso => { const by = Date.parse(iso) - realNow(); Date.now = () => realNow() + by; };

// ── made-up weather: one column per ICON-EU cell, with a dawn inversion of its own ──
const CELL = 0.0625, zOf = p => 44330 * (1 - (p / 1013.25) ** 0.1903);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let asked = [], areaSet = null, forecastFails = false;
const seaWest = 34.6;                                            // sea west of this longitude
globalThis.fetch = async input => {
	const url = new URL(String(input)), q = url.searchParams;
	const las = (q.get('latitude') ?? '').split(',').map(Number), los = (q.get('longitude') ?? '').split(',').map(Number);
	if (url.pathname.endsWith('/v1/elevation')) {
		asked.push({ kind: 'elevation', n: las.length });
		return json({ elevation: los.map(lo => lo < seaWest ? 0 : 300) });
	}
	if (url.hostname === 'api.open-meteo.com' && q.get('hourly')?.includes('hPa')) {
		const heights = q.get('elevation').split(',');
		asked.push({ kind: 'forecast', n: las.length, model: q.get('models'), start: q.get('start_date'), end: q.get('end_date'),
			cells: las.map((la, i) => [la, los[i], heights[i]]) });
		if (forecastFails) return json({ error: true, reason: 'test' }, 400);
		const t0 = Date.parse(q.get('start_date')) / 1000, n = (Date.parse(q.get('end_date')) / 1000 - t0) / 3600 + 24;
		const time = Array.from({ length: n }, (_, i) => t0 + i * 3600);
		return json(las.map((la, i) => {
			const c = [Math.round(la / CELL), Math.round(los[i] / CELL)];
			const e = heights[i] === 'nan' ? 200 : Number(heights[i]);
			// the inversion differs from cell to cell
			const warm = 6 * Math.abs(Math.sin(c[0] * 12.9898 + c[1] * 78.233)), t2 = 12 - warm;
			const hourly = { time };
			for (const v of q.get('hourly').split(',')) {
				const m = /^(temperature|geopotential_height)_(\d+)hPa$/.exec(v);
				const x = v === 'temperature_2m' ? t2 : v === 'surface_pressure' ? 1013.25 * (1 - e / 44330) ** 5.255
					: m?.[1] === 'temperature' ? 15 - 0.0065 * zOf(+m[2]) : zOf(+m[2]);
				hourly[v] = time.map(() => x);
			}
			return { latitude: c[0] * CELL, longitude: c[1] * CELL, elevation: e, hourly };
		}));
	}
	if (url.pathname.endsWith('/static/meta.json'))
		return json({ last_run_availability_time: Math.floor(Date.now() / 1000) - 3600, update_interval_seconds: 6 * 3600 });
	if (url.pathname.endsWith('/v1/horizon')) return areaSet ? json(areaSet) : json({}, 404);
	return json({ error: 'not in this test' }, 404);
};
const warn = console.warn;
console.warn = (...a) => { if (!String(a[0]).startsWith('weather data refused')) warn(...a); };

const om = await import(`${REPO}/assets/js/astro/open-meteo-path.js`);
const rd = await import(`${REPO}/assets/js/astro/refraction-data.js`);
const snap = await import(`${REPO}/assets/js/core/refraction-snapshot.js`);
const { default: Calculator } = await import(`${REPO}/assets/js/astro/royzmanim-spa-corrections.js`);
const { GeoLocation } = await import(`${REPO}/assets/libraries/kosherZmanim/kosher-zmanim.js`);

// ── 1. the days: through Saturday, from Wednesday through the next ──
check([7, 1, 2, 3, 4, 5, 6].map(om.forecastDays).join() === '7,6,5,11,10,9,8', 'days from Sunday to Saturday: 7, 6, 5, 11, 10, 9, 8');
for (const [where, lat, lon] of [['Los Angeles', 34.05, -118.38], ['Jerusalem', 31.78, 35.22], ['Auckland', -36.85, 174.76], ['Honolulu', 21.31, -157.86]])
	for (let k = 0; k < 7; k++) {
		const day = Temporal.PlainDate.from('2026-06-14').add({ days: k });   // a Sunday
		setNow(new Date(Date.UTC(2026, 5, 14 + k, 12) - lon / 15 * 3600e3).toISOString());
		const last = rd.lastForecastDay(lon), atm = await om.createOpenMeteoPathAtmosphere(lat, lon);
		const all = [-1, 0, last.since(day).days].every(d => ['sunrise', 'sunset'].every(e => atm.provider(day.add({ days: d }), e)));
		if (last.dayOfWeek !== 6 || !all || atm.lastError) check(false, `${where}, day ${k}: air from yesterday to Saturday's sunset (last ${last})`);
	}
check(true, 'air from yesterday\'s sunrise to Saturday\'s sunset on each weekday in four time zones (unless a FAIL above)');

// ── 2. no fallback model where the chosen one covers the days ──
setNow('2026-12-21T10:00:00Z'); asked = [];                      // a Monday
await om.createOpenMeteoPathAtmosphere(31.78, 35.22);
check(asked.filter(a => a.kind === 'forecast').every(a => a.model === 'icon_seamless'), 'Monday: ICON alone');
setNow('2026-12-23T10:00:00Z'); asked = [];                      // a Wednesday
await om.createOpenMeteoPathAtmosphere(31.78, 35.22);
check(asked.some(a => a.model === 'gfs_seamless') && asked.some(a => a.model === 'icon_seamless'), 'Wednesday: GFS for the days past ICON\'s');

// ── 3. blended: no jump as the place moves across the cells ──
{
	const day = Temporal.PlainDate.from('2026-12-24'), shared = new Map();
	let most = 0, before = null;
	for (let i = 0; i <= 60; i++) {                                 // 7 km east, by 120 m or so: over one cell's edge at least
		const a = await om.createOpenMeteoPathAtmosphere(31.78, 35.2 + i * 0.00125, { shared });
		const path = a.provider(day, 'sunrise').path;
		if (before) path.forEach((c, n) => { if (c.distanceKm >= 10 && c.distanceKm <= 150) most = Math.max(most, Math.abs(c.levels[0].t - before[n].levels[0].t)); });
		before = path;
	}
	// cells differ by up to 6 C, over 0.0625 degrees: 0.00125 of it can change a blend by 0.12 C
	check(most > 0 && most <= 0.121, `120 m along, the blended air changes by ${most.toFixed(3)} C at most (cells differ by up to 6 C)`);
	const west = (await om.createOpenMeteoPathAtmosphere(32.08, 34.78)).provider(day, 'sunset').path;
	check(west.filter(c => c.water).every(c => c.distanceKm > 0) && west.some(c => c.water), 'open water by the ground\'s height, over the sea only');
}

// ── 4. netz's own air ──
const flat = (from, to, heightM) => Array.from({ length: Math.round((to - from) * 10) + 1 }, (_, i) => ({ azimuthDeg: +(from + i / 10).toFixed(1), distanceKm: 30, heightM }));
const vantage = (lat, lon, ridge, west) => ({ lat, lon, ground: 700, height: 701.8, sunrise: flat(50, 130, ridge), sunset: flat(230, 310, west) });
areaSet = { mode: 'vantage', fullHorizons: true, params: { minKm: 1 }, terrain: { layers: 'L', fine: null, algo: 2 },
	area: { id: 'town', name: 'town', kind: 'test', bbox: [31.7, 35.1, 31.9, 35.3] },
	points: [vantage(31.75, 35.15, 900, 600), vantage(31.80, 35.24, 600, 900), vantage(31.77, 35.20, 1000, 1000)] };
const people = [[31.78, 35.22], [31.85, 35.13]];
const day = Temporal.PlainDate.from('2026-12-25');
const keyOf = s => s?.key ?? null;
const at = (lat, lon) => new GeoLocation('x', lat, lon, 750, 'Asia/Jerusalem');
const times = (d, [lat, lon]) => {
	const calc = new Calculator();
	calc.setAtmosphereProvider(d.provider); calc.configureForLocation(at(lat, lon));
	const sets = calc.getSunsets(day, at(lat, lon), d.horizon);
	return { ...calc.getSunrises(day, at(lat, lon), d.horizon), sets: sets.elevated, seaSet: sets.seaLevel, seenSet: sets.visible };
};
const load = (p, o = {}) => rd.loadRefraction(p[0], p[1], { haze: false, ...o });
const settle = () => new Promise(r => setTimeout(r, 300));

asked = [];
const a = await load(people[0]); await settle();
const cells = asked.filter(x => x.kind === 'forecast').flatMap(x => x.cells.map(c => x.model + c.join()));
check(new Set(cells).size === cells.length, `no weather cell asked for twice (${cells.length})`);
check(asked.some(x => x.cells?.some(c => c[0] === 31.8 && c[1] === 35.24 && c[2] === '700.0')), 'the vantage point\'s own column at our terrain\'s height');
check(keyOf(a.provider.netz?.(day))?.includes('@31.80000,35.24000'), 'netz has the air of the point that sees the Sun first');
check(keyOf(a.provider.shkiya?.(day))?.includes('@31.75000,35.15000') && keyOf(a.provider.shkiya(day)).includes('|sunset|'), 'the visible sunset that of the point that sees it last');
check(keyOf(a.provider(day, 'sunrise', null))?.includes('@31.78000,35.22000') && keyOf(a.provider(day, 'sunset', null))?.includes('@31.78000,35.22000'),
	'the other sunrises and sunsets have the person\'s own');
const b = await load(people[1]); await settle();
const ta = times(a, people[0]), tb = times(b, people[1]);
// each calculator has its own place's Earth radius, hence not to the millisecond
check(Math.abs(ta.visible - tb.visible) < 10, `two people in one area: the same netz (${Math.abs(ta.visible - tb.visible).toFixed(1)} ms apart)`);
check(Math.abs(ta.seenSet - tb.seenSet) < 10, `and the same visible sunset (${Math.abs(ta.seenSet - tb.seenSet).toFixed(1)} ms apart)`);
check(ta.elevated !== tb.elevated && ta.sets !== tb.sets, 'and each their own sunrise and sunset');
{
	const bare = (d, e, g) => a.provider(d, e, g);
	const t = times({ ...a, provider: bare }, people[0]);
	check(t.elevated === ta.elevated && t.seaLevel === ta.seaLevel && t.sets === ta.sets && t.seaSet === ta.seaSet, 'their own air changes no other time');
	// air a few km away is nearly the same here, so another, 20 C colder, to see that netz alone is traced through it
	const cold = Object.assign((d, e, g) => a.provider(d, e, g), { netz: () => ({ temperatureC: -10, pressureMb: 930, heightM: 700 }) });
	const c = times({ ...a, provider: cold }, people[0]);
	const late = times({ ...a, provider: Object.assign((d, e, g) => a.provider(d, e, g), { netz: a.provider.netz, shkiya: cold.netz }) }, people[0]);
	check(Math.abs(late.seenSet - ta.seenSet) > 1000 && late.visible === ta.visible && late.sets === ta.sets && late.seaSet === ta.seaSet,
		`other air for the visible sunset moves it alone (by ${((late.seenSet - ta.seenSet) / 1000).toFixed(1)} s)`);
	check(Math.abs(c.visible - ta.visible) > 1000 && c.elevated === ta.elevated && c.seaLevel === ta.seaLevel && c.sets === ta.sets,
		`other air for netz moves netz alone (by ${((c.visible - ta.visible) / 1000).toFixed(1)} s)`);
	const table = JSON.parse(JSON.stringify(snap.snapshotProvider(a.provider, null, day, 1)));
	const w = times({ ...a, provider: snap.providerFromSnapshot(table, null) }, people[0]);
	check(w.visible === ta.visible && w.seenSet === ta.seenSet && w.elevated === ta.elevated, 'the same through a worker\'s or a print\'s table');
}

// ── 5. stored, and used again ──
asked = [];
const again = await load(people[0]); await settle();
check(asked.length === 0 && times(again, people[0]).visible === ta.visible, 'loaded again: no weather request, the same netz');
check(times({ provider: rd.providerFromCache(await rd.readCachedRefraction(...people[0])), horizon: a.horizon }, people[0]).visible === ta.visible, 'what is stored gives the same netz before anything loads');
await load([31.7815, 35.22]); await settle();
check(asked.length === 0, '170 m away: no request');
await load([31.7835, 35.22]); await settle();
check(asked.filter(x => x.kind === 'forecast').length > 0 && !asked.some(x => x.cells?.some(c => c[0] === 31.8 && c[1] === 35.24)), '390 m away: the person\'s own air again, netz\'s from storage');
{
	// the page's load, then at once Birkat Halevana's (moon), before the page was idle and the forecast stored
	const idle = globalThis.requestIdleCallback, waiting = [];
	globalThis.requestIdleCallback = fn => waiting.push(fn);
	const forecasts = () => asked.filter(x => x.kind === 'forecast').length;
	const place = [31.86, 35.25];
	asked = [];
	const first = await load(place), once = forecasts();
	const moon = load(place, { moon: true });
	// another place doesn't wait for this one's (its own save is held up too, which is no matter)
	const other = await Promise.race([load([31.72, 35.28]).then(() => true), new Promise(r => setTimeout(() => r(false), 3000))]);
	check(other, 'another place\'s load does not wait for the save');
	asked = [];
	globalThis.requestIdleCallback = idle;
	waiting.splice(0).forEach(fn => fn());
	const second = await moon;
	check(once > 0 && forecasts() === 0 && second.fromCache && second.forecastFetchedAt === first.forecastFetchedAt,
		'a second load right after the first: the forecast is not downloaded twice');
	await settle();
}
forecastFails = true;
const failed = await load(people[0], { force: true }); await settle();
check(times(failed, people[0]).visible === ta.visible, 'a failed download: the stored netz');
forecastFails = false;
setNow('2026-12-27T10:00:00Z'); asked = [];                      // Sunday: a new week
const sunday = await load(people[0]); await settle();
check(['netz', 'shkiya'].every(n => sunday.provider[n](Temporal.PlainDate.from('2027-01-02'))) && asked.some(x => x.end === '2027-01-02'), 'Sunday: downloaded through its Saturday');
const typical = await load(people[0], { typical: true });
check(!typical.provider.netz, 'a print in typical air: no forecast for netz');

// ── 6. a place the server is computing again: the horizon from before meanwhile, then the new one ──
{
	// another town, a degree north
	const now = areaSet, town = { ...areaSet, area: { ...areaSet.area, id: 'north', bbox: [32.7, 35.1, 32.9, 35.3] }, points: areaSet.points.map(p => ({ ...p, lat: p.lat + 1 })) };
	const before = { ...town, outdated: true }, current = { ...town, terrain: { ...town.terrain, algo: 3 } };
	const place = [32.78, 35.22], urls = [];
	let ready = false;
	const answer = globalThis.fetch;
	globalThis.fetch = async input => {
		const url = new URL(String(input));
		if (url.pathname.endsWith('/v1/terrain-version')) return json({ layers: 'L', fine: null, algo: 3 });
		if (!url.pathname.endsWith('/v1/horizon')) return answer(input);
		urls.push(url.searchParams.get('stale'));
		return ready ? json(current) : url.searchParams.get('stale') === '1' ? json(before) : json({ computing: true, retryAfterS: 7, error: 'computing' }, 503);
	};
	areaSet = null;
	const first = await load(place); await settle();
	check(urls.join() === '1' && first.horizon?.outdated && first.horizonRetryS === 60, 'nothing stored: the old horizon, to be asked again');
	const second = await load(place); await settle();
	check(urls.length === 2 && urls[1] === null && second.horizon?.outdated && second.horizonRetryS === 7, 'then the new one is asked for; still computing: the old one kept');
	ready = true;
	const third = await load(place); await settle();
	check(third.horizon?.terrain.algo === 3 && !third.horizon.outdated && !third.horizonRetryS, 'computed: the new one takes its place');
	globalThis.fetch = answer; areaSet = now;
}

// Same area and terrain version, distinct area eyes, shared weather.
{
 const answer=globalThis.fetch;
 let requested;
 globalThis.fetch=async input=>{
  const url=new URL(input);
  if (!url.pathname.endsWith('/v1/horizon')) return answer(input);
  requested=Number(url.searchParams.get('eye'));
  return json({...areaSet,points:areaSet.points.map(p=>({...p,height:p.ground+requested}))});
 };
 const high=await load(people[0],{eyeM:50}); await settle();
 check(requested===50 && high.horizon?.points.every(p=>p.height-p.ground===50),'eye sent and received');
 const cached=async eyeM=>(await rd.readCachedRefraction(...people[0],{eyeM}))?.horizon?.points[0];
 const upper=await cached(50), usual=await cached(1.8);
 check(upper?.height-upper?.ground===50 && Math.abs(usual?.height-usual?.ground-1.8)<1e-6,'two stored horizon heights');
 globalThis.fetch=answer;
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
