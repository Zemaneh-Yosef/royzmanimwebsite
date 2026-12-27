// @ts-check
/**
 * Terrain horizons for visible sunrise / sunset, from the refraction server's /v1/horizon.
 *
 *   import { fetchHorizon } from './horizon-client.js';
 *   // the exact spot, eye at a known height above sea level:
 *   const here = await fetchHorizon('https://example.org/refraction', 31.7486, 35.2374, { heightM: 802 });
 *   // or the best vantage points within 0.8 km (earliest sunrise / latest sunset among them):
 *   const area = await fetchHorizon('https://example.org/refraction', 40.6092, -73.9683, { radiusKm: 0.8 });
 *   // or the whole official area the point is in (neighbourhood, village or city - the server looks it up):
 *   const hood = await fetchHorizonForArea('https://example.org/refraction', 40.7298, -73.8221);
 *   hood.area;     // { id, name, kind, source, bbox, ... } or null (then it is the request as given)
 *   // or within a bounding box of your own (every spot inside the box, corners included):
 *   const box = await fetchHorizonForBox('https://example.org/refraction',
 *                                        { south: 40.60, west: -73.98, north: 40.63, east: -73.95 });
 *   calc.getVisibleSunrise(date, geo, area);      // epoch ms
 *   calc.getSunrises(date, geo, here);            // { seaLevel, elevated, visible }
 *   // moon: true adds set.moon, the composite moonrise / moonset horizon (see MoonHorizon below):
 *   const withMoon = await fetchHorizonForArea('https://example.org/refraction', 31.778, 35.235, { moon: true });
 *
 * The server computes the set once per place and caches it, so this is one small download per place
 * (a few KB for a point, ~50 KB gzip for a vantage set). A place's very first set can take the server minutes:
 * the request then fails with HorizonPendingError, whose retryAfterS says when to ask again. Keep the set
 * with the location: it changes only when the server's terrain there does, which fetchTerrainVersion()
 * (a few bytes) tells:
 *
 *   const now = await fetchTerrainVersion(url, lat, lon, { area: true });
 *   if (!sameTerrain(now, terrainOf(stored))) stored = await fetchHorizonForArea(url, lat, lon, { version: ... });
 */

/**
 * @typedef {{ south: number, west: number, north: number, east: number }} BoundingBox
 * @typedef {{ radiusKm?: number, bbox?: BoundingBox | [number, number, number, number], area?: boolean, gridM?: number, eyeM?: number,
 *             heightM?: number, minKm?: number, moon?: boolean, outline?: boolean, base?: boolean, needed?: boolean,
 *             days?: { from: string, to: string }, stale?: boolean, version?: string, fetch?: typeof fetch,
 *             signal?: AbortSignal }} HorizonOptions
 *   radiusKm: 0 (default) = the exact coordinates; > 0 = search a grid of spots and the peaks within that
 *             radius (one peak per 1 km square at most, as ChaiTables' Mosaic Search; the server caps the
 *             radius, default 3 km), each with its own ground height + eyeM.
 *   bbox:     search every spot and the peaks inside this box instead of a circle ([south, west, north, east]
 *             or an object). Its centre is the reference point. The server caps the centre-to-corner
 *             distance (default 3 km) and widens the grid for large boxes (default max 1200 spots).
 *   area:     search the whole official area containing lat/lon (a neighbourhood, village or city from the
 *             server's areas.json) instead; the result's `area` names it. A point in no known area gets the
 *             request as given (radiusKm / heightM), with `area: null` and an `areaNote`.
 *   gridM:    vantage grid spacing, metres (default 100); the Moon's horizon is taken over the same grid.
 *   eyeM:     eye above the ground (default 1.8 m: ChaiTables' observer height).
 *   heightM:  observer height above sea level, for radiusKm 0 (e.g. an upper floor); default ground + eyeM.
 *             Use the same height in the GeoLocation for the elevated sunrise.
 *   minKm:    ignore terrain nearer than this (default 1 km: the observer's own building / hilltop).
 *   moon:     also return `moon`, the composite moonrise / moonset horizon (the Moon's wider range of
 *             directions; in an area, the spots at the server's 90th percentile of horizon height, i.e. a
 *             moonrise nearly all of the area can see). The sun's part of the answer is unchanged.
 *   outline:  with area, also return the area's outline (`area.polygons`, see AreaInfo) - from servers that
 *             have it; others leave it out.
 *   base:     false: without the baseCandidates (nearly half of the download), for a caller that has the person's own
 *             (fetchBase): the set then says baseLeftOut. A server without this sends them all the same.
 *   needed:   with base: false, a spot's profile only for the event it is kept for (event-spots.js), the other empty.
 *             A server without this, or with an older shortlist, sends both.
 *   days:     only the directions the Sun passes on these dates (ISO, inclusive), a tenth of the download or less, for
 *             a place's first visit; the set's `window` repeats them (none: it is whole, from a server without this).
 *   stale:    where the server is computing this place again after a change of its method, the horizon from before it, at
 *             once, instead of HorizonPendingError: the set then says `outdated` (and terrainOf gives its own terrain).
 *             Ask again without it for the new one. Left out for places that have none, and by servers without this.
 *   version:  any string, sent as &v=; the server ignores it, but a new value is a new URL, so browsers
 *             re-fetch instead of using a cached copy (horizons are cached for up to 30 days). Change it
 *             when the server's terrain data changes (fetchTerrainVersion tells when it has, per place).
 */

const cache = new Map();

/**
 * @param {string} baseUrl the server root, e.g. 'https://example.org/refraction'
 * @param {number | null} lat @param {number | null} lon (may be null with options.bbox: the box centre)
 * @param {HorizonOptions} [options]
 * @returns {Promise<import('./royzmanim-spa-corrections.js').HorizonSet>}
 */
export async function fetchHorizon(baseUrl, lat, lon, options = {}) {
	const q = horizonQuery(lat, lon, options);
	q.set('packed', '1');
	if (options.base === false) q.set('base', '0');
	if (options.needed) q.set('needed', '1');
	if (options.stale) q.set('stale', '1');
	if (options.days) {
		q.set('from', options.days.from);
		q.set('to', options.days.to);
	}
	const url = `${baseUrl.replace(/\/+$/, '')}/v1/horizon?${q}`;
	if (cache.has(url)) return cache.get(url);
	const p = getJson(url, options, 'horizon').then(unpackHorizonSet);
	cache.set(url, p);
	p.then(set => { if (set.outdated) cache.delete(url); }, () => cache.delete(url));
	return p;
}

/**
 * A horizon as the server's packed=1 sends it (its horizon_pack.py says how), as the set it was made from: each column
 * holds one field as whole numbers, each the difference from the one before in its profile. A set from a server
 * without that form is returned as it is.
 * @param {any} j @returns {any}
 */
export function unpackHorizonSet(j) {
	if (j?.packed === undefined) return j;
	if (j.packed !== 1) throw new Error(`a horizon in an unknown form (${j.packed})`);
	const { packed: _form, columns, points: heads, ...set } = j;
	const points = heads.map((/** @type {any} */ p) => ({ ...p }));
	let profile = 0;
	for (const event of ['sunrise', 'sunset']) {
		/** @param {string} name @returns {number[]} */
		const column = name => columns[`${event}.${name}`];
		const az = column('azimuth'), km = column('distance'), m = column('height'), has = column('hasFloor'), floors = column('floor');
		let i = 0, f = 0;
		const pairs = ['alternates', 'baseCandidates'].filter(key => column(`${key}.count`))
			.map(key => ({ key, count: column(`${key}.count`), km: column(`${key}.distance`), m: column(`${key}.height`), at: 0 }));
		for (const p of points) {
			const n = columns.count[profile++], entries = new Array(n);
			let a = 0, d = 0, h = 0, fl = 0;
			for (let k = 0; k < n; k++, i++) {
				/** @type {any} */
				const e = { azimuthDeg: (a += az[i]) / 100, distanceKm: (d += km[i]) / 1000, heightM: (h += m[i]) / 10 };
				if (has[i]) e.floorM = (fl += floors[f++]) / 10;
				for (const c of pairs) {
					if (!c.count[i]) continue;                 // 0: no such field; else the number of pairs + 1
					const list = new Array(c.count[i] - 1);
					let x = 0, y = 0;
					for (let g = 0; g < list.length; g++, c.at++) list[g] = [(x += c.km[c.at]) / 1000, (y += c.m[c.at]) / 10];
					e[c.key] = list;
				}
				entries[k] = e;
			}
			p[event] = entries;
		}
	}
	if (set.hasBase && !columns['sunrise.baseCandidates.count']) set.baseLeftOut = true;
	return { ...set, points };
}

/**
 * The base level's candidates for one place and one eye (/v1/base), with no horizon: a horizon's candidates are
 * chosen for its vantage spots' eyes (their ground + eyeM), while the elevated times are measured from the
 * person's own height, so the calculator asks for theirs. The answer is a set with one point (`height` the eye
 * asked for, `ground` the ground there), whose `sunrise` / `sunset` entries lie on every multiple of the server's
 * azimuth step (0.5 degrees) over 0-180 and 180-360 degrees, each with its `baseCandidates`; `terrain.base` names
 * the base settings, as a horizon's does. The first request near a place can fail with HorizonPendingError while
 * the server builds the base surface (seconds).
 * @param {string} baseUrl @param {number} lat @param {number} lon
 * @param {number} heightM the eye's height above sea level (required: the server assumes none)
 * @param {{ version?: string, fetch?: typeof fetch, signal?: AbortSignal }} [options] version: as fetchHorizon's
 * @returns {Promise<{ mode: 'base', points: any[], terrain?: { base?: string | null } }>}
 */
export async function fetchBase(baseUrl, lat, lon, heightM, options = {}) {
	if (!Number.isFinite(heightM)) throw new Error('fetchBase needs the eye\'s height');
	const q = new URLSearchParams({ lat: lat.toFixed(6), lon: lon.toFixed(6), height: String(heightM) });
	if (options.version) q.set('v', options.version);
	const url = `${baseUrl.replace(/\/+$/, '')}/v1/base?${q}`;
	if (cache.has(url)) return cache.get(url);
	const p = getJson(url, options, 'base level');
	cache.set(url, p);
	p.catch(() => cache.delete(url));
	return p;
}

/**
 * What the server would build a horizon with this query from, without computing it (/v1/terrain-version):
 * compare it with a stored horizon's (terrainOf) to tell whether that one is out of date. Same arguments
 * as fetchHorizon / fetchHorizonForArea (pass area: true for the latter's).
 * @param {string} baseUrl @param {number | null} lat @param {number | null} lon @param {HorizonOptions} [options]
 * @returns {Promise<TerrainVersion>}
 */
export function fetchTerrainVersion(baseUrl, lat, lon, options = {}) {
	const { version, outline, ...rest } = options;
	return getJson(`${baseUrl.replace(/\/+$/, '')}/v1/terrain-version?${horizonQuery(lat, lon, rest)}`, options, 'terrain version');
}

/**
 * A horizon's terrain, as /v1/terrain-version gives it: `layers` the bare-earth sources' signature (null
 * without terrain.layers), `fine` the fine near-range terrain's version where it covers the place (null where
 * it doesn't, or is off). Both change only when the server's terrain there changes. `algo`: the version of the
 * server's horizon algorithm (2 from October 2026: alternate points; absent from older servers and horizons: 1).
 * `boundary`: which outline an official area's spots were looked for inside (absent from servers that searched its box).
 * @typedef {{ fine: string | null, layers: string | null, algo?: number | null, base?: string | null, boundary?: string | null }} TerrainVersion
 */

/**
 * The terrain a horizon set was built from (see TerrainVersion).
 * @param {any} set a horizon set as fetchHorizon returned it
 * @returns {TerrainVersion}
 */
export function terrainOf(set) {
	const fine = set?.terrain?.fine;
	return { fine: fine ? (fine.version ?? fine.signature ?? null) : null, layers: set?.terrain?.layers ?? null,
		algo: set?.terrain?.algo ?? 1, base: set?.terrain?.base ?? null, boundary: set?.terrain?.boundary ?? null };
}

/** @param {TerrainVersion} a @param {TerrainVersion} b */
export function sameTerrain(a, b) {
	return (a.fine ?? null) === (b.fine ?? null) && (a.layers ?? null) === (b.layers ?? null)
		&& (a.algo ?? 1) === (b.algo ?? 1) && (a.base ?? null) === (b.base ?? null)
		&& (a.boundary ?? null) === (b.boundary ?? null);
}

/**
 * A place's first horizon, still being computed: the server answers within its time limit (a first horizon can
 * take minutes while its elevation tiles are built) with 503 and `computing`, and carries on. Ask again after
 * `retryAfterS` seconds: the request joins the same computation, and once it is done the answer is immediate.
 * `etaS` is the server's estimate of the time left (null from servers without one), from `work`: the 1" tiles
 * still to download or build, the fine chunks still to build and the spots to search.
 */
export class HorizonPendingError extends Error {
	/**
	 * @param {string} message @param {number} retryAfterS @param {number | null} [etaS]
	 * @param {{ tiles: number, fineChunks: number, spots: number } | null} [work]
	 */
	constructor(message, retryAfterS, etaS = null, work = null) {
		super(message);
		this.name = 'HorizonPendingError';
		this.retryAfterS = retryAfterS;
		this.etaS = etaS;
		this.work = work;
	}
}

/** @param {string} url @param {{ fetch?: typeof fetch, signal?: AbortSignal }} options @param {string} what */
async function getJson(url, options, what) {
	const doFetch = options.fetch ?? globalThis.fetch;
	const r = await doFetch(url, { signal: options.signal });
	if (!r.ok) {
		let msg = `HTTP ${r.status}`, body = null;
		try { body = await r.json(); msg = body.error ?? msg; } catch { /* not JSON */ }
		if (r.status === 503 && body?.computing)
			throw new HorizonPendingError(`${what}: ${msg}`, Number(body.retryAfterS) > 0 ? Number(body.retryAfterS) : 15,
				Number(body.etaS) > 0 ? Number(body.etaS) : null, body.work ?? null);
		throw new Error(`${what} request failed: ${msg}`);
	}
	return r.json();
}

/** @param {number | null} lat @param {number | null} lon @param {HorizonOptions} options */
function horizonQuery(lat, lon, options) {
	const q = new URLSearchParams();
	if (lat != null && lon != null) { q.set('lat', lat.toFixed(6)); q.set('lon', lon.toFixed(6)); }
	if (options.area) {
		if (lat == null || lon == null) throw new Error('fetchHorizon with area needs lat/lon');
		q.set('area', 'auto');
	} else if (options.bbox) {
		const b = Array.isArray(options.bbox) ? options.bbox
			: [options.bbox.south, options.bbox.west, options.bbox.north, options.bbox.east];
		q.set('bbox', b.map(v => v.toFixed(6)).join(','));
	} else if (lat == null || lon == null) throw new Error('fetchHorizon needs lat/lon or a bbox');
	if (options.radiusKm) q.set('radius_km', String(options.radiusKm));
	if (options.gridM != null) q.set('grid_m', String(options.gridM));
	if (options.eyeM != null) q.set('eye', String(options.eyeM));
	if (options.heightM != null) q.set('height', String(options.heightM));
	if (options.minKm != null) q.set('min_km', String(options.minKm));
	if (options.moon) q.set('moon', '1');
	if (options.outline) q.set('outline', '1');
	if (options.version) q.set('v', options.version);
	return q;
}

/**
 * Vantage search over a bounding box (e.g. a neighbourhood's); same as fetchHorizon(baseUrl, null, null, { bbox }).
 * @param {string} baseUrl @param {BoundingBox | [number, number, number, number]} bbox [south, west, north, east]
 * @param {Omit<HorizonOptions, 'bbox' | 'radiusKm' | 'heightM'>} [options]
 */
export function fetchHorizonForBox(baseUrl, bbox, options = {}) {
	return fetchHorizon(baseUrl, null, null, { ...options, bbox });
}

/**
 * Vantage search over the official area (neighbourhood, village, city) containing the point; the server
 * picks the area, so the client needs no boundary data. Same as fetchHorizon(baseUrl, lat, lon, { area: true }).
 * Pass radiusKm / heightM for the fallback used where no area is known.
 * @param {string} baseUrl @param {number} lat @param {number} lon
 * @param {Omit<HorizonOptions, 'bbox' | 'area'>} [options]
 * @returns {Promise<import('./royzmanim-spa-corrections.js').HorizonSet & { area: AreaInfo | null, areaNote?: string }>}
 */
export function fetchHorizonForArea(baseUrl, lat, lon, options = {}) {
	// the server adds `area` (and `areaNote`) when called with area=auto
	return /** @type {Promise<any>} */ (fetchHorizon(baseUrl, lat, lon, { ...options, area: true }));
}

/**
 * One direction of the composite moon horizon. Its geometric elevation, seen from the reference point
 * (MoonHorizon.lat / lon), is geometricElevation(observerM, heightM, distanceKm) - tiltDeg.
 * @typedef {{ azimuthDeg: number, distanceKm: number, heightM: number, observerM: number, tiltDeg: number }} MoonHorizonEntry
 * @typedef {{ lat: number, lon: number, percentile: number, spots: number, spotsUsed: number,
 *             moonrise: MoonHorizonEntry[], moonset: MoonHorizonEntry[] }} MoonHorizon
 */

/**
 * @typedef {{ id: string, name: string, kind: string, level: number, source: string, places: string[],
 *             bbox: [number, number, number, number], radiusKm: number, polygons?: number[][][] }} AreaInfo
 *   bbox: [south, west, north, east].
 *   polygons: the area's outline (asked with `outline`): polygons, each a list of rings (outer ring first, then
 *     holes), each ring a flat [lon, lat, lon, lat, ...] list, as the server's areas.py stores them; a point is
 *     inside by the even-odd rule over all of a polygon's rings (areaContains).
 */

/**
 * Whether a point lies in an area: inside its outline where it has one (`polygons`, as the server's areas.py
 * tests it: even-odd over each polygon's rings), else inside its bounding box.
 * @param {Pick<AreaInfo, 'bbox'> & { polygons?: number[][][] | null }} area @param {number} lat @param {number} lon
 */
export function areaContains(area, lat, lon) {
	const b = area.bbox;
	if (Array.isArray(b) && b.length === 4 && !(lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3])) return false;
	if (!Array.isArray(area.polygons) || !area.polygons.length) return Array.isArray(b) && b.length === 4;
	return area.polygons.some(rings => {
		let inside = false;
		for (const r of rings) {
			for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
				const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
				if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
			}
		}
		return inside;
	});
}

/**
 * The visible point the set was computed for (radiusKm 0), as plain fields - e.g. to build the
 * GeoLocation with the server's ground height: new GeoLocation(name, lat, lon, horizonHeight(set), tz).
 * @param {import('./royzmanim-spa-corrections.js').HorizonSet} set
 */
export function horizonHeight(set) {
	return set.points[0]?.height;
}
