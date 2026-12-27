// @ts-check
/**
 * Our own Open-Meteo server (the same software and forecasts as open-meteo.com, kept on our machine), asked before
 * the hosted service, whose limits are per connection: a public Wi-Fi's visitors share one allowance. The hosted
 * service stays the backup: a request ours can't answer goes there, as every request did before.
 *
 *   ours first     what it keeps on disk: the path forecasts (a named model: SYNCED_MODELS) and ground heights (these from our
 *                  terrain server before that: OUR_HEIGHTS_URL)
 *   hosted first   the rest (years of past weather, haze, single-temperature forecasts): ours reads those from
 *                  Open-Meteo's public storage as they are asked for, in seconds to half a minute, so it is asked
 *                  only when the hosted service can't answer (its limit reached, or down)
 *   hosted only    sea temperatures, path forecasts with humidity (an option, off by default: our copy has none, and would
 *                  answer with nulls), and any other address (a paid one)
 *
 * <url>/runs.json says when each model of our copy was last found up to date with open-meteo.com's, and when its newest run
 * reached it. Read before the first request: no answer, or no model checked within MAX_COPY_AGE_MS, and the hosted
 * service is asked as if ours did not exist. A model that has fallen behind alone is asked of the hosted service, at the
 * places it covers; the others stay ours (copyCovers). model-runs.js reads the runs from it, since a run reaches our copy some
 * minutes after open-meteo.com.
 *
 * It answers royzmanim.com and the apps only: on any other address (a local copy of the site) the hosted service is asked.
 */

import { modelDomains } from './model-domains.js';

/** Our terrain server's ground heights: the terrain the horizons are made from, bare earth where Open-Meteo's are a 90 m surface model. */
export const OUR_HEIGHTS_URL = 'https://hanetz.royzmanim.com/selfhost/v1/elevation';
/** The server's address, and the ground heights' ('' = Open-Meteo's own). */
const SERVER = { url: 'https://hanetz.royzmanim.com/open-meteo', heights: OUR_HEIGHTS_URL };

/** Use another server ('' = the hosted service only). @param {string} url @param {string} [heights] */
export function setOpenMeteoServer(url, heights = '') {
	SERVER.url = url.replace(/\/$/, '');
	SERVER.heights = heights;
	status = null;
}

/** What the server syncs (its refresh script's models). */
const SYNCED_MODELS = ['gfs_seamless', 'icon_seamless', 'gem_seamless'];
/** What it doesn't sync of them. */
const HUMIDITY = /dew_point|relative_humidity/;
/** The status is read again after this, also after a failure: how long a server in trouble is left alone. */
const STATUS_REUSE_MS = 5 * 60 * 1000;
const STATUS_TIMEOUT_MS = 5000;
/** It looks for new runs every 5 minutes, and downloading them all from nothing took 32 (December 2026): past this, something is wrong. */
const MAX_COPY_AGE_MS = 60 * 60 * 1000;
/** Requests of one address wait their turn there, 20 s at most (deploy/open-meteo in its repository), so past this it isn't coming. */
const ANSWER_TIMEOUT_MS = 30000;

/**
 * runs.json. checkedAt: when the model was last found up to date; refreshedAt: the oldest of these, and a server's from before
 * checkedAt has only that (epoch ms).
 * @typedef {{ refreshedAt: number, runs: Record<string, { availableAt: number, intervalMs: number, checkedAt?: number }> }} ServerStatus
 */

/** Whether the copy of these models is up to date. @param {ServerStatus} s @param {string[]} domains */
export const copyIsCurrent = (s, domains) =>
	domains.every(d => Date.now() - (s.runs[d]?.checkedAt ?? s.refreshedAt) < MAX_COPY_AGE_MS);

/** Whether any of the copy is. @param {ServerStatus} s */
export const copyIsUsable = s => ['', ...Object.keys(s.runs)].some(d => copyIsCurrent(s, [d]));

/** Whether the copy is up to date for all the places of a forecast request. @param {ServerStatus} s @param {string} url */
export function copyCovers(s, url) {
	const q = new URL(url).searchParams, lons = (q.get('longitude') ?? '').split(',');
	const domains = (q.get('latitude') ?? '').split(',').flatMap((lat, i) => modelDomains(q.get('models') ?? '', Number(lat), Number(lons[i])));
	return copyIsCurrent(s, [...new Set(domains)]);
}

/** @type {{ at: number, p: Promise<ServerStatus | null>, bad: boolean } | null} */
let status = null;

/** The server's status, or null: none set, out of reach, or its copy too old. @returns {Promise<ServerStatus | null>} */
export function openMeteoServerStatus() {
	if (!SERVER.url) return Promise.resolve(null);
	if (status && Date.now() - status.at < STATUS_REUSE_MS) return status.p;
	const entry = { at: Date.now(), bad: false, p: /** @type {Promise<ServerStatus | null>} */ (Promise.resolve(null)) };
	entry.p = (async () => {
		try {
			const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(STATUS_TIMEOUT_MS) : undefined;
			const r = await fetch(`${SERVER.url}/runs.json`, { cache: 'no-cache', signal });
			const j = r.ok ? await r.json() : null;
			if (j?.runs && copyIsUsable(j)) return j;
		} catch { /* out of reach */ }
		entry.bad = true;
		return null;
	})();
	status = entry;
	return entry.p;
}

/** The server's address ('': none). */
export const openMeteoServerUrl = () => SERVER.url;

/** The status, come with another answer of the server's (server-air.js). @param {ServerStatus} s */
export function noteOpenMeteoServerStatus(s) {
	const ok = copyIsUsable(s);
	status = { at: Date.now(), p: Promise.resolve(ok ? s : null), bad: !ok };
}

/** Whether the server may answer: one is set and it isn't known to be in trouble. */
export function openMeteoServerUp() {
	return !!SERVER.url && !(status?.bad && Date.now() - status.at < STATUS_REUSE_MS);
}

/** Left alone for a while. */
function markDown() {
	status = { at: Date.now(), p: Promise.resolve(null), bad: true };
}

/**
 * A hosted address's counterpart on our server.
 * @param {string} hosted @returns {{ url: string, first: boolean } | null}
 */
function counterpart(hosted) {
	if (!SERVER.url) return null;
	const u = new URL(hosted);
	if (!['api.open-meteo.com', 'archive-api.open-meteo.com', 'air-quality-api.open-meteo.com'].includes(u.hostname)) return null;
	const synced = u.pathname === '/v1/forecast' && SYNCED_MODELS.includes(u.searchParams.get('models') ?? '');
	if (synced && HUMIDITY.test(u.searchParams.get('hourly') ?? '')) return null;
	return { url: SERVER.url + u.pathname + u.search, first: synced || u.pathname === '/v1/elevation' };
}

/** @param {typeof fetch} doFetch @param {string} url @returns {Promise<any>} the answer; throws what makes it unusable */
export async function ask(doFetch, url) {
	/** @type {ReturnType<typeof setTimeout> | undefined} */ let timer;
	try {
		return await Promise.race([
			(async () => {
				const r = await doFetch(url);
				// (a refusal by the web server in front has no JSON to read)
				const j = r.ok ? await r.json() : null;
				if (!r.ok || j?.error) throw Object.assign(new Error(`HTTP ${r.status}`), { refused: r.status < 500 && r.status !== 429 });
				return j;
			})(),
			new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in time')), ANSWER_TIMEOUT_MS); }),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** A place outside what the server's copy covers is answered with nothing but nulls. @param {any} j */
export const hasHoles = j => (Array.isArray(j) ? j : [j]).some(one => one?.hourly?.temperature_2m?.every?.((/** @type {unknown} */ v) => v == null));

/**
 * Heights from our terrain, the points it doesn't have filled in from `rest`.
 * @param {typeof fetch} doFetch @param {string} hosted the elevation API's address @param {(url: string) => Promise<any>} rest
 */
async function heights(doFetch, hosted, rest) {
	const u = new URL(hosted);
	/** @type {(number | null)[]} */ let got;
	try { got = (await ask(doFetch, SERVER.heights + u.search)).elevation; }
	catch { return rest(hosted); }
	const missing = got.flatMap((v, i) => v == null ? [i] : []);
	if (missing.length) {
		for (const k of ['latitude', 'longitude']) {
			const all = /** @type {string} */ (u.searchParams.get(k)).split(',');
			u.searchParams.set(k, missing.map(i => all[i]).join(','));
		}
		const more = (await rest(u.href)).elevation;
		missing.forEach((i, n) => { got[i] = more[n]; });
	}
	return { elevation: got };
}

/**
 * One Open-Meteo request: from our server and the hosted service, in the order that suits it (see the header).
 * @param {typeof fetch} doFetch @param {string} url the hosted address
 * @param {(url: string) => Promise<any>} hosted asks the hosted service
 * @returns {Promise<any>}
 */
export async function fromServerOrHosted(doFetch, url, hosted) {
	const own = counterpart(url);
	if (!own) return hosted(url);
	const now = await openMeteoServerStatus(), up = !!now;
	if (own.first) {
		/** @param {string} u */
		const oursFirst = async u => {
			if (now && openMeteoServerUp() && (new URL(u).pathname !== '/v1/forecast' || copyCovers(now, u))) {
				try {
					const j = await ask(doFetch, /** @type {{ url: string }} */ (counterpart(u)).url);
					if (!hasHoles(j)) return j;
				} catch (e) {
					if (!(/** @type {any} */ (e)).refused) markDown();
				}
			}
			return hosted(u);
		};
		return SERVER.heights && new URL(url).pathname === '/v1/elevation' ? heights(doFetch, url, oursFirst) : oursFirst(url);
	}
	try { return await hosted(url); }
	catch (e) {
		if (!up) throw e;
		// read from Open-Meteo's storage as asked: slow at times, so only doFetch's own time limit applies
		try {
			const r = await doFetch(own.url), j = await r.json();
			if (r.ok && !j?.error && !hasHoles(j)) return j;
		} catch { /* the hosted service's error says more */ }
		throw e;
	}
}
