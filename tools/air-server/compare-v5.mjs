// Run from website root with Node 26. See README.md. No disk or registry writes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import '../../assets/libraries/temporal-polyfill/global.min.js';
import { GeoLocation } from '../../assets/libraries/kosherZmanim/kosher-zmanim.js';
import Calculator from '../../assets/js/astro/royzmanim-spa-corrections.js';
import { lastForecastDay, yesterdayAt, REFRACTION_SERVER } from '../../assets/js/astro/refraction-data.js';
import { netzPoints } from '../../assets/js/astro/netz-points.js';
import { horizonStamp, withNetzAir } from '../../assets/js/astro/netz-air.js';
import { fetchHorizonForArea } from '../../assets/js/astro/horizon-client.js';
import { setOpenMeteoServer } from '../../assets/js/astro/open-meteo-server.js';

const baseline = '7070ba0b4f1e196afed58fd7ed4ba6593bbf31c3';
const synthetic = process.argv.includes('--synthetic');
const now = synthetic ? Date.parse('2026-12-27T12:00Z') : Date.now();
Date.now = () => now; // Same forecast window for the whole run.
const DAYS = 5, REPORT_SECONDS = 0.1; // Requested comparison window and review threshold
const MS_PER_SECOND = 1000, HOUR_SECONDS = 3600, DAY_HOURS = 24;
const places = [
	['Venice',45.4408,12.3155,'Europe/Rome'],
	['Five Towns',40.622,-73.724,'America/New_York'],
	['Miami',25.7743,-80.1937,'America/New_York'],
	['Amsterdam',52.374,4.8897,'Europe/Amsterdam'],
	['Brooklyn',40.6501,-73.9496,'America/New_York'],
	['Jerusalem',31.769,35.2163,'Asia/Jerusalem']
];
const pathFile = 'assets/js/astro/open-meteo-path.js';
const source = file => readFileSync(file, 'utf8');
const old = execFileSync('git', ['show', baseline + ':' + pathFile], { encoding: 'utf8' });
const moduleURL = (file, code, imports = {}) => 'data:text/javascript;base64,' +
	Buffer.from(code.replace(/from (['"])(\.\.?\/[^'"]+)\1/g,
		(_, quote, rel) => 'from ' + JSON.stringify(imports[rel] ?? new URL(rel, pathToFileURL(file)).href))).toString('base64');

// Disable only the other two changes in memory. Never add switches to production.
async function variant(name) {
	let code = name === 'main' ? old : source(pathFile);
	function replace(a, b) {
		assert.ok(code.includes(a), 'recheck comparison against current source: ' + a);
		code = code.replace(a, b);
	}
	if (!['main','all'].includes(name)) {
		if (name !== 'pressure') {
			replace('p: sensorP', 'p: ps');
			replace('p >= sensorP', 'p >= ps');
		}
		if (name !== 'height') replace('return x / (1 - x / GEOPOTENTIAL_R);', 'return h;');
		if (name !== 'direction') replace('Math.min(1, cosA)', 'Math.min(1, Math.sin(sunAt(ms).dec * DEG) / Math.cos(phi))');
	}
	const url = moduleURL(pathFile, code);
	const netz = 'assets/js/astro/netz-air.js';
	return { ...await import(url), ...await import(moduleURL(netz, source(netz), { './open-meteo-path.js': url })) };
}
// Compare the exact baseline calculator and, optionally, the load-only branch using the very same complete air.
const calcPath = 'assets/js/astro/royzmanim-spa-corrections.js';
async function calculatorAt(ref) {
	const code = execFileSync('git',['show',ref+':'+calcPath],{encoding:'utf8'});
	return (await import(moduleURL(calcPath,code))).default;
}
const mainCalc = await calculatorAt(baseline);
const loadRef = process.argv.find(s=>s.startsWith('--load-ref='))?.slice('--load-ref='.length);
const loadCalc = loadRef && await calculatorAt(loadRef);
const variants = {};
for (const name of ['main','pressure','direction','height','all']) variants[name] = await variant(name);

// One frozen collection of raw replies. Direction changes need additional cells.
// Refuse public fallback and discard the run if the server publishes a different cycle.
const nativeFetch = globalThis.fetch;
const host = 'https://hanetz.royzmanim.com';
const origin = 'https://royzmanim.com';
const weather = host + '/open-meteo';
const responses = new Map();
const cells = new Map();
async function download(url) {
	assert.equal(new URL(url).origin, host);
	const r = await nativeFetch(url, { headers: { Origin: origin }, redirect: 'error' });
	if (!r.ok) throw new Error(r.status + ' ' + new URL(url).pathname);
	return r.text();
}
const status = async () => synthetic ? { runs: {}, refreshedAt: now } : JSON.parse(await download(weather + '/runs.json'));
const initial = await status();
const runs = s => Object.entries(s.runs).map(([k,v]) => k + ':' + v.availableAt).sort();
function fixture(u) {
	const q = u.searchParams, lat = q.get('latitude').split(',').map(Number);
	const lon = q.get('longitude').split(',').map(Number);
	if (u.pathname.endsWith('/elevation')) return { elevation: lat.map(() => 20) };
	const start = Date.parse(q.get('start_date')) / MS_PER_SECOND;
	const end = Date.parse(q.get('end_date')) / MS_PER_SECOND;
	const time = Array.from({ length: DAY_HOURS + (end-start) / HOUR_SECONDS }, (_, i) => start + HOUR_SECONDS*i);
	return lat.map((a,i) => {
		const hourly = { time };
		for (const field of q.get('hourly').split(',')) {
			const p = Number(field.match(/(\d+)hPa/)?.[1]);
			// Synthetic atmosphere with a horizontal temperature gradient and 8.4 km pressure scale.
			const z = p ? 8400 * Math.log(1013 / p) : 22;
			const t = 15 + (a - 40) / 2 - 0.0065*z;
			hourly[field] = time.map(() => field === 'surface_pressure' ? 1011 : field.startsWith('geopotential') ? z : t);
		}
		return { latitude:a, longitude:lon[i], elevation:20, hourly };
	});
}
globalThis.fetch = async input => {
	const u = new URL(input);
	const url = (u.pathname.endsWith('/elevation') ? REFRACTION_SERVER + '/v1/elevation' :
		weather + '/v1/' + u.pathname.split('/').pop()) + u.search;
	if (!responses.has(url)) responses.set(url, synthetic ? JSON.stringify(fixture(u)) : download(url));
	const raw = await responses.get(url);
	if (!u.pathname.endsWith('/forecast')) return new Response(raw);
	// Different directions can also group identical cells into different batches.
	const params = new URLSearchParams(u.search);
	const points = ['latitude','longitude','elevation'].map(k => {
		const xs = params.get(k).split(',');
		params.delete(k);
		return xs;
	});
	const json = JSON.parse(raw);
	const shared = (Array.isArray(json)?json:[json]).map((row,i) => {
		const k = params.toString() + '|' + points.map(xs=>xs[i]).join(',');
		if (!cells.has(k)) cells.set(k,row);
		return cells.get(k);
	});
	return Response.json(Array.isArray(json) ? shared : shared[0]);
};
setOpenMeteoServer(''); // fetch above routes the raw requests to the mirror exclusively.

// Execute the real service handler (including the wire rounding), replacing only Deno I/O
// and its area worker, supplied with the exact same preliminary points as the site.
let handler, known;
globalThis.Deno = { env: { get: () => undefined }, readTextFile: async () => JSON.stringify(initial),
	serve: (_, f) => { handler = f; } };
globalThis.Worker = class {
	postMessage() { this.onmessage({ data: { known } }); }
	terminate() {}
};
await import('./main.js');
async function service(lat, lon) {
	const req = new Request('http://localhost/v1/air?latitude=' + lat + '&longitude=' + lon);
	const request = async () => {
		const r = await handler(req);
		assert.equal(r.status, 200);
		return JSON.parse(gunzipSync(await r.arrayBuffer()));
	};
	await request(); // first request starts the area worker
	const a = await request();
	assert.equal(a.version, variants.all.AIR_VERSION);
	assert.equal(a.netz.horizon, known.horizon);
	return withNetzAir((d,e) => a.place.table[String(d)+'|'+e], a.netz);
}

function horizonFixture(lat,lon) {
	const flat = start => Array.from({ length: 1801 }, (_,i) => ({ azimuthDeg:start+i/10,distanceKm:10,heightM:55 }));
	return {mode:'vantage',fullHorizons:true,params:{minKm:1},points:[
		{ lat,lon,height:22,ground:20,sunrise:flat(0),sunset:flat(180) }
	]};
}
const events = ['sunrise','sunset'];
function times(geo,horizon,dates,provider, Calc = Calculator) {
	const c = new Calc();
	c.configureForLocation(geo);
	c.setAtmosphereProvider(provider);
	return dates.flatMap(date => events.flatMap(event => {
		assert.ok(provider(date,event)?.path && provider[event==='sunrise'?'netz':'shkiya'](date)?.path,
			'missing profile: ' + String(date) + ' ' + event);
		const result = event === 'sunrise' ? c.getSunrises(date,geo,horizon,{ inversionCorrection:true }) :
			c.getSunsets(date,geo,horizon);
		return Object.entries(result).map(([kind,ms]) => {
			assert.ok(Number.isFinite(ms), 'no result for ' + String(date) + ' ' + event + ' ' + kind);
			return { date, event, kind, ms };
		});
	}));
}
const output = [], details = [];
let maxWire = 0;
const wireReasons = 'rounding h, p and t for service transport';
for (const [city,lat,lon,tz] of places) {
	const horizon = synthetic ? horizonFixture(lat,lon) : await fetchHorizonForArea(REFRACTION_SERVER,lat,lon,
		{ needed:true, fetch:async url => new Response(await download(url)) });
	const ground = (await (await fetch(REFRACTION_SERVER+'/v1/elevation?latitude='+lat+'&longitude='+lon)).json()).elevation[0];
	assert.ok(Number.isFinite(ground));
	const geo = new GeoLocation(city,lat,lon,Math.max(0,ground),tz);
	const days = [];
	for (let d=yesterdayAt(lon); Temporal.PlainDate.compare(d,lastForecastDay(lon))<=0; d=d.add({days:1})) days.push(d);
	const dates = days.slice(1,1+DAYS);
	assert.equal(dates.length,DAYS);
	known = { horizon:horizonStamp(horizon), through:days.at(-1).toString(),
		points:await netzPoints(horizon,lat,lon,days.map(String)) };
	const results = {};
	for (const [name,v] of Object.entries(variants)) {
		const options = { fetch, retries:0, shared:new Map() };
		const place = await v.createOpenMeteoPathAtmosphere(lat,lon,options);
		const own = await v.fetchNetzAir(known, options);
		if (place.lastError || own?.problem) throw place.lastError ?? own.problem;
		assert.ok(own?.air, 'no vantage air for ' + city);
		const provider = withNetzAir(place.provider,own.air);
		results[name] = times(geo,horizon,dates,provider,name === 'main' ? mainCalc : Calculator);
		if (name === 'main' && loadCalc) assert.deepEqual(times(geo,horizon,dates,provider,loadCalc),results.main);
	}
	const wire = times(geo,horizon,dates,await service(lat,lon));
	for (const [i,{ date,event,kind,ms }] of results.main.entries()) {
		const row = { city,date:String(date),event,kind,mainUTC:new Date(ms).toISOString() };
		for (const key of ['pressure','direction','height','all']) row[key]=(results[key][i].ms-ms)/MS_PER_SECOND;
		row.interaction = row.all-row.pressure-row.direction-row.height;
		row.wire = (wire[i].ms-results.all[i].ms)/MS_PER_SECOND;
		maxWire = Math.max(maxWire, Math.abs(row.wire));
		output.push(row);
		const reasons = { pressure:'lift pressure from ground to sensor',direction:'sample other weather cells along corrected bearing',
			height:'convert pressure-level heights with latitude gravity',interaction:'nonlinear interaction of changes',
			all:'pressure + direction + height + interaction (see CSV)',wire:wireReasons };
		for (const [key,reason] of Object.entries(reasons)) if (Math.abs(row[key])>REPORT_SECONDS)
			details.push([city,String(date),event,kind,key,row[key].toFixed(4),reason].join(','));
	}
}
assert.deepEqual(runs(await status()),runs(initial),'model runs changed: repeat the comparison');
console.error(synthetic?'SYNTHETIC ONLY':'Forecast snapshot '+new Date(now).toISOString(), 'max service difference (s)',maxWire);
if (loadCalc) console.error('Load-only: all',output.length,'times identical');
console.log(Object.keys(output[0]).join(','));
for (const row of output) console.log(Object.values(row).map(v=>typeof v==='number'?v.toFixed(5):v).join(','));
for (const line of details) console.error(line);
