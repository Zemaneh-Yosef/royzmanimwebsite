// @ts-check
/**
 * open-meteo-path.js
 *
 * The air along the whole line of sight, straight from the browser: for each sunrise and sunset in
 * the days ahead (forecastDays), model temperature profiles (2 m plus pressure levels up to 700 mb, ~3 km; 500 mb, ~5.6 km, over
 * high ground) at
 * 0, 10, 25, 50, 100, 150, 200, 300 and 400 km along the Sun's direction, with the sea-surface
 * temperature where the path crosses the sea. Worldwide, no API key, no server: Open-Meteo
 * (open-meteo.com) serves the latest runs of the national weather models.
 *
 *     import { createOpenMeteoPathAtmosphere } from "./open-meteo-path.js";
 *     const om = await createOpenMeteoPathAtmosphere(lat, lon);
 *     calc.setAtmosphereProvider(chainProviders(om.provider, monthlyClimate(normals)));
 *     // later, e.g. every 3-6 hours (models run every 1-6 h):  await om.refresh();
 *
 * Which model. Refraction depends on how temperature changes from the ground up, so every profile
 * must come from one model. Open-Meteo's default ("best_match") does not guarantee that: checked
 * against the live API (October 2026), outside the area of NOAA's HRRR it takes the 2 m temperature
 * from ECMWF and the levels above from ICON or GFS (Edmonton, Anchorage, Honolulu, Sinai from day 0;
 * Israel from day 7.8). So the model is chosen by place (chooseOpenMeteoModel, MODEL_REGIONS):
 *   Israel and its neighbours  icon_seamless (DWD ICON-EU 7 km to ~5 days, ICON global to ~7.5)
 *   Canada                     gem_seamless (Canada's GEM: HRDPS 2.5 km ~2 days, RDPS 10 km ~4,
 *                              global 15 km to 10; extra levels 1015 / 985 / 970 / 875 mb)
 *   Europe                     icon_seamless (ICON-D2 2 km ~2.2 days in central Europe, ICON-EU 7 km to ~5,
 *                              ICON global to ~7.5; levels 1000 / 975 / 950 / 925 / 900 / 850). Europe had used
 *                              best_match, but only as a leftover default, never chosen on evidence. Checked live
 *                              (20 November 2026, 26 places), best_match mixed models between the 2 m air and the
 *                              levels from day 0 in places (KNMI or DMI 2 m air on ICON, ECMWF or GFS levels:
 *                              Antwerp, Amsterdam, Warsaw, Budapest, Reykjavik) and from ~day 5 across most of the
 *                              continent (ECMWF 2 m air on GFS levels)
 *   everywhere else            gfs_seamless (NOAA HRRR 3 km where it reaches, ~2.3 days, then GFS;
 *                              in the US this is exactly what best_match returns)
 * Where the chosen model ends (or lacks a level for an event, or its column for the event is not real air by
 * atmosphere-guard.js), the whole path for that event comes from gfs_seamless instead, which reaches 16 days:
 * never a mix within one sunrise or sunset. Where the paths cross ground above HIGH_GROUND_M, 600 and 500 mb are
 * asked for too, so no column there is left with its 2 m air alone.
 * Override with options.models (one Open-Meteo model name, or 'auto'; 'best_match' also goes through but mixes models
 * between the 2 m air and the levels, so it is not recommended).
 * Sunset air has its lowest 200 m corrected with the coefficients for the model it came from (sunset-air.js;
 * sunsetAirModel says which).
 *
 * Land and water. That correction mends the model's error over its own land, so what counts is what the model took each cell
 * for: Open-Meteo gives a cell the model has as less than half land (sea, or a lake) the height 0. A point's share of water
 * is the weight of such cells among those it is blended from, for each model by its own cells. The point's own height
 * decided it before (exactly 0: sea), all or nothing: one point on the tidal Delaware moved Five Towns' sunset by 1.8 s.
 * Heights come in whole metres, so land at 0 m passes for water too: 9 clearly dry cells of 700 at 0 on seven low coasts
 * (December 2026, against ESA WorldCover). The observer's own column counts as land.
 *
 * Lakes. Open-Meteo gives them the same height 0, whatever theirs is (Lake Michigan 176 m, the Dead Sea -430), with a
 * surface pressure worked out for 0, while the levels above are at their real heights: the air over the water would stand
 * that far too low or too high. So a water cell goes to the height of the ground there: 0 at its middle, or anywhere in it
 * (LAKE_SAMPLES), is the sea, and it stays; else the lowest of them is the lake's surface, as a middle can lie on the shore.
 * Its pressure is the one its own levels have there. In December 2026 this moved Milwaukee's visible sunrise by up to 20 s
 * in a week, and Ein Gedi's elevated one by 7; not yet checked against observed times.
 *
 * This is the same information the refraction-server builds from GFS, from better models, and needs
 * nothing of yours. It covers the forecast range only; for later dates chain a climatology after it.
 *
 * Humidity (options.humidity, off by default): also the 2 m dew point and the relative humidity at each
 * level, for a calculator with setHumidity(true) (water vapour in the refractivity; at most a few
 * seconds). About 50% more data per refresh, so ask for it only when it is used.
 *
 * Between the model's cells. Open-Meteo answers a point from one cell, so a step of a few metres across a cell's edge
 * changed the whole column there, and its adjustment of a column to the exact ground height changed it with every rise of
 * the ground: Jerusalem's netz moved by up to 14.8 s within 250 m (December 2026, the hills beyond the Jordan 50 km away).
 * So each point from BLEND_KM on is asked at the corners of a fixed lattice as fine as the model's cells (modelCellDeg), at
 * the cells' own average height (elevation=nan), and blended between them by its place (0.2 s at most in that test). The
 * column at the observer is one cell's, at the ground's real height; from NEAREST_KM on one cell will do (0.3 s at most).
 * Against 2,207 observed sunrises (ERA5 air) no height adjustment was 0.75 s nearer (rms 11.7 s; 12.5 s with it).
 *
 * Netz. The visible sunrise is seen from a vantage point, which can be kilometres from the person, and so is the visible
 * sunset: their air is the air of that point (createOpenMeteoSpotsAtmosphere), the same for everyone in the area.
 *
 * Cost per refresh: the points' heights (the elevation API, once a page), then one or two forecast requests (the chosen
 * model; GFS only for the days after where the chosen model may have ended), plus marine for the sea points when sea
 * temperatures are asked for (options.seaSurfaceTemperature). A cell asked for once is not asked for again by another
 * atmosphere with the same options.shared. The free quota is 10,000 "calls" a day per user. A model Open-Meteo has not served for a while can
 * take 30-50 s to answer the first time (seen live); give the request a long timeout (60 s) and run
 * it in the background (auto-atmosphere.js does both). Terms: non-commercial use; credit
 * "Weather data by Open-Meteo.com" (CC BY 4.0).
 */

import { getOpenMeteoJson } from './open-meteo-atmosphere.js';
import { correctSunsetPath } from './sunset-air.js';
import { GEOPOTENTIAL_R, gravityAtLatitude } from './geopotential.js';
import { pathProblem } from './atmosphere-guard.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const DEG = Math.PI / 180;
const R_EARTH = 6371008.8;

/**
 * How the air is put together. Change it when that changes: forecasts stored before are then left alone, and so are the
 * answers of a server still putting it together the old way (server-air.js). 2: blended between the model's cells;
 * 3: sunset corrected by the share of land among them, ground heights from our own terrain, lakes at their own height;
 * 4: the visible sunset's from its own vantage point, as the visible sunrise's
 * 5: sensor pressure, event altitude for the weather directions and geometric pressure-level heights
 */
export const AIR_VERSION = 5;

export const DEFAULT_DISTANCES_KM = [0, 10, 25, 50, 100, 150, 200, 300, 400];
// Pressure levels used. Above 700 mb (~3 km) the calculator uses the standard atmosphere; rays at the
// horizon spend almost all of their bending below that.
export const DEFAULT_LEVELS_MB = [1000, 975, 950, 925, 900, 850, 800, 700];
/** Canada's GEM has no 975 mb level but more near the ground, where dawn inversions sit. */
export const GEM_LEVELS_MB = [1015, 1000, 985, 970, 950, 925, 900, 875, 850, 800, 700];
/** Added where the ground along the paths is high (HIGH_GROUND_M): ~4.2 and ~5.6 km. */
export const HIGH_LEVELS_MB = [600, 500];
/**
 * Ground (m, any point of a place's paths) above which the columns also get HIGH_LEVELS_MB. The 700 mb layer is at
 * ~2.8-3.2 km, so a column on ground near or above it had only its 2 m air, and the calculator refused the whole
 * event (seen in the permutation test, November 2026: Bogota, Quito and La Paz at every sunrise and sunset, Sana'a's
 * sunsets, Denver's sunsets over the Rockies, Salt Lake City's sunrises). Asked for once a place shows such ground
 * (costing one more request then) and at every refresh after.
 */
export const HIGH_GROUND_M = 2000;
/** Model used where the chosen one ends: consistent at every level for 16 days, everywhere. */
export const FALLBACK_MODEL = 'gfs_seamless';
/**
 * How far ahead of now each chosen model reaches at the least (its run length, less its update interval and the
 * hours until a run is out): the fallback model is asked only for the days from a day before this on. ICON runs
 * 180 h every 6 h (out ~4 h later), GEM's GDPS 240 h every 12 h (~6 h later). Seen: ICON 171 h, GEM 232 h ahead.
 * A model not listed gets the fallback's whole range.
 */
const REACH_HOURS = /** @type {Record<string, number>} */ ({ icon_seamless: 160, gem_seamless: 216 });
/** Points from this far to NEAREST_KM are blended between the model's cells; nearer is the observer's own column. */
const BLEND_KM = 10;
/** From this far on the cell nearest the lattice corner stands for the point: which cell moves netz 0.3 s at most (measured). */
const NEAREST_KM = 200;
/** Most coordinates in one request (the elevation API's limit; it also keeps the addresses short). */
const MAX_COORDS = 100;
/** Open-Meteo's forecast: at most this many days, today (UTC) included. */
const MAX_DAYS = 16;
const DAY_MS = 86400000;
const KM_PER_DEG = R_EARTH * DEG / 1000;

/**
 * Days of forecast to download, the day itself included: through this week's Saturday, and from Wednesday on through next
 * week's, so that whole weeks (Sunday to Saturday) can be seen.
 * @param {number} dayOfWeek ISO: 1 = Monday ... 7 = Sunday
 */
export function forecastDays(dayOfWeek) {
	const sinceSunday = dayOfWeek % 7;
	return 7 - sinceSunday + (sinceSunday >= 3 ? 7 : 0);
}

/**
 * Today at a longitude, by the mean Sun (as eventTime counts its days).
 * @param {number} lon @param {number} [now] epoch ms
 * @returns {{ year: number, month: number, day: number, dayOfWeek: number }} dayOfWeek: ISO (7 = Sunday)
 */
function dayAt(lon, now = Date.now()) {
	const d = new Date(now + lon / 15 * 3600000);
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), dayOfWeek: d.getUTCDay() || 7 };
}

/** @param {{ year: number, month: number, day: number }} date @param {number} n */
function plusDays(date, n) {
	const d = new Date(Date.UTC(date.year, date.month - 1, date.day + n));
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/**
 * The size of a model's finest cells at a place, degrees of latitude (Open-Meteo's documentation of each model):
 * GEM's HRDPS 2.5 km; ICON-D2 0.02 degrees in central Europe, ICON-EU 0.0625 elsewhere; HRRR 3 km in the contiguous US,
 * GFS 0.11 degrees elsewhere, and everywhere as the fallback (which begins after HRRR's hours).
 * @param {string} model @param {number} lat @param {number} lon @param {boolean} [asFallback]
 */
export function modelCellDeg(model, lat, lon, asFallback = false) {
	if (model === 'gem_seamless') return 2.5 / KM_PER_DEG;
	if (model === 'icon_seamless') return lat >= 43.18 && lat <= 58.08 && lon >= -3.94 && lon <= 20.34 ? 0.02 : 0.0625;
	return !asFallback && lat >= 24 && lat <= 50 && lon >= -125 && lon <= -66 ? 3 / KM_PER_DEG : 0.11;
}

/** @param {number} ms @returns {string} the UTC date, YYYY-MM-DD */
const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Canada, as a rough outline (lon, lat): the US border to within ~20 km, then the Arctic and the
 * Davis Strait. Near the border either model is fine; the point is to keep Canada on Canada's model.
 */
const CANADA = [
	[-141, 84], [-141, 60.3], [-139, 60], [-137.5, 59], [-135.5, 59.8], [-133.4, 58.4], [-131, 56],
	[-130, 55.3], [-130.6, 54.7], [-128, 52], [-125, 48.4], [-123.25, 48.25], [-123.2, 48.75],
	[-123, 49], [-95.15, 49], [-95.15, 49.38], [-94.6, 48.7], [-93, 48.6], [-90.8, 48.2], [-89.4, 48],
	[-88.3, 48.3], [-84.8, 46.9], [-84.4, 46.5], [-84, 46.2], [-83.5, 46], [-82.4, 45.3], [-82.42, 43],
	[-82.5, 42.6], [-82.9, 42.35], [-83.06, 42.31], [-83.13, 42.2], [-83.15, 42.05], [-82.5, 41.7], [-81, 42.25], [-79.8, 42.5], [-78.9, 42.9], [-79.05, 43.2],
	[-79.2, 43.45], [-78, 43.6], [-76.8, 43.6], [-76.3, 44.2], [-75.4, 44.8], [-74.7, 45], [-71.5, 45],
	[-71.1, 45.3], [-70.6, 45.5], [-70.2, 46.2], [-70, 46.7], [-69.2, 47.45], [-68.3, 47.35],
	[-67.8, 47.07], [-67.8, 45.7], [-67.4, 45.6], [-67, 44.9], [-66.5, 44], [-60, 41], [-50, 45],
	[-52, 60], [-64, 60.5], [-73, 76], [-60, 82.5], [-60, 84],
];

/** @param {number} lat @param {number} lon @param {number[][]} poly ray casting */
function inPolygon(lat, lon, poly) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i], [xj, yj] = poly[j];
		if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

/**
 * Where each model is used, first match wins; edit or replace to suit (e.g. after checking a region
 * with check-open-meteo-models.mjs).
 * @type {{ name: string, model: string, test: (lat: number, lon: number) => boolean }[]}
 */
export const MODEL_REGIONS = [
	{ name: 'Israel and neighbours', model: 'icon_seamless', test: (lat, lon) => lat >= 29 && lat <= 34.8 && lon >= 33 && lon <= 36.8 },
	{ name: 'Canada', model: 'gem_seamless', test: (lat, lon) => inPolygon(lat, lon, CANADA) },
	{ name: 'Europe (ICON-EU area)', model: 'icon_seamless', test: (lat, lon) => lat >= 29.5 && lat <= 70.5 && lon >= -23.5 && lon <= 62.5 },
];

/**
 * The Open-Meteo model to use for an observer (see the header).
 * @param {number} latitude
 * @param {number} longitude
 * @returns {string}
 */
export function chooseOpenMeteoModel(latitude, longitude) {
	return MODEL_REGIONS.find(r => r.test(latitude, longitude))?.model ?? FALLBACK_MODEL;
}

/**
 * NOAA's HRRR (3 km, the first ~48 h of gfs_seamless over the contiguous US) as a box around its grid.
 * A point near the edge counts as inside: there the hours may be HRRR's.
 */
const HRRR_BOX = { south: 21, north: 53, west: -135, east: -60 };
const HRRR_HOURS = 48;

/**
 * The sunset-air.js coefficients for one event's air, or null (sunrise, or a model not fitted: a forced best_match,
 * any other model).
 * @param {string} name the Open-Meteo model the path came from
 * @param {'sunrise'|'sunset'} event
 * @param {number} lat
 * @param {number} lon
 * @param {number} t the event (epoch ms)
 * @param {number} fetchedAt when the forecast was fetched (epoch ms)
 * @returns {string | null}
 */
export function sunsetAirModel(name, event, lat, lon, t, fetchedAt) {
	if (event !== 'sunset') return null;
	if (name === 'gfs_global' || name === 'gfs025') return 'gfs';
	if (name === 'icon_seamless') return 'icon';
	if (name === 'gem_seamless') return 'gem';
	if (name !== 'gfs_seamless') return null;
	const hrrr = lat >= HRRR_BOX.south && lat <= HRRR_BOX.north && lon >= HRRR_BOX.west && lon <= HRRR_BOX.east;
	return hrrr && t < fetchedAt + HRRR_HOURS * 3600000 ? 'hrrr' : 'gfs';
}

/**
 * @typedef {import('./royzmanim-spa-corrections.js').PathProfile} PathProfile
 * @typedef {{ times: number[], cols: Record<string, (number | null)[]>, elevation: number, levels: number[],
 *             cell: [number, number] | null, waterShare?: number }} Series
 *   levels: the pressure levels this series actually has (any value at all)
 *   cell: the centre of the grid cell the model answered from (Open-Meteo's latitude / longitude), not the point asked
 *   waterShare: of a path's point, how much of it the model has as water, 0 to 1 (isWater)
 */

/**
 * Point at distance dM along azimuth azDeg (great circle).
 * @param {number} lat @param {number} lon @param {number} azDeg @param {number} dM @returns {[number, number]}
 */
function destination(lat, lon, azDeg, dM) {
	const d = dM / R_EARTH, p1 = lat * DEG, l1 = lon * DEG, a = azDeg * DEG;
	const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(a));
	const l2 = l1 + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
	return [p2 / DEG, ((l2 / DEG + 540) % 360) - 180];
}

/** How often eventTime takes the Sun's place again at the time found: by the third it moves under 0.01 s, up to 65 deg of latitude */
const EVENT_PASSES = 3;
// Flat-horizon solar centre: 34 arcmin refraction plus 16 arcmin semidiameter, rounded as in eventTime.
const EVENT_ALTITUDE_RAD = -0.833 * DEG;
const SENSOR_M = 2; // Open-Meteo temperature_2m
const CELSIUS_ZERO_K = 273.15; // SI Celsius offset

/**
 * The Sun's declination and the equation of time (how far the sundial is ahead of the clock), both deg, low precision
 * (Astronomical Almanac: 0.01 deg, 0.1 min). @param {number} ms epoch ms
 */
function sunAt(ms) {
	const n = ms / 86400000 - 10957.5;                        // days from J2000
	const g = (357.529 + 0.98560028 * n) * DEG;
	const q = 280.459 + 0.98564736 * n;
	const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
	const ra = Math.atan2(Math.cos(23.439 * DEG) * Math.sin(L), Math.cos(L)) / DEG;
	return { dec: Math.asin(Math.sin(23.439 * DEG) * Math.sin(L)) / DEG, ahead: (((q - ra) % 360) + 540) % 360 - 180 };
}

/**
 * Azimuth of sunrise / sunset (deg east of north), to ~0.5 deg: enough to place the profiles.
 * @param {number} lat @param {number} ms epoch ms near the event @param {'sunrise'|'sunset'} event
 */
export function eventAzimuth(lat, ms, event) {
	const phi = lat * DEG;
	// Polar-day sampling dates still need a finite fan direction. eventTime excludes absent events.
	const cosA = (Math.sin(sunAt(ms).dec * DEG) - Math.sin(phi) * Math.sin(EVENT_ALTITUDE_RAD))
		/ (Math.cos(phi) * Math.cos(EVENT_ALTITUDE_RAD));
	const c = Math.max(-1, Math.min(1, cosA));
	const a = Math.acos(c) / DEG;
	return event === 'sunrise' ? a : 360 - a;
}

/**
 * Sunrise / sunset (epoch ms) of a date at a place over a flat horizon, to a few seconds, as the server reckons it for its
 * profiles (sun_event); NaN if the Sun doesn't rise or set.
 * @param {{year:number, month:number, day:number}} date @param {number} lat @param {number} lon
 * @param {'sunrise'|'sunset'} event
 */
export function eventTime(date, lat, lon, event) {
	const noon = Date.UTC(date.year, date.month - 1, date.day, 12) - lon / 15 * 3600000;    // by the mean Sun
	let t = noon;
	for (let i = 0; i < EVENT_PASSES; i++) {
		const { dec, ahead } = sunAt(t), d = dec * DEG;
		const cosH = (Math.sin(EVENT_ALTITUDE_RAD) - Math.sin(lat * DEG) * Math.sin(d)) / (Math.cos(lat * DEG) * Math.cos(d));
		if (cosH < -1 || cosH > 1) return NaN;
		const H = Math.acos(cosH) / DEG;
		t = noon + ((event === 'sunrise' ? -H : H) - ahead) / 15 * 3600000;
	}
	return t;
}

/** value of an hourly column at time t (epoch ms), linear; NaN outside or at gaps */
function at(/** @type {Series} */ s, /** @type {string} */ name, /** @type {number} */ t) {
	const col = s.cols[name], ts = s.times;
	if (!col || !ts.length) return NaN;
	const x = (t / 1000 - ts[0]) / 3600;
	if (x < 0 || x > ts.length - 1) return NaN;
	const i = Math.min(Math.floor(x), ts.length - 2), f = x - i;
	const a = col[i], b = col[i + 1];
	if (a == null || b == null) return f < 0.5 ? (a ?? NaN) : (b ?? NaN);
	return a + (b - a) * f;
}

// Convert each cell once, before the lake pressure lookup or spatial interpolation.
// Invert the same US76 potential used in createAtmosphere, scaled by local gravity.
/** @param {any} json @param {number[]} levels @param {number[]} latitudes @returns {Series[]} */
function toSeries(json, levels = [], latitudes = []) {
	const arr = Array.isArray(json) ? json : [json];
	return arr.map((j, i) => {
		const cols = { ...j?.hourly };
		const lat = Number.isFinite(j?.latitude) ? j.latitude : latitudes[i];
		if (levels.length && !Number.isFinite(lat)) throw new Error('missing weather cell latitude');
		const factor = levels.length ? G0 / gravityAtLatitude(lat) : 1;
		for (const p of new Set(levels)) {
			const name = 'geopotential_height_' + p + 'hPa';
			if (cols[name]) cols[name] = cols[name].map((/** @type {number | null} */ h) => {
				if (h == null) return h;
				const x = h * factor;
				return x / (1 - x / GEOPOTENTIAL_R);
			});
		}
		const has = (/** @type {string} */ k) => (cols[k] ?? []).some((/** @type {any} */ v) => v != null);
		return {
			times: cols.time ?? [], cols, elevation: j?.elevation,
			cell: Number.isFinite(j?.latitude) && Number.isFinite(j?.longitude) ? [j.latitude, j.longitude] : null,
			levels: levels.filter(p => has(`temperature_${p}hPa`) && has(`geopotential_height_${p}hPa`)),
		};
	});
}

/** Ground heights (m) by point, for the page's life: the terrain doesn't change. @type {Map<string, number>} */
const groundHeights = new Map();

/** @param {number[]} p */
const coord = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;

/**
 * @template T
 * @param {T[]} list @returns {T[][]} in parts of at most MAX_COORDS
 */
const parts = (list) => Array.from({ length: Math.ceil(list.length / MAX_COORDS) }, (_, i) => list.slice(i * MAX_COORDS, (i + 1) * MAX_COORDS));

/**
 * A point the air is wanted for.
 * @typedef {{ lat: number, lon: number, groundM?: number, dates?: { year: number, month: number, day: number }[] }} Observer
 *   groundM: the height of the ground there (default: Open-Meteo's 90 m terrain model)
 *   dates: the only dates it is wanted on (default: all)
 */

/**
 * @typedef {{ days?: number, distancesKm?: number[], levelsMb?: number[], fetch?: typeof fetch,
 *           forecastUrl?: string, marineUrl?: string, elevationUrl?: string, extraParams?: string, models?: string,
 *           fallbackModel?: string | null, retries?: number, humidity?: boolean,
 *           sunsetAirCorrection?: boolean, seaSurfaceTemperature?: boolean, shared?: Map<string, Promise<Series>> }} PathOptions
 *   days: forecast days from today on (default forecastDays; Open-Meteo's maximum is 16).
 *   models: 'auto' (default: chooseOpenMeteoModel) or one Open-Meteo model name. A model not in REACH_HOURS
 *   (a forced 'best_match', say, which mixes models and is not recommended) is used wherever its columns are
 *   complete and real air; the fallback's whole range is fetched for the rest.
 *   fallbackModel: used where the chosen model ends (default 'gfs_seamless'; null = none).
 *   levelsMb: pressure levels (default GEM_LEVELS_MB for GEM, else DEFAULT_LEVELS_MB).
 *   retries: retries of a failed request (default 1; see getOpenMeteoJson).
 *   humidity: also fetch dew point / relative humidity (see the header; default false).
 *   forecastUrl / marineUrl / elevationUrl / extraParams: e.g. a paid endpoint and "&apikey=...".
 *   sunsetAirCorrection: correct sunset air from a model sunset-air.js has coefficients for (default true;
 *   see sunsetAirModel).
 *   seaSurfaceTemperature: also fetch the sea-surface temperature of the points on open water (Open-Meteo's
 *   marine API), for the sea surface layer (ROYSPACalculator.setSeaSurfaceLayer; default false). Without it
 *   those points are still marked `water` (from their height: the 90 m terrain model puts the sea at 0 m),
 *   which is all the rest of the calculator needs.
 *   shared: cells already asked for, by atmospheres loaded together (one Map given to each of them).
 */

/**
 * The air along the paths of a place's sunrises and sunsets (see the header).
 * @param {number} latitude @param {number} longitude @param {PathOptions} [options]
 */
export function createOpenMeteoPathAtmosphere(latitude, longitude, options = {}) {
	return pathAtmosphere([{ lat: latitude, lon: longitude }], ['sunrise', 'sunset'], options);
}

/**
 * The air along the paths of the visible sunrises (sunsets), each day's from its own vantage point: `ofDay(date)`.
 * @param {(Observer & { dates: NonNullable<Observer['dates']> })[]} spots the vantage points, each with its dates
 * @param {'sunrise'|'sunset'} event @param {PathOptions} [options]
 */
export function createOpenMeteoSpotsAtmosphere(spots, event, options = {}) {
	return pathAtmosphere(spots, [event], options);
}

/** @param {{ year: number, month: number, day: number }} d */
const dateKey = (d) => `${d.year}-${d.month}-${d.day}`;

/**
 * @param {Observer[]} observers near each other (one model and one window serve all: the first's)
 * @param {('sunrise'|'sunset')[]} events @param {PathOptions} options
 */
async function pathAtmosphere(observers, events, options) {
	const { lat: latitude, lon: longitude } = observers[0];
	const doFetch = options.fetch ?? globalThis.fetch;
	const dists = options.distancesKm ?? DEFAULT_DISTANCES_KM;
	const model = !options.models || options.models === 'auto' ? chooseOpenMeteoModel(latitude, longitude) : options.models;
	const fallback = options.fallbackModel === undefined ? FALLBACK_MODEL : options.fallbackModel;
	const fbModel = fallback && fallback !== model ? fallback : null;
	/** the paths cross ground above HIGH_GROUND_M: ask for HIGH_LEVELS_MB too */
	let high = false;
	const levelsFor = (/** @type {string} */ m) => options.levelsMb
		?? [...(/^(cmc_)?gem/.test(m) ? GEM_LEVELS_MB : DEFAULT_LEVELS_MB), ...(high ? HIGH_LEVELS_MB : [])];
	const json = { retries: options.retries ?? 1 };
	/** cells asked for, by model, dates, variables and place; a refresh starts anew */
	let shared = options.shared ?? /** @type {Map<string, Promise<Series>>} */ (new Map());

	/** @type {{ observer: number, event: 'sunrise'|'sunset', az: number, idx: number[] }[]} fans of points by azimuth */
	let fans = [];
	/** @type {Series[]} chosen model */ let fc = [];
	/** @type {Series[]} fallback model (empty if none / failed / not needed) */ let fb = [];
	/** @type {Map<number, Series>} marine series by point index */ let marine = new Map();
	/** @type {Set<number>} indices of the points on open water */ let water = new Set();
	/** @type {Map<string, { path: PathProfile[], key: string } | null>} */ let built = new Map();
	/** @type {Map<string, string>} model used per event */ let usedModel = new Map();
	let stamp = '';
	let fetchedAt = 0;
	/** @type {{ start: number, end: number } | null} */ let coverage = null;
	/** @type {Error | null} */ let lastError = null;
	/** the centre of the model's grid cell around the (first) observer, as Open-Meteo reported it @type {[number, number] | null} */
	let cell = null;

	const refresh = async () => {
		const now = Date.now();
		/** @type {Error | null} */
		let problem = null;
		// from yesterday's sunrise to the last day's sunset, by this place's own days (in America sunset is already the
		// next UTC day)
		const today = dayAt(longitude, now);
		const days = Math.max(1, Math.min(options.days ?? forecastDays(today.dayOfWeek), MAX_DAYS));
		const edge = (/** @type {number} */ n, /** @type {'sunrise'|'sunset'} */ event) => {
			const d = plusDays(today, n), t = eventTime(d, latitude, longitude, event);
			// no sunrise or sunset (polar day or night): the whole day
			return Number.isFinite(t) ? t : Date.UTC(d.year, d.month - 1, d.day, event === 'sunrise' ? 0 : 24) - longitude / 15 * 3600000;
		};
		const t0 = edge(-1, 'sunrise'), t1 = edge(days - 1, 'sunset');
		/** the hours are read in pairs: one more after the last event */
		const window = { start: t0, end: Math.min(t1 + 3600000, now + (MAX_DAYS - 1) * DAY_MS) };

		// two azimuths per event, at 1/4 and 3/4 of the window: every date is within ~2 deg of one
		/** @type {[number, number][]} */
		const pts = observers.map(o => [o.lat, o.lon]);
		/** each point's distance from its observer, km @type {number[]} */
		const distOf = observers.map(() => 0);
		/** @type {typeof fans} */
		const newFans = [];
		observers.forEach((o, observer) => {
			for (const event of events) {
				const azimuths = [0.25, 0.75].map(frac => eventAzimuth(o.lat, t0 + (t1 - t0) * frac, event));
				// only the ones the observer's dates are read from
				const used = o.dates && new Set(o.dates.map(d => nearestTo(azimuths, eventAzimuth(o.lat, eventTime(d, o.lat, o.lon, event), event))));
				azimuths.forEach((az, n) => {
					if (used && !used.has(n)) return;
					const idx = dists.map(d => {
						if (d === 0) return observer;
						distOf.push(d);
						return pts.push(destination(o.lat, o.lon, az, d * 1000)) - 1;
					});
					newFans.push({ observer, event, az, idx });
				});
			}
		});

		/** The ground's height at each place, undefined where it isn't known. @param {number[][]} places @returns {Promise<(number | undefined)[]>} */
		const heightsAt = async (places) => {
			const unknown = [...new Map(places.map(p => [coord(p), p])).entries()].filter(([k]) => !groundHeights.has(k)).map(([, p]) => p);
			await Promise.all(parts(unknown).map(async list => {
				const j = await getOpenMeteoJson(doFetch, `${options.elevationUrl ?? ELEVATION_URL}?latitude=${list.map(p => p[0].toFixed(4)).join(',')}`
					+ `&longitude=${list.map(p => p[1].toFixed(4)).join(',')}` + (options.extraParams ?? ''), json);
				if (j?.elevation?.length !== list.length) throw new Error('Open-Meteo returned no ground heights');
				list.forEach((p, i) => { if (Number.isFinite(j.elevation[i])) groundHeights.set(coord(p), j.elevation[i]); });
			}));
			return places.map(p => groundHeights.get(coord(p)));
		};
		/**
		 * The water cells that are lakes, at their own height (see the header). Those whose height can't be had stay at 0.
		 * @param {Map<string, Series>} got the cells' series @param {number} step the cells' size, degrees @returns {Promise<Map<string, Series>>} the lakes'
		 */
		const lakesOf = async (got, step) => {
			/** @type {Map<string, Series>} */
			const lakes = new Map();
			const water = [...got].filter(([, s]) => isWater(s) && s.cell);
			try {
				const middles = await heightsAt(water.map(([, s]) => /** @type {[number, number]} */ (s.cell)));
				const inland = water.filter((_, i) => middles[i]);
				const around = inland.map(([, s]) => LAKE_SAMPLES.map(([y, x]) => [/** @type {[number, number]} */ (s.cell)[0] + y * step, /** @type {[number, number]} */ (s.cell)[1] + x * step]));
				const heights = await heightsAt(around.flat());
				inland.forEach(([k, s], i) => {
					const here = heights.slice(i * LAKE_SAMPLES.length, (i + 1) * LAKE_SAMPLES.length).filter(h => h !== undefined);
					if (here.length && !here.includes(0)) lakes.set(k, atHeight(s, Math.min(.../** @type {number[]} */ (here))));
				});
			} catch (e) {
				problem = /** @type {Error} */ (e);
			}
			return lakes;
		};

		// the ground's height at each point: which are open water, and an observer's own where it isn't given
		/** @type {(number | undefined)[]} */
		let ground = [];
		try {
			ground = await heightsAt(pts);
		} catch (e) {
			problem = /** @type {Error} */ (e);                // the cells' own heights stand in (below)
		}

		/** @param {string} m @param {{ start: number, end: number }} [range] epoch ms (default the whole window) @returns {Promise<Series[]>} by point */
		const fetchModel = async (m, range = window) => {
			const lv = levelsFor(m);
			const hourly = ['temperature_2m', 'surface_pressure',
				...lv.map(p => `temperature_${p}hPa`), ...lv.map(p => `geopotential_height_${p}hPa`),
				...(options.humidity ? ['dew_point_2m', ...lv.map(p => `relative_humidity_${p}hPa`)] : [])].join(',');
			const query = `&hourly=${hourly}&start_date=${utcDate(range.start)}&end_date=${utcDate(range.end)}&timeformat=unixtime&timezone=GMT`
				+ '&cell_selection=nearest' + (m === 'best_match' ? '' : `&models=${m}`) + (options.extraParams ?? '');
			const step = modelCellDeg(m, latitude, longitude, m === fbModel);

			/** the cells wanted: [lat, lon, height] by key @type {Map<string, [string, string, string]>} */
			const cells = new Map();
			const ask = (/** @type {number} */ la, /** @type {number} */ lo, /** @type {string} */ height) => {
				/** @type {[string, string, string]} */
				const c = [Math.max(-90, Math.min(90, la)).toFixed(4), (((lo + 540) % 360 + 360) % 360 - 180).toFixed(4), height];
				const k = AIR_VERSION + '|' + query + c.join();
				cells.set(k, c);
				return k;
			};
			/** @type {{ k: string, w: number }[][]} */
			const mixes = pts.map(([la, lo], i) => {
				if (distOf[i] === 0) {
					const h = observers[i].groundM ?? ground[i];
					return [{ k: ask(la, lo, Number.isFinite(h) ? /** @type {number} */ (h).toFixed(1) : 'nan'), w: 1 }];
				}
				const y = la / step, x = lo / step;
				if (distOf[i] >= NEAREST_KM || distOf[i] < BLEND_KM) return [{ k: ask(Math.round(y) * step, Math.round(x) * step, 'nan'), w: 1 }];
				const j = Math.floor(y), n = Math.floor(x), v = y - j, u = x - n;
				return [[j, n, (1 - v) * (1 - u)], [j, n + 1, (1 - v) * u], [j + 1, n, v * (1 - u)], [j + 1, n + 1, v * u]]
					.filter(([, , w]) => w > 0).map(([a, b, w]) => ({ k: ask(a * step, b * step, 'nan'), w }));
			});

			const mine = shared;
			for (const list of parts([...cells].filter(([k]) => !mine.has(k)))) {
				const url = `${options.forecastUrl ?? FORECAST_URL}?latitude=${list.map(([, c]) => c[0]).join(',')}`
					+ `&longitude=${list.map(([, c]) => c[1]).join(',')}&elevation=${list.map(([, c]) => c[2]).join(',')}${query}`;
				const answer = getOpenMeteoJson(doFetch, url, json).then(j => {
					const s = toSeries(j, lv, list.map(([, c]) => Number(c[0])));
					if (s.length !== list.length) throw new Error(`Open-Meteo returned ${s.length} locations, expected ${list.length}`);
					if (!s[0].times.length) throw new Error(`Open-Meteo returned no hourly data for ${m}`);
					return s;
				});
				list.forEach(([k], i) => {
					const one = answer.then(s => s[i]);
					one.catch(() => mine.delete(k));          // asked again next time
					mine.set(k, one);
				});
			}
			/** @type {Map<string, Series>} */
			const got = new Map(await Promise.all([...cells.keys()].map(async k => /** @type {[string, Series]} */ ([k, await /** @type {Promise<Series>} */ (mine.get(k))]))));
			const lakes = await lakesOf(new Map([...got].filter(([k]) => cells.get(k)?.[2] === 'nan')), step);
			return mixes.map((mix, i) => {
				const from = mix.map(({ k, w }) => ({ s: /** @type {Series} */ (got.get(k)), w }));
				// the observer stands on land (and was asked for at the ground's height, which says nothing of the cell)
				const waterShare = distOf[i] === 0 ? 0 : from.every(({ s }) => isWater(s)) ? 1
					: from.reduce((sum, { s, w }) => sum + (isWater(s) ? w : 0), 0);
				return { ...blend(mix.map(({ k, w }, n) => ({ s: lakes.get(k) ?? from[n].s, w }))), waterShare };
			});
		};
		/** @param {number[]} idx points @returns {Promise<Map<number, Series>>} sea-surface temperature by point index */
		const fetchMarine = async (idx) => {
			/** @type {Map<number, Series>} */
			const out = new Map();
			await Promise.all(parts(idx).map(async list => {
				const murl = `${options.marineUrl ?? MARINE_URL}?latitude=${list.map(i => pts[i][0].toFixed(4)).join(',')}`
					+ `&longitude=${list.map(i => pts[i][1].toFixed(4)).join(',')}`
					+ `&hourly=sea_surface_temperature&past_days=1&forecast_days=${Math.min(days, 8)}&timeformat=unixtime&timezone=GMT`
					+ (options.extraParams ?? '');
				const ms = toSeries(await getOpenMeteoJson(doFetch, murl, json));
				list.forEach((i, k) => {
					if (ms[k]?.times.length && (ms[k].cols.sea_surface_temperature ?? []).some((/** @type {any} */ v) => v != null))
						out.set(i, ms[k]);
				});
			}));
			return out;
		};

		// The fallback only where the chosen model may have ended: from a day before its least reach on, if the window
		// goes that far
		const reach = REACH_HOURS[model];
		const fbStart = reach ? now + (reach - 24) * 3600000 : window.start;
		const fbRange = fbModel && fbStart < window.end ? { start: fbStart, end: window.end } : null;
		// open water: where the 90 m terrain model puts the point at sea level (without it: where all its cells are)
		const seaIn = (/** @type {(number | undefined)[]} */ heights) => heights.map((h, i) => h === 0 ? i : -1).filter(i => i >= 0);
		const knownSea = ground.length ? seaIn(ground) : null;

		const [a, b, c] = await Promise.allSettled([
			fetchModel(model),
			fbModel && fbRange ? fetchModel(fbModel, fbRange) : Promise.resolve([]),
			options.seaSurfaceTemperature && knownSea?.length ? fetchMarine(knownSea) : Promise.resolve(null),
		]);
		if (a.status === 'rejected' && (b.status === 'rejected' || !fbModel)) throw a.reason;
		let newFc = a.status === 'fulfilled' ? a.value : [];
		let newFb = b.status === 'fulfilled' ? b.value : [];
		/** @type {typeof fbRange} */
		let fbAsked = fbRange;
		problem = a.status === 'rejected' ? a.reason : b.status === 'rejected' ? b.reason : problem;
		// the chosen model failed, or ended before the fallback's days (or the window's end): the fallback's whole range after all
		if (fbModel && reach && (!newFc.length || newFc[0].times[newFc[0].times.length - 1] * 1000 < Math.min(fbStart, t1))) {
			try {
				newFb = await fetchModel(fbModel);
				fbAsked = window;
			} catch (e) {
				problem = /** @type {Error} */ (e);
				if (!newFc.length) throw e;
			}
		}
		// high ground: the same requests again with the levels above 700 mb (once; later refreshes ask for them at once).
		// Should that fail, the columns without them stay: the events on that ground are refused as before.
		if (!high && !options.levelsMb && [...newFc, ...newFb].some(s => s.elevation > HIGH_GROUND_M)) {
			high = true;
			const [a2, b2] = await Promise.allSettled([
				newFc.length ? fetchModel(model) : Promise.resolve(newFc),
				newFb.length && fbModel && fbAsked ? fetchModel(fbModel, fbAsked) : Promise.resolve(newFb),
			]);
			if (a2.status === 'fulfilled') newFc = a2.value; else problem = a2.reason;
			if (b2.status === 'fulfilled') newFb = b2.value; else problem = b2.reason;
		}
		const any = newFc.length ? newFc : newFb;

		const newWater = new Set(knownSea ?? seaIn(any.map(s => s.elevation)));
		/** @type {Map<number, Series>} */
		let newMarine = new Map();
		if (options.seaSurfaceTemperature && newWater.size) {
			try {
				if (c.status === 'rejected') throw c.reason;
				newMarine = c.value ?? await fetchMarine([...newWater]);
			} catch (e) {
				problem = /** @type {Error} */ (e);                // keep going without water temperatures
			}
		}
		const ends = [newFc, newFb].filter(s => s.length).map(s => s[0].times);
		fans = newFans; fc = newFc; fb = newFb; marine = newMarine; water = newWater; built = new Map(); usedModel = new Map();
		fetchedAt = now;
		lastError = problem;
		cell = any[0].cell;
		coverage = {
			start: Math.min(...ends.map(ts => ts[0])) * 1000,
			end: Math.max(...ends.map(ts => ts[ts.length - 1])) * 1000,
		};
		stamp = ends.map(ts => ts[0]).join('.');
	};
	await refresh();

	/**
	 * Water temperature at time t: the marine forecast, held at its last value beyond its 8 days
	 * (sea-surface temperature changes slowly).
	 * @param {Series} s @param {number} t
	 */
	const sstAt = (s, t) => {
		let v = at(s, 'sea_surface_temperature', t);
		if (Number.isFinite(v)) return v;
		const col = s.cols.sea_surface_temperature ?? [];
		for (let i = col.length - 1; i >= 0; i--) if (col[i] != null && t > s.times[i] * 1000) return /** @type {number} */ (col[i]);
		return NaN;
	};

	/**
	 * Profile at point i from one series, or null if anything it should have is missing at time t
	 * (that model has ended, or lacks this hour), so the caller can take the whole path from the other.
	 * @param {Series} s @param {number} i @param {number} t @param {number} distanceKm @returns {PathProfile | null}
	 */
	const profileFrom = (s, i, t, distanceKm) => {
		if (!s) return null;
		const t2 = at(s, 'temperature_2m', t), ps = at(s, 'surface_pressure', t);
		if (!Number.isFinite(t2) || !Number.isFinite(ps) || !Number.isFinite(s.elevation)) return null;
		const h0 = s.elevation + SENSOR_M;
		// The ground filter below still compares against the original surface pressure.
		const sensorP = ps * Math.exp(-G0 * SENSOR_M / (R_DRY * (t2 + CELSIUS_ZERO_K)));
		/** @type {import('./royzmanim-spa-corrections.js').ProfileLevel[]} */
		const lv = [{ h: h0, t: t2, p: sensorP }];
		// humidity is optional: a missing value never rejects the profile (the calculator fills it in)
		if (options.humidity) { const td = at(s, 'dew_point_2m', t); if (Number.isFinite(td)) lv[0].td = td; }
		for (const p of s.levels) {
			if (p >= ps) continue;                                   // below the ground here
			const z = at(s, `geopotential_height_${p}hPa`, t), tp = at(s, `temperature_${p}hPa`, t);
			if (!Number.isFinite(z) || !Number.isFinite(tp)) return null;
			if (z > h0 + 1) {
				/** @type {import('./royzmanim-spa-corrections.js').ProfileLevel} */
				const l = { h: z, t: tp, p };
				if (options.humidity) { const rh = at(s, `relative_humidity_${p}hPa`, t); if (Number.isFinite(rh)) l.rh = rh; }
				lv.push(l);
			}
		}
		/** @type {PathProfile} */
		const prof = { distanceKm, levels: lv };
		if (water.has(i)) {
			prof.water = true;
			const m = marine.get(i);
			const sst = m ? sstAt(m, t) : NaN;
			if (Number.isFinite(sst)) prof.skinC = sst;
		}
		return prof;
	};

	/**
	 * @param {number} observer @param {{ year: number, month: number, day: number }} date @param {'sunrise'|'sunset'} event
	 * @returns {{ path: PathProfile[], key: string } | null}
	 */
	const airAt = (observer, date, event) => {
		const { lat, lon } = observers[observer];
		const k = `${dateKey(date)}|${event}`;
		// the place too: netz's air and the person's own are of the same day
		const id = `${k}|@${lat.toFixed(5)},${lon.toFixed(5)}`;
		if (built.has(id)) return /** @type {any} */ (built.get(id));
		let res = null;
		const t = eventTime(date, lat, lon, event);
		if (coverage && Number.isFinite(t) && t >= coverage.start && t <= coverage.end) {
			const mine = fans.filter(f => f.observer === observer && f.event === event);
			const fan = mine[nearestTo(mine.map(f => f.az), eventAzimuth(lat, t, event))];
			// the whole path from one model: the chosen one if it is complete and real air (atmosphere-guard.js), else the
			// fallback's
			for (const [series, name] of /** @type {[Series[], string][]} */ ([[fc, model], [fb, fbModel ?? '']])) {
				if (!series.length) continue;
				const path = fan.idx.map((i, n) => profileFrom(series[i], i, t, dists[n]));
				if (path.every(Boolean)) {
					const air = (options.sunsetAirCorrection ?? true) ? sunsetAirModel(name, event, lat, lon, t, fetchedAt) : null;
					const final = air ? correctSunsetPath(/** @type {PathProfile[]} */ (path), air, fan.idx.map(i => series[i].waterShare ?? 0)) : /** @type {PathProfile[]} */ (path);
					if (pathProblem(final)) continue;                // as the calculator would refuse it: the next model's
					res = {
						path: final,
						key: `om|${name}|v${AIR_VERSION}|${stamp}|${id}${options.humidity ? '|h' : ''}${air ? `|air-${air}1` : ''}`,
					};
					usedModel.set(k, name);
					break;
				}
			}
		}
		built.set(id, res);
		return res;
	};
	/** which observer each date is read at (dates given: that one's) @type {Map<string, number>} */
	const observerOn = new Map(observers.flatMap((o, i) => (o.dates ?? []).map(d => /** @type {[string, number]} */ ([dateKey(d), i]))));

	return {
		/** the air at the (first) observer's sunrises and sunsets @type {(date: any, event: 'sunrise'|'sunset', geo?: any) => ({ path: PathProfile[], key: string } | null)} */
		provider: (date, event) => events.includes(event) ? airAt(0, date, event) : null,
		/** the air at a day's (first) event from that day's own vantage point; null on a day none was given for */
		ofDay(/** @type {{ year: number, month: number, day: number }} */ date) {
			const i = observerOn.get(dateKey(date));
			return i === undefined ? null : airAt(i, date, events[0]);
		},
		async refresh() {
			shared = new Map();
			try { await refresh(); } catch (e) { lastError = /** @type {Error} */ (e); throw e; }
		},
		/** the model chosen for this place, and the one used where it ends (or null) */
		model,
		fallbackModel: fbModel,
		/** which model an event's path came from (after the provider was asked for it), or undefined */
		modelOf(/** @type {{year:number, month:number, day:number}} */ date, /** @type {'sunrise'|'sunset'} */ event) {
			return usedModel.get(`${dateKey(date)}|${event}`);
		},
		get coverage() { return coverage; },
		/** the last problem (a failed fallback, ground height or marine request) even when the data are usable */
		get lastError() { return lastError; },
		/** the centre of the model's grid cell around the observer [lat, lon], as Open-Meteo reported it (null if it didn't) */
		get cell() { return cell; },
		/** number of points on open water */
		get seaPoints() { return water.size; },
		/** number of those with a sea-surface temperature (options.seaSurfaceTemperature) */
		get seaTemperaturePoints() { return marine.size; },
		/** whether sea-surface temperatures were asked for */
		seaSurfaceTemperature: !!options.seaSurfaceTemperature,
		source: 'open-meteo-path',
		/** whether dew point / relative humidity were asked for */
		humidity: !!options.humidity,
	};
}

/** Index of the azimuth nearest to `az`. @param {number[]} azimuths @param {number} az */
function nearestTo(azimuths, az) {
	let best = 0;
	for (let i = 1; i < azimuths.length; i++) if (Math.abs(azimuths[i] - az) < Math.abs(azimuths[best] - az)) best = i;
	return best;
}

/** Whether the model has a cell (asked for at its own height) as water: see the header. @param {Series} s */
const isWater = (s) => s.elevation === 0;

/** Where a water cell's ground is looked at, in cells from its middle: the middle, and the middles of the eight ninths around it */
const LAKE_SAMPLES = [-1 / 3, 0, 1 / 3].flatMap(y => [-1 / 3, 0, 1 / 3].map(x => [y, x]));
/** Standard gravity (m/s2), and the gas constant of dry air (J/kg/K) */
const G0 = 9.80665, R_DRY = 287.05;

/**
 * A cell given at sea level, its lowest air moved to `height`: the temperature kept, the pressure that of its own column there
 * (its logarithm straight between the levels; below the sea, by the weight of air as warm as the lowest).
 * @param {Series} s @param {number} height m @returns {Series}
 */
function atHeight(s, height) {
	const { surface_pressure: ps = [], temperature_2m: t2 = [] } = s.cols;
	const pressure = ps.map((p0, hour) => {
		const t = t2[hour];
		if (p0 == null || t == null) return null;
		if (height < 0) return p0 * Math.exp(-G0 * height / (R_DRY * (t + CELSIUS_ZERO_K)));
		let below = { h: 0, p: p0 }, before = below;
		for (const p of [...s.levels].sort((a, b) => b - a)) {
			const h = s.cols[`geopotential_height_${p}hPa`]?.[hour];
			if (h == null || p >= below.p || h <= below.h) continue;
			before = below; below = { h, p };
			if (h >= height) break;
		}
		if (below === before) return null;                       // no level to go by
		return before.p * (below.p / before.p) ** ((height - before.h) / (below.h - before.h));
	});
	return { ...s, elevation: height, cols: { ...s.cols, surface_pressure: pressure } };
}

/**
 * One series from several cells', each column the weighted mean (missing where any cell lacks it).
 * @param {{ s: Series, w: number }[]} mix weights summing to 1 @returns {Series}
 */
function blend(mix) {
	const first = mix[0].s;
	if (mix.length === 1) return first;
	/** @type {Series['cols']} */
	const cols = { time: first.times };
	for (const name of Object.keys(first.cols)) {
		if (name === 'time') continue;
		cols[name] = first.times.map((_, h) => {
			let sum = 0;
			for (const { s, w } of mix) {
				const v = s.cols[name]?.[h];
				if (v == null) return null;
				sum += w * v;
			}
			return sum;
		});
	}
	return { times: first.times, cols, cell: first.cell,
		elevation: mix.reduce((sum, { s, w }) => sum + w * s.elevation, 0),
		levels: first.levels.filter(p => mix.every(({ s }) => s.levels.includes(p))) };
}
