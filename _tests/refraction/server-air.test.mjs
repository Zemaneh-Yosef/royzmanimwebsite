// Run from the repository root:  node _tests/refraction/server-air.test.mjs
// The air ready made by our server (server-air.js): used when it is right, and never in the way when it isn't.
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');
await import(`${REPO}/assets/libraries/temporal-polyfill/global.min.js`);
const { requestServerAir } = await import(`${REPO}/assets/js/astro/server-air.js`);
const { AIR_VERSION } = await import(`${REPO}/assets/js/astro/open-meteo-path.js`);
const sv = await import(`${REPO}/assets/js/astro/open-meteo-server.js`);

let failures = 0;
const check = (/** @type {unknown} */ cond, /** @type {string} */ what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };
const spec = { path: [], key: 'om|x' };
const good = () => ({ version: AIR_VERSION, through: '2027-01-02', status: { refreshedAt: Date.now(), runs: { a: { availableAt: 1, intervalMs: 1 } } },
	place: { model: 'gfs_seamless', fallbackModel: null, cell: [1, 2], table: { '2026-12-27|sunrise': spec } }, netz: { horizon: 'h', through: '2027-01-02', points: {}, table: {}, fetchedAt: 1 } });
/** @type {string[]} */ let asked = [];
/** @type {() => Response | Promise<Response>} */ let answer = () => new Response(JSON.stringify(good()));
/** @type {() => Response | Promise<Response>} */ let runs = () => new Response(JSON.stringify(good().status));
globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ u) => {
	if (String(u).endsWith('/runs.json')) return runs();   // whether it is up, asked beside it
	asked.push(String(u)); return answer();
});
const get = (o = {}) => requestServerAir(40.6782, -73.9442, { through: '2027-01-02', seaSurface: true, ...o });
const set = () => { asked = []; sv.setOpenMeteoServer('https://own.test/open-meteo'); };

sv.setOpenMeteoServer('');
check(await get() === null && !asked.length, 'no server set: not asked');

set();
const a = await get();
check(asked.join() === 'https://own.test/open-meteo/v1/air?latitude=40.67820&longitude=-73.94420&sea=1', 'one request, for this place');
const day = globalThis.Temporal.PlainDate.from('2026-12-27');
check(a.place.provider(day, 'sunrise').key === spec.key && a.place.provider(day.withCalendar('hebrew'), 'sunrise')?.key === spec.key, 'its air, by date in any calendar');
check(a.place.provider(day, 'sunset') === null && a.netz.horizon === 'h', "none where it has none; netz's own beside it");
check((await sv.openMeteoServerStatus())?.runs.a && asked.length === 1, 'the status came with it');
asked = [];
check(await get({ humidity: true }) === null && !asked.length && sv.openMeteoServerUp(), 'with humidity, which our copy lacks: not asked');

for (const [what, change] of /** @type {[string, (g: any) => any][]} */ ([
	['another version of the method', g => { g.version++; }], ['days missing', g => { g.through = '2026-12-26'; }], ['no table', g => { g.place = null; }],
])) {
	set();
	const g = good(); change(g); answer = () => new Response(JSON.stringify(g));
	check(await get() === null, `${what}: left alone`);
}
for (const status of [400, 404, 502, 503]) {
	set(); answer = () => new Response('{"error":"x"}', { status });
	check(await get() === null && sv.openMeteoServerUp(), `HTTP ${status}: null, and the server's forecasts can still be asked for`);
}
set(); answer = () => Promise.reject(new TypeError('offline'));
check(await get() === null, 'out of reach: null, no error');
set(); answer = () => new Response('<html>');
check(await get() === null, 'not JSON: null, no error');

set(); answer = () => new Promise(() => {}); runs = () => new Response('x', { status: 504 });
check(await Promise.race([get(), new Promise(r => setTimeout(r, 1000, 'waiting'))]) === null, 'no answer, and its status fails: given up on');

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
