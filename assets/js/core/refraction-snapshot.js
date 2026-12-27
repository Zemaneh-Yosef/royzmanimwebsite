// @ts-check
/**
 * refraction-snapshot.js — the worker-safe half of the refraction plumbing.
 *
 * No network, no localStorage, and its only import is royzmanim-spa-corrections.js (which ROYZmanim.js
 * loads anyway), so a print worker importing this pulls in nothing extra. The fetching side, with the
 * forecast modules, lives in refraction-data.js and runs on the main thread only.
 */

import { chainProviders, monthlyClimate } from "../astro/royzmanim-spa-corrections.js";

/** @typedef {import("../astro/royzmanim-spa-corrections.js").AtmosphereSpec} AtmosphereSpec */
/** @typedef {import("../astro/royzmanim-spa-corrections.js").HorizonSet} HorizonSet */
/** @typedef {import("../astro/royzmanim-spa-corrections.js").VisibleOptions} VisibleOptions */
/** @typedef {import("../astro/horizon-client.js").AreaInfo} AreaInfo */
/** @typedef {import("../astro/horizon-client.js").MoonHorizon} MoonHorizon */
/** @typedef {'sunrise'|'sunset'} SolarEvent */

/**
 * What ROYSPACalculator.setAtmosphereProvider accepts. netz, shkiya: the air at the vantage point the day's visible sunrise
 * (sunset) is seen from, for that one alone (null, or not there: the same as the day's others). monthly: the place's monthly
 * averages alone, without any day's weather (not there: none at hand).
 * @typedef {((date: Temporal.PlainDate, event: SolarEvent, geo?: import('../../libraries/kosherZmanim/kosher-zmanim.js').GeoLocation) => AtmosphereSpec | null | undefined)
 *           & { monthly?: AtmosphereProvider,
 *               netz?: (date: Temporal.PlainDate) => AtmosphereSpec | null | undefined,
 *               shkiya?: (date: Temporal.PlainDate) => AtmosphereSpec | null | undefined }} AtmosphereProvider
 */

/**
 * moon: the composite moonrise / moonset horizon, when it was asked for (loadRefraction's moon option).
 * outdated: from before the server's last change of method, until it has computed the new one (horizon-client.js stale).
 * @typedef {HorizonSet & { outdated?: boolean, area?: AreaInfo | null, areaNote?: string, moon?: MoonHorizon | null }} Horizon
 */
/** @typedef {{ minC: number[], meanC: number[], pressureMb?: number, heightM?: number, sunriseDewC?: number[], sunsetDewC?: number[] }} Normals */

/**
 * Provider results for a date range, keyed "YYYY-MM-DD|" and "sunrise", "sunset", "netz" or "shkiya".
 * Plain JSON: safe for postMessage and JSON.stringify.
 * @typedef {Record<string, AtmosphereSpec>} ProviderSnapshot
 */

/**
 * A provider built from monthly normals only: no network, available synchronously.
 * @param {Normals | null | undefined} normals
 * @returns {AtmosphereProvider | null}
 */
export function providerFromNormals(normals) {
	return normals ? monthlyClimate(normals) : null;
}

/** The air of its own a day's visible sunrise and sunset have (AtmosphereProvider), by name, and what each is of. */
export const OWN_AIR = /** @type {const} */ ({ netz: "sunrise", shkiya: "sunset" });

/**
 * ISO key for a date in any calendar.
 * @param {Temporal.PlainDate} date @param {SolarEvent | keyof typeof OWN_AIR} event
 */
function snapshotKey(date, event) {
	return `${date.withCalendar("iso8601").toString({ calendarName: "never" })}|${event}`;
}

/**
 * Evaluate a provider for every sunrise / sunset in a range and keep the plain results.
 * The result can be posted to a worker (the provider itself cannot: it is a closure).
 * @param {AtmosphereProvider} provider
 * @param {any} geo the GeoLocation the calculator will use (some providers read it)
 * @param {Temporal.PlainDate} from first date (any calendar)
 * @param {number} days
 * @returns {ProviderSnapshot}
 */
export function snapshotProvider(provider, geo, from, days) {
	/** @type {ProviderSnapshot} */
	const table = {};
	const start = from.withCalendar("iso8601");
	for (let i = 0; i < days; i++) {
		const date = start.add({ days: i });
		for (const event of /** @type {SolarEvent[]} */ (["sunrise", "sunset"])) {
			const spec = provider(date, event, geo);
			if (spec) table[snapshotKey(date, event)] = spec;
		}
		for (const own of /** @type {(keyof typeof OWN_AIR)[]} */ (Object.keys(OWN_AIR))) {
			const spec = provider[own]?.(date);
			if (spec) table[snapshotKey(date, own)] = spec;
		}
	}
	return table;
}

/**
 * Whether a snapshot carries humidity (dew points / relative humidity) anywhere.
 * @param {ProviderSnapshot | null | undefined} table
 */
export function snapshotHasHumidity(table) {
	for (const spec of Object.values(table ?? {})) {
		if ("path" in spec) {
			if (spec.path.some(p => (p.levels ?? []).some(l => Number.isFinite(l.td) || Number.isFinite(l.rh)))) return true;
		} else if (Number.isFinite(spec.dewPointC) || Number.isFinite(spec.relativeHumidity)) return true;
	}
	return false;
}

/**
 * Whether a snapshot has open water without a sea-surface temperature (fetched without them: see
 * loadRefraction's seaSurface).
 * @param {ProviderSnapshot | null | undefined} table
 */
export function snapshotLacksSeaTemperature(table) {
	for (const spec of Object.values(table ?? {}))
		if ("path" in spec && spec.path.some(p => p.water && !Number.isFinite(p.skinC))) return true;
	return false;
}

/**
 * Rebuild a provider inside a worker from a snapshot, falling back to the normals for dates outside it.
 * @param {ProviderSnapshot | null | undefined} table
 * @param {Normals | null | undefined} normals
 * @returns {AtmosphereProvider}
 */
export function providerFromSnapshot(table, normals) {
	/** @type {AtmosphereProvider} */
	const fromTable = (date, event) => table?.[snapshotKey(date, event)] ?? null;
	fromTable.netz = (date) => table?.[snapshotKey(date, "netz")] ?? null;
	fromTable.shkiya = (date) => table?.[snapshotKey(date, "shkiya")] ?? null;
	return chainProviders(fromTable, providerFromNormals(normals));
}

/**
 * Where the air behind a sunrise / sunset comes from, best first:
 *   'forecast-path'  weather-model temperature profiles along the line of sight (Open-Meteo, or the server's GFS run)
 *   'forecast-point' a forecast of one temperature at the observer (NWS / Open-Meteo, while the profiles are missing)
 *   'climatology'    the server's typical profiles for the date (past the forecast)
 *   'normals'        monthly average temperatures at the observer
 *   'standard'       no data: the default 34.48' refraction
 * @typedef {'forecast-path' | 'forecast-point' | 'climatology' | 'normals' | 'standard'} AtmosphereSource
 */

/**
 * @param {AtmosphereSpec | null | undefined} spec what the provider gave for the event
 * @returns {AtmosphereSource}
 */
export function atmosphereSourceOf(spec) {
	if (!spec) return 'standard';
	if ("path" in spec)
		// path-atmosphere.js keys the server's events "srv|<cycle or climatology source>|..."
		return spec.key?.startsWith("srv|climatology") ? 'climatology' : 'forecast-path';
	// a single temperature stored before specs carried their source is taken for the humbler one
	return spec.source === 'forecast' ? 'forecast-point' : 'normals';
}

/**
 * The air temperature at the observer in a spec: its one temperature, or the lowest level of the nearest profile.
 * @param {AtmosphereSpec | null | undefined} spec
 * @returns {number} NaN when there is none
 */
export function surfaceTemperatureOf(spec) {
	if (!spec) return NaN;
	if (!("path" in spec)) return spec.temperatureC;
	const near = spec.path.reduce((a, b) => b.distanceKm < a.distanceKm ? b : a, spec.path[0]);
	const lowest = (near?.levels ?? []).filter(l => Number.isFinite(l.t)).reduce((a, b) => !a || b.h < a.h ? b : a, null);
	return lowest?.t ?? NaN;
}
