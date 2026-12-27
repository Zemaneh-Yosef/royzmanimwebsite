// @ts-check

import { GeoLocation } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { ZemanFunctions, seedVisiblePlaceholders } from "../core/ROYZmanim.js";
import { zemanimOptionsFromConfig, zemanimConfigFrom } from "../core/zmanimSettings.js";
import WebsiteLimudCalendar from "../core/WebsiteLimudCalendar.js";
import { isInIsrael } from "../misc/israel.js";
import { languageTag } from "../misc/language.js";

/** How long loading the refraction code and reading the stored refraction data may take before the page goes on without it. */
const REFRACTION_CACHE_WAIT_MS = 4000;

/** Standard refraction: what the calculator uses until (or unless) better data is had. */
const STANDARD_REFRACTION = { atmosphereProvider: null, horizon: null, haze: null };

/**
 * The refraction code (place-refraction.js and the ~20 modules behind it), loaded on demand rather than
 * imported, so that one of those files failing to download (a TV on weak Wi-Fi) costs the screen its
 * refraction data rather than every module that imports this one. A failed load is asked for again next time.
 * @type {Promise<typeof import("../astro/place-refraction.js")> | null}
 */
let refractionModule = null;
function loadRefractionModule() {
	if (!refractionModule)
		refractionModule = import("../astro/place-refraction.js").catch((e) => {
			refractionModule = null;
			throw e;
		});
	return refractionModule;
}

/**
 * The visible-sunrise worker client (visible-sunrise-client.js), loaded on demand like the refraction code and
 * for the same reason. One per page, kept across soft reloads (refreshBase). With it the screen's main thread
 * never ray-traces a sunrise: each day a part of the screen asks for is split among the cores (as the apps do),
 * the screen shows the stored or estimated time meanwhile and draws itself again when the answers are in.
 * Only the days the screen's parts ask for are computed - nothing ahead - and they are kept between loads.
 * null: not loaded, not available (no module workers), or its worker failed; times are then computed here.
 * @type {import("../astro/visible-sunrise-client.js").default | null}
 */
let sunriseClient = null;
/** @type {Promise<typeof sunriseClient> | null} */
let sunriseClientLoad = null;
function loadSunriseClient() {
	if (!sunriseClientLoad)
		sunriseClientLoad = import("../astro/visible-sunrise-client.js")
			.then(({ default: VisibleSunriseClient }) =>
				(sunriseClient = new VisibleSunriseClient(answered, sunriseWorkerLost)))
			.catch(/** @returns {null} */ (e) => {
				// asked again on the next refreshBase
				console.warn("Visible sunrise worker unavailable; computing on the main thread", e);
				sunriseClientLoad = null;
				return null;
			});
	return sunriseClientLoad;
}

/** A day's visible sunrise came back. Draw once all asked days are in, rather than once per day. */
function answered() {
	if (!sunriseClient || sunriseClient.pending.size === 0)
		redrawAll();
}

/**
 * The worker failed (e.g. its file didn't load): drop it and compute here, as before there was a worker.
 * The next refreshBase tries the worker again. The calculator is rebuilt after the current task's code
 * (which may be buildZmanCalc itself, configuring the worker) has finished.
 */
function sunriseWorkerLost() {
	if (!sunriseClient)
		return;
	sunriseClient.terminate();
	sunriseClient = null;
	sunriseClientLoad = null;
	queueMicrotask(() => {
		zmanCalc = buildZmanCalc(currentRefraction);
		redrawAll();
	});
}

/** Every part of the screen that shows a time draws itself again (onZmanimUpdate). */
function redrawAll() {
	for (const render of zmanimListeners.values()) {
		try {
			render();
		} catch (e) {
			console.error("Redrawing the zemanim failed", e);
		}
	}
}

/**
 * @template T
 * @param {Promise<T>} promise @param {T} otherwise
 * @returns {Promise<T>} what `promise` gives, or `otherwise` after REFRACTION_CACHE_WAIT_MS
 */
function withinWait(promise, otherwise) {
	/** @type {Promise<T>} */
	const gaveUp = new Promise((resolve) => setTimeout(() => resolve(otherwise), REFRACTION_CACHE_WAIT_MS));
	return Promise.race([promise, gaveUp]);
}

/**
 * The calculator's refraction from what is stored, or standard refraction when nothing is stored, the code
 * can't be loaded, or either takes longer than REFRACTION_CACHE_WAIT_MS. Never rejects.
 * @param {number} lat @param {number} lon
 * @returns {Promise<import("../astro/place-refraction.js").Refraction>}
 */
function storedRefraction(lat, lon) {
	const stored = loadRefractionModule()
		.then(async (mod) => mod.refractionFromStored(await mod.readStoredRefraction(lat, lon)))
		.catch((e) => {
			console.error("Refraction code failed to load; using standard refraction", e);
			return STANDARD_REFRACTION;
		});
	return withinWait(stored, STANDARD_REFRACTION);
}

/** @typedef {{
    seconds: boolean;
    timeFormat: "h11" | "h12" | "h23" | "h24";
    language: "he" | "en" | "he-Latn";
    location: {
        name: string;
        lat: number;
        long: number;
        elevation: number;
        timezone: string;
    };
    calendarToggle: {
        rtKulah: boolean;
        tekufaMidpoint?: "hatzoth" | "arbitrary";
        tekufaCalc: "shemuel" | "adabaravah";
        forceSunSeasonal: boolean;
        elevation?: boolean;
        baseLevel?: boolean;
    },
    customTimes: {
        candleLighting: number,
        tzeithIssurMelakha: { minutes: number, degree?: number }
    },
    refraction?: Partial<import("../core/zmanimSettings.js").RefractionSettings>,
    schedule?: "manual" | {
        url: string;
        type: "excel" | "ini" | "json" | "toml";
        forUpcoming?: boolean;
        arrayBehavior: "return"|"newline"|"comma"
    }
}} ScheduleSettings */

/** @type {ScheduleSettings} */
let scheduleSettings;
/** @type {GeoLocation} */
let geoLocation;
/** @type {Temporal.ZonedDateTime} */
let currentZDT;
/** @type {WebsiteLimudCalendar} */
let jCal;
/** @type {ZemanFunctions} */
let zmanCalc;
/** The refraction zmanCalc was built from @type {import("../astro/place-refraction.js").Refraction} */
let currentRefraction = STANDARD_REFRACTION;
/** @type {[string | string[], options?: Intl.DateTimeFormatOptions]} */
let dtF;

/** @type {Map<string, () => void>} */
const zmanimListeners = new Map();
/** Counts refreshBase runs, so a download started by an earlier one can't replace a newer day's calculator. */
let baseGeneration = 0;

/**
 * Run `render` again whenever the zemanim change after the page first drew them (better refraction data
 * arrived from the network). `render` must be safe to run more than once: it should replace what it drew
 * the time before (and its timers), not add to it.
 * Keyed by name: a soft reload (reload.js) runs the page's scripts again, and their new copies replace the
 * old ones' entries; modules imported by other modules aren't run again, and keep theirs.
 * @param {string} name @param {() => void} render
 */
function onZmanimUpdate(name, render) {
	zmanimListeners.set(name, render);
}

/**
 * @param {import("../astro/place-refraction.js").Refraction} refraction
 * @param {import("../core/ROYZmanim.js").ZemanimConfig} [replacing] the config this one replaces for the SAME
 *   place: its visible sunrises stay on screen until the worker has the new ones
 */
function buildZmanCalc(refraction, replacing) {
	currentRefraction = refraction;
	// getNetz() ray-traces the visible sunrise from the horizon (replaces the ChaiTables 'ctNetz' data):
	// in the worker when there is one, else here
	const config = zemanimConfigFrom(zemanimOptionsFromConfig(scheduleSettings, jCal.getInIsrael()), refraction);
	if (sunriseClient && refraction.horizon) {
		const client = sunriseClient;
		config.deferVisibleSunrise = (date) => client.request(date);
		client.configure(config, geoLocation, refraction.refractionStamp ?? null);
		seedVisiblePlaceholders(config, replacing);
	}
	const calc = new ZemanFunctions(geoLocation, config);
	calc.setDate(currentZDT.toPlainDate());
	return calc;
}

/**
 * Reads the page's config and today's date again; reload.js runs it before a soft swap re-runs the page's scripts.
 * @param {string} configText
 */
async function refreshBase(configText = document.getElementById("zy-scheduleScreen-config").textContent) {
	scheduleSettings = JSON.parse(configText)
	scheduleSettings.language = languageTag(scheduleSettings.language) ?? "en";

	/** @type {[string, number, number, number, string]} */
	// @ts-ignore
	const glArgs = Object.values(scheduleSettings.location)
	geoLocation = new GeoLocation(...glArgs);

	currentZDT = Temporal.Now.zonedDateTimeISO(scheduleSettings.location.timezone);

	jCal = new WebsiteLimudCalendar(currentZDT.toPlainDate());
	jCal.setInIsrael(isInIsrael(geoLocation.getLatitude(), geoLocation.getLongitude()))
	scheduleSettings.calendarToggle.tekufaMidpoint ??= jCal.getInIsrael() ? "arbitrary" : "hatzoth";
	// elevation and baseLevel not filled in: zemanimOptionsFromConfig gives the calendar's defaults (over the base
	// level wherever the horizon carries it; elsewhere elevated in Israel only). "elevation": false keeps sea level.

	// ─── Refraction (forecast air + terrain horizon), same source as the website and weekly print ───
	// Every other module on the page imports this one, so nothing is drawn until this finishes: never wait
	// on the network here. Draw from what's stored (instant, works offline), or with standard refraction when
	// nothing is stored yet. The download runs in the background; when it arrives, the calculator is rebuilt
	// with it and every part of the screen that shows a time draws itself again (onZmanimUpdate). It also
	// fills the store (IndexedDB) for the next load.
	const generation = ++baseGeneration;
	const lat = geoLocation.getLatitude(), lon = geoLocation.getLongitude();
	const [stored] = await Promise.all([storedRefraction(lat, lon), withinWait(loadSunriseClient(), null)]);
	try {
		zmanCalc = buildZmanCalc(stored);
	} catch (e) {
		// stored data the calculator can't use: start from standard refraction, the download below replaces it
		console.error("Stored refraction data failed to load", e);
		zmanCalc = buildZmanCalc(STANDARD_REFRACTION);
	}

	// asked again while the server is still computing this place's first horizon (horizonRetryS)
	const loadFresh = async () => {
		let mod;
		try {
			mod = await loadRefractionModule();
		} catch (e) {
			console.error("Refraction code failed to load", e);
			return;
		}
		const fresh = await mod.loadFreshRefraction(lat, lon,
			{ heightM: geoLocation.getElevation(), humidity: zmanCalc.config.humidity === true }, () => generation === baseGeneration);
		if (!fresh)
			return;
		try {
			zmanCalc = buildZmanCalc(mod.refractionFromData(fresh), zmanCalc.config);
		} catch (e) {
			console.error("Refraction data failed to load", e);
			return;
		}
		redrawAll();
		const retryMs = mod.horizonRetryMs(fresh);
		if (retryMs !== null)
			setTimeout(() => { if (generation === baseGeneration) loadFresh(); }, retryMs);
	};
	loadFresh();

	dtF = [scheduleSettings.language == 'he' ? 'he' : 'en', {
		hourCycle: scheduleSettings.timeFormat,
		hour: 'numeric',
		minute: '2-digit'
	}];
}
await refreshBase();
// for the watchdog in _includes/shul-wall/scripts.html
// @ts-ignore
window.zyWallReady = true;

export { scheduleSettings, geoLocation, currentZDT, jCal, zmanCalc, dtF, refreshBase, onZmanimUpdate };

