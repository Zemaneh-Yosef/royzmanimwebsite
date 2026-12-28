// @ts-check
/**
 * print/sunrise-worker.js — traces the visible sunrises of one place, a few days per task (see print/sunrises.js).
 *
 * Messages:
 *   → PlaceMessage          once, before any task
 *   → string[]              the ISO dates of a task
 *   ← { sunrises }          epoch ms per date (sunriseKey); a day whose calculation failed is left out
 *   ← { error }
 */

import { traceVisibleSunrise, sunriseKey } from "../core/ROYZmanim.js";
import { providerFromSnapshot } from "../core/refraction-snapshot.js";
import { zemanimConfigFrom } from "../core/zmanimSettings.js";
import { GeoLocation } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { loadWorkerPolyfills } from "../misc/worker-polyfills.js";

/**
 * full: also the sunrise of the whole disk (testSunriseHBWorking).
 * @typedef {{ type: 'place', geo: [string, number, number, number, string], zemanim: import("../core/zmanimSettings.js").ZemanimOptions,
 *   tableJson: string, normals: import("../core/refraction-snapshot.js").Normals | null,
 *   horizon: import("../core/refraction-snapshot.js").Horizon, full: boolean }} PlaceMessage
 */

/** @type {{ geo: GeoLocation, config: import("../core/ROYZmanim.js").ZemanimConfig, full: boolean } | null} */
let place = null;

addEventListener("message", async (/** @type {MessageEvent<PlaceMessage | string[]>} */ { data }) => {
	try {
		if (!Array.isArray(data)) {
			place = {
				geo: new GeoLocation(...data.geo),
				config: zemanimConfigFrom(data.zemanim,
					{ atmosphereProvider: providerFromSnapshot(JSON.parse(data.tableJson), data.normals), horizon: data.horizon }),
				full: data.full
			};
			return;
		}
		await loadWorkerPolyfills();
		if (!place) throw new Error("No place was sent");
		/** @type {import("../core/ROYZmanim.js").Sunrises} */
		const sunrises = {};
		for (const iso of data) {
			const date = Temporal.PlainDate.from(iso);
			for (const full of place.full ? [false, true] : [false]) {
				try {
					sunrises[sunriseKey(date, full)] = traceVisibleSunrise(place.config, place.geo, date, full);
				} catch (e) {
					// left out: the worker that needs the day tries it, and falls back as it always did
					console.error("Visible sunrise failed for", iso, e);
				}
			}
		}
		postMessage({ sunrises });
	} catch (err) {
		console.error(err);
		postMessage({ error: err instanceof Error ? (err.stack || err.message) : String(err) });
	}
});
