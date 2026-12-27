// @ts-check
/**
 * netz-air.js — the forecast for the visible sunrise and sunset: along the path from the vantage point each day's is seen
 * from (netz-points.js), which can be kilometres from the person. The day's other times keep the air of the person's own place.
 * Everyone in an area has the same points, so the same air; refraction-data.js stores it with the area's horizon.
 */

import { createOpenMeteoSpotsAtmosphere } from "./open-meteo-path.js";
import { requestNetzPoints } from "./visible-horizon-client.js";
import { terrainOf } from "./horizon-client.js";
import { eventSpots } from "./event-spots.js";
import { OWN_AIR } from "../core/refraction-snapshot.js";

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
 *   table: the air by date ("YYYY-MM-DD|netz", "YYYY-MM-DD|shkiya")
 */

/** As auto-atmosphere.js's for the path profiles: a model not asked for in a while takes 30-50 s to answer */
const TIMEOUT_MS = 60000;

/** What tells one horizon set from another: its area, its terrain's version and its points. @param {Horizon} h */
export const horizonStamp = (h) => JSON.stringify([h.area?.id ?? null, terrainOf(h), h.points.length, h.points[0]?.lat, h.points[0]?.lon]);

/** The date of a key in NetzPoints. @param {string} key */
const dayOf = (key) => Temporal.PlainDate.from(key.slice(0, key.indexOf("|")));

/** @param {NetzPoints[string]} p */
const sameSpot = (p) => `${p.lat},${p.lon}`;

/**
 * Where each date's netz and shkiya are seen from: the known ones, and the rest found now (in the page's worker where there is one).
 * @param {Horizon} horizon @param {number} lat @param {number} lon @param {string[]} dates ISO, in order
 * @param {KnownPoints | null} known
 * @returns {Promise<KnownPoints>}
 */
export async function findNetzPoints(horizon, lat, lon, dates, known) {
	const stamp = horizonStamp(horizon);
	const kept = known?.horizon === stamp ? known : null;
	const missing = dates.filter(d => !kept || d > kept.through);
	/** @type {NetzPoints} */
	let found = {};
	if (missing.length) {
		// only what they are traced with: the set is copied to the worker
		const rise = new Set(eventSpots(horizon, "sunrise")), set_ = new Set(eventSpots(horizon, "sunset"));
		const set = /** @type {Horizon} */ ({ mode: horizon.mode, params: horizon.params, fullHorizons: horizon.fullHorizons,
			window: horizon.window, terrain: horizon.terrain,
			points: horizon.points.filter(p => rise.has(p) || set_.has(p)).map(p => ({ lat: p.lat, lon: p.lon, height: p.height, ground: p.ground,
				sunrise: rise.has(p) ? p.sunrise : [], sunset: set_.has(p) ? p.sunset : [], wins: p.wins, lowest: p.lowest })) });
		const here = async () => (await import("./netz-points.js")).netzPoints(set, lat, lon, missing);
		found = typeof Worker === "undefined" ? await here() : await requestNetzPoints(set, lat, lon, missing).catch(here);
	}
	/** @type {NetzPoints} */
	const points = {};
	for (const d of dates)
		for (const name of Object.keys(OWN_AIR)) {
			const key = `${d}|${name}`, p = found[key] ?? kept?.points[key];
			if (p) points[key] = p;
		}
	return { horizon: stamp, through: dates[dates.length - 1], points };
}

/**
 * Download netz's and shkiya's air for the dates that have a point.
 * @param {KnownPoints} known
 * @param {import("./open-meteo-path.js").PathOptions} openMeteo
 * @returns {Promise<{ air: NetzAir, problem: Error | null } | null>} null: no date has one. problem: what is missing from it
 */
export async function fetchNetzAir(known, openMeteo) {
	if (!Object.keys(known.points).length) return null;
	const fetchedAt = Date.now();
	/** cells one of them asked for serve the other too */
	const shared = openMeteo.shared ?? new Map();
	/** @type {ProviderSnapshot} */
	const table = {};
	/** @param {string} name @param {'sunrise' | 'sunset'} event @returns {Promise<Error | null>} */
	const load = async (name, event) => {
		/** @type {Map<string, { lat: number, lon: number, groundM: number, dates: Temporal.PlainDate[] }>} */
		const spots = new Map();
		const days = Object.entries(known.points).filter(([key]) => key.endsWith(`|${name}`));
		for (const [key, p] of days) {
			const at = sameSpot(p);
			if (!spots.has(at)) spots.set(at, { lat: p.lat, lon: p.lon, groundM: p.ground, dates: [] });
			/** @type {{ dates: Temporal.PlainDate[] }} */ (spots.get(at)).dates.push(dayOf(key));
		}
		if (!spots.size) return null;
		const atm = await createOpenMeteoSpotsAtmosphere([...spots.values()], event, {
			fetch: (url, init = {}) => fetch(url, typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) } : init),
			...openMeteo, shared });
		for (const [key] of days) {
			const spec = atm.ofDay(dayOf(key));
			if (spec) table[key] = spec;
		}
		return atm.lastError;
	};
	const done = await Promise.allSettled(Object.entries(OWN_AIR).map(([name, event]) => load(name, event)));
	const problems = done.map(d => d.status === "rejected" ? d.reason : d.value);
	// one of them can do without the other
	if (!Object.keys(table).length && done.some(d => d.status === "rejected")) throw problems.find(Boolean);
	return { air: { ...known, fetchedAt, table }, problem: problems.find(Boolean) ?? null };
}

/**
 * A place's air with netz's and shkiya's own beside it.
 * @param {AtmosphereProvider} provider @param {...(NetzAir | null | undefined)} airs the first that has the date is used
 * @returns {AtmosphereProvider}
 */
export function withNetzAir(provider, ...airs) {
	const tables = airs.filter(a => !!a).map(a => /** @type {NetzAir} */ (a).table);
	if (!tables.length) return provider;
	/** @type {AtmosphereProvider} */
	const both = (date, event, geo) => provider(date, event, geo);
	/** @param {string} name @returns {(date: Temporal.PlainDate) => ProviderSnapshot[string] | null} */
	const own = (name) => (date) => {
		const key = `${date.withCalendar("iso8601").toString({ calendarName: "never" })}|${name}`;
		for (const t of tables) if (t[key]) return t[key];
		return null;
	};
	return Object.assign(both, { netz: own("netz"), shkiya: own("shkiya") }, provider.monthly && { monthly: provider.monthly });
}
