// Run from the repository root:  node _tests/refraction/units.test.mjs
// Needs the dev packages temporal-polyfill (in package.json) and fake-indexeddb:  pnpm add -D fake-indexeddb
// Unit checks for providerWithStoredPath and the remembered Open-Meteo block (as a fresh page would see it).
import { Temporal } from 'temporal-polyfill';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
globalThis.Temporal = Temporal;
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');

let failures = 0;
const check = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };

if (process.argv[3] === 'child') {
	// a fresh page: only localStorage carries the earlier 429
	const store = new Map(JSON.parse(process.argv[4]));
	globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
	let sent = 0;
	globalThis.fetch = async () => { sent++; return new Response('{}'); };
	const om = await import(`${REPO}/assets/js/astro/open-meteo-atmosphere.js`);
	(await import(`${REPO}/assets/js/astro/open-meteo-server.js`)).setOpenMeteoServer('');   // the hosted service's limit
	const until = om.openMeteoBlockedUntil();
	let threw = '';
	try { await om.getOpenMeteoJson(globalThis.fetch, 'https://api.open-meteo.com/v1/forecast?latitude=1&longitude=1'); }
	catch (e) { threw = e.name; }
	console.log(JSON.stringify({ until, sent, threw }));
	process.exit(0);
}

const rd = await import(`${REPO}/assets/js/astro/refraction-data.js`);
const { chainProviders } = await import(`${REPO}/assets/js/astro/royzmanim-spa-corrections.js`);

const date = Temporal.PlainDate.from('2026-12-18'), later = Temporal.PlainDate.from('2026-12-28');
const path = (t, key) => ({ path: [{ distanceKm: 0, levels: [{ h: 12, t, p: 1013 }, { h: 1500, t: t - 9, p: 850 }] }], key });
const k = (d, e) => `${d.toString()}|${e}`;
const normals = { minC: Array(12).fill(2), meanC: Array(12).fill(5), heightM: 10 };

// serverRunAvailableAt
check(rd.serverRunAvailableAt('2026121712') === Date.UTC(2026, 11, 17, 12) + 5 * 3600e3, 'serverRunAvailableAt: run start + 5 h');
check(rd.serverRunAvailableAt(null) === 0 && rd.serverRunAvailableAt('garbage') === 0, 'serverRunAvailableAt: 0 when unknown');

// the guardrail: a stored entry 50 C off this place's normal is refused, as everywhere else
{
	const stored = { fetchedAt: Date.now() - 3600e3, kind: 'path', table: { [k(date, 'sunrise')]: path(55, 'om|bad') } };
	const fresh = () => path(4, 'srv|2026121700|fresh');
	const old = chainProviders(rd.providerFromSnapshot(stored.table, null), fresh);   // the chain d1e3771 built
	const now = rd.providerWithStoredPath({ stored, fresh, normals });
	check(old(date, 'sunrise', null)?.key === 'om|bad', 'without the normals in the chain, the 55 C entry got through (d1e3771)');
	check(now(date, 'sunrise', null)?.key === 'srv|2026121700|fresh', 'with them it is refused and the next provider answers');
}

// only path entries of the snapshot count; a partial download comes first and the stored set fills its gaps
{
	const stored = { fetchedAt: Date.now() - 3600e3, kind: 'path', table: {
		[k(date, 'sunrise')]: path(3, 'om|stored-a'),
		[k(later, 'sunrise')]: path(3, 'srv|climatology-gfs#x|stored-clim'),
		[k(later, 'sunset')]: path(3, 'om|stored-b'),
	} };
	const fresh = (d, e) => path(4, `srv|2026121700|fresh|${e}`);
	const freshPath = (d, e) => d.equals(date) ? path(5, 'om|new') : null;
	const p = rd.providerWithStoredPath({ stored, fresh, freshPath, normals });
	check(p(date, 'sunrise', null)?.key === 'om|new', 'partial: the new path profiles first');
	check(p(later, 'sunset', null)?.key === 'om|stored-b', 'partial: the stored path where the new have none');
	check(p(later, 'sunrise', null)?.key === 'srv|2026121700|fresh|sunrise', "the stored snapshot's climatology entry does not beat the fresh chain");
}

// server newer / older than the stored forecast
{
	const fetchedAt = Date.UTC(2026, 11, 17, 6);
	const stored = { fetchedAt, kind: 'path', table: { [k(date, 'sunrise')]: path(3, 'om|stored') } };
	const serverForecast = () => path(4, 'srv|cycle|forecast');
	const fresh = () => path(1, 'single');
	const newer = rd.providerWithStoredPath({ stored, fresh, normals, serverForecast, serverCycle: '2026121706' });   // out at 11 UTC
	const older = rd.providerWithStoredPath({ stored, fresh, normals, serverForecast, serverCycle: '2026121700' });   // out at 05 UTC
	check(newer(date, 'sunrise', null)?.key === 'srv|cycle|forecast', 'server run out after the stored fetch: server first');
	check(older(date, 'sunrise', null)?.key === 'om|stored', 'server run out before it: the stored path first');
}

// a fresh page sees the 429 another load stored, and sends nothing
{
	const until = Date.now() + 63851e3;
	const out = JSON.parse(execFileSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), REPO, 'child',
		JSON.stringify([['openMeteo:blockedUntil', String(until)]])]).toString().trim().split('\n').pop());
	check(out.until === until && out.sent === 0 && out.threw === 'OpenMeteoRateLimitError', `fresh page: blocked until the stored time, ${out.sent} requests sent`);
	const tooLong = JSON.parse(execFileSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), REPO, 'child',
		JSON.stringify([['openMeteo:blockedUntil', String(Date.now() + 3 * 86400e3)]])]).toString().trim().split('\n').pop());
	check(tooLong.until === 0 && tooLong.sent === 1, 'a stored wait over 24 h is ignored (and removed)');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
