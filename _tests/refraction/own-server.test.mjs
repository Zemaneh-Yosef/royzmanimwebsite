// Run from the repository root:  node _tests/refraction/own-server.test.mjs
// Our own Open-Meteo server first, the hosted service as backup (open-meteo-server.js): what is asked where, and
// what happens when ours is down, old, slow to answer, over its limit or has no data for a place.
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');
const OWN = 'https://own.test/open-meteo', LAND = 'https://own.test/land/v1/elevation';

let failures = 0;
const check = (/** @type {unknown} */ cond, /** @type {string} */ what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };
const json = (/** @type {any} */ o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });

/** @type {string[]} */ let asked = [];
let now = Date.UTC(2026, 11, 24, 12), runs = () => json({ refreshedAt: now - 300e3, runs: { ncep_gfs025: { availableAt: now - 3600e3, intervalMs: 21600e3 } } });
/** @type {(u: URL) => Response | Promise<Response>} */ let own, hosted;
/** @type {(u: URL) => Response} */ let land = () => json({ error: 'not found' }, 404);
Date.now = () => now;
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
	const u = new URL(url), who = url.startsWith(LAND) || url.startsWith('https://hanetz.royzmanim.com/selfhost/v1/elevation?') ? 'land' : u.hostname === 'own.test' ? 'own' : 'hosted';
	if (u.pathname.endsWith('/runs.json')) { asked.push('status'); return runs(); }
	asked.push(who);
	return who === 'land' ? land(u) : who === 'own' ? own(u) : hosted(u);
});
const om = await import(`${REPO}/assets/js/astro/open-meteo-atmosphere.js`);
const sv = await import(`${REPO}/assets/js/astro/open-meteo-server.js`);
const { runState } = await import(`${REPO}/assets/js/astro/model-runs.js`);

const PATH = 'https://api.open-meteo.com/v1/forecast?latitude=1,2&longitude=1,2&hourly=temperature_2m&models=gfs_seamless';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive?latitude=1&longitude=1&hourly=temperature_2m';
const HEIGHTS = 'https://api.open-meteo.com/v1/elevation?latitude=1,2,3&longitude=4,5,6';
const series = (/** @type {string} */ from, t = [1, null]) => [{ from, hourly: { temperature_2m: t } }, { from, hourly: { temperature_2m: [2, 3] } }];
const get = (/** @type {string} */ url) => om.getOpenMeteoJson(globalThis.fetch, url, { retries: 0 });
/** a fresh page: nothing known of either server */
const fresh = () => {
	sv.setOpenMeteoServer(OWN, '');
	om.clearOpenMeteoBlock();
	asked = [];
	own = () => json(series('own'));
	hosted = () => json(series('hosted'));
};

own = hosted = () => json({ elevation: [1, 2, 3] });
land = () => json({ elevation: [11, 0, 33] });
check((await get(HEIGHTS)).elevation.join() === '11,0,33' && asked.join() === 'status,land', "as the site starts: heights from our terrain server");
land = () => { throw new TypeError('Failed to fetch'); };
check((await get(HEIGHTS)).elevation.join() === '1,2,3', 'our terrain server out of reach: heights all the same');

fresh();
sv.setOpenMeteoServer('');
check((await get(PATH))[0].from === 'hosted' && asked.join() === 'hosted', 'no server set: the hosted service only, and no status asked');

fresh();
check((await get(PATH))[0].from === 'own' && asked.join() === 'status,own', 'path forecasts: ours');
await get(PATH);
check(asked.join() === 'status,own,own', 'the status is read once for several requests');
asked = [];
check((await get(ARCHIVE))[0].from === 'hosted' && asked.join() === 'hosted', 'past weather: the hosted service');
asked = [];
await get('https://marine-api.open-meteo.com/v1/marine?latitude=1&longitude=1');
await get(PATH.replace('api.', 'customer-api.'));
check(asked.join() === 'hosted,hosted', 'sea temperatures and a paid address: hosted only');

fresh();
hosted = () => json({ error: true, reason: 'Daily API request limit exceeded' }, 429, { 'retry-after': '60000' });
check((await get(ARCHIVE))[0].from === 'own', "over the hosted service's limit: past weather from ours");
check(om.openMeteoBlockedUntil() === 0, 'and forecasts are not held back by it');
check((await get(PATH))[0].from === 'own', 'which still come from ours');
own = () => json({}, 502);
let err = await get(PATH).then(() => null, (/** @type {Error} */ e) => e);
check(err?.name === 'OpenMeteoRateLimitError' && om.openMeteoBlockedUntil() > now, 'both out: the limit is reported, as before');

for (const [what, answer] of /** @type {[string, () => any][]} */ ([
	['down', () => { throw new TypeError('Failed to fetch'); }], ['answering 502', () => new Response('<html>', { status: 502 })],
	['over its limit (429)', () => json({ error: 'too many' }, 429)]])) {
	fresh();
	own = answer;
	check((await get(PATH))[0].from === 'hosted' && asked.join() === 'status,own,hosted', `ours ${what}: the hosted service answers`);
	asked = [];
	await get(PATH);
	check(asked.join() === 'hosted', '  and ours is left alone for a while');
	now += 6 * 60e3;
	asked = [];
	own = () => json(series('own'));
	check((await get(PATH))[0].from === 'own', '  then asked again');
}

fresh();
own = () => json(series('own', [null, null]));
check((await get(PATH))[0].from === 'hosted', 'a place without data on ours: the hosted service');
asked = [];
own = () => json(series('own'));
await get(PATH);
check(asked.join() === 'own', '  and ours stays in use for other places');
own = () => json({ error: true, reason: 'bad' }, 400);
asked = [];
await get(PATH);
check(asked.join() === 'own,hosted' && sv.openMeteoServerUp(), 'a request ours refuses: hosted, ours stays in use');
own = () => new Response('<html>400 Bad Request</html>', { status: 400 });
asked = [];
await get(PATH);
check(asked.join() === 'own,hosted' && sv.openMeteoServerUp(), '  also when the web server in front refuses it, with a page');
own = () => json(series('own'));
for (const v of ['dew_point_2m', 'relative_humidity_925hPa']) {
	asked = [];
	check((await get(PATH.replace('temperature_2m', `temperature_2m,${v}`)))[0].from === 'hosted' && asked.join() === 'hosted', `${v}, which our copy lacks: the hosted service only`);
}
hosted = () => json({ error: true, reason: 'Daily API request limit exceeded' }, 429, { 'retry-after': '60000' });
asked = [];
err = await get(PATH.replace('temperature_2m', 'temperature_2m,dew_point_2m')).then(() => null, (/** @type {Error} */ e) => e);
check(err?.name === 'OpenMeteoRateLimitError' && asked.join() === 'hosted', '  and over its limit, never dry air from ours in its place');

const good = runs;
for (const [what, st] of /** @type {[string, () => any][]} */ ([['old', () => json({ refreshedAt: now - 2 * 3600e3, runs: {} })],
	['missing', () => json({}, 404)], ['out of reach', () => { throw new TypeError('x'); }]])) {
	fresh();
	runs = st;
	check((await get(PATH))[0].from === 'hosted' && asked.join() === 'status,hosted', `a status that is ${what}: straight to the hosted service`);
}
// one model behind: runs.json with each model's own check
const all = ['dwd_icon', 'dwd_icon_eu', 'dwd_icon_d2', 'ncep_hrrr_conus', 'ncep_gfs013', 'ncep_gfs025', 'cmc_gem_gdps', 'cmc_gem_rdps', 'cmc_gem_hrdps'];
const behind = (/** @type {string[]} */ late) => () => json({ refreshedAt: now - (late.length ? 2 * 3600e3 : 60e3), runs: Object.fromEntries(all.map(d =>
	[d, { availableAt: now - 4 * 3600e3, intervalMs: 21600e3, checkedAt: now - (late.includes(d) ? 2 * 3600e3 : 60e3) }])) });
const at = (/** @type {string} */ model, /** @type {string} */ lat, /** @type {string} */ lon) =>
	`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m&models=${model}`;
const BROOKLYN = at('gfs_seamless', '40.65', '-73.95'), VENICE = at('icon_seamless', '45.44', '12.32'), JERUSALEM = at('icon_seamless', '31.77', '35.22'),
	TORONTO = at('gem_seamless', '43.65', '-79.38');
for (const [late, who] of /** @type {[string[], string][]} */ ([[[], 'own,own,own,own'], [['ncep_hrrr_conus'], 'hosted,own,own,own'],
	[['dwd_icon_d2'], 'own,hosted,own,own'], [['dwd_icon'], 'own,hosted,hosted,own'], [['cmc_gem_rdps'], 'own,own,own,hosted'], [all, 'hosted,hosted,hosted,hosted']])) {
	fresh();
	runs = behind(late);
	const got = [];
	for (const u of [BROOKLYN, VENICE, JERUSALEM, TORONTO]) got.push((await get(u))[0].from);
	check(got.join() === who, `behind: ${late.length === all.length ? 'all' : late.join() || 'none'}: Brooklyn, Venice, Jerusalem, Toronto from ${who}`);
}
fresh();
runs = behind(['dwd_icon_d2']);
check((await get(at('icon_seamless', '42.9,43.4', '12,12')))[0].from === 'hosted', 'a path reaching into the area of the model behind: the hosted service');
now += 6 * 60e3;
hosted = () => json({ last_run_availability_time: now / 1000 - 60, update_interval_seconds: 10800 });
const H = 'https://api.open-meteo.com/data/';
check((await runState([{ host: H, domain: 'dwd_icon_eu' }], now - 1800e3, 1)).current, "a run: our copy's, for a model that is up to date there");
check(!(await runState([{ host: H, domain: 'dwd_icon_d2' }], now - 1800e3, 1)).current, '  and the official one for the model behind, which is asked of the hosted service');
runs = good;

fresh();
sv.setOpenMeteoServer(OWN, LAND);
own = u => json({ elevation: u.searchParams.get('latitude')?.split(',').map(v => +v * 100) });
land = () => json({ elevation: [11, 0, 33] });
check((await get(HEIGHTS)).elevation.join() === '11,0,33' && asked.join() === 'status,land', 'heights: our terrain, the sea (0) kept');
land = () => json({ elevation: [11, null, 33] });
asked = [];
check((await get(HEIGHTS)).elevation.join() === '11,200,33' && asked.join() === 'land,own', "a point it doesn't have: that one from Open-Meteo's heights");
land = () => json({ error: 'not found' }, 404);
check((await get(HEIGHTS)).elevation.join() === '100,200,300', "no such address there yet: all from Open-Meteo's heights");

fresh();
const D = [{ host: 'https://api.open-meteo.com/data/', domain: 'ncep_gfs025' }];
hosted = () => json({ last_run_availability_time: now / 1000 - 60, update_interval_seconds: 21600 });
check((await runState(D, now - 1800e3, 1)).current && !asked.includes('hosted'), "a newer run at open-meteo.com that hasn't reached our copy: nothing new to download");
now += 6 * 60e3;
sv.setOpenMeteoServer('');
check(!(await runState(D, now - 1800e3, 1)).current && asked.includes('hosted'), 'without our server: its own record, as before');

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
