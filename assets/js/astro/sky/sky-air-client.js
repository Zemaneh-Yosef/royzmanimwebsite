// @ts-check
/**
 * sky-air-client.js
 *
 * What the haze at a sunrise or sunset is made of and how high it reaches, for the drawn sky (sky-air.js): from
 * Open-Meteo's forecast (the boundary layer's height) and its air-quality forecast (CAMS global: dust, sea salt,
 * PM2.5 and PM10 near the ground). Yesterday to two days ahead; other dates get nothing (the sky takes typical haze).
 *
 * The haze's depth is the deepest the boundary layer was in the 18 hours before (the last afternoon's): at dawn the
 * layer the ground has cooled is shallow, but the haze stirred up the day before still fills the air above it (the
 * residual layer) until the morning's sun mixes it again. Below 2 ug/m^3 of PM10 its make-up says little: ignored.
 *
 * Kept three hours per place (to 0.1 degree) for the page's life; asked through open-meteo-atmosphere.js's
 * getOpenMeteoJson, so a rate limit stops these as it does the weather's.
 */

import { getOpenMeteoJson } from "../open-meteo-atmosphere.js";

/** @typedef {import('./sky-air.js').HazeMakeUp} HazeMakeUp */
/** @typedef {{ t0: number, step: number, series: Record<string, (number | null)[]> }} Hourly  (t0, step in seconds) */

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const KEEP_MS = 3 * 3600_000;
const RESIDUAL_S = 18 * 3600;
const MIN_PM10 = 2;
const AQ_VARS = ["dust", "sea_salt_aerosol", "pm10", "pm2_5"];

/** @type {Map<string, { at: number, data: Promise<{ blh: Hourly | null, aq: Hourly | null }> }>} */
const cache = new Map();

/** @param {any} j @param {string[]} vars @returns {Hourly | null} */
function hourly(j, vars) {
	const times = j?.hourly?.time;
	if (!Array.isArray(times) || times.length < 2) return null;
	/** @type {Record<string, (number | null)[]>} */
	const series = {};
	for (const v of vars) series[v] = Array.isArray(j.hourly[v]) ? j.hourly[v] : [];
	return { t0: times[0], step: times[1] - times[0], series };
}

/** @param {number} lat @param {number} lon */
async function fetchBoth(lat, lon) {
	const q = `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&past_days=1&forecast_days=3&timeformat=unixtime&timezone=GMT`;
	const [blh, aq] = await Promise.all([
		getOpenMeteoJson(fetch, `${FORECAST_URL}?${q}&hourly=boundary_layer_height`)
			.then(j => hourly(j, ["boundary_layer_height"]), e => { console.warn("boundary layer:", e); return null; }),
		getOpenMeteoJson(fetch, `${AQ_URL}?${q}&hourly=${AQ_VARS.join(",")}`)
			.then(j => hourly(j, AQ_VARS), e => { console.warn("air quality:", e); return null; })
	]);
	return { blh, aq };
}

/**
 * The haze at a place at an instant (epoch ms), or null when nothing is known.
 * @param {number} lat @param {number} lon @param {number} ms @returns {Promise<HazeMakeUp | null>}
 */
export async function hazeMakeUpAt(lat, lon, ms) {
	const la = Math.round(lat * 10) / 10, lo = Math.round(lon * 10) / 10;
	const key = `${la},${lo}`;
	let e = cache.get(key);
	if (!e || Date.now() - e.at > KEEP_MS) {
		e = { at: Date.now(), data: fetchBoth(la, lo) };
		cache.set(key, e);
	}
	const { blh, aq } = await e.data;
	return haze(blh, aq, Math.round(ms / 1000));
}

const num = (/** @type {unknown} */ x) => typeof x === "number" && Number.isFinite(x) ? x : NaN;

/** @param {Hourly | null} blh @param {Hourly | null} aq @param {number} s epoch seconds @returns {HazeMakeUp | null} */
function haze(blh, aq, s) {
	let depth = null;
	const v = blh?.series.boundary_layer_height;
	if (blh && v) {
		let best = NaN;
		for (let i = 0; i < v.length; i++) {
			const t = blh.t0 + i * blh.step, x = num(v[i]);
			if (t >= s - RESIDUAL_S && t <= s && Number.isFinite(x)) best = Number.isNaN(best) ? x : Math.max(best, x);
		}
		if (Number.isFinite(best) && best > 0) depth = best;
	}
	let fine = null, dust = null, salt = null;
	if (aq) {
		const n = aq.series.pm10.length;
		const f = (s - aq.t0) / aq.step;
		if (f >= -0.5 && f <= n - 0.5) {
			const i = Math.min(n - 1, Math.max(0, Math.round(f)));
			const pm10 = num(aq.series.pm10[i]);
			const share = (/** @type {string} */ k) => { const x = num(aq.series[k]?.[i]); return Number.isFinite(x) ? Math.min(1, Math.max(0, x / pm10)) : null; };
			if (Number.isFinite(pm10) && pm10 >= MIN_PM10) {
				fine = share("pm2_5"); dust = share("dust"); salt = share("sea_salt_aerosol");
			}
		}
	}
	if (depth == null && fine == null && dust == null && salt == null) return null;
	return { depthM: depth, fineShare: fine, dustShare: dust, seaSaltShare: salt };
}

/**
 * For tests: the haze from given hourly values (t0, step in seconds; NaN or null for missing), at s (epoch seconds).
 * @param {number} t0 @param {number} step @param {(number|null)[] | null} blh @param {(number|null)[] | null} dust
 * @param {(number|null)[] | null} salt @param {(number|null)[] | null} pm10 @param {(number|null)[] | null} pm25 @param {number} s
 */
export function hazeOf(t0, step, blh, dust, salt, pm10, pm25, s) {
	const n = [blh, dust, salt, pm10, pm25].find(a => a)?.length;
	if (n == null) return null;
	const or = (/** @type {(number|null)[] | null} */ a) => a ?? Array(n).fill(null);
	return haze(blh ? { t0, step, series: { boundary_layer_height: blh } } : null,
		pm10 ? { t0, step, series: { dust: or(dust), sea_salt_aerosol: or(salt), pm10, pm2_5: or(pm25) } } : null, s);
}
