// @ts-check

import * as KosherZmanim from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { AIR_VERSION } from "../astro/air-version.js";
import ROYSPACalculator, { LeftOutError } from "../astro/royzmanim-spa-corrections.js";
import { MathUtils } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import TekufahCalculator from "./tekufot.js";
import { hazeDelay, hazeOn } from "../astro/star-nightfall.js";
import { storedVisibleSunrise, storeVisibleSunrise, visibleSunriseStoreAvailable } from "./visible-sunrise-store.js";

/** @typedef {{minutes: number | null; degree?: number | null}} melakhaTzet */
/** @typedef {import("./refraction-snapshot.js").AtmosphereProvider} AtmosphereProvider */
/** @typedef {import("./refraction-snapshot.js").Horizon} Horizon */
/** @typedef {import("./refraction-snapshot.js").VisibleOptions} VisibleOptions */
/** @typedef {import("../astro/star-nightfall.js").HazeData} HazeData */

/**
 * @typedef {Object} ZemanimConfig
 * @property {boolean} [elevation] use the GeoLocation's elevation for sunrise / sunset
 * @property {boolean} fixedMil fixed (Ohr HaChaim) instead of degree-based (Amudeh Hora'ah) offsets
 * @property {boolean} rtKulah use the earlier of the Rabbenu Tam options
 * @property {melakhaTzet|melakhaTzet[]|null} melakha stringency config(s) for Tzet Melakha
 * @property {number} candleLighting minutes before sunset
 * @property {AtmosphereProvider | null} [atmosphereProvider] actual air at sunrise / sunset (refraction-data.js);
 *   null / omitted = the calculator's default 34.48' model
 * @property {Horizon | null} [horizon] terrain horizon set from the refraction server; enables the visible
 *   sunrise in getNetz(). null / omitted = getNetz() returns its fallback (see getNetz)
 * @property {boolean} [baseLevel] measure the elevated sunrise and sunset from the land the horizon lies on,
 *   without the mountains (the base level), wherever the horizon set carries it (the server's baseCandidates),
 *   in Israel and outside it; `elevation` then doesn't apply. Off unless true; the calendar's elevation setting sets
 *   it unless turned off (zmanimSettings.js). Without base candidates (or not true)
 *   the times are as before: `elevation` decides between the height above sea level and sea level
 * @property {VisibleOptions} [visibleOptions] passed to getVisibleSunrise (e.g. { limb: 'top' }); getNetz() starts
 *   from { inversionCorrection: true }, which these options override
 * @property {boolean} [humidity] include water vapour in the refraction where the atmosphere data carry
 *   humidity (ROYSPACalculator.setHumidity; at most a few seconds). Off unless set; load the data with
 *   loadRefraction(lat, lon, { humidity: true }) so there is humidity to use
 * @property {boolean} [seaSurfaceLayer] model the sea surface layer over water in path profiles
 *   (ROYSPACalculator.setSeaSurfaceLayer). Off unless set: unvalidated
 * @property {HazeData | null} [haze] evening haze and light pollution for the place (loadRefraction's
 *   `haze`). With it, Tzet Melakha by degrees moves by the haze delay (see hazeTzet)
 * @property {boolean} [hazeTzet] apply the haze delay to Tzet Melakha by degrees: nightfall by the stars
 *   (star-nightfall.js) at the evening's haze minus at the place's average haze, so a hazier evening is
 *   later and a clearer one earlier than the degree alone. Default true (when `haze` is given)
 * @property {number | null} [hazeMaxDelayMinutes] largest haze delay either way (default 15; null = none).
 *   Past it the model is least sure: on dust-storm / smoke evenings under city skies the stars may not
 *   appear before the Sun is 18 degrees down, and that moment then stands in
 * @property {(date: Temporal.PlainDate) => void} [deferVisibleSunrise] compute visible sunrises elsewhere
 *   (visible-sunrise-client.js): on a cache miss this is called instead of ray tracing here, and getNetz()
 *   returns its fallback until setCachedVisibleSunrise() delivers the value. Omit to compute inline
 *   (print pages and workers do).
 */

/**
 * Visible sunrises per config object, shared by every instance chainDate() makes from it
 * (they all pass the same config). A new config — e.g. after a forecast refresh — starts a new cache.
 * @type {WeakMap<ZemanimConfig, Map<string, number>>}
 */
const visibleSunriseCache = new WeakMap();

/**
 * Base levels per config (as visibleSunriseCache): key date|event|lat|lon|elevation -> getBaseLevelFromSet's answer
 * @type {WeakMap<ZemanimConfig, Map<string, ReturnType<ROYSPACalculator['getBaseLevelFromSet']>>>}
 */
const baseLevelCache = new WeakMap();

/** @param {ZemanimConfig} config */
function visibleCacheFor(config) {
	let cache = visibleSunriseCache.get(config);
	if (!cache) {
		cache = new Map();
		visibleSunriseCache.set(config, cache);
	}
	return cache;
}

/** @param {Temporal.PlainDate} date */
const visibleCacheKey = (date) => date.withCalendar("iso8601").toString({ calendarName: "never" });

/**
 * Store a visible sunrise computed elsewhere (see ZemanimConfig.deferVisibleSunrise).
 * @param {ZemanimConfig} config the same config object the calendar was built with
 * @param {Temporal.PlainDate} date
 * @param {number} epochMs NaN = no visible sunrise (getNetz() then shows its fallback)
 * @param {boolean} [failed] the calculation failed: the fallback for now, but nothing kept for the next visit
 */
export function setCachedVisibleSunrise(config, date, epochMs, failed = false) {
	const key = visibleCacheKey(date);
	visibleCacheFor(config).set(key, epochMs);
	if (failed) return;
	const persisted = persistedConfigs.get(config);
	if (persisted)
		storeVisibleSunrise(persisted.prefix + key, persisted.fingerprint, epochMs);
}

/**
 * Whether a visible sunrise for this date is already known (computed, delivered, or stored from these same data)
 * for this config. A stored one is moved into the cache.
 * @param {ZemanimConfig} config @param {Temporal.PlainDate} date
 */
export function hasCachedVisibleSunrise(config, date) {
	return visibleSunriseCache.get(config)?.has(visibleCacheKey(date)) || takeStoredVisibleSunrise(config, date);
}

/**
 * Store keys and fingerprints per config whose visible sunrises are kept between visits (persistVisibleSunrises).
 * @type {WeakMap<ZemanimConfig, { prefix: string, fingerprint: string }>}
 */
const persistedConfigs = new WeakMap();

/** Hash of each horizon's contents (horizonHash) @type {WeakMap<object, string>} */
const horizonHashes = new WeakMap();

/** FNV-1a, twice @param {string} text */
function textHash(text) {
	let a = 0x811c9dc5, b = 0x01000193;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
	}
	return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/**
 * A hash of what in a horizon set the visible sunrise depends on (the apps hash the same: points and profiles).
 * @param {Horizon} horizon
 */
function horizonHash(horizon) {
	let h = horizonHashes.get(horizon);
	// the server's name for its contents, where it gives one: a place's first part (window) and the whole give the same times
	if (h === undefined && horizon.id) horizonHashes.set(horizon, h = horizon.id);
	if (h === undefined) {
		// the set without its display-only parts (area, notes, the moon's horizon)
		h = textHash(JSON.stringify({ mode: horizon.mode, points: horizon.points, params: horizon.params ?? null }));
		horizonHashes.set(horizon, h);
	}
	return h;
}

/**
 * Part of the stored visible sunrises' fingerprint: change it with the calculation, so that times stored before are traced
 * again. "edge1": the Sun's whole edge against the terrain, not 24 points of it; "hour1": the forecast read at the event's
 * hour by the true Sun, not the mean one (open-meteo-path.js eventTime); "air1": the air's bends at the forecast's own heights
 * exact, not smeared over 2 m (buildColumn); "ray1": rays traced with steps that end at every height the forecast gives (rayTracer);
 * "spot1": the air of the vantage point netz is seen from, blended between the weather model's cells (netz-air.js);
 * "held1": average-air fallback. "w3": three-second whole-place forecast chain with eye-height correction.
 */
const VISIBLE_METHOD = "edge1|hour1|air1|ray1|spot1|held1|w3";

/** Decimals of an eye height (m) in the stored times' keys: millimetres, finer than any eye asked for. Heights less grounds
 * differ in their last bits (1.7999999999999545, 1.8000000000000682), which would make one eye several. */
const EYE_KEY_DECIMALS = 3;

/** Include the eyes even when a server reuses an area id. Keep placeholders separate too.
 * @param {ZemanimConfig} config */
function visibleEyes(config) {
	const horizon = config.horizon;
	if (!horizon || Array.isArray(horizon))
		return JSON.stringify([config.visibleOptions?.observerHeightM, config.visibleOptions?.eyeAboveGroundM]);
	const eyes = horizon.points.map(p => p.height - p.ground).filter(Number.isFinite).map(eye => +eye.toFixed(EYE_KEY_DECIMALS));
	return eyes.length ? JSON.stringify([...new Set(eyes)].sort((a, b) => a - b)) : "";
}

/**
 * Keep this config's visible sunrises between visits (visible-sunrise-store.js, which the caller loads), and use
 * the ones stored from the same data: the store key is the place, the visible options and the date; the
 * fingerprint is `refractionStamp` (which forecast / normals the atmosphere came from), the horizon's contents
 * and the settings and method (VISIBLE_METHOD) that change the trace. No-op without IndexedDB (the notification server) or without a stamp.
 * @param {ZemanimConfig} config
 * @param {KosherZmanim.GeoLocation} geoLocation the place the calendar is for
 * @param {string | null | undefined} refractionStamp place-refraction.js Refraction.refractionStamp
 */
export function persistVisibleSunrises(config, geoLocation, refractionStamp) {
	if (!visibleSunriseStoreAvailable() || !config.horizon || !refractionStamp)
		return;
	persistedConfigs.set(config, sunriseIdentity(config, geoLocation, refractionStamp));
}

/**
 * What names the place's visible sunrises (prefix) and the data and method they come from (fingerprint).
 * @param {ZemanimConfig} config with a horizon @param {KosherZmanim.GeoLocation} g @param {string} air what tells its air from another
 */
function sunriseIdentity(config, g, air) {
	// Separate the key itself: stale results may otherwise stand in during a new trace.
	const eyes = visibleEyes(config);
	const prefix = ["air" + AIR_VERSION, g.getLatitude(), g.getLongitude(), g.getElevation(), g.getTimeZone(),
		JSON.stringify({ inversionCorrection: true, ...config.visibleOptions }), ...(eyes ? [eyes] : [])].join("|") + "|";
	const fingerprint = [air, horizonHash(config.horizon),
		config.humidity === true ? "h" : "-", config.seaSurfaceLayer === true ? "s" : "-", VISIBLE_METHOD].join("|");
	return { prefix, fingerprint };
}

/**
 * One string for everything a print's visible sunrises depend on (print/sunrises.js keeps them by it). Prints use other
 * air than the calendar, so it goes by the air's contents, not by when a forecast was fetched.
 * @param {ZemanimConfig} config with the whole horizon @param {KosherZmanim.GeoLocation} geoLocation @param {string} air the air, as text
 */
export function visibleSunriseFingerprint(config, geoLocation, air) {
	const { prefix, fingerprint } = sunriseIdentity(config, geoLocation, textHash(air));
	return prefix + fingerprint;
}

/** Visible sunrises by sunriseKey: epoch ms, NaN = not seen to rise @typedef {Record<string, number>} Sunrises */

/**
 * A day's name in Sunrises. @param {Temporal.PlainDate} date @param {boolean} [full] the whole disk's (testSunriseHBWorking)
 */
export const sunriseKey = (date, full = false) => visibleCacheKey(date) + (full ? "|full" : "");

/**
 * Trace a day's visible sunrise: the time getNetz() (full: testSunriseHBWorking()) shows. Throws where the calculation fails.
 * @param {ZemanimConfig} config with a horizon @param {KosherZmanim.GeoLocation} geoLocation
 * @param {Temporal.PlainDate} date ISO @param {boolean} [full]
 * @returns {number} epoch ms, NaN = not seen to rise
 */
export function traceVisibleSunrise(config, geoLocation, date, full = false) {
	return calculatorFor(config, geoLocation).getVisibleSunrise(date, geoLocation, config.horizon,
		full ? { ...config.visibleOptions, limb: 'full' } : { inversionCorrection: true, ...config.visibleOptions });
}

/**
 * Give a config visible sunrises traced elsewhere from the same data (print/sunrises.js): they are not traced again.
 * @param {ZemanimConfig} config @param {Sunrises | null | undefined} sunrises
 * @returns {ZemanimConfig} the same config
 */
export function seedVisibleSunrises(config, sunrises) {
	for (const [key, ms] of Object.entries(sunrises ?? {}))
		visibleCacheFor(config).set(key, ms);
	return config;
}

/**
 * The visible sunrises already known for these dates (computed, delivered or stored).
 * @param {ZemanimConfig} config @param {Temporal.PlainDate[]} dates @returns {Sunrises}
 */
export function knownVisibleSunrises(config, dates) {
	return Object.fromEntries(dates.filter(date => hasCachedVisibleSunrise(config, date))
		.map(date => [sunriseKey(date), /** @type {number} */ (visibleCacheFor(config).get(sunriseKey(date)))]));
}

/**
 * The stored visible sunrise for this config and date, and whether it was computed from the same data (else it
 * may only stand in while the new one is computed). undefined: none stored, or this config isn't persisted.
 * @param {ZemanimConfig} config @param {Temporal.PlainDate} date
 * @returns {{ ms: number, current: boolean } | undefined}
 */
function storedFor(config, date) {
	const persisted = persistedConfigs.get(config);
	if (!persisted) return undefined;
	const stored = storedVisibleSunrise(persisted.prefix + visibleCacheKey(date));
	return stored && { ms: stored.ms, current: stored.f === persisted.fingerprint };
}

/**
 * If a visible sunrise stored from this config's data exists for the date, put it in the cache (as computed).
 * @param {ZemanimConfig} config @param {Temporal.PlainDate} date
 * @returns {boolean} whether it did
 */
export function takeStoredVisibleSunrise(config, date) {
	const stored = storedFor(config, date);
	if (!stored?.current) return false;
	visibleCacheFor(config).set(visibleCacheKey(date), stored.ms);
	return true;
}

/**
 * Haze delays (ms, and whether modeled or a bound) per config and ISO date, shared by every instance
 * chainDate() makes from it.
 * @type {WeakMap<ZemanimConfig, Map<string, { ms: number, status: import("../astro/star-nightfall.js").HazeDelayStatus }>>}
 */
const hazeDelayCache = new WeakMap();

/**
 * Values to show while a deferred visible sunrise is being computed (instead of getNetz()'s fallback).
 * @type {WeakMap<ZemanimConfig, Map<string, number>>}
 */
const visiblePlaceholders = new WeakMap();

/**
 * durationOfEquinoxDegreeSeasonalHour results per config, shared by every instance chainDate() makes from it
 * @type {WeakMap<ZemanimConfig, Map<string, Temporal.Duration>>}
 */
const equinoxHourCache = new WeakMap();

/**
 * When a config replaces another for the same place (e.g. fresh forecast data), keep showing the old
 * visible sunrises until the new ones arrive, so netz doesn't flick to sea level and back.
 * Copies plain numbers: the old config (and the forecast data it holds) can be garbage-collected.
 * @param {ZemanimConfig} newConfig @param {ZemanimConfig | null | undefined} oldConfig
 */
export function seedVisiblePlaceholders(newConfig, oldConfig) {
	if (!oldConfig || visibleEyes(newConfig) !== visibleEyes(oldConfig)) return;
	const seeded = new Map(visiblePlaceholders.get(oldConfig));
	for (const [key, ms] of visibleSunriseCache.get(oldConfig) ?? [])
		seeded.set(key, ms);
	if (seeded.size)
		visiblePlaceholders.set(newConfig, seeded);
}

/**
 * One astronomical calculator per config (and latitude), shared by every instance chainDate() makes.
 * With a forecast provider each sunrise / sunset is ray traced through the temperature layers
 * (~10-20 ms each); the calculator caches those traces, so sharing it means a date is traced once per
 * page instead of once per chainDate(). Safe to share: the calculator only holds per-call state inside
 * synchronous calls. Earth radius depends on latitude, hence the inner key.
 * @type {WeakMap<ZemanimConfig, Map<string, ROYSPACalculator>>}
 */
const sharedCalculators = new WeakMap();
/** The same for the 17 March reference (calculatorFor's 'monthly') @type {WeakMap<ZemanimConfig, Map<string, ROYSPACalculator>>} */
const equinoxCalculators = new WeakMap();

/**
 * @param {ZemanimConfig} config
 * @param {KosherZmanim.GeoLocation} geoLocation
 * @param {'day' | 'monthly'} [air] the day's own air, or the place's monthly averages alone (standard air without
 *   them): what the 17 March reference is worked out in, so that one day's weather doesn't move a year
 * @returns {ROYSPACalculator}
 */
function calculatorFor(config, geoLocation, air = 'day') {
	const calculators = air === 'day' ? sharedCalculators : equinoxCalculators;
	let byLatitude = calculators.get(config);
	if (!byLatitude) {
		byLatitude = new Map();
		calculators.set(config, byLatitude);
	}
	const latKey = geoLocation.getLatitude().toFixed(6);
	let calc = byLatitude.get(latKey);
	if (!calc) {
		calc = new ROYSPACalculator();
		// The provider changes every sunrise / sunset this calendar computes (sea-level and elevated too),
		// not only the visible sunrise.
		calc.setAtmosphereProvider((air === 'day' ? config.atmosphereProvider : config.atmosphereProvider?.monthly) ?? null);
		calc.setHumidity(config.humidity === true);
		calc.setSeaSurfaceLayer(config.seaSurfaceLayer === true);
		calc.configureForLocation(geoLocation);
		byLatitude.set(latKey, calc);
	}
	return calc;
}

/** requestIdleCallback where it exists (not Safari, not workers), else a short timeout. @param {() => void} fn */
const whenIdle = (fn) => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => fn(), { timeout: 2000 }) : setTimeout(fn, 50));

/**
 * Length of the 12-hour day that fixed durations are given against (fixedToSeasonal), in nanoseconds.
 * A plain number rather than Duration.from({ hours: 12 }): workers load the Temporal polyfill after their
 * imports, so nothing here may use Temporal while the module loads. (Exactly the value total() gives.)
 */
const TWELVE_HOURS_NS = 12 * 60 * 60 * 1e9;

/**
 * The time `zdt` moved by `nanoseconds` (whole, may be negative), computed on its Instant. The same moment,
 * time zone and calendar as zdt.add({ nanoseconds }), without building a Duration for it.
 * @param {Temporal.ZonedDateTime} zdt
 * @param {number} nanoseconds
 * @returns {Temporal.ZonedDateTime}
 */
function shiftedBy(zdt, nanoseconds) {
	const moved = Temporal.Instant.fromEpochNanoseconds(zdt.toInstant().epochNanoseconds + BigInt(nanoseconds))
		.toZonedDateTimeISO(zdt.timeZoneId);
	return zdt.calendarId === 'iso8601' ? moved : moved.withCalendar(zdt.calendarId);
}

/**
 * The later of two times (the first when they are equal)
 * @param {Temporal.ZonedDateTime} a @param {Temporal.ZonedDateTime} b
 */
const later = (a, b) => Temporal.ZonedDateTime.compare(b, a) > 0 ? b : a;

/**
 * The earlier of two times (the first when they are equal)
 * @param {Temporal.ZonedDateTime} a @param {Temporal.ZonedDateTime} b
 */
const earlier = (a, b) => Temporal.ZonedDateTime.compare(b, a) < 0 ? b : a;

class ZemanimMathBase {
	/**
	 * Base class for halachic time calculations
	 * @param {KosherZmanim.GeoLocation} geoLocation - Geographic location
	 * @param {ZemanimConfig} [config] - Configuration options
	 * @param {Temporal.PlainDate} [initialDate] start on this date instead of today (saves computing
	 *   today first when the caller is about to setDate anyway, as chainDate() is)
	 */
	constructor(geoLocation, config = {
		elevation: undefined,
		fixedMil: false,
		rtKulah: true,
		melakha: { minutes: 30, degree: 7.165 },
		candleLighting: 20
	}, initialDate = undefined) {
		this.config = config;

		/** @type {KosherZmanim.ZmanimCalendar} */
		this.coreZC = new KosherZmanim.ZmanimCalendar(geoLocation);
		this.coreZC.setUseElevation(config.elevation);
		if (initialDate)
			this.coreZC.setDate(initialDate);

		/** @type {ROYSPACalculator} */
		this.astroCalc = calculatorFor(config, geoLocation);
		/** set by getVisibleSunriseEpochMs(): its last answer was a placeholder estimate */
		this.visibleSunriseIsEstimate = false;
		this.coreZC.setAstronomicalCalculator(this.astroCalc);

		/** @type {TekufahCalculator} */
		this.tekufaCalc = new TekufahCalculator(this.coreZC.getDate().withCalendar("hebrew").year);

		/** @type {{
			equinox: {
				dawn: Temporal.Duration;
				nightfall: Temporal.Duration;
				stringentNightfall: Temporal.Duration;
				TzetHakokhavim: Temporal.Duration;

				milLength: Temporal.Duration;
			};
			current: {
				dawn: Temporal.ZonedDateTime;
				sunrise: Temporal.ZonedDateTime;
				listedSunrise: Temporal.ZonedDateTime;
				listedSunset: Temporal.ZonedDateTime;
				base: { sunrise: number; sunset: number; hoursFrom: 'sunrise' | 'sunset' } | null;
				hatzoth: Temporal.ZonedDateTime;
				sunset: Temporal.ZonedDateTime;
				nightfall: Temporal.ZonedDateTime;
				tzethakokhavim: Temporal.ZonedDateTime;
				ranges: {
					mga: Temporal.Duration;
					gra: Temporal.Duration
				}
			}
		}} */
		this.timeRange = {
			equinox: {
				dawn: null,
				// We don't need Misheyakir, since it recreates seasonal minutes from within Alot -> Sunrise
				nightfall: null,
				stringentNightfall: null,
				TzetHakokhavim: null,
				
				milLength: null
			},
			current: {
				dawn: null,
				sunrise: null, // the hours' sunrise (see setDate); the listed one is listedSunrise
				listedSunrise: null,
				listedSunset: null,
				base: null,
				hatzoth: null, // used for Minha Gedola
				sunset: null,
				nightfall: null,
				// no need for Tzet LeHumra here, we don't use it as a base for anything
				tzethakokhavim: null, // for internal purposes, we're going to use the GR"A's distinction between Tzet & Nightfall
				ranges: {
					mga: null,
					gra: null
				}
			}
		}

		this.setGeoLocation(geoLocation);
	}

	/**
	 * Calculate seasonal hour duration at equinox for a given degree: on 17 March of the current date's own (civil)
	 * year, in the place's monthly average air. So a date has the same dawn and nightfall whichever date the calendar
	 * was opened on, and the weather of that one day doesn't move them.
	 * @param {number} degree - Solar angle in degrees
	 * @param {boolean} sunset - If true, calculate from sunset; if false, from sunrise
	 * @returns {Temporal.Duration}
	 */
	durationOfEquinoxDegreeSeasonalHour(degree, sunset) {
		// The same for every date of a year, but asked for by every instance chainDate() makes (five times
		// in setDate), each a full sunrise / sunset / offset solve: cached per config, place and year
		const geo = this.coreZC.getGeoLocation();
		const key = [geo.getLatitude(), geo.getLongitude(), geo.getElevation(), geo.getTimeZone(),
			this.coreZC.isUseElevation(), this.coreZC.getDate().withCalendar("iso8601").year, degree, sunset].join('|');
		let cache = equinoxHourCache.get(this.config);
		if (!cache) {
			cache = new Map();
			equinoxHourCache.set(this.config, cache);
		}
		let duration = cache.get(key);
		if (!duration) {
			duration = this.computeEquinoxDegreeSeasonalHour(degree, sunset);
			cache.set(key, duration);
		}
		return duration;
	}

	/**
	 * durationOfEquinoxDegreeSeasonalHour, uncached
	 * @param {number} degree @param {boolean} sunset
	 * @returns {Temporal.Duration}
	 */
	computeEquinoxDegreeSeasonalHour(degree, sunset) {
		// Cannot use chainDate here - gets called internally, thus creating a loop;
		// instead, we use the coreZC directly, change its date and air, and then revert
		// to the original ones

		const originalDate = this.coreZC.getDate();
		this.coreZC.setAstronomicalCalculator(calculatorFor(this.config, this.coreZC.getGeoLocation(), 'monthly'));
		this.coreZC.setDate(originalDate.withCalendar("iso8601").with({ month: 3, day: 17 }));

		const seasonalHourDegree = this.coreZC.getPercentOfShaahZmanisFromDegrees(degree, sunset);
		this.coreZC.setAstronomicalCalculator(this.astroCalc);
		this.coreZC.setDate(originalDate);

		return Temporal.Duration.from({
			nanoseconds: Math.trunc(seasonalHourDegree * Temporal.Duration.from({ hours: 1 }).total('nanoseconds'))
		})
	}

	/**
	 * @param {KosherZmanim.GeoLocation} geoLocation
	 */
	setGeoLocation(geoLocation) {
		this.coreZC.setGeoLocation(geoLocation);
		// shared calculators are per latitude: swap rather than reconfigure one other instances use
		this.astroCalc = calculatorFor(this.config, geoLocation);
		this.coreZC.setAstronomicalCalculator(this.astroCalc);
		this.setDate(this.coreZC.getDate())
	}

	/** The equinox day's counts for the current date's year (cached: durationOfEquinoxDegreeSeasonalHour) */
	setEquinoxCounts() {
		if (this.config.fixedMil)
			this.timeRange.equinox = {
				dawn: Temporal.Duration.from({ minutes: 72 }),
				nightfall: Temporal.Duration.from({ minutes: 13, seconds: 30 }),
				stringentNightfall: Temporal.Duration.from({ minutes: 20 }), // not used
				TzetHakokhavim: Temporal.Duration.from({ minutes: 72 }),

				milLength: Temporal.Duration.from({ minutes: 18 })
			}
		else
			this.timeRange.equinox = {
				dawn: this.durationOfEquinoxDegreeSeasonalHour(16.04, false),
				nightfall: this.durationOfEquinoxDegreeSeasonalHour(3.7, true),
				stringentNightfall: this.durationOfEquinoxDegreeSeasonalHour(5.075, true),
				TzetHakokhavim: this.durationOfEquinoxDegreeSeasonalHour(16.04, true),

				milLength: this.durationOfEquinoxDegreeSeasonalHour(4.8, true)
			}
	}

	/**
	 * @param {Temporal.PlainDate} plainDate
	 */
	setDate(plainDate) {
		this.coreZC.setDate(plainDate);
		this.tekufaCalc.setYear(this.coreZC.getDate().withCalendar("hebrew").year)
		this.setEquinoxCounts();

		const { current, equinox } = this.timeRange;
		const day = this.baseLevelDay();
		if (day) {
			// the listed pair over each event's own base; the hours' pair at one angle, the lower Sun's, at both
			// ends (only for counting the hours: one of its ends isn't a listed time)
			[current.listedSunrise, current.listedSunset] = day.listed;
			[current.sunrise, current.sunset] = day.hours;
			current.base = day.base;
		} else {
			current.sunrise = (this.coreZC.isUseElevation() ? this.coreZC.getSunrise() : this.coreZC.getSeaLevelSunrise());
			current.sunset = (this.coreZC.isUseElevation() ? this.coreZC.getSunset() : this.coreZC.getSeaLevelSunset());
			current.listedSunrise = current.sunrise;
			current.listedSunset = current.sunset;
			current.base = null;
		}
		current.ranges.gra = current.sunrise.until(current.sunset);

		current.hatzoth = this.coreZC.getSunTransit();

		// Dawn: the equinox offset in seasonal time before sunrise, and with degrees never after the Sun is 8.5
		// degrees below the horizon (the earlier of the two). Tzet HaKokhavim below is its mirror image.
		const seasonalDawn = this.seasonalBefore(current.sunrise, equinox.dawn);
		const dawnOffset = this.config.fixedMil ? null : this.coreZC.getSunriseOffsetByDegrees(98.5);
		current.dawn = this.config.fixedMil
			? seasonalDawn
			: !dawnOffset
				? this.coreZC.getSolarMidnight().subtract({ hours: 24 })
				: earlier(seasonalDawn, dawnOffset);

		current.nightfall = this.seasonalAfter(current.sunset, equinox.nightfall);

		// Tzet HaKokhavim: the equinox offset (72 minutes at the equinox) in seasonal time after sunset, and with
		// degrees never before the Sun is 8.5 degrees below the horizon (the later of the two): dawn's mirror image.
		const seasonalTzet = this.seasonalAfter(current.sunset, equinox.TzetHakokhavim);
		const tzetOffset = this.config.fixedMil ? null : this.coreZC.getSunsetOffsetByDegrees(98.5);
		current.tzethakokhavim = this.config.fixedMil
			? seasonalTzet
			: !tzetOffset
				? this.coreZC.getSolarMidnight()
				: later(seasonalTzet, tzetOffset);

		current.ranges.mga = current.dawn.until(current.tzethakokhavim);
	}

	/**
	 * The day's base levels (ZemanimConfig.baseLevel) and the times they give, or null to count as before: no
	 * horizon set, no base candidates in it for the day's sunrise or sunset direction, or baseLevel not true.
	 *  - listed: the elevated sunrise over the sunrise's base and the elevated sunset over the sunset's, each
	 *    from the person's own place and height, over the land the server finds for that place and eye
	 *    (ROYSPACalculator.getBaseLevelFromSet; the area's nearest vantage point's while those can't be had), so with a base at sea level they are the elevated times;
	 *  - hours: the pair the seasonal hours are counted from. The two bases put the Sun at different angles below
	 *    the horizontal at the two listed times; the hours take the lower Sun's angle at both ends (the
	 *    longer of the two days with one base at both ends), so the day is centred on hatzot with equal hours,
	 *    as a sea-level day is. Dawn and nightfall keep their equinox counts (found at sea level,
	 *    durationOfEquinoxDegreeSeasonalHour), counted from this pair.
	 * KosherJava takes no negative heights but uses only the difference, so an eye or base below sea level
	 * raises both by the same amount.
	 * @returns {{ listed: [Temporal.ZonedDateTime, Temporal.ZonedDateTime], hours: [Temporal.ZonedDateTime, Temporal.ZonedDateTime],
	 *   base: { sunrise: number, sunset: number, hoursFrom: 'sunrise' | 'sunset' } } | null}
	 */
	baseLevelDay() {
		const horizon = this.config.horizon;
		if (!horizon || this.config.baseLevel !== true) return null;
		const geo = this.coreZC.getGeoLocation();
		const date = this.coreZC.getDate().withCalendar("iso8601");
		let cache = baseLevelCache.get(this.config);
		if (!cache) {
			cache = new Map();
			baseLevelCache.set(this.config, cache);
		}
		/** @param {'sunrise'|'sunset'} event */
		const levelOf = event => {
			const key = [date.toString(), event, geo.getLatitude(), geo.getLongitude(), geo.getElevation()].join('|');
			if (!cache.has(key)) {
				const t = event === 'sunrise' ? this.coreZC.getSeaLevelSunrise() : this.coreZC.getSeaLevelSunset();
				let level = null;
				if (t) {
					try {
						const az = this.astroCalc.getSolarAzimuth(t.toInstant(), geo);
						level = this.astroCalc.getBaseLevelFromSet(date, geo, /** @type {any} */ (horizon), event, az);
					} catch (e) {
						if (e instanceof LeftOutError) throw e;
						console.error("Base level failed", e);
					}
				}
				cache.set(key, level);
			}
			return cache.get(key);
		};
		const rise = levelOf('sunrise'), set = levelOf('sunset');
		if (!rise || !set) return null;
		/** the elevated time of one event with the eye and the base given @param {'sunrise'|'sunset'} event @param {number} eyeM @param {number} baseM */
		const at = (event, eyeM, baseM) => {
			const lift = Math.max(0, -Math.min(eyeM, baseM));
			const g = new KosherZmanim.GeoLocation(geo.getLocationName(), geo.getLatitude(), geo.getLongitude(), eyeM + lift, geo.getTimeZone());
			g.setHorizonElevationAtSunrise(Math.min(baseM, eyeM) + lift);
			g.setHorizonElevationAtSunset(Math.min(baseM, eyeM) + lift);
			const zc = new KosherZmanim.ZmanimCalendar(g);
			zc.setAstronomicalCalculator(this.astroCalc);
			zc.setUseElevation(true);
			zc.setDate(this.coreZC.getDate());
			return event === 'sunrise' ? zc.getSunrise() : zc.getSunset();
		};
		const listed = /** @type {[Temporal.ZonedDateTime, Temporal.ZonedDateTime]} */ ([at('sunrise', rise.eyeM, rise.baseM), at('sunset', set.eyeM, set.baseM)]);
		if (!listed[0] || !listed[1]) return null;
		const byRise = [listed[0], at('sunset', rise.eyeM, rise.baseM)];
		const bySet = [at('sunrise', set.eyeM, set.baseM), listed[1]];
		const length = (/** @type {Temporal.ZonedDateTime[]} */ d) => d[0] && d[1] ? d[1].epochMilliseconds - d[0].epochMilliseconds : -Infinity;
		const fromSet = length(bySet) > length(byRise);
		return {
			listed,
			hours: /** @type {[Temporal.ZonedDateTime, Temporal.ZonedDateTime]} */ (fromSet ? bySet : byRise),
			base: { sunrise: rise.baseM, sunset: set.baseM, hoursFrom: fromSet ? 'sunset' : 'sunrise' }
		};
	}

	/**
	 * @param {boolean} useElevation
	 */
	setUseElevation(useElevation) {
		this.coreZC.setUseElevation(useElevation);
		this.setDate(this.coreZC.getDate())
	}

	/**
	 * Visible sunrise over the terrain for the current date, in epoch ms (NaN if there is no horizon set,
	 * or the Sun is not seen to rise). Ray tracing is not cheap, so results are cached per config.
	 * @returns {number}
	 */
	getVisibleSunriseEpochMs() {
		const horizon = this.config.horizon;
		if (!horizon) return NaN;

		// The calculator does its own Julian-day math on year/month/day, so it needs ISO fields
		const date = this.coreZC.getDate().withCalendar("iso8601");
		const key = visibleCacheKey(date);
		const cache = visibleCacheFor(this.config);

		let ms = cache.get(key);
		this.visibleSunriseIsEstimate = false;
		// kept from an earlier visit (persistVisibleSunrises): from the same data it is the same time
		const stored = ms === undefined ? storedFor(this.config, date) : undefined;
		if (stored?.current) {
			ms = stored.ms;
			cache.set(key, ms);
		}
		if (ms === undefined && this.config.deferVisibleSunrise) {
			// computed off-thread; until setCachedVisibleSunrise() fills it in, show the previous config's
			// value if there was one (seedVisiblePlaceholders), else the one stored from older data, else an
			// estimate from a neighbouring day, else NaN -> getNetz() shows its fallback
			this.config.deferVisibleSunrise(date);
			const seeded = visiblePlaceholders.get(this.config)?.get(key);
			if (seeded !== undefined)
				return seeded;
			if (stored && Number.isFinite(stored.ms)) {
				this.visibleSunriseIsEstimate = true;
				return stored.ms;
			}
			const estimate = this.estimateVisibleSunriseEpochMs(date, cache);
			this.visibleSunriseIsEstimate = Number.isFinite(estimate);
			return estimate;
		}
		if (ms === undefined) {
			try {
				ms = traceVisibleSunrise(this.config, this.coreZC.getGeoLocation(), date);
			} catch (e) {
				if (e instanceof LeftOutError) throw e;
				console.error("Visible sunrise failed", e);
				ms = NaN;
			}
			cache.set(key, ms);
		}
		return ms;
	}

	/**
	 * Placeholder while the real value is computed: the visible-minus-sea-level gap of the nearest day
	 * already known (within 3 days), applied to this day's sea-level sunrise. The gap changes slowly
	 * from day to day, so this is usually seconds from the final value instead of a minute or more.
	 * @param {Temporal.PlainDate} date ISO date of this calendar
	 * @param {Map<string, number>} cache this config's visible sunrises
	 * @returns {number} epoch ms, or NaN if no neighbour is known
	 */
	estimateVisibleSunriseEpochMs(date, cache) {
		const geo = this.coreZC.getGeoLocation();
		for (let k = 1; k <= 3; k++) {
			for (const d of [date.subtract({ days: k }), date.add({ days: k })]) {
				const known = cache.get(visibleCacheKey(d));
				if (known === undefined || !Number.isFinite(known))
					continue;
				const gap = known - this.astroCalc.getSunrises(d, geo).seaLevel;
				const estimate = this.coreZC.getSeaLevelSunrise().epochMilliseconds + gap;
				return Number.isFinite(estimate) ? estimate : NaN;
			}
		}
		return NaN;
	}

	/**
	 * How much later (negative: earlier) nightfall by the stars comes on the current date at the haze when the
	 * Sun is `degree` down after sunset than at the place's average haze at that moment (ZemanimConfig.haze /
	 * hazeTzet). null when off or without data. Where the model has only a bound (the stars not seen before
	 * the Sun is 18 degrees down under one of the two hazes; getHazeDelayStatus), the cap stands in on that
	 * side: a fallback, not a modeled time.
	 * @param {number} [degree] the Tzet's degree below the horizon, where its haze is read (default: the
	 *   config's Tzet Melakha degree; see hazeDegree)
	 * @returns {Temporal.Duration | null}
	 */
	getHazeDelay(degree = this.hazeDegree()) {
		const entry = this.hazeDelayEntry(degree);
		return entry ? Temporal.Duration.from({ milliseconds: Math.round(entry.ms) }) : null;
	}

	/**
	 * The degree the haze is read at when none is given: the config's Tzet Melakha degree (the lowest, when
	 * it has several), else 7.165.
	 */
	hazeDegree() {
		const m = this.config.melakha;
		const degrees = (Array.isArray(m) ? m : m ? [m] : []).map(c => c.degree).filter(d => Number.isFinite(d));
		return degrees.length ? Math.min(...degrees) : 7.165;
	}

	/**
	 * Whether getHazeDelay() is the star model's own difference ('modeled'), a bound with the cap standing in
	 * ('at-least': the stars not seen under the evening's haze before the Sun is 18 degrees down; 'at-most':
	 * not under the average haze), or neither ('unresolved': no delay applied). null when off or without data.
	 * @returns {import("../astro/star-nightfall.js").HazeDelayStatus | null}
	 */
	getHazeDelayStatus(degree = this.hazeDegree()) {
		return this.hazeDelayEntry(degree)?.status ?? null;
	}

	/** @returns {{ ms: number, status: import("../astro/star-nightfall.js").HazeDelayStatus } | null} */
	hazeDelayEntry(/** @type {number} */ degree) {
		const haze = this.config.haze;
		if (!haze || this.config.hazeTzet === false)
			return null;
		const date = this.coreZC.getDate().withCalendar("iso8601");
		const key = visibleCacheKey(date) + "|" + degree;
		let cache = hazeDelayCache.get(this.config);
		if (!cache) {
			cache = new Map();
			hazeDelayCache.set(this.config, cache);
		}
		let entry = cache.get(key);
		if (entry === undefined) {
			const geo = this.coreZC.getGeoLocation();
			/** @type {{ ms: number, status: import("../astro/star-nightfall.js").HazeDelayStatus }} */
			let d;
			try {
				// null where the Sun doesn't get that low for most of the year: no average to compare with, no delay
				const h = hazeOn(haze, date, { depressionDeg: degree, rising: false });
				d = h ? hazeDelay(date, geo.getLatitude(), geo.getLongitude(),
					{ ...this.starModelOptions(), aod: h.aod, aodRef: h.aodRef, blpCdM2: haze.blpCdM2, elevationM: geo.getElevation() })
					: { ms: 0, status: "none" };
			} catch (e) {
				console.error("Haze delay failed", e);
				d = { ms: 0, status: "none" };
			}
			const capMin = this.config.hazeMaxDelayMinutes === undefined ? 15 : this.config.hazeMaxDelayMinutes;
			const cap = capMin == null ? Infinity : capMin * 60000;
			let ms = d.ms;
			if (d.status === "unresolved")
				ms = 0;
			else if (d.status === "at-least")
				ms = Math.max(ms, cap === Infinity ? ms : cap);
			else if (d.status === "at-most")
				ms = Math.min(ms, cap === Infinity ? ms : -cap);
			ms = Math.max(-cap, Math.min(cap, ms));
			entry = { ms, status: d.status };
			cache.set(key, entry);
		}
		return entry;
	}

	/**
	 * Extra options for the star-visibility model (star-nightfall.js) behind the haze delay, for subclasses
	 * that see the stars differently (e.g. a smaller threshold margin). None here.
	 * @returns {Partial<import("../astro/star-nightfall.js").NightfallOptions>}
	 */
	starModelOptions() {
		return {};
	}

	/**
	 * A degree-based Tzet moved by the haze delay (unchanged when there is none), its haze read at its degree. Never
	 * past solar midnight, the limit of every Tzet Melakha.
	 * @param {Temporal.ZonedDateTime} time @param {number} degree
	 */
	withHazeDelay(time, degree) {
		const delay = this.getHazeDelay(degree);
		return delay ? earlier(time.add(delay), this.getSolarMidnight()) : time;
	}

	/** @returns {this} */
	tomorrow() {
		return this.chainDate(this.coreZC.getDate().add({ days: 1 }));
	}

	/**
	 * @param {Temporal.PlainDate} date
	 * @returns {this}
	 */
	chainDate(date) {
		if (this.coreZC.getDate().equals(date))
			return this;

		// Starts directly on `date` (no detour through today) and shares this instance's calculator caches
		/** @type {this} */
		const calc = new (/** @type {new (geo: KosherZmanim.GeoLocation, config: ZemanimConfig, initialDate?: Temporal.PlainDate) => this} */ (this.constructor))(this.coreZC.getGeoLocation(), this.config, date);

		return calc;
	}

	/**
	 * Compute the days around `date` ahead of time, one day per idle slot, so navigating to them is
	 * instant: their sunrise / sunset ray traces and visible sunrise land in the shared caches.
	 * No-op without refraction data (nothing expensive to warm).
	 * @param {Temporal.PlainDate} date
	 * @param {number} [radius=2] days on each side
	 * @returns {() => void} cancel (call it when the user navigates again, to warm the new neighbours instead)
	 */
	prewarm(date, radius = 2) {
		if (!this.config.atmosphereProvider && !this.config.horizon)
			return () => {};

		// nearest first, alternating: +1, -1, +2, -2, ...
		const offsets = Array.from({ length: radius }, (_, i) => [i + 1, -(i + 1)]).flat();
		let cancelled = false;
		const next = () => {
			if (cancelled || !offsets.length)
				return;
			const day = this.chainDate(date.add({ days: /** @type {number} */ (offsets.shift()) }));
			// with a worker, the page queues visible sunrises itself (prefetchAround); computing it here
			// would also ask with "needed now" priority and get in front of the day on screen
			if (!this.config.deferVisibleSunrise)
				day.getVisibleSunriseEpochMs(); // fills the same cache getNetz() reads
			whenIdle(next);
		};
		whenIdle(next);
		return () => { cancelled = true; };
	}

	/**
	 * Convert fixed duration to seasonal proportion of the day
	 * @param {Temporal.Duration} portion - Fixed duration (e.g., 1 hour)
	 * @param {Temporal.Duration} [fullDay] - Full day duration (defaults to GRA range)
	 * @returns {Temporal.Duration}
	 */
	fixedToSeasonal(portion, fullDay = this.timeRange.current.ranges.gra) {
		return Temporal.Duration.from({ nanoseconds: this.seasonalNanoseconds(portion, fullDay) });
	}

	/**
	 * fixedToSeasonal's length in whole nanoseconds (the one place the scaling is done)
	 * @param {Temporal.Duration} portion - Fixed duration, out of a 12-hour day
	 * @param {Temporal.Duration} [fullDay] - Full day duration (defaults to GRA range)
	 * @returns {number}
	 */
	seasonalNanoseconds(portion, fullDay = this.timeRange.current.ranges.gra) {
		const inputPortionOfDay = portion.total("nanoseconds") / TWELVE_HOURS_NS;
		return Math.trunc(fullDay.total("nanoseconds") * inputPortionOfDay);
	}

	/**
	 * The time `portion` of seasonal time after `start`: the same as
	 * start.add(this.fixedToSeasonal(portion, fullDay)), computed on the Instant
	 * @param {Temporal.ZonedDateTime} start
	 * @param {Temporal.Duration} portion - Fixed duration, out of a 12-hour day
	 * @param {Temporal.Duration} [fullDay] - Full day duration (defaults to GRA range)
	 * @returns {Temporal.ZonedDateTime}
	 */
	seasonalAfter(start, portion, fullDay = this.timeRange.current.ranges.gra) {
		return shiftedBy(start, this.seasonalNanoseconds(portion, fullDay));
	}

	/**
	 * The time `portion` of seasonal time before `end`: the same as
	 * end.subtract(this.fixedToSeasonal(portion, fullDay)), computed on the Instant
	 * @param {Temporal.ZonedDateTime} end
	 * @param {Temporal.Duration} portion - Fixed duration, out of a 12-hour day
	 * @param {Temporal.Duration} [fullDay] - Full day duration (defaults to GRA range)
	 * @returns {Temporal.ZonedDateTime}
	 */
	seasonalBefore(end, portion, fullDay = this.timeRange.current.ranges.gra) {
		return shiftedBy(end, -this.seasonalNanoseconds(portion, fullDay));
	}

	/**
	 * Core calculation for Plag HaMincha (various opinions)
	 * @param {Temporal.ZonedDateTime} time - Reference time (sunset or nightfall)
	 * @returns {Temporal.ZonedDateTime}
	 */
	plagHaminchaCore(time) {
		return this.seasonalBefore(time, Temporal.Duration.from({ hours: 1, minutes: 15 }));
	}

	/**
	 * Get the next tekufah (seasonal turning point)
	 * @param {boolean} [fixedClock] - Use fixed clock (Jerusalem time)
	 * @returns {Temporal.ZonedDateTime|undefined}
	 */
	nextTekufa(fixedClock) {
		const plainTekufoth = this.tekufaCalc.calculateTekufotShemuel(fixedClock);
		const tekufotTZ = plainTekufoth
			.map(temporal => temporal.toZonedDateTime("+02:00").withTimeZone(this.coreZC.getGeoLocation().getTimeZone()))

		return tekufotTZ.find(tekufa => Temporal.ZonedDateTime.compare(this.coreZC.getDate().toZonedDateTime(this.coreZC.getGeoLocation().getTimeZone()), tekufa) == -1)
	}
}

class ZemanFunctions extends ZemanimMathBase {
	customDawn(timeBack={minutes:90, degree:19.8}) {
		if (this.config.fixedMil)
			return this.seasonalBefore(this.timeRange.current.sunrise, Temporal.Duration.from({ minutes: timeBack.minutes }));
		else
			return this.seasonalBefore(this.timeRange.current.sunrise, this.durationOfEquinoxDegreeSeasonalHour(timeBack.degree, false));
	}

	getAlotHashahar() {
		return this.timeRange.current.dawn;
	}

	getMisheyakir(percentageForMisheyakir=(5/6)) {
		const alotDuration = this.timeRange.current.dawn.until(this.timeRange.current.sunrise)
		return shiftedBy(this.timeRange.current.sunrise, -Math.trunc(alotDuration.total("nanoseconds") * percentageForMisheyakir))
	}

	getEarlyMisheyakir() {
		return this.getMisheyakir(5.5/6);
	}

	/**
	 * Netz: the visible sunrise over the terrain when a horizon set is configured. Without one (or when it gives
	 * none: the Sun rising outside the horizon's data, a failure), the later of the sea-level sunrise and the
	 * listed sunrise (elevated, or over the base level): a netz too early is the dangerous side. The listed one
	 * is usually the earlier, but on a high plain the thinner air bends the light less and it can come later.
	 * Same return shape as before (callers check for the wrapper to show seconds).
	 * `estimated: true` while the real visible sunrise is still being computed off-thread (the value is a
	 * neighbouring day's visible-minus-sea-level gap applied to today; see estimateVisibleSunriseEpochMs).
	 * @returns {Temporal.ZonedDateTime | {time: Temporal.ZonedDateTime; isVisual: true; estimated?: boolean}}
	 */
	getNetz() {
		const ms = this.getVisibleSunriseEpochMs();
		if (!Number.isFinite(ms))
			return later(this.coreZC.getSeaLevelSunrise(), this.timeRange.current.listedSunrise);

		const visible = Temporal.Instant
			.fromEpochMilliseconds(Math.round(ms))
			.toZonedDateTimeISO(this.coreZC.getGeoLocation().getTimeZone());

		// No cap on how far it may be from sunrise: below a high horizon it is legitimately later (Gibraltar's town,
		// under the Rock, by up to two hours). A horizon that can't be the place's terrain is refused when it is
		// loaded (horizonProblem in atmosphere-guard.js), and then there is no visible sunrise to show.

		return this.visibleSunriseIsEstimate
			? { time: visible, isVisual: true, estimated: true }
			: { time: visible, isVisual: true };
	}

	/**
	 * The air the current date's sunrise / sunset is traced through (see atmosphereSourceOf in
	 * refraction-snapshot.js for where it came from); null = none, the default 34.48' refraction.
	 * @param {'sunrise'|'sunset'} event
	 * @returns {import("./refraction-snapshot.js").AtmosphereSpec | null}
	 */
	getAtmosphereSpec(event) {
		const provider = this.config.atmosphereProvider;
		if (!provider)
			return null;
		try {
			return provider(this.coreZC.getDate().withCalendar("iso8601"), event, this.coreZC.getGeoLocation()) ?? null;
		} catch (e) {
			console.error("Atmosphere provider failed", e);
			return null;
		}
	}

	getSofZemanShemaMGA() {
		return this.seasonalAfter(this.timeRange.current.dawn, Temporal.Duration.from({ hours: 3 }), this.timeRange.current.ranges.mga);
	}

	getSofZemanShemaGRA() {
		return this.seasonalAfter(this.timeRange.current.sunrise, Temporal.Duration.from({ hours: 3 }));
    }

	getSofZemanBerakhothShema() {
		return this.seasonalAfter(this.timeRange.current.sunrise, Temporal.Duration.from({ hours: 4 }));
    }

	getSofZemanAhilathHametz() {
		return this.seasonalAfter(this.timeRange.current.dawn, Temporal.Duration.from({ hours: 4 }), this.timeRange.current.ranges.mga);
	}

	getSofZemanBiurHametz() {
		return this.seasonalAfter(this.timeRange.current.dawn, Temporal.Duration.from({ hours: 5 }), this.timeRange.current.ranges.mga);
	}

	/**
	 * This method returns <em>chatzos</em> (midday) following most opinions that <em>chatzos</em> is the midpoint
	 * between {@link #getSeaLevelSunrise sea level sunrise} and {@link #getSeaLevelSunset sea level sunset}. A day
	 * starting at <em>alos</em> and ending at <em>tzais</em> using the same time or degree offset will also return
	 * the same time. The returned value is identical to {@link #getSunTransit()}. In reality due to lengthening or
	 * shortening of day, this is not necessarily the exact midpoint of the day, but it is very close.
	 * 
	 * @see AstronomicalCalendar#getSunTransit()
	 * @return {Temporal.ZonedDateTime} the <code>Date</code> of chatzos. If the calculation can't be computed such as in the Arctic Circle
	 *                          where there is at least one day where the sun does not rise, and one where it does not set, a null will
	 *                          be returned. See detailed explanation on top of the {@link KosherZmanim.AstronomicalCalendar AstronomicalCalendar}
	 *                          documentation.
	 */
	getHatzoth() {
		return this.timeRange.current.hatzoth;
	}

	/**
     * This is a conveniance method that returns the later of {@link #getMinchaGedola()} and
     * {@link #getMinchaGedola30Minutes()}. In the winter when 1/2 of a <em>{@link #getShaahZmanisGra() shaah zmanis}</em> is
     * less than 30 minutes {@link #getMinchaGedola30Minutes()} will be returned, otherwise {@link #getMinchaGedola()}
     * will be returned.
     *
     * @return the <code>Date</code> of the later of {@link #getMinchaGedola()} and {@link #getMinchaGedola30Minutes()}.
     *         If the calculation can't be computed such as in the Arctic Circle where there is at least one day a year
     *         where the sun does not rise, and one where it does not set, a null will be returned. See detailed
     *         explanation on top of the {@link AstronomicalCalendar} documentation.
     */
	getMinhaGedolah() {
		const { hatzoth } = this.timeRange.current;
		// the later of half an hour and half a seasonal hour after midday
		return later(hatzoth.add({ minutes: 30 }), this.seasonalAfter(hatzoth, Temporal.Duration.from({ minutes: 30 })));
	}

	getMinhaGedolahIkar() {
		return this.seasonalAfter(this.timeRange.current.sunrise, Temporal.Duration.from({ hours: 6, minutes: 30 }));
	}

	/**
	 * A generic method for calculating <em>mincha ketana</em>, (the preferred time to recite the mincha prayers in
	 * the opinion of the <em><a href="https://en.wikipedia.org/wiki/Maimonides">Rambam</a></em> and others) that is
	 * 9.5 * <em>shaos zmaniyos</em> (temporal hours) after the start of the day, calculated using the start and end
	 * of the day passed to this method.
	 * The time from the start of day to the end of day are divided into 12 <em>shaos zmaniyos</em> (temporal hours), and
	 * <em>mincha ketana</em> is calculated as 9.5 of those <em>shaos zmaniyos</em> after the beginning of the day. As an
	 * example, passing {@link #getSunrise() sunrise} and {@link #getSunset sunset} or {@link #getSeaLevelSunrise() sea level
	 * sunrise} and {@link #getSeaLevelSunset() sea level sunset} (depending on the {@link #isUseElevation()} elevation
	 * setting) to this method will return <em>mincha ketana</em> according to the opinion of the
	 * <em><a href="https://en.wikipedia.org/wiki/Vilna_Gaon">GRA</a></em>.
	 *
	 * @return the <code>Date</code> of the time of <em>Mincha ketana</em> based on the start and end of day times
	 *         passed to this method. If the calculation can't be computed such as in the Arctic Circle where there is
	 *         at least one day a year where the sun does not rise, and one where it does not set, a null will be
	 *         returned. See detailed explanation on top of the {@link AstronomicalCalendar} documentation.
	 */
	getMinchaKetana() {
		return this.seasonalAfter(this.timeRange.current.sunrise, Temporal.Duration.from({ hours: 9, minutes: 30 }));
	}

	getPlagHaminhaHalachaBrurah() {
		return this.plagHaminchaCore(this.timeRange.current.sunset);
	}

	getPlagHaminhaYalkutYosef() {
		return this.plagHaminchaCore(this.timeRange.current.nightfall);
	}

	getPlagHaminhaMaamarMordechi() {
		return this.seasonalBefore(this.timeRange.current.nightfall, Temporal.Duration.from({ hours: 1, minutes: 15 }), this.timeRange.current.dawn.until(this.timeRange.current.nightfall));
	}

	getCandleLighting() {
		return this.timeRange.current.listedSunset.subtract({ minutes: this.config.candleLighting })
	}

	/** The listed sunset: the elevated sunset over its own base (with a base level), else as before. */
	getShkiya() {
		return this.timeRange.current.listedSunset;
	}

	/**
	 * The elevated sunrise over its own base (with a base level), else the sunrise the hours start from.
	 * With a base level the hours may start before it (see baseLevelDay).
	 */
	getElevatedSunrise() {
		return this.timeRange.current.listedSunrise;
	}

	getTzet() {
		return this.timeRange.current.nightfall;
	}

	getTzetHumra() {
		return this.config.fixedMil
			? this.timeRange.current.listedSunset.add({ minutes: 20 })
			: this.seasonalAfter(this.timeRange.current.sunset, this.timeRange.equinox.stringentNightfall);
	}

	/**
	 * Calculate Tzet for work/melakha (stringency opinion)
	 *
	 * Supports:
	 * - Single fixed minutes: `{minutes: 30}`
	 * - Single degree: `{degree: 7.165}`
	 * - Multiple stringencies: `[{minutes: 27}, {minutes: 30}]`
	 *
	 * When multiple provided, multiHandle determines selection:
	 * - "PRETTY": Returns rounded time (ends in 0 or 5)
	 * - "LENIENT": Returns earlier time
	 * - "STRINGENT": Returns later time
	 *
	 * @param {melakhaTzet|melakhaTzet[]|null} [humraConf] - Stringency config(s)
	 * @param {"PRETTY"|"LENIENT"|"STRINGENT"} [multiHandle="PRETTY"] - Selection strategy for multiple configs
	 * Degree-based results move by the haze delay when the config has haze data (ZemanimConfig.hazeTzet);
	 * the single-degree result then carries it as `hazeDelay`.
	 *
	 * @returns {Temporal.ZonedDateTime|{time: Temporal.ZonedDateTime; minutes?: number; degree?: number; hazeDelay?: Temporal.Duration}}
	 */
	getTzetMelakha(humraConf = this.config.melakha, multiHandle = "PRETTY") {
		if (!humraConf) {
			return this.getTzetHumra();
		}

		if ((this.config.fixedMil && ((!Array.isArray(humraConf) && humraConf.minutes !== null) || (Array.isArray(humraConf) && humraConf.some(conf => conf.minutes !== null))))
		 || (!this.config.fixedMil && ((!Array.isArray(humraConf) && humraConf.degree == null) || (Array.isArray(humraConf) && humraConf.every(conf => conf.degree == null))))) {
			let humraObj = Array.isArray(humraConf) ? humraConf.sort((humraObjA, humraObjB) => humraObjB.minutes - humraObjA.minutes)[0] : humraConf;
			return { time: this.minutesAfterSunset(humraObj.minutes), minutes: humraObj.minutes };
		}

		if (!Array.isArray(humraConf) || humraConf.length == 1) {
			const humraObj = (Array.isArray(humraConf) ? humraConf[0] : humraConf);

			const degree = humraObj.degree + KosherZmanim.AstronomicalCalendar.GEOMETRIC_ZENITH;
			const sunsetOffset = this.coreZC.getSunsetOffsetByDegrees(degree);
			if (!sunsetOffset || Temporal.ZonedDateTime.compare(sunsetOffset, this.getSolarMidnight()) == 1)
				return (humraObj.degree > 5.2 ? this.getTzetMelakha({ degree: 5.2, minutes: null }) : this.getSolarMidnight());

			const time = this.withHazeDelay(sunsetOffset, humraObj.degree);
			return {
				time, minutes: humraObj.minutes, degree: humraObj.degree,
				// what it was moved by: less than getHazeDelay's where midnight stopped it
				...(this.getHazeDelay(humraObj.degree) ? { hazeDelay: sunsetOffset.until(time) } : {})
			};
		}

		switch (multiHandle) {
			case 'LENIENT':
			case "STRINGENT":
				const stringentFixed = humraConf.sort((humraObjA, humraObjB) => humraObjB.minutes - humraObjA.minutes)[0];
				const lenientDegree = humraConf.sort((humraObjA, humraObjB) => humraObjA.degree - humraObjB.degree)[0];

				let degreeTzet = this.coreZC.getSunsetOffsetByDegrees(lenientDegree.degree + KosherZmanim.AstronomicalCalendar.GEOMETRIC_ZENITH);
				if (!degreeTzet || Temporal.ZonedDateTime.compare(degreeTzet, this.getSolarMidnight()) == 1)
					degreeTzet = this.getSolarMidnight();
				else
					degreeTzet = this.withHazeDelay(degreeTzet, lenientDegree.degree);

				const sortedEntries = [degreeTzet, this.minutesAfterSunset(stringentFixed.minutes)]
					.sort(Temporal.ZonedDateTime.compare);

				return sortedEntries[multiHandle == "LENIENT" ? 0 : sortedEntries.length - 1];
				break;
			default:
				if (humraConf.length >= 3)
					throw Error("Too many humra objects provided for Tzet Melakha calculation, expected 1 or 2");

				// Discard fixed minutes
				const sortedDegrees = humraConf
					.map(humraObj => {
						let used = humraObj.degree;
						let sunsetOffset = this.coreZC.getSunsetOffsetByDegrees(used + KosherZmanim.AstronomicalCalendar.GEOMETRIC_ZENITH);
						if (!sunsetOffset || Temporal.ZonedDateTime.compare(sunsetOffset, this.getSolarMidnight()) == 1) {
							used = 5.2;
							sunsetOffset = this.coreZC.getSunsetOffsetByDegrees(used + KosherZmanim.AstronomicalCalendar.GEOMETRIC_ZENITH);
							if (!sunsetOffset || Temporal.ZonedDateTime.compare(sunsetOffset, this.getSolarMidnight()) == 1)
								return this.getSolarMidnight();
						}

						return this.withHazeDelay(sunsetOffset, used);
					}).reduce((/** @type {Temporal.ZonedDateTime[]} */acc, obj) => {
						if (!acc.some(o => o.epochMilliseconds === obj.epochMilliseconds)) acc.push(obj);
						return acc;
					}, [])
					.sort(Temporal.ZonedDateTime.compare);

				if (sortedDegrees.length == 1)
					return { time: sortedDegrees[0] };

				return (
					[sortedDegrees[0]
						.round({ smallestUnit: 'second', roundingIncrement: 10, roundingMode: "trunc" })
						.round({ smallestUnit: 'minute', roundingIncrement: 5, roundingMode: "ceil" }),
					sortedDegrees[1]]
					.sort(Temporal.ZonedDateTime.compare)[0]);
		}
	}

	/**
	 * Fixed minutes after the listed sunset, never later than halachic midnight, as Tzet Melakha by degrees (midnight
	 * comes first only in the far north or south: with 40 minutes, from about 65 degrees)
	 * @param {number} minutes
	 */
	minutesAfterSunset(minutes) {
		return earlier(this.timeRange.current.listedSunset.add({ minutes }), this.getSolarMidnight());
	}

	getTzetRT() {
		const rtTimes = [
			this.timeRange.current.tzethakokhavim,
			this.timeRange.current.listedSunset.add({ minutes: 72 })
		];

		if (this.config.rtKulah)
			return rtTimes.sort(Temporal.ZonedDateTime.compare)[0]
		else
			return rtTimes[0];
	}

	getSolarMidnight() {
		return this.coreZC.getSolarMidnight()
	}

	/** Full solar-sphere sunrise (Halacha Berura): the whole disk above the horizon. */
	testSunriseHBWorking() {
		if (this.config.horizon) {
			const date = this.coreZC.getDate().withCalendar("iso8601");
			const cache = visibleCacheFor(this.config), key = sunriseKey(date, true);
			const ms = cache.get(key) ?? traceVisibleSunrise(this.config, this.coreZC.getGeoLocation(), date, true);
			cache.set(key, ms);
			if (Number.isFinite(ms))
				return Temporal.Instant.fromEpochMilliseconds(Math.round(ms))
					.toZonedDateTimeISO(this.coreZC.getGeoLocation().getTimeZone());
		}

		// No terrain: shift the sunrise by the solar diameter
		const solarRadius = this.astroCalc.getSolarRadius();
		const zenith = KosherZmanim.ZmanimCalendar.GEOMETRIC_ZENITH;
		const refraction = this.astroCalc.getRefraction();

		const offsetFromRegSunrise = this.coreZC.getSeaLevelSunrise()
			.until(this.coreZC.getSunriseOffsetByDegrees(zenith - solarRadius + refraction))
		return zDTFromFunc(this.getNetz()).add(offsetFromRegSunrise); // proper adjustment
	}

	getAsiTzet () {
		return this.coreZC.getSunsetOffsetByDegrees(18 + KosherZmanim.AstronomicalCalendar.GEOMETRIC_ZENITH);
	}

	getSofZemanSeuda() {
		return this.seasonalAfter(this.timeRange.current.sunrise, Temporal.Duration.from({ hours: 9, minutes: 0 }));
	}

	getSofZemanMelakha() {
		const { sunset } = this.timeRange.current;
		// the earlier of two and a half hours and two and a half seasonal hours before sunset
		return earlier(sunset.subtract({ hours: 2, minutes: 30 }), this.seasonalBefore(sunset, Temporal.Duration.from({ hours: 2, minutes: 30 })));
	}
}

class DebugZemanFunctions extends ZemanFunctions {
	logDawn() {
		/** @type {KosherZmanim.SPACalculator} */
		// @ts-ignore
		const astCalc = this.coreZC.getAstronomicalCalculator()

		console.log(`Alot of ${dropHundredths(this.timeRange.equinox.dawn.total("minutes"))} zemaniyot minutes, in ${this.coreZC.getGeoLocation().getLocationName()}`
			+ ` on ${this.coreZC.getDate().toString()}, the day with ${dropHundredths(this.timeRange.current.ranges.gra.total("hours"))} hours [GR"A]`
			+ ` and ${dropHundredths(this.timeRange.current.ranges.mga.total("hours"))} hours [MG"A]: `
			+ `${dropHundredths(this.timeRange.current.dawn.until(this.timeRange.current.sunrise).total('minutes'))} minutes post-zemaniyot adjustments`
			+ ` (${this.timeRange.current.dawn.toPlainTime().toLocaleString()}-${this.timeRange.current.sunrise.toPlainTime().toLocaleString()})`
			+ `, which is at ${dropHundredths(astCalc.getSolarElevation(this.timeRange.current.dawn.toInstant(), this.coreZC.getGeoLocation()))} degrees`)
	}
}

/**
 * Get all method names from a class/object including inherited ones
 * @param {any} toCheck - Object to inspect
 * @returns {string[]} Array of unique method names
 */
function getAllMethods(toCheck) {
	const props = [];
	let obj = toCheck;
	do {
		props.push(...Object.getOwnPropertyNames(obj));
	} while ((obj = Object.getPrototypeOf(obj)));

	return props
		.sort()
		.filter((e, i, arr) => e !== arr[i + 1] && typeof toCheck[e] === 'function');
}

/**
 * Constants for the WGS84 Earth model.
 * The Earth is modeled as an oblate spheroid.
 */
const WGS84_EQUATORIAL_RADIUS = 6378.137; // in KM
const WGS84_POLAR_RADIUS = 6356.752; // in KM

/**
 * Calculate Earth's radius at a given latitude using WGS84 ellipsoid model
 * @param {number} latitude - Latitude in degrees
 * @returns {number} Earth's radius at latitude in kilometers
 */
function getEarthRadiusAtLatitude(latitude) {
	const latRad = MathUtils.degreesToRadians(latitude);
	const a = WGS84_EQUATORIAL_RADIUS;
	const b = WGS84_POLAR_RADIUS;

	// Formula for oblate spheroid radius
	const numerator = Math.pow(a * Math.cos(latRad), 2) + Math.pow(b * Math.sin(latRad), 2);
	const denominator = Math.pow(a * Math.cos(latRad), 2) / Math.pow(a, 2) + Math.pow(b * Math.sin(latRad), 2) / Math.pow(b, 2);
	return Math.sqrt(numerator / denominator);
}

const methodNames = getAllMethods(ZemanFunctions.prototype);

/**
 * The zemanim seen over the terrain, and whose horizon each is looked for on. The prints and exports send their workers only
 * the horizons that their zemanim need by this list (visibleHorizonsOf), so a new zeman that calls
 * getVisibleSunrise / getVisibleSunset belongs here; one left out stops them with a LeftOutError.
 * @type {Record<string, ('sunrise' | 'sunset')[]>}
 */
const VISIBLE_HORIZONS = {
	getNetz: ['sunrise'],
	testSunriseHBWorking: ['sunrise']
};

/**
 * The horizons these zemanim need. Names that are no zeman over the terrain need none.
 * @param {Iterable<string>} zemanim method names
 * @returns {Set<'sunrise' | 'sunset'>}
 */
const visibleHorizonsOf = (zemanim) => new Set([...zemanim].flatMap(name => Object.hasOwn(VISIBLE_HORIZONS, name) ? VISIBLE_HORIZONS[name] : []));

/**
 * Method names of a calculator class (ZemanFunctions or a subclass of it), inherited ones included.
 * @param {typeof ZemanFunctions} zemanClass
 * @returns {string[]}
 */
const methodNamesOf = (zemanClass) =>
	zemanClass === ZemanFunctions ? methodNames : getAllMethods(zemanClass.prototype);

/**
 * Extract ZonedDateTime from function result (handles both direct return and {time} wrapper)
 * @param {Temporal.ZonedDateTime | {time: Temporal.ZonedDateTime}} funcRet
 * @returns {Temporal.ZonedDateTime}
 */
const zDTFromFunc = (funcRet) =>
	funcRet instanceof Temporal.ZonedDateTime ? funcRet : funcRet.time;

export {
	ZemanimMathBase,
	ZemanFunctions,
	methodNames,
	methodNamesOf,
	visibleHorizonsOf,
	zDTFromFunc
};

/**
 * Round number down to 2 decimal places
 * @param {number} num
 * @returns {number}
 */
function dropHundredths(num) {
	const factor = Math.pow(10, 2);
	return Math.floor(num * factor) / factor;
}
