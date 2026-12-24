// @ts-check
/**
 * open-meteo-atmosphere.js
 *
 * Atmosphere provider for ROYSPACalculator.setAtmosphereProvider() backed by Open-Meteo
 * (open-meteo.com): worldwide, no API key, callable straight from the browser (CORS enabled).
 *
 *     import { createOpenMeteoAtmosphere, fetchOpenMeteoNormals } from "./open-meteo-atmosphere.js";
 *     import { monthlyClimate } from "./royzmanim-spa-corrections.js";
 *
 *     const normals = await fetchOpenMeteoNormals(lat, lon);   // once per place; store it (JSON)
 *     const om = await createOpenMeteoAtmosphere(lat, lon, { fallback: monthlyClimate(normals) });
 *     calc.setAtmosphereProvider(om.provider);
 *     // later, e.g. every few hours:  await om.refresh();
 *
 * Forecast: hourly 2 m temperature and surface pressure for 16 days (plus yesterday), interpolated to
 * the approximate time of each sunrise / sunset. Open-Meteo downscales the forecast to the point's
 * elevation (90 m terrain model) and returns that elevation, which is passed on as heightM.
 *
 * Humidity (options.humidity, off by default): the 2 m dew point too, passed on as dewPointC for a
 * calculator with setHumidity(true); the normals then also hold the average dew point at sunrise and
 * sunset (sunriseDewC / sunsetDewC, which monthlyClimate() passes on). Twice the archive download.
 *
 * Normals: from Open-Meteo's historical archive (ECMWF ERA5 reanalysis), the average temperature at
 * the time of sunrise and at the time of sunset in each month over the last `years` full years. The
 * advantage over the monthly-minimum / monthly-mean rule (ChaiTables', and NOAA station normals) is the
 * time, not the place: that rule ran 1-3.6 C cold in every month at eight US, Israeli and Jordanian
 * stations, even taken from each station's own observations (2019-23). ERA5 is a ~28 km grid whose
 * ground can sit hundreds of metres off the real one (245 m at the Dead Sea's south end, 434 m at
 * Eilat); Open-Meteo moves its air to its own 90 m terrain and returns that height, which the
 * calculator uses. At those stations it was 0-2.6 C off on average (worst month 4.5 C), about as far
 * as the rule; each C moves sunrise or sunset by about 1 s.
 *
 * Terms: the free API is for non-commercial use (no ads or subscriptions), up to 10,000 calls a day,
 * 5,000 an hour and 600 a minute per client; heavy requests (many variables or long periods) count
 * as several calls. Data licence CC BY 4.0: credit "Weather data by Open-Meteo.com" with a link.
 * Commercial apps need their paid API (customer- prefixed hosts with an apikey parameter; see
 * open-meteo.com/en/pricing) - pass those via the forecastUrl / archiveUrl options.
 */

import { approximateEventTime, temperatureAt } from './nws-atmosphere.js';
import { cleanSeries } from './atmosphere-guard.js';
import { fromServerOrHosted, openMeteoServerUp } from './open-meteo-server.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';

/**
 * @typedef {(date: any, event: 'sunrise'|'sunset', geo: import('../../libraries/kosherZmanim/kosher-zmanim.js').GeoLocation) => ({ temperatureC: number, pressureMb?: number, heightM?: number, dewPointC?: number, source?: 'forecast' } | null | undefined)} Provider
 * @typedef {{ start: number, end: number, value: number }} Interval
 */

/**
 * Hourly values (time in unix seconds, value at that instant) to intervals centred on each hour, the
 * form temperatureAt() interpolates.
 * @param {number[]} times @param {(number | null)[]} values @returns {Interval[]}
 */
function hourlySeries(times, values) {
	/** @type {Interval[]} */
	const out = [];
	for (let i = 0; i < times.length; i++) {
		const v = values?.[i];
		if (v == null || !Number.isFinite(v)) continue;
		const t = times[i] * 1000;
		out.push({ start: t - 1800000, end: t + 1800000, value: v });
	}
	return out;
}

/**
 * What Open-Meteo last said about this browser's quota (its X-RateLimit-* headers; the forecast API sends them,
 * the marine and air-quality APIs don't). The headers cover the per-minute window only (600 calls); the hourly
 * (5,000) and daily (10,000) limits answer 429 with a Retry-After when reached.
 */
const quota = { remaining: NaN, resetAt: 0, blockedUntil: 0 };

/**
 * A 429 is remembered in localStorage too: the limits are per IP, so every tab and reload shares them, and
 * without it each reload would send one more request only to be refused. Kept at most MAX_STORED_BLOCK_MS (the
 * daily limit's longest wait; a device that moved to another network has another IP and another quota), and
 * cleared by clearOpenMeteoBlock() (a forced reload). Best-effort: no localStorage (a worker, a server, a
 * blocked one) keeps it in memory only.
 */
const BLOCK_KEY = 'openMeteo:blockedUntil';
const MAX_STORED_BLOCK_MS = 24 * 60 * 60 * 1000;

/** The stored block's end (epoch ms), or 0; an expired or implausible one is removed. */
function storedBlock() {
	try {
		const ls = globalThis.localStorage;
		const raw = ls?.getItem(BLOCK_KEY);
		if (raw == null) return 0;
		const until = Number(raw), now = Date.now();
		if (Number.isFinite(until) && until > now && until - now <= MAX_STORED_BLOCK_MS) return until;
		ls.removeItem(BLOCK_KEY);
	} catch { /* storage blocked */ }
	return 0;
}

/** Note a 429's wait, in memory and (capped) in localStorage. @param {number} seconds */
function block(seconds) {
	quota.blockedUntil = Date.now() + seconds * 1000;
	try {
		globalThis.localStorage?.setItem(BLOCK_KEY, String(Math.min(quota.blockedUntil, Date.now() + MAX_STORED_BLOCK_MS)));
	} catch { /* storage blocked or full */ }
}

/** Forget a 429's wait (a forced reload: a refused request costs nothing of the quota, so asking again is cheap). */
export function clearOpenMeteoBlock() {
	quota.blockedUntil = 0;
	try { globalThis.localStorage?.removeItem(BLOCK_KEY); } catch { /* storage blocked */ }
}

/**
 * Calls left in the current per-minute window as far as known: Infinity when no answer has said (none yet, or
 * the window it spoke of has ended), 0 while a Retry-After is running.
 */
export function openMeteoCallsLeft() {
	const now = Date.now();
	if (hostedBlockedUntil()) return 0;
	return Number.isFinite(quota.remaining) && quota.resetAt > now ? quota.remaining : Infinity;
}

/** When the hosted service's last 429 (in this page, or stored by another tab or load) said to ask again (epoch ms), or 0 once that has passed. */
function hostedBlockedUntil() {
	const until = Math.max(quota.blockedUntil, storedBlock());
	return until > Date.now() ? until : 0;
}

/** The same for forecasts: 0 too while our own server can answer them (open-meteo-server.js). */
export function openMeteoBlockedUntil() {
	return openMeteoServerUp() ? 0 : hostedBlockedUntil();
}

/** Retry-After at most this long is waited out within the request; a longer one fails it (see OpenMeteoRateLimitError). */
const MAX_INLINE_WAIT_S = 30;

/** Open-Meteo answered 429 (over a limit): ask again after `retryAfterS` seconds. */
export class OpenMeteoRateLimitError extends Error {
	/** @param {string} message @param {number} retryAfterS */
	constructor(message, retryAfterS) {
		super(message);
		this.name = 'OpenMeteoRateLimitError';
		this.retryAfterS = retryAfterS;
	}
}

/** @param {Response} r */
function noteQuota(r) {
	const h = (/** @type {string} */ k) => r.headers?.get?.(k);
	const remaining = Number(h('x-ratelimit-remaining')), reset = Number(h('x-ratelimit-reset'));
	if (h('x-ratelimit-remaining') != null && Number.isFinite(remaining)) {
		quota.remaining = remaining;
		// x-ratelimit-reset: seconds until the window resets
		quota.resetAt = Date.now() + (Number.isFinite(reset) ? reset : 60) * 1000;
	}
}

/**
 * GET a JSON response from Open-Meteo, with clear errors and retries for passing trouble.
 *
 * Open-Meteo sometimes answers a heavy request with HTTP 200 and a plain-text body ("Unexpected error
 * while streaming data: timeoutReached"), typically the first time a model is asked for in a while;
 * the same request usually succeeds seconds later. That, a timeout (the fetch's AbortSignal), a
 * network error and HTTP 5xx are retried `retries` times; HTTP 4xx (a bad request, a location outside a
 * model) is not. HTTP 429 (a limit reached) is retried after its Retry-After when that is short
 * (MAX_INLINE_WAIT_S); a longer one throws OpenMeteoRateLimitError, and until it has passed every request
 * fails at once with the same error instead of spending more of the quota.
 *
 * Our own server answers what it can first, and what the hosted service can't (open-meteo-server.js).
 * @param {typeof fetch} doFetch @param {string} url
 * @param {{ retries?: number, retryDelayMs?: number }} [options] retries default 1, delay default 2000 ms
 */
export function getOpenMeteoJson(doFetch, url, options = {}) {
	return fromServerOrHosted(doFetch, url, u => getHostedJson(doFetch, u, options));
}

/** @param {typeof fetch} doFetch @param {string} url @param {{ retries?: number, retryDelayMs?: number }} options */
async function getHostedJson(doFetch, url, options) {
	const retries = options.retries ?? 1, delay = options.retryDelayMs ?? 2000;
	for (let attempt = 0; ; attempt++) {
		const blocked = hostedBlockedUntil();
		if (blocked) throw new OpenMeteoRateLimitError('Open-Meteo limit reached (waiting for its Retry-After)',
			Math.ceil((blocked - Date.now()) / 1000));
		/** @type {boolean} */ let retryable = true;
		/** @type {number} ms to wait before the retry */ let wait = delay * (attempt + 1);
		try {
			const r = await doFetch(url);
			noteQuota(r);
			const text = await r.text();
			if (r.status === 429) {
				const after = Number(r.headers?.get?.('retry-after'));
				const s = Number.isFinite(after) && after > 0 ? after : 60;
				if (s > MAX_INLINE_WAIT_S || attempt >= retries) {
					block(s);
					throw new OpenMeteoRateLimitError(`Open-Meteo limit reached (HTTP 429; ask again in ${s} s)`, s);
				}
				wait = s * 1000;
				throw new Error('Open-Meteo limit reached (HTTP 429)');
			}
			/** @type {any} */ let j;
			try { j = JSON.parse(text); }
			catch {
				retryable = r.ok || r.status >= 500;
				throw new Error(`Open-Meteo request failed (HTTP ${r.status}: ${text.trim().slice(0, 120) || 'empty response'})`);
			}
			if (!r.ok || j?.error) {
				retryable = r.status >= 500;
				throw new Error(`Open-Meteo request failed (HTTP ${r.status}${j?.reason ? `: ${j.reason}` : ''})`);
			}
			return j;
		} catch (e) {
			if (e instanceof OpenMeteoRateLimitError || !retryable || attempt >= retries || globalThis.navigator?.onLine === false) throw e;
			await new Promise(res => setTimeout(res, wait));
		}
	}
}

const getJson = getOpenMeteoJson;

/**
 * Forecast-backed provider.
 * @param {number} latitude @param {number} longitude
 * @param {{ fallback?: Provider | null, fetch?: typeof fetch, forecastUrl?: string, extraParams?: string,
 *           humidity?: boolean }} [options]
 *   fallback: provider for dates outside the forecast (e.g. monthlyClimate(normals)); null = default model.
 *   forecastUrl / extraParams: e.g. a paid endpoint and "&apikey=...".
 *   humidity: also the dew point (see the header; default false).
 */
export async function createOpenMeteoAtmosphere(latitude, longitude, options = {}) {
	const doFetch = options.fetch ?? globalThis.fetch;
	const url = `${options.forecastUrl ?? FORECAST_URL}?latitude=${latitude.toFixed(4)}&longitude=${longitude.toFixed(4)}`
		+ `&hourly=temperature_2m,surface_pressure${options.humidity ? ',dew_point_2m' : ''}&past_days=1&forecast_days=16&timeformat=unixtime&timezone=GMT`
		+ (options.extraParams ?? '');
	/** @type {Interval[]} */
	let temps = [];
	/** @type {Interval[]} */
	let press = [];
	/** @type {Interval[]} */
	let dews = [];
	/** @type {number | undefined} */
	let elevationM;

	const refresh = async () => {
		const j = await getJson(doFetch, url);
		const h = j?.hourly;
		if (!h?.time?.length) throw new Error('Open-Meteo returned no hourly data');
		if (j.hourly_units?.temperature_2m && !/°C|C$/.test(j.hourly_units.temperature_2m)) {
			throw new Error(`unexpected temperature unit ${j.hourly_units.temperature_2m}`);
		}
		// impossible values and lone spikes out (atmosphere-guard.js)
		temps = cleanSeries(hourlySeries(h.time, h.temperature_2m), 'temperature', 'Open-Meteo forecast');
		press = cleanSeries(hourlySeries(h.time, h.surface_pressure), 'pressure', 'Open-Meteo forecast');
		dews = options.humidity ? cleanSeries(hourlySeries(h.time, h.dew_point_2m), 'dew', 'Open-Meteo forecast') : [];
		elevationM = Number.isFinite(j.elevation) ? j.elevation : undefined;
		if (!temps.length) throw new Error('Open-Meteo returned no temperatures');
	};
	await refresh();

	/** @type {Provider} */
	const provider = (date, event, geo) => {
		const t = approximateEventTime(date, geo?.getLatitude?.() ?? latitude, geo?.getLongitude?.() ?? longitude, event);
		const temperatureC = temperatureAt(temps, t);
		if (!Number.isFinite(temperatureC)) return options.fallback ? options.fallback(date, event, geo) : null;
		/** @type {{ temperatureC: number, pressureMb?: number, heightM?: number, dewPointC?: number, source: 'forecast' }} */
		const spec = { temperatureC, source: 'forecast' };
		if (dews.length) { const td = temperatureAt(dews, t); if (Number.isFinite(td)) spec.dewPointC = td; }
		// surface pressure and temperature both belong to the forecast point's elevation; the calculator
		// carries them to the observer's height
		if (elevationM != null) {
			spec.heightM = elevationM;
			const p = temperatureAt(press, t);
			if (Number.isFinite(p)) spec.pressureMb = p;
		}
		return spec;
	};

	return {
		provider,
		refresh,
		source: 'open-meteo',
		/** first / last instant covered by the forecast (epoch ms) */
		get coverage() { return temps.length ? { start: temps[0].start, end: temps[temps.length - 1].end } : null; },
	};
}

/**
 * @typedef {{ sunriseC: number[], sunsetC: number[], minC: number[], meanC: number[], heightM: number,
 *             years: [number, number], source: string, sunriseDewC?: number[], sunsetDewC?: number[],
 *             cell?: [number, number] }} EventNormals
 *   sunriseC / sunsetC: average temperature (C) at the time of sunrise / sunset, January..December.
 *   cell: the centre of the reanalysis cell the archive answered from (its latitude / longitude), when it said.
 *   minC / meanC are the same arrays under the names monthlyClimate() reads (it uses minC for sunrise
 *   and meanC for sunset), so monthlyClimate(normals) uses the event-time values directly.
 *   sunriseDewC / sunsetDewC: average dew point at those times (only with options.humidity).
 */

/**
 * Monthly temperature normals at the times of sunrise and sunset, from ERA5 via Open-Meteo's archive.
 * One request of `years` years of hourly data (about 100-150 "calls" of the free quota for 5 years;
 * ~0.5 MB). Fetch once per place and store the result.
 * @param {number} latitude @param {number} longitude
 * @param {{ years?: number, endYear?: number, fetch?: typeof fetch, archiveUrl?: string, extraParams?: string,
 *           humidity?: boolean }} [options]
 *   years: number of full calendar years (default 5), ending endYear (default: last year).
 *   humidity: also average the dew point (sunriseDewC / sunsetDewC; twice the download).
 * @returns {Promise<EventNormals>}
 */
export async function fetchOpenMeteoNormals(latitude, longitude, options = {}) {
	const doFetch = options.fetch ?? globalThis.fetch;
	const endYear = options.endYear ?? new Date().getUTCFullYear() - 1;
	const startYear = endYear - (options.years ?? 5) + 1;
	const url = `${options.archiveUrl ?? ARCHIVE_URL}?latitude=${latitude.toFixed(4)}&longitude=${longitude.toFixed(4)}`
		+ `&start_date=${startYear}-01-01&end_date=${endYear}-12-31&hourly=temperature_2m${options.humidity ? ',dew_point_2m' : ''}&timeformat=unixtime&timezone=GMT`
		+ (options.extraParams ?? '');
	const j = await getJson(doFetch, url);
	const series = cleanSeries(hourlySeries(j?.hourly?.time ?? [], j?.hourly?.temperature_2m ?? []), 'temperature', 'Open-Meteo archive');
	if (series.length < 24 * 300) throw new Error('Open-Meteo archive returned too little data');
	/** event-time monthly averages of one hourly series @param {Interval[]} s */
	const monthly = s => {
		const sum = { sunrise: Array(12).fill(0), sunset: Array(12).fill(0) };
		const n = { sunrise: Array(12).fill(0), sunset: Array(12).fill(0) };
		for (let y = startYear; y <= endYear; y++) {
			for (let m = 1; m <= 12; m++) {
				const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
				for (let d = 1; d <= days; d++) {
					for (const ev of /** @type {const} */ (['sunrise', 'sunset'])) {
						const v = temperatureAt(s, approximateEventTime({ year: y, month: m, day: d }, latitude, longitude, ev));
						if (Number.isFinite(v)) { sum[ev][m - 1] += v; n[ev][m - 1]++; }
					}
				}
			}
		}
		const avg = (/** @type {'sunrise'|'sunset'} */ ev) => sum[ev].map((x, i) => n[ev][i] ? +(x / n[ev][i]).toFixed(2) : NaN);
		return { sunrise: avg('sunrise'), sunset: avg('sunset') };
	};
	const temp = monthly(series);
	const sunriseC = temp.sunrise, sunsetC = temp.sunset;
	if ([...sunriseC, ...sunsetC].some(v => !Number.isFinite(v))) throw new Error('Open-Meteo archive has gaps for some months');
	/** @type {EventNormals} */
	const out = {
		sunriseC, sunsetC, minC: sunriseC, meanC: sunsetC,
		heightM: Number.isFinite(j.elevation) ? j.elevation : 0,
		years: [startYear, endYear],
		source: 'Open-Meteo archive (ECMWF ERA5)',
	};
	if (Number.isFinite(j?.latitude) && Number.isFinite(j?.longitude)) out.cell = [j.latitude, j.longitude];
	if (options.humidity) {
		// dew points are a bonus: gaps leave them out rather than failing the normals
		const dew = monthly(cleanSeries(hourlySeries(j?.hourly?.time ?? [], j?.hourly?.dew_point_2m ?? []), 'dew', 'Open-Meteo archive'));
		if ([...dew.sunrise, ...dew.sunset].every(Number.isFinite)) { out.sunriseDewC = dew.sunrise; out.sunsetDewC = dew.sunset; }
	}
	return out;
}
