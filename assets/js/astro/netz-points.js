// @ts-check
/**
 * netz-points.js — which vantage point of an area each day's netz is seen from, for the forecast there (netz-air.js).
 * In standard air: the forecast isn't known yet, and everyone in the area gets the same point whatever they downloaded.
 * Runs in the page's shared worker (visible-horizon-worker.js), or here where there is none.
 */

import { GeoLocation } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import ROYSPACalculator from "./royzmanim-spa-corrections.js";

/** @typedef {{ lat: number, lon: number, ground: number }} NetzPoint ground: the height of the ground there, m */
/** @typedef {Record<string, NetzPoint>} NetzPoints by ISO date (none: no sunrise is seen that day) */

/**
 * @param {import("../core/refraction-snapshot.js").Horizon} horizon @param {number} lat @param {number} lon the place
 * @param {string[]} dates ISO
 * @returns {Promise<NetzPoints>}
 */
export async function netzPoints(horizon, lat, lon, dates) {
	const calc = new ROYSPACalculator();
	// days by the place's own noon, as the forecast counts them (open-meteo-path.js eventTime). Etc/GMT's signs are reversed
	const hours = Math.round(lon / 15);
	const geo = new GeoLocation("", lat, lon, 0, hours === 0 ? "UTC" : `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`);
	calc.configureForLocation(geo);
	/** @type {NetzPoints} */
	const out = {};
	for (const date of dates) {
		const p = calc.getNetzPoint(Temporal.PlainDate.from(date), geo, horizon, { inversionCorrection: true });
		if (p) out[date] = { lat: p.lat, lon: p.lon, ground: p.ground };
		// one day takes up to a tenth of a second or so: let the page (or the worker's messages) in between
		await new Promise(resolve => setTimeout(resolve, 0));
	}
	return out;
}
