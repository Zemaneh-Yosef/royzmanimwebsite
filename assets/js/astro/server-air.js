// @ts-check
/**
 * server-air.js — the forecast's air for a place, and for its area's netz, ready made: one request to our own server
 * (tools/air-server, which runs these same modules beside its copy of the weather models), instead of the ground heights,
 * the forecasts and the sea temperatures it is made of.
 *
 * Off with open-meteo-server.js's address. Whatever is wrong with an answer (none, another AIR_VERSION, days missing) it is
 * null, and the air is put together here as without it. Not asked for humidity (an option): our copy of the models has none.
 */

import { AIR_VERSION } from "./open-meteo-path.js";
import { ask, noteOpenMeteoServerStatus, openMeteoServerStatus, openMeteoServerUp, openMeteoServerUrl } from "./open-meteo-server.js";

/** @typedef {import("../core/refraction-snapshot.js").ProviderSnapshot} ProviderSnapshot */
/**
 * The answer (GET <server>/v1/air?latitude=&longitude=[&sea=1]).
 * @typedef {{ version: number, through: string, status: import("./open-meteo-server.js").ServerStatus,
 *             place: { model: string, fallbackModel: string | null, cell: [number, number] | null, table: ProviderSnapshot },
 *             netz: import("./netz-air.js").NetzAir | null }} AirAnswer
 *   through: the last day (ISO); status: runs.json; netz: null when the area's vantage points aren't known there yet (the first to ask)
 */
/**
 * @typedef {{ place: { provider: import("../core/refraction-snapshot.js").AtmosphereProvider, model: string, fallbackModel: string | null,
 *                      cell: [number, number] | null, lastError: null, refresh: () => Promise<void> },
 *             netz: import("./netz-air.js").NetzAir | null }} ServerAir place: as createOpenMeteoPathAtmosphere's
 */

/**
 * @param {number} lat @param {number} lon
 * @param {{ humidity?: boolean, seaSurface?: boolean, through: string }} options through: the last day wanted (ISO)
 * @returns {Promise<ServerAir | null>} never rejects
 */
export async function requestServerAir(lat, lon, options) {
	if (options.humidity || !openMeteoServerUrl() || !openMeteoServerUp() || globalThis.navigator?.onLine === false) return null;
	const url = `${openMeteoServerUrl()}/v1/air?latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}`
		+ (options.seaSurface ? "&sea=1" : "");
	const load = async () => {
		/** @type {AirAnswer} */
		const a = await ask(fetch, url);
		if (a.version !== AIR_VERSION || !(a.through >= options.through) || !a.place?.table) throw new Error("another version's air");
		noteOpenMeteoServerStatus(a.status);
		return a;
	};
	try {
		// a server that hangs: its status, given up on much sooner than an answer, says so
		let answer = await Promise.race([load(), openMeteoServerStatus().then(s => s ? new Promise(() => {}) : Promise.reject(new Error("out of reach")))]);
		return {
			place: {
				provider: (date, event) => answer.place.table[`${date.withCalendar("iso8601").toString({ calendarName: "never" })}|${event}`] ?? null,
				model: answer.place.model, fallbackModel: answer.place.fallbackModel, cell: answer.place.cell, lastError: null,
				refresh: async () => { answer = await load(); },
			},
			netz: answer.netz,
		};
	} catch {
		return null;
	}
}
