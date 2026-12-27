// Run from the repository root:  node _tests/refraction/air-server-stale.test.mjs
// tools/air-server/main.js on made-up forecasts: a model of the copy that has fallen behind stops the answers that need it, and no others.
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');
await import(`${REPO}/assets/libraries/temporal-polyfill/global.min.js`);

let failures = 0;
const check = (/** @type {unknown} */ cond, /** @type {string} */ what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };
const HOUR = 3600e3, start = Date.parse('2026-12-27T12:00Z');
let now = start;
Date.now = () => now;
console.log = (log => (/** @type {any[]} */ ...a) => /too old|^horizon |^netz /.test(String(a[0])) && !/^(ok|FAIL)/.test(String(a[0])) ? undefined : log(...a))(console.log);

/** the sea west of Tel Aviv, land elsewhere */
const height = (/** @type {number} */ lat, /** @type {number} */ lon) => lat > 31 && lat < 33 && lon < 34.75 ? 0 : 20;
let asked = 0;
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ input) => {
	const u = new URL(input), q = u.searchParams, list = (/** @type {string} */ k) => (q.get(k) ?? '').split(',').map(Number);
	const lat = list('latitude'), lon = list('longitude');
	if (u.pathname === '/v1/elevation') return Response.json({ elevation: lat.map((a, i) => height(a, lon[i])) });
	asked++;
	const from = q.get('start_date') ? Date.parse(/** @type {string} */ (q.get('start_date'))) : start - 36 * HOUR;
	const to = q.get('end_date') ? Date.parse(/** @type {string} */ (q.get('end_date'))) + 24 * HOUR : start + 8 * 24 * HOUR;
	const time = Array.from({ length: (to - from) / HOUR }, (_, i) => from / 1000 + 3600 * i);
	return Response.json(lat.map((a, i) => {
		const ground = height(a, lon[i]), z = (/** @type {number} */ p) => 8400 * Math.log(1013 / p);
		/** @type {Record<string, number[]>} */ const hourly = { time };
		for (const f of /** @type {string} */ (q.get('hourly')).split(',')) {
			const p = Number(f.match(/(\d+)hPa/)?.[1]);
			const v = f === 'surface_pressure' ? 1013 * Math.exp(-ground / 8400) : f.startsWith('geopotential') ? z(p) : f === 'sea_surface_temperature' ? 19 : 15 - 0.0065 * (p ? z(p) : ground);
			hourly[f] = time.map(() => v);
		}
		return { latitude: a, longitude: lon[i], elevation: ground, hourly };
	}));
});

const NAMES = ['dwd_icon', 'dwd_icon_eu', 'dwd_icon_d2', 'ncep_hrrr_conus', 'ncep_gfs013', 'ncep_gfs025', 'cmc_gem_gdps', 'cmc_gem_rdps', 'cmc_gem_hrdps', 'meteofrance_sea_surface_temperature'];
/** @type {string[]} */ let late = [];
let perModel = true;
/** @type {(r: Request) => Promise<Response>} */ let handler = async () => new Response();
/** @type {any} */ (globalThis).Deno = {
	env: { get: () => undefined }, serve: (/** @type {any} */ _, /** @type {any} */ f) => { handler = f; },
	readTextFile: async () => JSON.stringify({ refreshedAt: now - (late.length ? 2 * HOUR : 60e3), runs: Object.fromEntries(NAMES.map(d => [d,
		{ availableAt: start - 4 * HOUR, intervalMs: 6 * HOUR, ...(perModel ? { checkedAt: now - (late.includes(d) ? 2 * HOUR : 60e3) } : {}) }])) }),
};
/** @type {any} */ (globalThis).Worker = class { postMessage() { queueMicrotask(() => /** @type {any} */ (this).onmessage({ data: { error: 'no horizon' } })); } terminate() {} };
await import(`${REPO}/tools/air-server/main.js`);

/** @type {Record<string, string>} */
const PLACES = { Brooklyn: 'latitude=40.65&longitude=-73.95', Venice: 'latitude=45.44&longitude=12.32', Florence: 'latitude=42.5&longitude=12.3', Jerusalem: 'latitude=31.77&longitude=35.22', Toronto: 'latitude=43.65&longitude=-79.38' };
const status = async (/** @type {string} */ query) => (await handler(new Request(`http://x/v1/air?${query}`))).status;
const answers = async () => { const out = []; for (const [n, q] of Object.entries(PLACES)) if (await status(q) === 200) out.push(n); return out.join(); };
const EVERY = Object.keys(PLACES).join();

check(await answers() === EVERY, 'all up to date: every place answered');
for (const [models, left] of /** @type {[string[], string][]} */ ([// (Toronto's days are all within GEM's reach here, so GFS isn't asked for)
	[['ncep_hrrr_conus'], 'Venice,Florence,Jerusalem,Toronto'], [['dwd_icon_d2'], 'Brooklyn,Florence,Jerusalem,Toronto'],
	[['cmc_gem_hrdps'], 'Brooklyn,Venice,Florence,Jerusalem'], [['ncep_gfs013'], ''], [['meteofrance_sea_surface_temperature'], EVERY]])) {
	late = models;
	const got = await answers();
	check(got === left, `${models} behind: ${left || 'none'} still answered, though all were a moment ago (${got})`);
}
late = ['meteofrance_sea_surface_temperature'];
const TEL_AVIV = 'latitude=32.08&longitude=34.77&sea=1';
check(await status(TEL_AVIV) === 503 && await status(`${PLACES.Venice}&sea=1`) === 200, 'sea temperatures behind: refused only where the path crosses the sea');
late = [];
check(await status(TEL_AVIV) === 200, '  and answered once they are back');

perModel = false; now += 2 * HOUR;
check(await answers() === EVERY, "a server's runs.json without each model's check: all of it, when up to date");
late = ['ncep_hrrr_conus'];
check(await answers() === '', '  and none of it when not');

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
