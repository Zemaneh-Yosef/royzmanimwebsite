// @ts-check
/**
 * netz-points.js — which vantage point of an area each day's visible sunrise (netz) and sunset (shkiya) is seen from, for
 * the forecast there (netz-air.js).
 * In standard air: the forecast isn't known yet, and everyone in the area gets the same point whatever they downloaded.
 * Runs in the page's shared worker (visible-horizon-worker.js), or here where there is none.
 */

import { GeoLocation } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import ROYSPACalculator from "./royzmanim-spa-corrections.js";
import { OWN_AIR } from "../core/refraction-snapshot.js";

/** @typedef {{ lat: number, lon: number, ground: number }} NetzPoint ground: the height of the ground there, m */
/** @typedef {Record<string, NetzPoint>} NetzPoints by ISO date and OWN_AIR's name, "2026-12-27|netz" (none: it isn't seen that day) */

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
		for (const [name, event] of /** @type {[string, "sunrise" | "sunset"][]} */ (Object.entries(OWN_AIR))) {
			const p = calc.getVisiblePoint(Temporal.PlainDate.from(date), geo, horizon, event, { inversionCorrection: true });
			if (p) out[`${date}|${name}`] = { lat: p.lat, lon: p.lon, ground: p.ground };
			// one takes up to a tenth of a second or so: let the page (or the worker's messages) in between
			await new Promise(resolve => setTimeout(resolve, 0));
		}
	}
	return out;
}
