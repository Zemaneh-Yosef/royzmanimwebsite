// @ts-check
/**
 * refraction-data.js — loads the refraction server's data on the MAIN THREAD and turns it into plain,
 * structured-cloneable values that ROYZmanim.js (and the print workers) can use without network or
 * storage.
 *
 *   Web page / print page (main thread):
 *     const cached = await readCachedRefraction(lat, lon);        // from IndexedDB, for the first render
 *     const ref = await loadRefraction(lat, lon);                 // { provider, horizon, normals, ... }
 *     new ZemanFunctions(geo, { ...config, atmosphereProvider: ref.provider, horizon: ref.horizon });
 *
 *   Print page -> workers (no closures across postMessage):
 *     const table = snapshotProvider(ref.provider, geo, firstDate, days);   // plain JSON
 *     worker.postMessage({ type: 'refraction', table, normals: ref.normals, horizon: ref.horizon });
 *   Worker (import from refraction-snapshot.js, NOT this file, so the forecast modules stay out of it):
 *     const provider = providerFromSnapshot(table, normals);
 *
 * IndexedDB (database DB_NAME, one key-value store), per stored place (the last MAX_LOCATIONS places; older
 * ones are evicted, and more of them if the browser's quota is hit), each kind of data apart:
 *   - horizon set: kept until evicted (checked against the server's terrain about once a day)
 *   - monthly normals: kept until evicted (they don't change for a place)
 *   - forecast snapshot: the provider's results for yesterday .. +FORECAST_DAYS, stamped with when it
 *     was fetched. Current (no model behind it has published a newer run since: model-runs.js) -> used
 *     with no forecast download; older but within FORECAST_MAX_AGE_MS -> shown at once while a new one
 *     loads (stale-while-revalidate).
 *   - netz's and the visible sunset's own air (netz-air.js; "netz's" below is both), with the area's horizon: along the
 *     path from the vantage points they are seen from,
 *     as fresh as the forecast's
 *   - haze (for Tzet by the stars' haze delay, star-nightfall.js): monthly averages + reference (refetched
 *     after HAZE_NORMALS_MAX_AGE_MS) and the evening forecast (again when CAMS has a newer run).
 *   - sky: the light pollution (the atlas doesn't change).
 * A location is served by whichever stored place's data its own source would answer the same for (the forecast:
 * the same but for a fraction of a second; see "Which
 * stored place serves a location" below), so a GPS fix a few metres from the last one downloads nothing anew.
 * Settings stay in localStorage (small, and read synchronously before the page renders). This cache used
 * to live there too (capped at 3 places by localStorage's ~5 MB); what a browser still has there is moved
 * into IndexedDB once and removed from localStorage.
 *
 * Every read and write is best-effort: where IndexedDB is missing or blocked (some private modes,
 * sandboxed iframes) reads come back empty and writes do nothing, and the data is fetched each visit.
 */

import { chainProviders } from "./royzmanim-spa-corrections.js";
import { providerFromNormals, providerFromSnapshot, snapshotProvider, snapshotHasHumidity, snapshotLacksSeaTemperature, atmosphereSourceOf } from "../core/refraction-snapshot.js";
import { createAutoAtmosphere } from "./auto-atmosphere.js";
import { createServerPathAtmosphere } from "./path-atmosphere.js";
import { fetchOpenMeteoNormals, openMeteoBlockedUntil, clearOpenMeteoBlock } from "./open-meteo-atmosphere.js";
import { fetchNearestNormals } from "./nws-atmosphere.js";
import { forecastDomains, hazeDomains, runState } from "./model-runs.js";
import { fetchHorizonForArea, fetchBase, fetchTerrainVersion, sameTerrain, terrainOf, areaContains, HorizonPendingError } from "./horizon-client.js";
import { AIR_VERSION, forecastDays } from "./open-meteo-path.js";
import { requestServerAir } from "./server-air.js";
import { findNetzPoints, fetchNetzAir, withNetzAir, horizonStamp } from "./netz-air.js";
import { horizonProblem, report } from "./atmosphere-guard.js";
import { envelopeCellId, isClimateEnvelope, setClimateEnvelope } from "./climate-envelope.js";
import { fetchHazeNormals, fetchHazeForecastBoth, fetchGefsHazeForecastBoth } from "./open-meteo-haze.js";
import { fetchLightPollution } from "./light-pollution-client.js";

// Same default as horizon-client.js and the terrain server (ChaiTables).
const DEFAULT_EYE_M = 1.8;
/** Root of the refraction server; its API lives under `${REFRACTION_SERVER}/v1/...`. */
export const REFRACTION_SERVER = "https://hanetz.royzmanim.com/selfhost";

/**
 * A forecast younger than this is used as-is when Open-Meteo's record of the models' runs can't be read
 * (model-runs.js; otherwise a forecast is old exactly when a newer run is out). Weather models update every 1-6 h.
 */
export const FORECAST_TTL_MS = 3 * 60 * 60 * 1000;
/** Older than TTL but younger than this: shown immediately while a fresh forecast loads. */
export const FORECAST_MAX_AGE_MS = 48 * 60 * 60 * 1000;
/** Days stored from yesterday on (Open-Meteo's go through a Saturday: forecastDays; the server's profiles ~31). */
const FORECAST_DAYS = 33;
/** The haze forecast (CAMS, two runs a day) is fetched again after this when CAMS's runs can't be read. */
export const HAZE_TTL_MS = 6 * 60 * 60 * 1000;
/** The server's AERONET calibration factor is asked again after this. */
const HAZE_CALIBRATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Monthly haze averages are rebuilt after this (the archive grows by a year). */
const HAZE_NORMALS_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
/**
 * Places kept (a vantage horizon set alone is 1-2 MB, compressed). IndexedDB's quota is a share of the
 * free disk, so this is about tidiness, not space; a quota error still evicts the oldest places early.
 */
const MAX_LOCATIONS = 30;
/** IndexedDB database and store of the cache. */
const DB_NAME = "royzmanim-refraction";
const DB_VERSION = 1;
const STORE = "entries";
/** Give up on IndexedDB if opening it takes longer than this (an old Safari bug can leave it hanging). */
const DB_OPEN_TIMEOUT_MS = 3000;

/** Bump when the cached shape changes, so old entries are ignored (and swept). 3: each kind apart, by grid cell. */
const CACHE_VERSION = 3;
/**
 * The horizon data's generation on this side. The server's terrain no longer needs it: a stored horizon is
 * checked against the server's terrain for its place about once a day (TERRAIN_CHECK_MS, /v1/terrain-version)
 * and downloaded again only where that changed (new elevation sources, or fine near-range terrain turned on
 * where it has data). Change it when stored horizons must be re-fetched everywhere for another reason: it is
 * sent with horizon requests (so browsers don't serve a 30-day-old cached copy) and is part of the stored
 * horizon's key. Forecasts are unaffected.
 */
export const TERRAIN_VERSION = "bare-earth-2"; // 2: + Jerusalem 10 m DTM
/** How often a stored horizon is checked against the server's terrain for its place. */
const TERRAIN_CHECK_MS = 24 * 60 * 60 * 1000;
const INDEX_KEY = `refraction:v${CACHE_VERSION}:index`;
/** What each stored place's data cover (PlaceCells by place id): small, read to find the place serving a location. */
const CELLS_KEY = `refraction:v${CACHE_VERSION}:cells`;

// Types live in refraction-snapshot.js; aliased here so either module can be imported for them
/** @typedef {import("../core/refraction-snapshot.js").AtmosphereSpec} AtmosphereSpec */
/** @typedef {import("../core/refraction-snapshot.js").HorizonSet} HorizonSet */
/** @typedef {import("../core/refraction-snapshot.js").VisibleOptions} VisibleOptions */
/** @typedef {import("../core/refraction-snapshot.js").AreaInfo} AreaInfo */
/** @typedef {import("../core/refraction-snapshot.js").SolarEvent} SolarEvent */
/** @typedef {import("../core/refraction-snapshot.js").AtmosphereProvider} AtmosphereProvider */
/** @typedef {import("../core/refraction-snapshot.js").Horizon} Horizon */
/** @typedef {import("./royzmanim-spa-corrections.js").OwnBase} OwnBase */
/** @typedef {import("../core/refraction-snapshot.js").Normals} Normals */
/** @typedef {import("../core/refraction-snapshot.js").ProviderSnapshot} ProviderSnapshot */
/** @typedef {import("./star-nightfall.js").HazeData} HazeData */
/** @typedef {import("./netz-air.js").NetzAir} NetzAir */
/**
 * What is stored for a place's haze (its light pollution is stored apart, as the place's sky).
 * @typedef {{ normals: HazeSeries, normalsRange: [string, string], source: string, normalsFetchedAt: number,
 *             forecast: HazeSeries | null, forecastFetchedAt: number | null,
 *             forecastSource?: string, aodScale?: number | null, calibratedAt?: number }} StoredHaze
 *   normals / forecast: CAMS's hourly series (open-meteo-haze.js), read at each time's own moment (hazeOn).
 *   Data stored before the series were kept (monthly averages at fixed moments) is fetched again once.
 */
/** @typedef {import("./star-nightfall.js").HazeSeries} HazeSeries */

// Re-exported so main-thread code has one import
export { providerFromNormals, snapshotProvider, providerFromSnapshot } from "../core/refraction-snapshot.js";

/**
 * @typedef {{ fetchedAt: number, table: ProviderSnapshot, cell?: [number, number] | null, kind?: "path" | "fallback", partial?: boolean, through?: string }} CachedForecast
 *   cell: the centre of the weather model's cell Open-Meteo answered from (null: its source reported none)
 *   through: the last day it was asked for (lastForecastDay then, ISO)
 *   kind: "path" = Open-Meteo's path profiles; "fallback" = what stood in when they could not be had (the server's
 *     forecast along the path, a single temperature). Entries from before it was stored: "path" when they have a cell.
 */

/**
 * Whether a stored forecast holds Open-Meteo's path profiles (rather than a fallback).
 * @param {CachedForecast | null | undefined} f
 */
const isPathForecast = (f) => !!f && (f.kind ? f.kind === "path" : Array.isArray(f.cell));

/** GFS publishes a run about this long after the time it starts from. */
const GFS_PUBLISH_DELAY_MS = 5 * 60 * 60 * 1000;

/**
 * When the refraction server's forecast run could first be had (epoch ms): its cycle ("YYYYMMDDHH", the run's
 * start, UTC) plus GFS_PUBLISH_DELAY_MS. 0 when unknown.
 * @param {string | null | undefined} cycle
 */
export function serverRunAvailableAt(cycle) {
	const m = /^(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(cycle ?? "");
	return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]) + GFS_PUBLISH_DELAY_MS : 0;
}

/**
 * Only the events a provider answers with profiles along the line of sight: a stored snapshot also holds what
 * stood in where those were missing (the server's climatology, normals), which must not beat fresher data.
 * @param {AtmosphereProvider} p @returns {AtmosphereProvider}
 */
const pathEventsOnly = (p) => (date, event, geo) => {
	const spec = p(date, event, geo);
	return atmosphereSourceOf(spec) === "forecast-path" ? spec : null;
};

/**
 * The provider when a stored Open-Meteo path forecast is at hand but the download just made is not a complete
 * path forecast:
 *   - the path profiles failed: the stored ones, except that the server's forecast along the path comes first
 *     where its run came out after they were fetched (it then holds the newer weather, for the ~7 days it
 *     reaches); then the fallback, the normals.
 *   - the path profiles came back incomplete (a model or the sea temperatures missing): the new ones, the stored
 *     ones where the new have none, then the rest.
 * The normals end the chain so that chainProviders checks every answer against this place's normal.
 * @param {{ stored: CachedForecast, fresh: AtmosphereProvider, freshPath?: AtmosphereProvider | null,
 *           serverForecast?: AtmosphereProvider | null, serverCycle?: string | null, normals: Normals | null }} o
 * @returns {AtmosphereProvider}
 */
export function providerWithStoredPath({ stored, fresh, freshPath = null, serverForecast = null, serverCycle = null, normals }) {
	const fromStore = pathEventsOnly(providerFromSnapshot(stored.table, null));
	const serverNewer = !!serverForecast && serverRunAvailableAt(serverCycle) > stored.fetchedAt;
	const head = freshPath ? [freshPath, fromStore] : serverNewer ? [serverForecast, fromStore] : [fromStore];
	return chainProviders(...head, fresh, providerFromNormals(normals));
}

/**
 * @typedef {Object} CachedRefraction
 * @property {Horizon | null} horizon
 * @property {Normals | null} normals
 * @property {CachedForecast | null} forecast  null when none, or older than FORECAST_MAX_AGE_MS
 * @property {HazeData | null} haze            null when none stored
 * @property {NetzAir | null} [netz]           netz's own air, stored with the horizon (null as the forecast)
 * @property {number | null} [terrainCheckedAt] when the stored horizon was last found current (epoch ms)
 * @property {OwnBase | null} [own] the base candidates stored for this location (its own place and eye), if any
 */

/**
 * @typedef {Object} RefractionData
 * @property {AtmosphereProvider} provider  forecast -> server climatology -> monthly normals -> null
 * @property {Horizon | null} horizon        terrain horizon set for visible sunrise (null if unavailable)
 * @property {Normals | null} normals        monthly normals
 * @property {number | null} forecastFetchedAt when the forecast behind `provider` was downloaded (epoch ms);
 *   null = no forecast (normals only). Compare it to tell whether data actually changed.
 * @property {number | null} [netzFetchedAt] the same for netz's own air (null: netz has the air of the day's other times)
 * @property {boolean} fromCache            true = no forecast request was made (netz's own aside)
 * @property {HazeData | null} haze          evening haze + light pollution for nightfall by the stars
 *   (ZemanimConfig.haze); null when it could not be had
 * @property {string[]} notes               what could not be loaded, for logging
 * @property {number | null} [horizonRetryS] the server is still computing this place's first horizon: ask
 *   again in this many seconds (the data is otherwise complete, with the stored horizon or none)
 * @property {number | null} [nextCheckAt] when the next model run (forecast or haze) is due (epoch ms); null =
 *   unknown (refractionRecheckMs then uses FORECAST_TTL_MS)
 * @property {(() => Promise<Horizon | null>) | null} [loadRest] the horizon is only what the next days need (its window;
 *   loadRefraction's quick): this downloads and stores the whole, null when it could not be had
 * @property {number | null} [retryAt] Open-Meteo answered "too many requests": ask again after this (epoch ms)
 */

// ─── IndexedDB plumbing ──────────────────────────────────────────────────────

/** @param {number} lat @param {number} lon */
const placeId = (lat, lon) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
/** How forecasts' keys end. */
const FORECAST_KIND = `:forecast${AIR_VERSION}`;
/** And netz's and shkiya's own air's. */
const NETZ_KIND = `:netz${AIR_VERSION}`;
/** @param {string} id */
const horizonKey = (id) => `refraction:v${CACHE_VERSION}:${id}:horizon:${TERRAIN_VERSION}`;
/** @param {string} id */
const forecastKey = (id) => `refraction:v${CACHE_VERSION}:${id}${FORECAST_KIND}`;
/** @param {string} id */
const netzKey = (id) => `refraction:v${CACHE_VERSION}:${id}${NETZ_KIND}`;
/** @param {string} id */
const normalsKey = (id) => `refraction:v${CACHE_VERSION}:${id}:normals`;
/** @param {string} id */
const hazeKey = (id) => `refraction:v${CACHE_VERSION}:${id}:haze`;
/** @param {string} id */
const skyKey = (id) => `refraction:v${CACHE_VERSION}:${id}:sky`;
/** Ends of the keys that are current while CACHE_VERSION is (the horizon's also needs TERRAIN_VERSION). */
const CURRENT_KINDS = [FORECAST_KIND, NETZ_KIND, ":normals", ":haze", ":sky", ":climate", `:horizon:${TERRAIN_VERSION}`];
/**
 * Haze of a reference place (e.g. Jerusalem's average sky, for dawn by the horizon glow): outside the place
 * index, so it never pushes out one of the user's places. Ends in ":haze", so sweepOldEntries keeps it.
 * @param {string} id
 */
const referenceHazeKey = (id) => `refraction:v${CACHE_VERSION}:reference:${id}:haze`;
/**
 * The refraction server's climate envelope for a 5 degree cell (/v1/climate-envelope): outside the place index, like
 * the reference haze; ends in ":climate", so sweepOldEntries keeps it.
 * @param {string} cell
 */
const climateKey = (cell) => `refraction:v${CACHE_VERSION}:reference:${cell}:climate`;
/** The envelope comes from 30-year means: fetched again after this. */
const CLIMATE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** Keys this module ever wrote, in any version (localStorage before, IndexedDB now). */
const OUR_KEY = /^refraction:v\d+:/;

/**
 * Whether a key belongs to an older CACHE_VERSION or TERRAIN_VERSION (a stored horizon can be a few
 * hundred KB, and nothing else would ever remove it).
 * @param {string} key
 */
function isStaleKey(key) {
	return !key.startsWith(`refraction:v${CACHE_VERSION}:`)
		|| (key !== INDEX_KEY && key !== CELLS_KEY && !CURRENT_KINDS.some(end => key.endsWith(end)));
}

// ─── Which stored place serves a location ────────────────────────────────────
//
// A new GPS fix lands metres from the last one. Each kind of data is reused from a stored place only where its own
// source would answer with the same data - the same cell of the same grid - so neighbouring cells never share (as the
// Android app's RefractionRepository does):
//
//  - horizon:  the server builds it for the official area (neighbourhood, village, city) containing the point, so it
//              serves every location inside that area: its outline (area.polygons, asked with outline=1) where the
//              server sent one, else its box; the smallest area where several do. A point in no known area gets a
//              horizon for the point itself, which serves only within GPS noise.
//  - forecast: the place it was asked for and FORECAST_REUSE_M around it: its path moves with the place, and is blended
//              between the model's cells, so no cell's edge matters.
//  - normals:  the reanalysis cell Open-Meteo reported (ERA5-Land, 0.1 degrees; a coarser ERA5 cell holds that square too).
//  - haze:     the CAMS cell Open-Meteo reported (0.4 degrees); a location within 0.125 degrees of its centre is in it.
//  - sky:      the light-pollution atlas pixel the server read (its `pixel`), else computed as the server locates them.
//
// Data whose source reported no cell (NWS or NOAA station fallbacks, a horizon for a point in no known area) serve
// only within GPS noise. Each kind is then fetched again for the place it came from, so it stays in the same cell.

/** How far apart two fixes of the same spot can be, metres. */
const GPS_NOISE_M = 25;
/**
 * How far from its own place a forecast is used, metres. Over this distance the times changed by at most 0.2 s, the worst of
 * the places measured (Jerusalem in a strong inversion; 0.1 s in Tzfat, Haifa and the Five Towns; December 2026).
 */
const FORECAST_REUSE_M = 250;
const NORMALS_HALF_CELL_DEG = 0.05;
const HAZE_HALF_CELL_DEG = 0.125;
// the World Atlas grid as the refraction server reads it (zemaneh-shamayim light_pollution.py: TOP, LEFT, PX)
const SKY_TOP = 85.0541668645001;
const SKY_LEFT = -180.00000000000003;
const SKY_PX = 0.008333330000000002;

/** @typedef {[number, number]} Cell the reported centre of a grid cell, [lat, lon] */
/** @typedef {{ row: number, col: number }} SkyPixel */
/**
 * What a stored place's data cover; a kind is present when the place has that kind stored (null: its source
 * reported no cell, so it serves within GPS_NOISE_M only).
 * @typedef {{ lat: number, lon: number,
 *             horizon?: { terrain: string, bbox: [number, number, number, number] | null, outline: boolean, size: number },
 *             forecast?: Cell | null, normals?: Cell | null, haze?: Cell | null, sky?: SkyPixel | null }} PlaceCells
 *   horizon.bbox: the area's [south, west, north, east] (null: a horizon for a point in no known area);
 *   outline: the stored horizon has the area's outline (area.polygons); size: the area's, to prefer the smallest.
 */
/** @typedef {"horizon" | "forecast" | "normals" | "haze" | "sky"} Kind */
/** @typedef {{ lat: number, lon: number, id: string }} Spot */
/** @typedef {Record<Kind, Spot>} Places the stored place (or the location itself) each kind comes from */

/** @param {number} lat @param {number} lon @returns {Spot} */
const spot = (lat, lon) => ({ lat, lon, id: placeId(lat, lon) });

/** The atlas pixel a point is in. @param {number} lat @param {number} lon @returns {SkyPixel} */
export function skyPixel(lat, lon) {
	return { row: Math.floor((SKY_TOP - lat) / SKY_PX), col: Math.floor((lon - SKY_LEFT) / SKY_PX) };
}

/** Rough distance, metres (fine at these ranges). @param {number} aLat @param {number} aLon @param {number} lat @param {number} lon */
function metres(aLat, aLon, lat, lon) {
	const dy = (aLat - lat) * 111320;
	const dx = (((aLon - lon + 540) % 360) - 180) * 111320 * Math.cos(lat * Math.PI / 180);
	return Math.hypot(dx, dy);
}

/** @param {number} a @param {number} b */
const lonDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Whether a stored place's data of one kind are what its source would give at (lat, lon). The horizon's outline is
 * tested apart (placesFor), as it lives in the horizon entry.
 * @param {Kind} kind @param {PlaceCells} c @param {number} lat @param {number} lon
 */
function serves(kind, c, lat, lon) {
	const near = () => metres(c.lat, c.lon, lat, lon) <= GPS_NOISE_M;
	switch (kind) {
		case "horizon": {
			const b = c.horizon?.bbox;
			return b ? lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3] : near();
		}
		case "forecast": return c.forecast ? metres(c.lat, c.lon, lat, lon) <= FORECAST_REUSE_M : near();
		case "normals": return c.normals
			? Math.abs(c.normals[0] - lat) <= NORMALS_HALF_CELL_DEG && lonDiff(c.normals[1], lon) <= NORMALS_HALF_CELL_DEG : near();
		case "haze": return c.haze
			? Math.abs(c.haze[0] - lat) <= HAZE_HALF_CELL_DEG && lonDiff(c.haze[1], lon) <= HAZE_HALF_CELL_DEG : near();
		case "sky": {
			const mine = c.sky ?? skyPixel(c.lat, c.lon), here = skyPixel(lat, lon);
			return mine.row === here.row && mine.col === here.col;
		}
	}
}

/**
 * Size of an area, for preferring the smallest (square degrees, longitudes scaled to the latitude): its outline's
 * where it has one, else its box's.
 * @param {any} area
 */
function areaSize(area) {
	const b = area?.bbox;
	const k = Array.isArray(b) ? Math.cos((b[0] + b[2]) / 2 * Math.PI / 180) : 1;
	if (Array.isArray(area?.polygons) && area.polygons.length) {
		let total = 0;
		for (const rings of area.polygons) {
			rings.forEach((/** @type {number[]} */ r, /** @type {number} */ i) => {
				let s = 0;
				for (let a = 0, j = r.length - 2; a < r.length; j = a, a += 2) s += r[j] * r[a + 1] - r[a] * r[j + 1];
				total += (i === 0 ? 1 : -1) * Math.abs(s / 2);
			});
		}
		if (total > 0) return total * k;
	}
	return Array.isArray(b) ? (b[2] - b[0]) * (b[3] - b[1]) * k : 0;
}

/** What is kept of a stored horizon to find it again. @param {any} horizon @returns {NonNullable<PlaceCells["horizon"]>} */
function horizonCell(horizon) {
	const area = horizon?.area;
	const b = Array.isArray(area?.bbox) && area.bbox.length === 4 ? /** @type {[number, number, number, number]} */ (area.bbox) : null;
	return { terrain: TERRAIN_VERSION, bbox: b, outline: !!(b && Array.isArray(area.polygons) && area.polygons.length), size: b ? areaSize(area) : 0 };
}

/**
 * The stored place each kind of data for (lat, lon) comes from: for the horizon the smallest area containing it, for
 * the rest the nearest place whose cell holds it; the location itself where none does.
 * @param {number} lat @param {number} lon @returns {Promise<Places>}
 */
async function placesFor(lat, lon, eyeM = DEFAULT_EYE_M) {
	const raw = spot(lat, lon);
	/** @type {Record<string, PlaceCells>} */
	const cat = (await readOne(CELLS_KEY)) ?? {};
	const entries = Object.entries(cat);
	/** @param {Kind} kind @returns {[string, PlaceCells][]} */
	const hits = (kind) => entries.filter(([, c]) => c?.[kind] !== undefined && (kind !== "horizon" || c.horizon?.terrain === TERRAIN_VERSION)
		&& serves(kind, c, lat, lon));
	/** @param {[string, PlaceCells] | undefined} e */
	const toSpot = (e) => e ? { lat: e[1].lat, lon: e[1].lon, id: e[0] } : raw;
	/** @param {Kind} kind */
	const nearest = (kind) => toSpot(hits(kind).sort(([, a], [, b]) => metres(a.lat, a.lon, lat, lon) - metres(b.lat, b.lon, lat, lon))[0]);

	// horizon: in an area (its outline, read from the stored horizon where there is one), smallest first; else the
	// nearest point horizon
	let horizon = raw;
	// Default entries predate configurable eyes. Keep their original keys and separate the
	// area's horizon and associated netz air together for every other eye.
	const suffix = eyeM === DEFAULT_EYE_M ? "" : "|eye=" + eyeM;
	const h = hits("horizon").filter(([id]) => suffix ? id.endsWith(suffix) : !id.includes("|eye="));
	const inAreas = h.filter(([, c]) => c.horizon?.bbox).sort(([, a], [, b]) => (a.horizon?.size ?? 0) - (b.horizon?.size ?? 0));
	const outlines = inAreas.some(([, c]) => c.horizon?.outline) ? await readMany(inAreas.map(([id, c]) => c.horizon?.outline ? horizonKey(id) : "")) : [];
	const area = inAreas.find(([, c], i) => !c.horizon?.outline || !storedArea(outlines[i])
		|| areaContains(storedArea(outlines[i]), lat, lon));
	if (area) horizon = toSpot(area);
	else horizon = toSpot(h.filter(([, c]) => !c.horizon?.bbox)
		.sort(([, a], [, b]) => metres(a.lat, a.lon, lat, lon) - metres(b.lat, b.lon, lat, lon))[0]);

	if (horizon === raw && suffix) horizon = {...raw, id: raw.id + suffix};
	return { horizon, forecast: nearest("forecast"), normals: nearest("normals"), haze: nearest("haze"), sky: nearest("sky") };
}

/**
 * @template T
 * @param {IDBRequest<T>} req
 * @returns {Promise<T>}
 */
const requestDone = (req) => new Promise((resolve, reject) => {
	req.onsuccess = () => resolve(req.result);
	req.onerror = () => reject(req.error);
});

/** @param {IDBTransaction} tx @returns {Promise<void>} */
const transactionDone = (tx) => new Promise((resolve, reject) => {
	tx.oncomplete = () => resolve();
	tx.onabort = tx.onerror = () => reject(tx.error ?? new DOMException("Transaction aborted", "AbortError"));
});

/**
 * Stored horizons are kept gzip-compressed (CompressionStream): a vantage set with every point's whole horizon is
 * 7-15 MB of JSON, 1-2 MB compressed. The area (its outline, read to find which stored place serves a location) stays
 * beside it as it is. Where a browser has no CompressionStream the horizon is stored as it is; both kinds are read.
 * Each horizon is compressed once (packed), however often its entry is written again (with a new terrain check or
 * another location's base candidates).
 * @type {WeakMap<object, ArrayBuffer>}
 */
const packed = new WeakMap();

/**
 * A horizon entry as it is stored: `horizon` replaced by `horizonGz` (and `area`) where the browser can compress.
 * @param {any} entry { horizon, terrainCheckedAt, owns } @returns {Promise<any>}
 */
async function packHorizonEntry(entry) {
	const h = entry?.horizon;
	if (!h || typeof h !== "object" || typeof CompressionStream === "undefined") return entry;
	try {
		let gz = packed.get(h);
		if (!gz) {
			gz = await new Response(new Blob([JSON.stringify(h)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
			packed.set(h, gz);
		}
		const { horizon: _whole, ...rest } = entry;
		return { ...rest, horizonGz: gz, area: h.area ?? null };
	} catch {
		return entry;
	}
}

/**
 * The horizon of a stored entry, compressed or not; null if there is none or it can't be read.
 * @param {any} entry @returns {Promise<any>}
 */
async function unpackHorizon(entry) {
	if (entry?.horizon) return entry.horizon;
	if (!entry?.horizonGz || typeof DecompressionStream === "undefined") return null;
	try {
		const h = JSON.parse(await new Response(new Blob([entry.horizonGz]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
		if (h && typeof h === "object") packed.set(h, entry.horizonGz);
		return h;
	} catch {
		return null;
	}
}

/** The area outline of a stored horizon entry, compressed or not. @param {any} entry */
const storedArea = (entry) => entry?.horizon?.area ?? entry?.area ?? null;

/**
 * Put a value; one that can't be structured-cloned (shouldn't happen: it's all plain data) is stored as
 * its JSON round trip instead, as the localStorage cache did.
 * @param {IDBObjectStore} store @param {string} key @param {unknown} value
 */
function putValue(store, key, value) {
	try {
		store.put(value, key);
	} catch (e) {
		if (/** @type {DOMException} */ (e)?.name !== "DataCloneError") throw e;
		store.put(JSON.parse(JSON.stringify(value)), key);
	}
}

/** @type {Promise<IDBDatabase | null> | null} */
let dbPromise = null;

/**
 * The cache database, opened once per page (and swept / migrated then); null where IndexedDB is missing,
 * blocked, or doesn't answer within DB_OPEN_TIMEOUT_MS.
 * @returns {Promise<IDBDatabase | null>}
 */
function openDB() {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((/** @type {(db: IDBDatabase | null) => void} */ resolve) => {
		/** @type {IDBOpenDBRequest} */
		let req;
		try {
			if (typeof indexedDB === "undefined") return resolve(null);
			req = indexedDB.open(DB_NAME, DB_VERSION);
		} catch {
			return resolve(null);
		}
		const timer = setTimeout(() => resolve(null), DB_OPEN_TIMEOUT_MS);
		req.onupgradeneeded = () => {
			if (!req.result.objectStoreNames.contains(STORE))
				req.result.createObjectStore(STORE);
		};
		req.onsuccess = () => {
			clearTimeout(timer);
			const db = req.result;
			// a newer version of the page (in another tab) wants to upgrade: step aside, reopen on next use
			db.onversionchange = () => { db.close(); dbPromise = null; };
			resolve(db);
		};
		req.onerror = () => { clearTimeout(timer); resolve(null); };
	}).then(async (db) => {
		if (db) {
			await migrateFromLocalStorage(db).catch(() => { /* best-effort */ });
			await sweepOldEntries(db).catch(() => { /* best-effort */ });
		}
		return db;
	});
	return dbPromise;
}

/**
 * Once: move what the old localStorage cache holds (current-version entries) into IndexedDB, so the
 * places a user already has don't download again, then remove every cache key from localStorage.
 * Entries IndexedDB already has are newer and kept.
 * @param {IDBDatabase} db
 */
async function migrateFromLocalStorage(db) {
	/** @type {Storage | null} */
	let storage = null;
	try { storage = typeof localStorage !== "undefined" ? localStorage : null; } catch { /* blocked */ }
	if (!storage) return;

	/** @type {[string, string | null][]} */
	const entries = [];
	for (let i = 0; i < storage.length; i++) {
		const key = storage.key(i);
		if (key && OUR_KEY.test(key)) entries.push([key, storage.getItem(key)]);
	}
	if (!entries.length) return;

	const tx = db.transaction(STORE, "readwrite");
	const store = tx.objectStore(STORE);
	const done = transactionDone(tx);
	for (const [key, raw] of entries) {
		if (!raw || isStaleKey(key)) continue;
		/** @type {unknown} */
		let value;
		try { value = JSON.parse(raw); } catch { continue; }
		const has = store.getKey(key);
		has.onsuccess = () => {
			if (has.result === undefined) putValue(store, key, value);
		};
	}
	try {
		await done;
	} catch {
		return; // e.g. quota: leave localStorage as it is and try again next page
	}
	for (const [key] of entries)
		try { storage.removeItem(key); } catch { /* nothing to do */ }
}

/**
 * Once per page: drop entries an older CACHE_VERSION or TERRAIN_VERSION left behind.
 * @param {IDBDatabase} db
 */
async function sweepOldEntries(db) {
	const tx = db.transaction(STORE, "readwrite");
	const store = tx.objectStore(STORE);
	const done = transactionDone(tx);
	const keys = store.getAllKeys();
	keys.onsuccess = () => {
		for (const key of keys.result)
			if (typeof key === "string" && OUR_KEY.test(key) && isStaleKey(key))
				store.delete(key);
	};
	await done;
}

/**
 * Read several keys in one transaction. Missing keys, and every key when the database can't be used,
 * come back null.
 * @param {string[]} keys
 * @returns {Promise<any[]>}
 */
async function readMany(keys) {
	const db = await openDB();
	if (!db) return keys.map(() => null);
	try {
		const store = db.transaction(STORE, "readonly").objectStore(STORE);
		const values = await Promise.all(keys.map(key => requestDone(store.get(key))));
		return values.map(v => v ?? null);
	} catch {
		return keys.map(() => null);
	}
}

/** @param {string} key */
const readOne = async (key) => (await readMany([key]))[0];

/** @param {IDBObjectStore} store @param {string} id @param {Record<string, PlaceCells>} cells */
function removePlace(store, id, cells) {
	for (const key of [horizonKey, netzKey, forecastKey, normalsKey, hazeKey, skyKey]) store.delete(key(id));
	delete cells[id];
}

/** Writes run one after another, so two of them never update the place index from the same old copy. */
let writeQueue = Promise.resolve();
/** The places the location being loaded draws on (each kind may come from another): kept with the newest. */
let inUse = /** @type {string[]} */ ([]);

/**
 * Write one kind of a place's data, and what it covers (`cell`, into the place's PlaceCells: undefined keeps the
 * cell already recorded, else none), keeping only the last MAX_LOCATIONS places. If the quota is hit, keep fewer of
 * the older places and try again; if even this place alone doesn't fit, give up quietly (the data is used for this
 * page anyway). Never rejects.
 * @param {Spot} place @param {Kind | "netz"} kind "netz": of the area's horizon @param {unknown} value @param {any} cell
 * @returns {Promise<void>}
 */
function writeForPlace(place, kind, value, cell) {
	const key = { horizon: horizonKey, netz: netzKey, forecast: forecastKey, normals: normalsKey, haze: hazeKey, sky: skyKey }[kind](place.id);
	const run = writeQueue.then(async () => writeForPlaceNow(place, key, kind === "horizon" ? await packHorizonEntry(value) : value, kind, cell))
		.catch(() => { /* best-effort */ });
	writeQueue = run;
	return run;
}

/** @param {Spot} place @param {string} key @param {unknown} value @param {Kind | "netz"} kind @param {any} cell */
async function writeForPlaceNow(place, key, value, kind, cell) {
	const id = place.id;
	const db = await openDB();
	if (!db) return;

	let keep = MAX_LOCATIONS;
	for (;;) {
		let placesBefore = 0;
		const tx = db.transaction(STORE, "readwrite");
		const store = tx.objectStore(STORE);
		const done = transactionDone(tx);
		// callbacks, not await, inside the transaction: it must not see an empty event loop turn
		// A partial first download may finish after a complete one in another tab.
		// Check in this transaction before changing either the forecast or its cell.
		const previous = kind === "forecast" && /** @type {CachedForecast} */ (value).partial ? store.get(key) : null;
		const indexReq = store.get(INDEX_KEY);
		const cellsReq = store.get(CELLS_KEY);
		cellsReq.onsuccess = () => {
			if (previous?.result && isPathForecast(previous.result) && !previous.result.partial
				&& Date.now() - previous.result.fetchedAt <= FORECAST_MAX_AGE_MS) return;
			/** @type {string[]} */
			const old = Array.isArray(indexReq.result) ? indexReq.result : [];
			const using = inUse.filter(other => other !== id && old.includes(other));
			const index = [id, ...using, ...old.filter(other => other !== id && !using.includes(other))];
			/** @type {Record<string, PlaceCells>} */
			const cells = cellsReq.result && typeof cellsReq.result === "object" ? cellsReq.result : {};
			placesBefore = index.length;
			for (const evicted of index.splice(keep))
				removePlace(store, evicted, cells);
			const mine = cells[id] ?? { lat: place.lat, lon: place.lon };
			if (kind !== "netz" && (cell !== undefined || mine[kind] === undefined)) mine[kind] = cell ?? null;
			cells[id] = mine;
			putValue(store, key, value);
			store.put(index, INDEX_KEY);
			store.put(cells, CELLS_KEY);
		};
		try {
			await done;
			return;
		} catch (e) {
			if (/** @type {DOMException} */ (e)?.name !== "QuotaExceededError") return;
			keep = Math.min(keep, placesBefore) - 1;
			if (keep < 1) return;
		}
	}
}

/**
 * Write a reference place's entry (outside the place index). Never rejects.
 * @param {string} key @param {unknown} value
 */
function writeReference(key, value) {
	const run = writeQueue.then(async () => {
		const db = await openDB();
		if (!db) return;
		const tx = db.transaction(STORE, "readwrite");
		const done = transactionDone(tx);
		putValue(tx.objectStore(STORE), key, value);
		await done;
	}).catch(() => { /* used for this page anyway */ });
	writeQueue = run;
	return run;
}

/**
 * Read what previous visits stored for this spot. Use it to render before anything is fetched.
 * @param {number} lat @param {number} lon
 * @returns {Promise<CachedRefraction | null>}
 */
export async function readCachedRefraction(lat, lon, {eyeM = DEFAULT_EYE_M} = {}) {
	return (await readStored(lat, lon, eyeM)).cached;
}

/**
 * The horizon if it can be this location's terrain (horizonProblem), else null, reported once.
 * @template T @param {T | null} horizon @param {number} lat @param {number} lon @param {string} source
 * @returns {T | null}
 */
function guardHorizon(horizon, lat, lon, source) {
	if (!horizon) return null;
	const why = horizonProblem(horizon, lat, lon);
	if (!why) return horizon;
	report(`${source}: ${why}`, "terrain horizon");
	return null;
}

/**
 * The key a location's own base candidates are kept under, beside its area's horizon (several locations share one).
 * @param {number} lat @param {number} lon
 */
const ownKey = (lat, lon) => `${lat},${lon}`;

/**
 * Whether a horizon set carries base candidates anywhere (from a server with the base level, where there is
 * bare-earth terrain): only then are the person's own asked for.
 * @param {Horizon | null} horizon
 */
const carriesBase = (horizon) => horizon?.hasBase ?? (horizon?.points ?? []).some(p =>
	[...(p.sunrise ?? []), ...(p.sunset ?? [])].some((/** @type {any} */ q) => q?.baseCandidates?.length));

/** @param {Record<string, OwnBase>} owns @param {number} lat @param {number} lon @returns {OwnBase | null} */
const nearestOwn = (owns, lat, lon) => Object.values(owns).filter(o => o?.asked)
	.sort((a, b) => metres(a.lat, a.lon, lat, lon) - metres(b.lat, b.lon, lat, lon))[0] ?? null;

/**
 * What is stored for a location, and the places each kind came from.
 * @param {number} lat @param {number} lon
 * @returns {Promise<{ places: Places, cached: CachedRefraction | null, sky: { blpCdM2: number | null } | null, owns: Record<string, OwnBase> }>}
 */
async function readStored(lat, lon, eyeM = DEFAULT_EYE_M) {
	const places = await placesFor(lat, lon, eyeM);
	const [stat, storedForecast, storedNormals, storedHaze, sky, storedNetz] = await readMany([horizonKey(places.horizon.id),
		forecastKey(places.forecast.id), normalsKey(places.normals.id), hazeKey(places.haze.id), skyKey(places.sky.id),
		netzKey(places.horizon.id)]);
	/** @type {CachedForecast | null} */
	let forecast = storedForecast;
	if (!forecast || typeof forecast.fetchedAt !== "number" || !forecast.table
		|| Date.now() - forecast.fetchedAt > FORECAST_MAX_AGE_MS)
		forecast = null;
	/** @type {NetzAir | null} */
	const netz = storedNetz?.table && Date.now() - storedNetz.fetchedAt <= FORECAST_MAX_AGE_MS ? storedNetz : null;
	const haze = hazeFromStored(storedHaze, sky?.blpCdM2 ?? null);
	const normals = storedNormals?.normals ?? null;
	/** @type {Record<string, OwnBase>} the base candidates kept for each location the area's horizon serves */
	const owns = stat?.owns && typeof stat.owns === "object" ? stat.owns : {};
	if (!stat && !forecast && !haze && !normals && !netz) return { places, cached: null, sky, owns };
	// a damaged stored horizon, or another place's (atmosphere-guard.js), is not used: downloaded again
	const horizon = guardHorizon(await unpackHorizon(stat), lat, lon, "stored horizon");
	return { places, sky, owns, cached: { horizon, normals, forecast, haze, netz,
		// (another of the area's locations' stands in until this one's are here: getBaseLevelFromSet)
		terrainCheckedAt: stat?.terrainCheckedAt ?? null, own: owns[ownKey(lat, lon)] ?? nearestOwn(owns, lat, lon) } };
}

/**
 * HazeData from what is stored (the forecast part only while it is under FORECAST_MAX_AGE_MS old).
 * @param {StoredHaze | null} st @param {number | null} blpCdM2 the light pollution (stored apart) @returns {HazeData | null}
 */
function hazeFromStored(st, blpCdM2) {
	if (!st || !st.normals?.aod?.length) return null;
	const fresh = st.forecastFetchedAt != null && Date.now() - st.forecastFetchedAt < FORECAST_MAX_AGE_MS;
	return {
		normals: st.normals, normalsRange: st.normalsRange, source: st.source,
		blpCdM2,
		forecast: fresh ? st.forecast ?? null : null,
		forecastFetchedAt: fresh ? st.forecastFetchedAt : null,
		...(fresh && st.forecastSource ? { forecastSource: st.forecastSource } : {}),
		...(Number.isFinite(st.aodScale) ? { aodScale: /** @type {number} */ (st.aodScale) } : {}),
	};
}

/**
 * The refraction server's AERONET calibration of CAMS at a place (/v1/haze-calibration): the factor, 1
 * where no station is near.
 * @param {string} serverUrl @param {number} lat @param {number} lon @param {AbortSignal} [signal]
 * @returns {Promise<number>}
 */
async function fetchHazeCalibration(serverUrl, lat, lon, signal) {
	const r = await fetch(`${serverUrl}/v1/haze-calibration?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, { signal });
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	const j = await r.json();
	if (!Number.isFinite(j?.factor) || j.factor <= 0) throw new Error("no factor in the answer");
	return j.factor;
}

/**
 * Load the refraction server's climate envelope for a place into climate-envelope.js, where the guardrails' anomaly
 * check reads it when the place's monthly normals didn't download: the stored one at once, fetched (and stored)
 * when missing or older than CLIMATE_MAX_AGE_MS. Never throws.
 * @param {string} serverUrl @param {number} lat @param {number} lon @param {AbortSignal} [signal]
 * @returns {Promise<string | null>} a note when the download failed
 */
async function loadClimateEnvelope(serverUrl, lat, lon, signal) {
	try {
		const key = climateKey(envelopeCellId(lat, lon));
		/** @type {{ fetchedAt: number, envelope: import("./climate-envelope.js").ClimateEnvelope } | null} */
		const st = await readOne(key);
		if (st && isClimateEnvelope(st.envelope)) {
			setClimateEnvelope(st.envelope);
			if (Date.now() - st.fetchedAt < CLIMATE_MAX_AGE_MS) return null;
		}
		const timeout = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
		const r = await fetch(`${serverUrl}/v1/climate-envelope?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`,
			{ signal: signal && timeout && AbortSignal.any ? AbortSignal.any([signal, timeout]) : signal ?? timeout });
		if (r.status === 404) return null;             // the server has no data for this place
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const envelope = await r.json();
		if (!isClimateEnvelope(envelope)) throw new Error("unusable answer");
		setClimateEnvelope(envelope);
		writeReference(key, { fetchedAt: Date.now(), envelope });
		return null;
	} catch (e) {
		return `climate envelope: ${/** @type {Error} */ (e).message}`;
	}
}

/**
 * Haze for a place: stored parts reused while fresh, the rest fetched. Never throws.
 * @param {number} lat @param {number} lon @param {string} serverUrl @param {string[]} notes
 * @param {{ force?: boolean, signal?: AbortSignal, reference?: boolean, schedule?: { at: number }, sky?: Spot,
 *           storedSky?: { blpCdM2: number | null } | null, typical?: boolean }} options
 *   reference: a reference place (loadReferenceHaze): normals and calibration only - no forecast, no light
 *   pollution - stored outside the place index.
 *   typical: the monthly averages only, no forecast (loadRefraction's `typical`, for a print that runs past the
 *     forecast), so all its days use the same kind of haze. A stored forecast is kept for later, not used.
 *   schedule: lowered to when the haze forecast's next run is due.
 *   sky: the place the light pollution is read for and stored under (placesFor), with what it has stored.
 * @returns {Promise<HazeData | null>}
 */
async function loadHaze(lat, lon, serverUrl, notes, options) {
	const here = spot(lat, lon);
	const key = options.reference ? referenceHazeKey(here.id) : hazeKey(here.id);
	/** @type {StoredHaze | null} */
	const st = await readOne(key);
	const sky = options.reference ? null : options.sky ?? here;
	const storedBlp = options.storedSky?.blpCdM2 ?? null;
	const now = Date.now();
	// haze stored before the hourly series were kept is fetched again once
	const normalsOk = st && st.normals?.aod?.length && now - (st.normalsFetchedAt ?? 0) < HAZE_NORMALS_MAX_AGE_MS;
	// CAMS's forecast: again once CAMS has a newer run (NOAA's stand-in: after HAZE_TTL_MS)
	const runs = options.reference || options.typical || st?.forecastFetchedAt == null ? null
		: st.forecastSource === "gefs" ? { current: now - st.forecastFetchedAt < HAZE_TTL_MS, nextCheckAt: st.forecastFetchedAt + HAZE_TTL_MS }
		: await runState(hazeDomains(lat, lon), st.forecastFetchedAt, HAZE_TTL_MS);
	const forecastOk = options.reference || options.typical || (!options.force && runs?.current === true && st?.forecast !== undefined);
	const calibrationOk = st?.calibratedAt != null && now - st.calibratedAt < HAZE_CALIBRATION_MAX_AGE_MS;
	const [normals, fc, lp, scale] = await Promise.all([
		normalsOk ? null : fetchHazeNormals(lat, lon).catch((/** @type {Error} */ e) => { notes.push(`haze normals: ${e.message}`); return null; }),
		forecastOk ? null : fetchHazeForecastBoth(lat, lon)
			.then(ev => ({ ev, src: "cams" }))
			// Open-Meteo down: NOAA's GEFS-Aerosols forecast instead
			.catch((/** @type {Error} */ e) => {
				notes.push(`haze forecast (Open-Meteo): ${e.message}`);
				return fetchGefsHazeForecastBoth(lat, lon).then(ev => ({ ev, src: "gefs" }));
			})
			.catch((/** @type {Error} */ e) => { notes.push(`haze forecast (NOAA GEFS-Aerosols): ${e.message}`); return null; }),
		!sky || storedBlp != null ? null : fetchLightPollution(serverUrl, sky.lat, sky.lon, { signal: options.signal })
			.catch((/** @type {Error} */ e) => { notes.push(`light pollution: ${e.message}`); return null; }),
		calibrationOk ? null : fetchHazeCalibration(serverUrl, lat, lon, options.signal)
			.catch((/** @type {Error} */ e) => { notes.push(`haze calibration: ${e.message}`); return null; }),
	]);
	const blp = Number.isFinite(lp?.blpCdM2) ? /** @type {number} */ (lp?.blpCdM2) : null;
	if (sky && blp != null) {
		// the pixel the server read, else the one it would read (servers before `pixel`)
		const px = lp?.pixel;
		const pixel = px && Number.isInteger(px.row) && Number.isInteger(px.col) ? { row: px.row, col: px.col } : skyPixel(sky.lat, sky.lon);
		writeForPlace(sky, "sky", { blpCdM2: blp, pixel }, pixel);
	}
	const base = normals ?? (st?.normals?.aod?.length ? st : null);
	if (!base) return null;
	/** @type {StoredHaze} */
	const out = {
		normals: base.normals, normalsRange: base.normalsRange, source: base.source,
		normalsFetchedAt: normals ? now : /** @type {StoredHaze} */ (st).normalsFetchedAt,
		forecast: fc?.ev ?? st?.forecast ?? null,
		forecastFetchedAt: fc ? now : st?.forecastFetchedAt ?? null,
		forecastSource: fc?.src ?? st?.forecastSource,
		aodScale: scale ?? st?.aodScale ?? null,
		// a failed ask is retried on the next load; an answer is kept for HAZE_CALIBRATION_MAX_AGE_MS
		calibratedAt: scale != null ? now : st?.calibratedAt,
	};
	if (options.schedule && !options.reference) {
		const next = fc ? (fc.src === "gefs" ? { nextCheckAt: now + HAZE_TTL_MS } : await runState(hazeDomains(lat, lon), now, HAZE_TTL_MS))
			: forecastOk ? runs : null;
		if (next) options.schedule.at = Math.min(options.schedule.at, next.nextCheckAt);
	}
	if (normals || fc || scale != null) {
		// not awaited: the page uses `out` now, storing it can finish in the background. The haze is kept by the
		// CAMS cell its averages came from (the forecast is asked for the same place, so it is the same cell)
		if (!options.reference) writeForPlace(here, "haze", out, normals?.cell ?? undefined);
		else writeReference(key, out);
	}
	return hazeFromStored(options.typical ? { ...out, forecast: null } : out, blp ?? storedBlp);
}

/**
 * The average haze of a reference place (monthly evening / morning normals and the AERONET calibration; no
 * forecast): e.g. Jerusalem's, the sky dawn by the horizon glow is measured against (horizon-glow.js).
 * Stored apart from the user's places and refreshed as their normals are (yearly). Never throws.
 * @param {number} lat @param {number} lon
 * @param {{ serverUrl?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<HazeData | null>}
 */
export async function loadReferenceHaze(lat, lon, options = {}) {
	/** @type {string[]} */
	const notes = [];
	const haze = await loadHaze(lat, lon, options.serverUrl ?? REFRACTION_SERVER, notes, { reference: true, signal: options.signal });
	if (notes.length) console.info("Reference haze:", notes);
	return haze;
}

/**
 * The stored average haze of a reference place (null until loadReferenceHaze has stored it).
 * @param {number} lat @param {number} lon @returns {Promise<HazeData | null>}
 */
export async function readCachedReferenceHaze(lat, lon) {
	return hazeFromStored(await readOne(referenceHazeKey(placeId(lat, lon))), null);
}

/**
 * The best provider available without network: the stored forecast (falling back to the normals for
 * dates it doesn't cover), else the normals alone, else null.
 * @param {CachedRefraction | null | undefined} cached
 * @returns {AtmosphereProvider | null}
 */
export function providerFromCache(cached) {
	if (!cached) return null;
	const own = cached.forecast ? providerFromSnapshot(cached.forecast.table, cached.normals) : providerFromNormals(cached.normals);
	return cached.netz ? withNetzAir(own ?? (() => null), cached.netz) : own;
}

/** When the server's new horizon is asked for, after it sent an outdated one: it then says itself when to ask again. */
const OUTDATED_RETRY_S = 60;
/** Floor for the next refraction check (e.g. when offline), so a failure doesn't loop. */
export const MIN_REFRACTION_RECHECK_MS = 60 * 1000;

/**
 * When a page showing this data should look for newer data: when the next model run behind its forecast or
 * haze is due (another tab may have downloaded it by then, and then no request is made), after a TTL without
 * a forecast (offline), when Open-Meteo said to wait (Retry-After), or when the server said to, for a place
 * whose first horizon it is still computing (the stored forecast is reused then, so that is one small request).
 * @param {RefractionData} data
 */
export function refractionRecheckMs(data) {
	const now = Date.now();
	const waits = [];
	if (data.retryAt) waits.push(data.retryAt - now);
	if (data.horizonRetryS) waits.push(data.horizonRetryS * 1000);
	if (waits.length)
		return Math.max(MIN_REFRACTION_RECHECK_MS, Math.min(...waits));
	if (data.nextCheckAt)
		return Math.max(MIN_REFRACTION_RECHECK_MS, data.nextCheckAt - now);
	const staleIn = data.forecastFetchedAt !== null
		? data.forecastFetchedAt + FORECAST_TTL_MS - Date.now()
		: FORECAST_TTL_MS;
	return Math.max(MIN_REFRACTION_RECHECK_MS, staleIn);
}

/** @param {number} lon */
export function yesterdayAt(lon) {
	// local date at this longitude, minus a day (the forecast/server ranges start yesterday too)
	// Temporal (natively, unlike some polyfills) requires a whole number of milliseconds
	return Temporal.Instant.fromEpochMilliseconds(Math.round(Date.now() + lon / 15 * 3600000))
		.toZonedDateTimeISO("UTC").toPlainDate().subtract({ days: 1 });
}

/**
 * Whether a printed range runs past the day's own weather (lastForecastDay). Such a print
 * uses typical air on every day (loadRefraction's `typical`), so its times have no step where the forecast
 * ends; a print within the forecast keeps the forecast.
 * @param {Temporal.PlainDate} last last printed date (any calendar) @param {number} lon
 */
export function printNeedsTypicalAir(last, lon) {
	return Temporal.PlainDate.compare(last.withCalendar("iso8601"), lastForecastDay(lon)) > 0;
}

/**
 * The server's typical air for a print, or null when part of the range could not be had (path-atmosphere.js
 * prefetch) and there are monthly averages to use for all of it: no step where one source gives way to the other.
 * @template T
 * @param {T | null} serverPaths @param {boolean} complete @param {Normals | null | undefined} normals
 * @returns {T | null}
 */
export function oneTypicalSource(serverPaths, complete, normals) {
	return complete || !normals ? serverPaths : null;
}

/**
 * The last day the weather forecast is downloaded for at this longitude (ISO): a Saturday (forecastDays).
 * @param {number} lon
 */
export function lastForecastDay(lon) {
	const today = yesterdayAt(lon).add({ days: 1 });
	return today.add({ days: forecastDays(today.dayOfWeek) - 1 });
}

/** requestIdleCallback where it exists, else a short timeout. @param {() => void} fn */
const whenIdle = (fn) => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => fn(), { timeout: 5000 }) : setTimeout(fn, 50));

// ─── Loading ─────────────────────────────────────────────────────────────────

/**
 * Load everything for one spot. Main thread only (uses fetch and, when available, IndexedDB).
 * Never throws for network failures: missing pieces come back null and are listed in `notes`.
 *
 * With a current stored forecast (no newer model run out since it was fetched) no forecast request is made.
 *
 * @param {number} lat @param {number} lon
 * @param {{ serverUrl?: string, prefetch?: { from: Temporal.PlainDate, days: number }, force?: boolean, moon?: boolean,
 *           signal?: AbortSignal, humidity?: boolean, haze?: boolean, typical?: boolean, seaSurface?: boolean, heightM?: number, eyeM?: number,
 *           quick?: boolean, baseCandidates?: boolean }} [options]
 *   prefetch: also load the server's climatology for this range (e.g. a yearly print). Only the server
 *     is asked for it: a fresh stored forecast still saves the Open-Meteo download.
 *   force: ignore the stored forecast and fetch.
 *   moon: the horizon must include `moon` (the composite moonrise / moonset horizon). A stored horizon
 *     without it is fetched again once; if that fails, the stored one is kept (the sun still has it).
 *   humidity: also fetch dew points / relative humidity (for ZemanimConfig.humidity). A stored forecast
 *     or normals without them are fetched again once; if that fails, the stored ones are used dry.
 *   haze: load the haze data (default true; false skips it and `haze` comes back null).
 *   typical: typical air only - the server's climatology, then the monthly normals - with no forecast, for a
 *     print that runs past the forecast (printNeedsTypicalAir), so all its days use the same kind of air; the
 *     haze too uses only its monthly averages.
 *   seaSurface: also fetch sea-surface temperatures (for ZemanimConfig.seaSurfaceLayer). A stored forecast
 *     with water but without them is fetched again.
 *   heightM: the location's elevation as the calendar uses it (its GeoLocation's). Where the horizon carries base
 *     candidates, the server's for this exact place and eye (/v1/base) are added to it as `horizon.own` and kept
 *     beside it, so the base level is the person's own and not the nearest vantage point's. Asked again when the
 *     height or the server's base settings change; while they can't be had, `own` is left out and the calculator
 *     takes the nearest vantage point's, as before. The horizon is then downloaded without its own candidates, which
 *     nothing reads (HorizonSet.baseLeftOut), unless these can't be had.
 *   baseCandidates: the horizon with its own base candidates in any case (the weekly print's horizon chart).
 *   quick: a horizon not stored yet comes with the forecast days' directions only (HorizonSet.window), a tenth of the
 *     download; the page gets the whole after its first times, from the result's loadRest.
 * @returns {Promise<RefractionData>}
 */
export async function loadRefraction(lat, lon, options = {}) {
	/** @type {Schedule} */
	const schedule = { at: Infinity, netz: Promise.resolve([]), loadRest: null };
	// alongside the rest; in place before the provider is used (the guardrails read it then)
	const envelopeP = loadClimateEnvelope(options.serverUrl ?? REFRACTION_SERVER, lat, lon, options.signal);
	const data = await loadRefractionNow(lat, lon, options, schedule);
	const envelopeNote = await envelopeP;
	if (envelopeNote) data.notes.push(envelopeNote);
	const netz = await schedule.netz;
	const netzFetchedAt = netz[0]?.fetchedAt ?? null;
	for (const at of [data.forecastFetchedAt, netzFetchedAt]) {
		if (at === null) continue;
		// the records were just read for this, so this is no request
		const runs = await runState(forecastDomains(lat, lon), at, FORECAST_TTL_MS);
		schedule.at = Math.min(schedule.at, runs.nextCheckAt);
	}
	return { ...data, loadRest: schedule.loadRest, provider: withNetzAir(data.provider, ...netz), netzFetchedAt, nextCheckAt: Number.isFinite(schedule.at) ? schedule.at : null, retryAt: openMeteoBlockedUntil() || null };
}

/**
 * Netz's own air (netz-air.js) for an area: the stored one while it is current, else a new download; best first (a download
 * with something missing is filled in from the stored one, and not kept). Empty when there is none to be had: netz then has
 * the air of the day's other times.
 * @param {Horizon | null} horizon @param {Spot} place the horizon's @param {NetzAir | null} stored
 * @param {{ force?: boolean, humidity?: boolean, seaSurface?: boolean }} options
 * @param {import("./open-meteo-path.js").PathOptions['shared']} shared the cells the place's own forecast asks for
 * @param {string[]} notes
 * @param {Promise<import("./server-air.js").ServerAir | null> | null} serverAir our server's, which may have it ready
 * @returns {Promise<NetzAir[]>}
 */
async function loadNetzAir(horizon, place, stored, options, shared, notes, serverAir) {
	if (!horizon?.points?.length) return stored ? [stored] : [];
	const known = stored?.horizon === horizonStamp(horizon) ? stored : null;
	try {
		const last = lastForecastDay(place.lon);
		if (known && !options.force && known.through >= last.toString()
			&& (!options.humidity || snapshotHasHumidity(known.table)) && (!options.seaSurface || !snapshotLacksSeaTemperature(known.table))
			&& (await runState(forecastDomains(place.lat, place.lon), known.fetchedAt, FORECAST_TTL_MS)).current)
			return [known];
		// from the same points: the server's horizon of this area is the one here
		const sent = (await serverAir)?.netz;
		if (sent?.horizon === horizonStamp(horizon) && sent.through >= last.toString()) {
			writeForPlace(place, "netz", sent, undefined);
			return [sent];
		}
		// Open-Meteo said to wait: no use finding the points
		if (openMeteoBlockedUntil()) return known ? [known] : [];
		/** @type {string[]} */
		const dates = [];
		for (let d = yesterdayAt(place.lon); Temporal.PlainDate.compare(d, last) <= 0; d = d.add({ days: 1 })) dates.push(d.toString());
		const points = await findNetzPoints(horizon, place.lat, place.lon, dates, known);
		const got = await fetchNetzAir(points, { humidity: !!options.humidity, seaSurfaceTemperature: !!options.seaSurface, shared });
		if (!got || !Object.keys(got.air.table).length) return known ? [known] : [];
		if (got.problem) {
			notes.push(`netz's own air (partly): ${got.problem.message}`);
			return known ? [got.air, known] : [got.air];
		}
		writeForPlace(place, "netz", got.air, undefined);
		return [got.air];
	} catch (e) {
		notes.push(`netz's own air: ${/** @type {Error} */ (e).message}${known ? "; using the stored one" : ""}`);
		return known ? [known] : [];
	}
}

/**
 * A forecast just downloaded and not stored yet (that waits for the page to be idle), and when it will be: a load it
 * would serve waits for it, rather than download it again (Birkat Halevana's, right after the page's own).
 * @type {{ place: Spot, done: Promise<void> } | null}
 */
let forecastSaving = null;

/**
 * @typedef {{ at: number, netz: Promise<NetzAir[]>, loadRest: (() => Promise<Horizon | null>) | null }} Schedule
 *   at: when newer data are due; netz: loadNetzAir's; loadRest: RefractionData's
 */

/**
 * loadRefraction without the schedule, and without netz's own air.
 * @param {number} lat @param {number} lon @param {Parameters<typeof loadRefraction>[2] & {}} options
 * @param {Schedule} schedule `at` lowered to when the haze forecast's next run is due; `netz` set to netz's own air, on its way
 * @returns {Promise<RefractionData>}
 */
async function loadRefractionNow(lat, lon, options, schedule) {
	const serverUrl = options.serverUrl ?? REFRACTION_SERVER;
	if (forecastSaving && !options.force && !options.typical
		&& metres(forecastSaving.place.lat, forecastSaving.place.lon, lat, lon) <= FORECAST_REUSE_M)
		await forecastSaving.done;
	// each kind is read from, fetched for and stored under the place that serves this location for it (placesFor)
	const { places: p, cached, sky: storedSky, owns: storedOwns } = await readStored(lat, lon, options.eyeM);
	inUse = [...new Set(Object.values(p).map(s => s.id))];
	// a forced reload asks Open-Meteo again even while a 429's wait (remembered across loads) runs
	if (options.force) clearOpenMeteoBlock();
	// a typical-air print uses no forecast, so whether a newer run is out doesn't matter (and isn't asked)
	const runs = !options.force && !options.typical && cached?.forecast
		? await runState(forecastDomains(p.forecast.lat, p.forecast.lon), cached.forecast.fetchedAt, FORECAST_TTL_MS) : null;
	// a stored fallback is never current: Open-Meteo is asked again (unless a 429's wait still runs, here or remembered from another load)
	const freshForecast = cached?.forecast && runs?.current && ((isPathForecast(cached.forecast) && !cached.forecast.partial) || openMeteoBlockedUntil())
		&& (cached.forecast.through ?? "") >= lastForecastDay(p.forecast.lon).toString()
		&& (!options.humidity || snapshotHasHumidity(cached.forecast.table))
		&& (!options.seaSurface || !snapshotLacksSeaTemperature(cached.forecast.table)) ? cached.forecast : null;
	// normals stored without dew points are fetched again when humidity is wanted
	const usableNormals = options.humidity && cached?.normals && !cached.normals.sunriseDewC ? null : cached?.normals ?? null;
	/** @type {string[]} */
	const notes = [];
	/** @type {Promise<HazeData | null>} */
	const hazeP = options.haze === false ? Promise.resolve(null)
		: loadHaze(p.haze.lat, p.haze.lon, serverUrl, notes, { force: options.force, signal: options.signal, schedule, sky: p.sky, storedSky, typical: options.typical });
	/** Store the normals when they were just downloaded. @param {Normals | null} normals */
	const storeNormals = (normals) => {
		if (normals && normals !== cached?.normals)
			writeForPlace(p.normals, "normals", { normals }, /** @type {any} */ (normals).cell ?? undefined);
	};
	/**
	 * Store the area's horizon when it is new or was just checked, or this location's own base candidates when
	 * they are new, with those of the other locations it serves that were computed with the same base settings.
	 * @param {Horizon | null} _horizon what horizonP gave (areaHorizon with `own`)
	 */
	const storeHorizon = (_horizon) => {
		// (a first part is not kept: loadRest stores the whole)
		if (!areaHorizon || areaHorizon.window || (areaHorizon === cached?.horizon && terrainCheckedAt === (cached?.terrainCheckedAt ?? null)
			&& own === (cached?.own ?? null))) return;
		const base = terrainOf(areaHorizon).base;
		const owns = Object.fromEntries(Object.entries(storedOwns).filter(([, o]) => o?.base === base));
		if (own) owns[ownKey(lat, lon)] = own;
		writeForPlace(p.horizon, "horizon", { horizon: areaHorizon, terrainCheckedAt, owns }, horizonCell(areaHorizon));
	};

	// The stored horizon, checked about once a day against the server's terrain for this place and
	// downloaded again only where that changed
	const wantBase = options.heightM === undefined || !!options.baseCandidates;
	const stored = cached?.horizon && (!options.moon || cached.horizon.moon) && !(wantBase && cached.horizon.baseLeftOut) ? cached.horizon : null;
	/** what a place's first times need: the days netz's own air is looked up for */
	const days = options.quick && !options.moon && !cached?.horizon
		? { from: yesterdayAt(p.horizon.lon).toString(), to: lastForecastDay(p.horizon.lon).toString() } : undefined;
	let terrainCheckedAt = cached?.terrainCheckedAt ?? null;
	/** @type {number | null} */
	let horizonRetryS = null;
	/** @param {string} version @param {{ base?: boolean, days?: { from: string, to: string } }} [part] @returns {Promise<Horizon>} */
	const fetchHorizon = (version, part = {}) => fetchHorizonForArea(serverUrl, p.horizon.lat, p.horizon.lon,
		{ signal: options.signal, version, eyeM: options.eyeM, moon: options.moon, outline: true, base: wantBase, needed: true,
			// with nothing stored, one from before the server's last change is better than none meanwhile
			stale: !cached?.horizon, ...part })
		.then(h => {
			// a horizon that can't be this place's terrain (atmosphere-guard.js): the stored one, else none
			if (!guardHorizon(h, lat, lon, "server horizon")) throw new Error("refused (not this place's terrain)");
			if (h.outdated) horizonRetryS = OUTDATED_RETRY_S;
			// (an outdated one is compared with the server's terrain the next time, and replaced once the new one is there)
			terrainCheckedAt = h.outdated ? null : Date.now();
			return h;
		});
	/** @type {Promise<Horizon | null>} */
	const areaP = (!stored
		? fetchHorizon(TERRAIN_VERSION, { days })
		: !options.force && terrainCheckedAt !== null && Date.now() - terrainCheckedAt < TERRAIN_CHECK_MS
			? Promise.resolve(stored)
			: /** @type {Promise<Horizon>} */ (fetchTerrainVersion(serverUrl, p.horizon.lat, p.horizon.lon, { area: true, eyeM: options.eyeM, signal: options.signal, moon: options.moon })
				.then(/** @returns {Horizon | Promise<Horizon>} */ now => {
					if (sameTerrain(now, terrainOf(stored))) {
						terrainCheckedAt = Date.now();
						return stored;
					}
					notes.push("terrain changed here: horizon downloaded again");
					// a new URL, so the browser's cached copy of the old one isn't used
					return fetchHorizon(`${TERRAIN_VERSION}.${now.layers ?? "-"}.${now.fine ?? "-"}.${now.algo ?? 1}.${now.base ?? "-"}.${now.boundary ?? "-"}`);
				})))
		// a stored (or sun-only) horizon beats none when a new one can't be had; checked again next time
		.catch((/** @type {Error} */ e) => {
			notes.push(`horizon: ${e.message}`);
			// a place's first horizon, still being computed on the server: the caller asks again then
			if (e instanceof HorizonPendingError) horizonRetryS = e.retryAfterS;
			return cached?.horizon ?? null;
		});

	// The base candidates for this location's own place and eye (options.heightM), beside the area's horizon
	/** @type {Horizon | null} */
	let areaHorizon = null;
	/** @type {OwnBase | null} */
	let own = null;
	/** @param {number} heightM @param {string | null} base */
	const ownPoint = async (heightM, base) => {
		const res = await fetchBase(serverUrl, lat, lon, heightM, { signal: options.signal, version: base ?? undefined });
		const pt = res.points?.[0];
		if (!pt) throw new Error("no point in the answer");
		return { pt, base: res.terrain?.base ?? null };
	};
	// A first visit asks for them beside the horizon, not after it. The horizon says which base settings they must be of,
	// and the answer names its own: used only where they are the same
	const early = !cached?.horizon && !options.typical && options.heightM !== undefined && Number.isFinite(options.heightM)
		? ownPoint(options.heightM, null).catch(() => null) : null;
	/** @type {Promise<Horizon | null>} */
	const horizonP = areaP.then(async h => {
		areaHorizon = h;
		const heightM = options.heightM;
		if (h?.window)
			schedule.loadRest = async () => {
				try {
					areaHorizon = await fetchHorizon(TERRAIN_VERSION);
					storeHorizon(areaHorizon);
					return own ? { ...areaHorizon, own } : areaHorizon;
				} catch (e) {
					console.warn("The rest of the horizon could not be loaded", e);
					return null;
				}
			};
		if (!h || heightM === undefined || !Number.isFinite(heightM) || !carriesBase(h)) return h;
		const base = terrainOf(h).base;
		const kept = cached?.own;
		if (kept && kept.asked?.lat === lat && kept.asked?.lon === lon && kept.asked?.heightM === heightM && kept.base === base) {
			own = kept;
			return { ...h, own };
		}
		try {
			const asked = await early;
			let got = asked && asked.base === base ? asked : await ownPoint(heightM, base);
			// land below sea level kept at 0 m (the site holds no negative heights, e.g. the Dead Sea's shore): the eye
			// stands on that land's ground, not hundreds of metres above it
			if (heightM <= 0 && got.pt.ground < 0) got = await ownPoint(got.pt.ground, base);
			const { pt } = got;
			own = { asked: { lat, lon, heightM }, lat: pt.lat, lon: pt.lon, height: pt.height, ground: pt.ground,
				sunrise: pt.sunrise ?? [], sunset: pt.sunset ?? [], base: got.base };
			return { ...h, own };
		} catch (e) {
			notes.push(`base level: ${/** @type {Error} */ (e).message}`);
			// the base surface near a place still being built on the server: the caller asks again then
			if (e instanceof HorizonPendingError) horizonRetryS = Math.min(horizonRetryS ?? Infinity, e.retryAfterS);
			// what stands in for them (getBaseLevelFromSet): those kept for the nearest place, else the nearest vantage
			// point's, so the horizon that has those
			if (!h.baseLeftOut) return h;
			if (kept?.base === base) return { ...h, own: kept };
			try {
				areaHorizon = await fetchHorizon(TERRAIN_VERSION, { base: true });
				schedule.loadRest = null;
				return areaHorizon;
			} catch (e) {
				notes.push(`horizon with base levels: ${/** @type {Error} */ (e).message}`);
				return h;
			}
		}
	});

	/** weather cells asked for: by the place's own forecast and netz's, whichever asks first */
	const shared = new Map();
	/** both, put together by our own server: one request, no need to wait for the horizon */
	const serverAir = options.typical || freshForecast ? null
		: requestServerAir(p.forecast.lat, p.forecast.lon, { humidity: options.humidity, seaSurface: options.seaSurface, through: lastForecastDay(p.forecast.lon).toString() });
	// from the area's vantage points: it needs no base level of this location's own
	if (!options.typical) schedule.netz = areaP.then(h => loadNetzAir(h, p.horizon, cached?.netz ?? null, options, shared, notes, serverAir));

	// ── Typical air only (a print that runs past the forecast): the server's climatology, then the normals ──
	if (options.typical) {
		/** @type {AtmosphereProvider | null} */
		let serverPaths = null;
		let complete = true;
		try {
			const paths = await createServerPathAtmosphere(serverUrl, lat, lon, { days: 1, typical: true });
			if (options.prefetch) complete = await paths.prefetch(options.prefetch.from, options.prefetch.days);
			if (paths.lastError) notes.push(`refraction server: ${paths.lastError.message}`);
			serverPaths = paths.provider;
		} catch (e) {
			notes.push(`refraction server: ${/** @type {Error} */ (e).message}`);
		}
		let normals = usableNormals;
		if (!normals) {
			try {
				normals = await fetchOpenMeteoNormals(p.normals.lat, p.normals.lon, { humidity: options.humidity });
			} catch (e) {
				notes.push(`normals: ${/** @type {Error} */ (e).message}`);
			}
		}
		const horizon = await horizonP;
		storeHorizon(horizon);
		storeNormals(normals);
		notes.push("typical air only (the printed range runs past the forecast)");
		if (!complete && normals) notes.push("part of the server's typical air is missing: the monthly averages for every day");
		return {
			provider: chainProviders(oneTypicalSource(serverPaths, complete, normals), providerFromNormals(normals)),
			horizon, normals, forecastFetchedAt: null, fromCache: false, haze: await hazeP, notes, horizonRetryS
		};
	}

	// ── Fresh forecast in storage: no Open-Meteo request ──
	if (freshForecast) {
		const fromStore = providerFromSnapshot(freshForecast.table, null);
		// the forecast's place may be another than the normals' (each kind by its own cell): normals this location has
		// none of yet are downloaded for it now (Open-Meteo's ERA5, else NOAA's station normals, as createAutoAtmosphere)
		/** @type {Promise<Normals | null>} */
		const normalsP = cached?.normals ? Promise.resolve(cached.normals)
			: fetchOpenMeteoNormals(p.normals.lat, p.normals.lon, { humidity: options.humidity })
				.catch((/** @type {Error} */ e) => {
					notes.push(`Open-Meteo normals: ${e.message}`);
					return fetchNearestNormals(p.normals.lat, p.normals.lon);
				})
				.catch(() => null);
		/** @type {AtmosphereProvider | null} */
		let serverPaths = null;
		if (options.prefetch) {
			// a long range (print) still needs the server's climatology past the stored days
			try {
				const paths = await createServerPathAtmosphere(serverUrl, lat, lon, { days: 1 });
				await paths.prefetch(options.prefetch.from, options.prefetch.days);
				if (paths.lastError) notes.push(`refraction server: ${paths.lastError.message}`);
				serverPaths = paths.provider;
			} catch (e) {
				notes.push(`refraction server: ${/** @type {Error} */ (e).message}`);
			}
		}
		const horizon = await horizonP;
		const normals = await normalsP;
		storeHorizon(horizon);
		storeNormals(normals);

		notes.push(`forecast from storage (${Math.round((Date.now() - freshForecast.fetchedAt) / 60000)} min old)`);
		return {
			provider: chainProviders(fromStore, serverPaths, providerFromNormals(normals)),
			horizon, normals,
			forecastFetchedAt: freshForecast.fetchedAt,
			fromCache: true,
			haze: await hazeP,
			notes,
			horizonRetryS
		};
	}

	// ── Fetch ──
	// wait: this page already shows the stored forecast / normals while this runs (resetCalendar), and
	// what follows needs the complete result (snapshot, normals, gotForecast)
	// for the place whose forecast serves this location (the same place again), normals for the normals' place
	const atm = await createAutoAtmosphere(p.forecast.lat, p.forecast.lon, { serverUrl, normals: usableNormals, wait: true, serverAir,
		normalsAt: [p.normals.lat, p.normals.lon],
		openMeteo: { humidity: !!options.humidity, seaSurfaceTemperature: !!options.seaSurface, shared } })
		.catch((/** @type {Error} */ e) => { notes.push(`atmosphere: ${e.message}`); return null; });
	const horizon = await horizonP;
	if (atm) notes.push(...atm.notes);

	if (atm && options.prefetch && atm.paths) {
		try {
			await atm.paths.prefetch(options.prefetch.from, options.prefetch.days);
		} catch (e) {
			notes.push(`server prefetch: ${/** @type {Error} */ (e).message}`);
		}
	}

	const normals = atm?.normals ?? cached?.normals ?? null;
	storeHorizon(horizon);
	storeNormals(normals);

	const gotForecast = !!(atm?.forecast || atm?.paths?.eventCount);
	const fetchedAt = Date.now();
	/** @type {AtmosphereProvider} */
	const provider = atm?.provider ?? providerFromNormals(normals) ?? (() => null);

	// read now: the snapshot below is stored when the page is idle
	const kind = atm?.forecastSource === "open-meteo-path" ? "path" : "fallback";
	// incomplete: the path profiles came back, but a model or the sea temperatures failed (atm.forecast.lastError)
	const partial = kind === "path" && !!atm?.forecast?.lastError;

	// A stored Open-Meteo path forecast (readStored keeps it only under FORECAST_MAX_AGE_MS old) and a download that
	// is not a complete one: the stored set is used with it (providerWithStoredPath), and kept rather than overwritten
	if (atm && (kind === "fallback" || partial) && isPathForecast(cached?.forecast)) {
		const stored = /** @type {CachedForecast} */ (cached?.forecast);
		const age = `${Math.round((Date.now() - stored.fetchedAt) / 60000)} min old`;
		const serverNewer = !partial && serverRunAvailableAt(atm.paths?.cycle) > stored.fetchedAt;
		notes.push(partial ? `path forecast incomplete; the stored one (${age}) fills in and is kept`
			: serverNewer ? `path forecast download failed; the server's newer run along the path first, then the stored one (${age})`
			: `path forecast download failed; using the stored one (${age})`);
		return {
			provider: providerWithStoredPath({ stored, fresh: provider, normals,
				freshPath: partial ? atm.forecast.provider : null,
				serverForecast: atm.paths?.forecastProvider ?? null, serverCycle: atm.paths?.cycle ?? null }),
			horizon, normals,
			// what the times rest on: the new download when it is in use, else the stored one
			forecastFetchedAt: partial || serverNewer ? fetchedAt : stored.fetchedAt,
			fromCache: !partial && !serverNewer,
			haze: await hazeP,
			notes,
			horizonRetryS
		};
	}

	if (gotForecast) {
		// kept by the path model's cell Open-Meteo reported (none from NWS, Open-Meteo's single temperature or the
		// server alone: then only within GPS noise)
		const cell = atm?.forecastCell ?? undefined;
		const through = lastForecastDay(p.forecast.lon).toString();
		// Evaluating ~66 sunrises/sunsets takes a moment; do it after the page has rendered. Not where there is
		// nowhere to keep it (no IndexedDB: the notification server, which loads every place's forecast itself)
		if (typeof indexedDB !== "undefined") {
			const done = new Promise((/** @type {(stored: void | Promise<void>) => void} */ resolve) => whenIdle(() => {
				try {
					/** @type {CachedForecast} */
					const forecast = { fetchedAt, table: snapshotProvider(provider, null, yesterdayAt(p.forecast.lon), FORECAST_DAYS), cell: cell ?? null, kind, through, ...(partial ? { partial: true } : {}) };
					resolve(writeForPlace(p.forecast, "forecast", forecast, cell));
				} finally {
					resolve();                             // it could not be made: nobody waits for it
				}
			}));
			const saving = { place: p.forecast, done };
			forecastSaving = saving;
			done.then(() => { if (forecastSaving === saving) forecastSaving = null; });
		}
	} else if (cached?.forecast) {
		// Offline / every source failed: a stored forecast (even past its TTL) beats the normals
		notes.push("forecast download failed; using the stored one");
		return {
			provider: providerFromCache(cached) ?? provider,
			horizon, normals,
			forecastFetchedAt: cached.forecast.fetchedAt,
			fromCache: true,
			haze: await hazeP,
			notes,
			horizonRetryS
		};
	}

	return { provider, horizon, normals, forecastFetchedAt: gotForecast ? fetchedAt : null, fromCache: false, haze: await hazeP, notes, horizonRetryS };
}
