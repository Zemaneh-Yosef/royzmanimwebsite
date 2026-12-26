// @ts-check
/**
 * netz-air.js — the forecast for the visible sunrise: along the path from the vantage point each day's netz is seen from
 * (netz-points.js), which can be kilometres from the person. The day's other times keep the air of the person's own place.
 * Everyone in an area has the same points, so the same air; refraction-data.js stores it with the area's horizon.
 */

import { createOpenMeteoNetzAtmosphere } from "./open-meteo-path.js";
import { requestNetzPoints } from "./visible-horizon-client.js";
import { terrainOf } from "./horizon-client.js";
import { eventSpots } from "./event-spots.js";

/** @typedef {import("../core/refraction-snapshot.js").Horizon} Horizon */
/** @typedef {import("../core/refraction-snapshot.js").ProviderSnapshot} ProviderSnapshot */
/** @typedef {import("../core/refraction-snapshot.js").AtmosphereProvider} AtmosphereProvider */
/** @typedef {import("./netz-points.js").NetzPoints} NetzPoints */
/**
 * @typedef {{ horizon: string, through: string, points: NetzPoints }} KnownPoints
 *   horizon: which horizon set they are of (horizonStamp); through: the last date looked at (ISO)
 */
/**
 * @typedef {KnownPoints & { fetchedAt: number, table: ProviderSnapshot }} NetzAir
 *   table: the air by date ("YYYY-MM-DD|netz")
 */

/** As auto-atmosphere.js's for the path profiles: a model not asked for in a while takes 30-50 s to answer */
const TIMEOUT_MS = 60000;

/** What tells one horizon set from another: its area, its terrain's version and its points. @param {Horizon} h */
export const horizonStamp = (h) => JSON.stringify([h.area?.id ?? null, terrainOf(h), h.points.length, h.points[0]?.lat, h.points[0]?.lon]);

/** @param {NetzPoints[string]} p */
const sameSpot = (p) => `${p.lat},${p.lon}`;

/**
 * Where each date's netz is seen from: the known ones, and the rest found now (in the page's worker where there is one).
 * @param {Horizon} horizon @param {number} lat @param {number} lon @param {string[]} dates ISO, in order
 * @param {KnownPoints | null} known
 * @returns {Promise<KnownPoints>}
 */
export async function findNetzPoints(horizon, lat, lon, dates, known) {
	const stamp = horizonStamp(horizon);
	const kept = known?.horizon === stamp ? known : null;
	const missing = dates.filter(d => !kept || (!kept.points[d] && d > kept.through));
	/** @type {NetzPoints} */
	let found = {};
	if (missing.length) {
		// only what a sunrise is traced with: the set is copied to the worker
		const set = /** @type {Horizon} */ ({ mode: horizon.mode, params: horizon.params, fullHorizons: horizon.fullHorizons,
			window: horizon.window, terrain: horizon.terrain,
			points: eventSpots(horizon, "sunrise").map(({ lat, lon, height, ground, sunrise, wins, lowest }) => ({ lat, lon, height, ground, sunrise, wins, lowest })) });
		const here = async () => (await import("./netz-points.js")).netzPoints(set, lat, lon, missing);
		found = typeof Worker === "undefined" ? await here() : await requestNetzPoints(set, lat, lon, missing).catch(here);
	}
	/** @type {NetzPoints} */
	const points = {};
	for (const d of dates) {
		const p = found[d] ?? kept?.points[d];
		if (p) points[d] = p;
	}
	return { horizon: stamp, through: dates[dates.length - 1], points };
}

/**
 * Download netz's air for the dates that have a point.
 * @param {KnownPoints} known
 * @param {import("./open-meteo-path.js").PathOptions} openMeteo
 * @returns {Promise<{ air: NetzAir, problem: Error | null } | null>} null: no date has one. problem: what is missing from it
 */
export async function fetchNetzAir(known, openMeteo) {
	/** @type {Map<string, { lat: number, lon: number, groundM: number, dates: Temporal.PlainDate[] }>} */
	const spots = new Map();
	for (const [date, p] of Object.entries(known.points)) {
		const key = sameSpot(p);
		if (!spots.has(key)) spots.set(key, { lat: p.lat, lon: p.lon, groundM: p.ground, dates: [] });
		/** @type {{ dates: Temporal.PlainDate[] }} */ (spots.get(key)).dates.push(Temporal.PlainDate.from(date));
	}
	if (!spots.size) return null;
	const fetchedAt = Date.now();
	const atm = await createOpenMeteoNetzAtmosphere([...spots.values()], {
		fetch: (url, init = {}) => fetch(url, typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) } : init),
		...openMeteo });
	/** @type {ProviderSnapshot} */
	const table = {};
	for (const date of Object.keys(known.points)) {
		const spec = atm.netz(Temporal.PlainDate.from(date));
		if (spec) table[`${date}|netz`] = spec;
	}
	return { air: { ...known, fetchedAt, table }, problem: atm.lastError };
}

/**
 * A place's air with netz's own beside it.
 * @param {AtmosphereProvider} provider @param {...(NetzAir | null | undefined)} airs the first that has the date is used
 * @returns {AtmosphereProvider}
 */
export function withNetzAir(provider, ...airs) {
	const tables = airs.filter(a => !!a).map(a => /** @type {NetzAir} */ (a).table);
	if (!tables.length) return provider;
	/** @type {AtmosphereProvider} */
	const both = (date, event, geo) => provider(date, event, geo);
	both.netz = (date) => {
		const key = `${date.withCalendar("iso8601").toString({ calendarName: "never" })}|netz`;
		for (const t of tables) if (t[key]) return t[key];
		return null;
	};
	return both;
}
