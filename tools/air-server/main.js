/**
 * The air behind a place's sunrises and sunsets in one answer, for assets/js/astro/server-air.js:
 *
 *     GET /v1/air?latitude=40.67820&longitude=-73.94420[&sea=1]      (AirAnswer there)
 *
 * It runs the website's own modules on the machine that keeps the copy of the weather models, so its air is what the
 * website puts together itself, to the last digit: there is no second version of the method to keep in step. When the
 * method changes (AIR_VERSION), deploy this again; until then the website puts the air together itself.
 *
 *     deno run --v8-flags=--max-old-space-size=500 --allow-net=127.0.0.1 --allow-read --allow-env tools/air-server/main.js
 *
 * It asks only this machine: Open-Meteo's API on the copy (forecasts, sea temperatures, heights our terrain lacks) and the
 * terrain server (ground heights, and the area's horizon: where netz is seen from). What it can't answer in full it
 * refuses (503, or 404 for a place the copy doesn't cover), and the website does without it.
 */

import { createOpenMeteoPathAtmosphere, AIR_VERSION } from "../../assets/js/astro/open-meteo-path.js";
import { fetchNetzAir } from "../../assets/js/astro/netz-air.js";
import { forecastDomains } from "../../assets/js/astro/model-runs.js";
import { copyCovers, copyIsCurrent, hasHoles, OUR_HEIGHTS_URL } from "../../assets/js/astro/open-meteo-server.js";
import { areaContains } from "../../assets/js/astro/horizon-client.js";
import { lastForecastDay, yesterdayAt } from "../../assets/js/astro/refraction-data.js";
import { snapshotProvider } from "../../assets/js/core/refraction-snapshot.js";

const env = (k, or) => Deno.env.get(k) ?? or;
const PORT = Number(env("AIR_PORT", "8793"));
const RUNS_FILE = env("AIR_RUNS_FILE", "/var/lib/open-meteo/public/runs.json");
const FORECASTS = env("AIR_FORECASTS", "http://127.0.0.1:8792");
const SEA = env("AIR_SEA", FORECASTS);
const TERRAIN = env("AIR_TERRAIN", "http://127.0.0.1:8787");

const HOUR = 3600000;
/** The sea temperatures' name in runs.json. */
const SEA_DOMAIN = "meteofrance_sea_surface_temperature";
/** As the website's (refraction-data.js TERRAIN_CHECK_MS): an area's horizon is looked at again after this. */
const HORIZON_AGE_MS = 24 * HOUR;
/** A horizon the terrain server has takes it under a second; one it must still compute, minutes. */
const HORIZON_WAIT_MS = 5000;
/** Kept in memory: weather cells, finished answers, areas' vantage points. The least lately used go first. */
const MAX_CELLS = 1000, MAX_ANSWERS = 200, MAX_AREAS = 2000;

/**
 * Digits kept: Open-Meteo gives 0.1 degrees, 1 m and 0.1 hPa, and what is worked out from them (between hours and cells, the
 * sunset correction) comes with 15 digits. These changed 1,152 times by 43 ms at most, nearly all by under 5 (one digit less: 130).
 */
const DIGITS = { t: 4, td: 4, h: 3, p: 4, rh: 2, skinC: 4 };
const trim = (/** @type {string} */ k, /** @type {any} */ v) => typeof v === "number" && k in DIGITS ? Number(v.toFixed(DIGITS[k])) : v;

const TOO_OLD = "the copy is too old";
class NotCovered extends Error {}

/** A Map that forgets the least lately used. */
class Recent extends Map {
	constructor(max) { super(); this.max = max; }
	get(k) {
		const v = super.get(k);
		if (v !== undefined) { super.delete(k); super.set(k, v); }
		return v;
	}
	set(k, v) {
		super.delete(k); super.set(k, v);
		if (this.size > this.max) super.delete(this.keys().next().value);
		return this;
	}
	/** The answer kept, or made now, once for all who ask meanwhile. */
	once(k, make) {
		let p = this.get(k);
		if (!p) {
			p = make();
			this.set(k, p);
			p.catch(() => { if (super.get(k) === p) this.delete(k); });
		}
		return p;
	}
}
const cells = new Recent(MAX_CELLS), places = new Recent(MAX_ANSWERS), netz = new Recent(MAX_ANSWERS), areas = new Recent(MAX_AREAS);

/** The cells of one state of the models, for one answer's PathOptions.shared: it keeps those it uses until it is done. */
function cellsOf(state) {
	const mine = new Map();
	return {
		has(k) {
			if (!mine.has(k) && cells.has(state + k)) mine.set(k, cells.get(state + k));
			return mine.has(k);
		},
		get: (k) => mine.get(k),
		set(k, v) { mine.set(k, v); cells.set(state + k, v); },
		delete(k) { mine.delete(k); cells.delete(state + k); },
	};
}

/** The website's requests to Open-Meteo and for our ground heights, answered here: as long as the copy of the models asked for is up to date. */
const localWith = (status) => async (url) => {
	const u = new URL(url);
	if (u.origin + u.pathname === OUR_HEIGHTS_URL) return fetch(`${TERRAIN}/v1/elevation${u.search}`, { signal: AbortSignal.timeout(30000) });
	const root = { "api.open-meteo.com": FORECASTS, "marine-api.open-meteo.com": SEA }[u.hostname];
	if (!root) throw new Error(`not asked from here: ${u.hostname}`);
	if (u.hostname === "api.open-meteo.com" && u.pathname === "/v1/forecast" && !copyCovers(status, url)) throw new Error(TOO_OLD);
	if (u.hostname === "marine-api.open-meteo.com" && !copyIsCurrent(status, [SEA_DOMAIN])) throw new Error(`${TOO_OLD} (sea)`);
	const r = await fetch(root + u.pathname + u.search, { signal: AbortSignal.timeout(30000) });
	if (u.pathname !== "/v1/forecast" || !r.ok) return r;
	const text = await r.text();
	if (hasHoles(JSON.parse(text))) throw new NotCovered("outside the copy's regions");
	return new Response(text, { headers: r.headers });
};

/** Off the main thread, in a worker of its own each time: a horizon takes hundreds of MB, given back only when it ends. */
function lookAt(job) {
	const worker = new Worker(new URL("./netz-worker.js", import.meta.url), { type: "module" });
	return new Promise((resolve, reject) => {
		worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
		worker.onerror = (e) => { e.preventDefault(); reject(new Error(e.message)); };
		worker.postMessage(job);
	}).finally(() => worker.terminate());
}

const areaSize = (a) => (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]);
/** The smallest known area a place is in, looked at lately and as far ahead as needed. */
function knownArea(lat, lon, here, last) {
	let best = null;
	for (const [k, e] of areas) {
		if (Date.now() - e.at > HORIZON_AGE_MS || e.known.through < last) continue;
		if (e.area ? areaContains(e.area, lat, lon) : k === here)
			if (!best || !best.area || (e.area && areaSize(e.area) < areaSize(best.area))) best = { ...e, k };
	}
	return best;
}
/**
 * One horizon at a time (1-2 s each, 20-35 MB). Nobody is kept waiting for it: the first to ask from an area gets an answer
 * without netz's air, which the website then puts together itself in less time, and the area is known for the next.
 */
let looking = Promise.resolve(), inLine = 0;
/** Areas in line at most: past this the next who asks from one puts it there. */
const MAX_IN_LINE = 50;
/** The area a place is in, or null while it isn't known. */
function areaOf(lat, lon, last) {
	const here = `${lat.toFixed(5)},${lon.toFixed(5)}`;
	const known = knownArea(lat, lon, here, last);
	if (known || inLine >= MAX_IN_LINE) return known;
	inLine++;
	looking = looking.then(async () => {
		if (knownArea(lat, lon, here, last)) return;
		const dates = [];
		for (let d = yesterdayAt(lon); d.toString() <= last; d = d.add({ days: 1 })) dates.push(d.toString());
		const got = await lookAt({ lat, lon, dates, waitMs: HORIZON_WAIT_MS,
			url: `${TERRAIN}/v1/horizon?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&area=auto&outline=1` });
		areas.set(got.area ? `${got.area.id}` : here,
			{ area: got.area && { bbox: got.area.bbox, polygons: got.area.polygons }, known: got.known, at: Date.now() });
	}).catch((e) => console.log(`horizon ${here}: ${e.message}`)).then(() => { inLine--; });
	return null;
}

async function air(lat, lon, options) {
	const status = JSON.parse(await Deno.readTextFile(RUNS_FILE)), last = lastForecastDay(lon).toString();
	const domains = forecastDomains(lat, lon).map(d => d.domain);
	if (!copyIsCurrent(status, domains)) throw new Error(TOO_OLD);
	// what was made while a model was up to date isn't given out once it has fallen behind (the paths reach past the place's own models)
	const behind = Object.keys(status.runs).filter(d => !copyIsCurrent(status, [d]));
	// what the air depends on beside the place: the runs behind it (ICON-D2-RUC, hourly, has no record there: the hour)
	const state = [AIR_VERSION, Math.floor(Date.now() / HOUR), ...domains.map(d => status.runs[d]?.availableAt), behind.join("+"), last,
		+options.seaSurfaceTemperature].join() + "|";
	const how = { ...options, fetch: localWith(status), shared: cellsOf(state), retries: 0 };
	const place = places.once(`${state}${lat},${lon}`, async () => {
		const atm = await createOpenMeteoPathAtmosphere(lat, lon, how);
		if (atm.lastError) throw atm.lastError;
		const from = yesterdayAt(lon);
		return { model: atm.model, fallbackModel: atm.fallbackModel, cell: atm.cell,
			table: snapshotProvider(atm.provider, null, from, from.until(last, { largestUnit: "days" }).days + 1) };
	});
	const area = areaOf(lat, lon, last);
	const seen = !area ? null : netz.once(`${state}${area.k}|${area.known.horizon}`, async () => {
		const got = await fetchNetzAir(area.known, how);
		if (got?.problem) throw got.problem;
		return got?.air ?? null;
	}).catch((e) => { console.log(`netz ${lat},${lon}: ${e.message}`); return null; });
	return { version: AIR_VERSION, through: last, status, place: await place, netz: await seen };
}

const reply = (status, body) => new Response(new Blob([JSON.stringify(body, trim)]).stream().pipeThrough(new CompressionStream("gzip")),
	{ status, headers: { "content-type": "application/json", "content-encoding": "gzip", "cache-control": "no-store" } });

Deno.serve({ port: PORT, hostname: "127.0.0.1" }, async (req) => {
	const u = new URL(req.url), num = (k) => u.searchParams.get(k) ? Number(u.searchParams.get(k)) : NaN;
	if (u.pathname !== "/v1/air" || req.method !== "GET") return reply(404, { error: "not found" });
	const lat = num("latitude"), lon = num("longitude");
	if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return reply(400, { error: "latitude and longitude, please" });
	try {
		return reply(200, await air(lat, lon, { seaSurfaceTemperature: u.searchParams.get("sea") === "1" }));
	} catch (e) {
		if (e instanceof NotCovered) return reply(404, { error: e.message });
		console.log(`${lat},${lon}: ${e.message}`);
		return reply(503, { error: "not now" });
	}
});
