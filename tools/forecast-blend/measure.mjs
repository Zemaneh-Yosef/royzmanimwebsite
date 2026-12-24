/**
 * How far netz moves when only the spot the forecast is asked for moves: as the site does it now, and blended.
 * The terrain and the person's place stay the same throughout.
 *
 *     node tools/forecast-blend/measure.mjs <folder of horizon sets> [Place ...]
 *
 * The folder holds one horizon set per place (<Place>.json, the refraction server's answer for its area).
 * Answers are kept in omcache.json in the current folder, so that nothing is downloaded twice; delete it for a new
 * forecast. Open-Meteo's free limits are 600 calls a minute, 5,000 an hour and 10,000 a day per connection.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import '../../assets/libraries/temporal-polyfill/global.min.js';
import { GeoLocation } from '../../assets/libraries/kosherZmanim/kosher-zmanim.js';
import Calculator from '../../assets/js/astro/royzmanim-spa-corrections.js';
import { createOpenMeteoPathAtmosphere, chooseOpenMeteoModel } from './open-meteo-path-blended.js';

const CACHE = 'omcache.json';
const PER_MINUTE = 520, PER_RUN = 2400;    // own caps, under Open-Meteo's
const DAYS = 4, STEP_M = 250;
/** each place, and the vantage points that set its netz on 25-28 December 2026 */
const PLACES = {
	Jerusalem: { at: [31.7857, 35.175], tz: 'Asia/Jerusalem', steps: 5, winners: [[31.832490, 35.180084], [31.719898, 35.173880]] },
	Haifa: { at: [32.794, 34.9896], tz: 'Asia/Jerusalem', steps: 3, winners: [[32.762189, 35.019153]] },
	FiveTowns: { at: [40.6157, -73.7296], tz: 'America/New_York', steps: 3, winners: [[40.612737, -73.744009]] },
	Tzfat: { at: [32.9646, 35.496], tz: 'Asia/Jerusalem', steps: 3, winners: [[32.983889, 35.503823]] },
	Lakewood: { at: [40.096, -74.2177], tz: 'America/New_York', steps: 3, winners: [[40.071413, -74.228599]] },
};

const [folder, ...asked] = process.argv.slice(2);
if (!folder) throw new Error('usage: node measure.mjs <folder of horizon sets> [Place ...]');

const store = new Map(existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : []);
let spent = [], units = 0;
/** Open-Meteo, one location at a time from the store: lattice corners shared by several spots are asked for once. */
async function cached(url) {
	const u = new URL(url), p = u.searchParams;
	const lat = p.get('latitude').split(','), lon = p.get('longitude').split(','), height = p.get('elevation')?.split(',');
	for (const k of ['latitude', 'longitude', 'elevation']) p.delete(k);
	const rest = u.pathname + '?' + decodeURIComponent(p), heights = u.pathname.endsWith('elevation');
	const key = (i) => `${rest}${lat[i]},${lon[i]}${height?.[i] ?? ''}`;
	const missing = lat.map((_, i) => i).filter(i => !store.has(key(i)));
	if (missing.length) {
		const cost = heights ? 1 : missing.length * Math.max(1, (p.get('hourly') ?? '').split(',').length / 10);
		if (units + cost > PER_RUN) throw new Error('stopped at this tool\'s own cap');
		for (;;) {
			const now = Date.now();
			spent = spent.filter(([t]) => now - t < 61000);
			if (spent.reduce((a, [, c]) => a + c, 0) + cost <= PER_MINUTE) break;
			await new Promise(r => setTimeout(r, 1000));
		}
		spent.push([Date.now(), cost]);
		units += cost;
		const pick = (/** @type {string[]} */ a) => missing.map(i => a[i]).join(',');
		const r = await fetch(`${u.origin}${rest}&latitude=${pick(lat)}&longitude=${pick(lon)}` + (height ? `&elevation=${pick(height)}` : ''));
		const j = await r.json();
		if (!r.ok) throw new Error(JSON.stringify(j));
		const answers = heights ? j.elevation : [].concat(j);
		missing.forEach((i, k) => store.set(key(i), answers[k]));
		writeFileSync(CACHE, JSON.stringify([...store]));
	}
	const all = lat.map((_, i) => store.get(key(i)));
	return new Response(JSON.stringify(heights ? { elevation: all } : all));
}

const signed = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.map((v, i) => (v - b[i]).toFixed(2)).join(' ');
let id = 0;
for (const name of asked.length ? asked : Object.keys(PLACES)) {
	const { at: [lat, lon], tz, steps, winners } = PLACES[name];
	const set = JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8'));
	const first = Temporal.Now.plainDateISO(tz).add({ days: 1 }), geo = new GeoLocation(name, lat, lon, 0, tz);
	const lattice = chooseOpenMeteoModel(lat, lon) === 'icon_seamless' ? 0.0625 : 0.03;

	/** netz (s) on each day, at the place itself, in the air asked for at (la, lo) */
	const netz = async (la, lo, blend) => {
		const om = await createOpenMeteoPathAtmosphere(la, lo, { days: DAYS + 2, noFb: true, events: ['sunrise'], fetch: cached, blend });
		return Array.from({ length: DAYS }, (_, k) => {
			const date = first.add({ days: k }), path = om.provider(date, 'sunrise', new GeoLocation(name, la, lo, 0, tz))?.path;
			if (!path) return NaN;
			const calc = new Calculator(), key = `m${id++}`;
			calc.setAtmosphereProvider(() => ({ key, path }));
			calc.configureForLocation(geo);
			return (calc.getVisibleEvents(date, geo, set, 'sunrise', { inversionCorrection: true })[0]?.epochMs ?? NaN) / 1000;
		});
	};

	const spots = [...Array.from({ length: steps + 1 }, (_, k) => [`${k * STEP_M} m`, lat + k * STEP_M / 111111, lon]),
		...winners.map((w, i) => [`vantage point ${i + 1}`, ...w])];
	const now = [], blended = [];
	for (const [, la, lo] of spots) {
		now.push(await netz(la, lo, 0));
		blended.push(await netz(la, lo, lattice));
	}
	spots.forEach(([label], i) => console.log(name, label.padEnd(15), 'now', signed(now[i], now[0]), '| blended', signed(blended[i], blended[0]),
		'| blended minus now', signed(blended[i], now[i])));
	const largest = (z) => Math.max(...z.slice(1, steps + 1).flatMap((row, i) => row.map((v, k) => Math.abs(v - z[i][k])))).toFixed(2);
	console.log(`${name}: largest change per ${STEP_M} m: now ${largest(now)} s, blended ${largest(blended)} s; calls so far ${Math.round(units)}\n`);
}
