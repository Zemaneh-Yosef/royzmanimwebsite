//@ts-check

/**
 * print/weekly/export.js — builds the weekly print from a print config (see print/weekly/config.js): a JSON file
 * (?config=<name>) or, failing that, the site settings / URL params the old URL-param page read.
 *
 * The config may list several nearby locations. Then:
 *  - the zemanim are computed for every location and averaged (the workers do this, see multi-zeman.js)
 *  - everything that needs one point (map, prayer direction, light pollution, moon pages, technical
 *    specifications) uses their centre
 *  - the page's sunrise table (if it has one) lists each location's visible sunrise
 * With one location, the centre is that location and the print is what the URL-param page made.
 */

import { insertMonthGrids } from "./month-grid.js";
import { GeoLocation } from "../../../libraries/kosherZmanim/kosher-zmanim.js";
import { handleLanguage } from "../../settings/handler.js";
import { getOrdinal, HebrewNumberFormatter } from "../../core/WebsiteCalendar.js";
import fitty from "../../../libraries/fitty.js";
import QrCode from "../../../libraries/qrCode.js";
import { analyzeCycle as analyzeTimeZoneCycle } from "../../../libraries/dst-transition.js";

import { ZemanFunctions, visibleHorizonsOf, zDTFromFunc } from "../../core/ROYZmanim.js";
import { horizonForWorker } from "../../core/refraction-snapshot.js";
import { zemanimOptionsFromConfig, zemanimConfigFrom, elevationInUse } from "../../core/zmanimSettings.js";
import { loadRefraction, snapshotProvider, printNeedsTypicalAir } from "../../astro/refraction-data.js";

import { drawPrintMap } from "../../ui/map.js";

import { fetchLightPollution } from "../../astro/light-pollution-client.js";
import { preloadWeeks, printWorkerBudget } from "./scheduling.js";
import MoonRender from "./moon-render.js";
import { WORKING_BUDGET, horizonBytes, spawnWorker, workersWithin, workingBytes } from "../../misc/worker.js";
import { isInIsrael } from "../../misc/israel.js";
import { detectJit } from "../../misc/detect-jit.js";
import { printConfig, printCalendar } from "./config.js";
import { setHiloulotYear } from "./hiloulot-add.js";
import { nextFrame } from "../../misc/util.js";
import { renderHorizonProfiles } from "./horizon-profile.js";
import { fitPages } from "../fit.js";
import { daysBetween, printSunrises } from "../sunrises.js";

const WORKER_URL = '/assets/js/print/weekly/worker.js';

const config = await printConfig;

/**
 * A status line pinned to the top of the screen (never printed) while the print is built: a multi-location
 * year can take minutes, and a failure would otherwise only be in the console.
 */
const progress = (() => {
	const bar = document.createElement("div");
	bar.setAttribute("data-zyFind", "printProgress");
	bar.style.cssText = "position:fixed;top:0;inset-inline:0;z-index:9999;padding:.4rem .8rem;"
		+ "font:600 13px/1.4 system-ui,sans-serif;background:#1f2937;color:white;text-align:center";
	const status = document.createElement("div");
	/** a second line that stays while the status changes (see warn) */
	const warning = document.createElement("div");
	warning.style.cssText = "font-weight:400;color:#fde68a;margin-top:.2rem";
	warning.hidden = true;
	bar.append(status, warning);
	const style = document.createElement("style");
	style.textContent = "@media print { [data-zyFind=printProgress] { display: none !important; } }";
	document.head.appendChild(style);
	const attach = () => document.body.appendChild(bar);
	if (document.body) attach(); else document.addEventListener("DOMContentLoaded", attach, { once: true });

	return {
		/** @param {string} text */
		set(text) { status.textContent = text; },
		/** @param {string} text */
		fail(text) { bar.style.background = "#b91c1c"; status.textContent = text; },
		/** @param {string} text */
		warn(text) { warning.textContent = text; warning.hidden = false; },
		done() { bar.remove(); style.remove(); }
	};
})();
progress.set("Loading the horizon and weather data…");

// Some browsers run the site without their JavaScript optimizer (Edge's "Enhance your security on the web",
// for sites in Strict mode or that Balanced mode doesn't know), which makes the visible-sunrise ray tracing
// ~30x slower: a multi-location year can then take many minutes. Measured once, while the data loads.
// Only in Chromium browsers: the check is calibrated on their engine (V8), and that's where the setting is.
// @ts-ignore -- userAgentData isn't in the TS lib in use
if (navigator.userAgentData?.brands?.some((/** @type {{ brand: string }} */ b) => b.brand === "Chromium")) setTimeout(() => {
	try {
		const { jit, ratio } = detectJit();
		if (!jit) {
			console.warn(`JavaScript optimization seems to be off in this browser (loop/sort ratio ${ratio})`);
			progress.warn("Your browser has JavaScript optimization turned off for this site (for example, Microsoft Edge's "
				+ "“Enhance your security on the web”), so this calendar will take much longer to calculate. "
				+ "Adding royzmanim.com to the browser's exceptions for that setting fixes it.");
		}
	} catch (e) {
		console.error("JIT check failed", e);
	}
});

// A JSON config's language wins over the visitor's stored one (siteLoad.js applied that on DOMContentLoaded)
if (config.source == 'json') {
	const applyLanguage = () => handleLanguage(config.language);
	if (document.readyState == 'loading')
		document.addEventListener('DOMContentLoaded', () => setTimeout(applyLanguage), { once: true });
	else
		applyLanguage();
}

/** @type {'iso8601'|'hebrew'} */
const cal = printCalendar(config);

/** @type {{month: number; year: number}} */
const dateForCal = (() => {
	const now = Temporal.Now.plainDateISO().withCalendar(cal);
	const { year, month } = config.weeklyPrint;
	return {
		year: typeof year == "number" ? year : now.year,
		month: typeof month == "number" ? month : month == "current" ? now.month : 1
	};
})();
const continueToNext = !!config.weeklyPrint.continueToNext;

// ─── Locations ───────────────────────────────────────────────────────────────
const locations = config.location;
const multiLocation = locations.length > 1;
const timeZone = locations[0].timezone;

/** @param {(loc: import('./config.js').LocationConfig) => number} pick */
const mean = (pick) => locations.reduce((sum, loc) => sum + pick(loc), 0) / locations.length;

/** Each location, as GeoLocation arguments. @type {[string, number, number, number, string][]} */
const locationArgs = locations.map(loc => [loc.name, loc.lat, loc.long, loc.elevation, timeZone]);

/** Their centre (the location itself when there is one), named with the print's title. @type {[string, number, number, number, string]} */
const glArgs = multiLocation
	? [config.title, mean(loc => loc.lat), mean(loc => loc.long), mean(loc => loc.elevation), timeZone]
	: [config.title, ...locationArgs[0].slice(1)];
const geoLocation = new GeoLocation(...glArgs);

const inIsrael = config.israel ?? locations.some(loc => isInIsrael(loc.lat, loc.long));
const useOhrHachaim = inIsrael || config.calendarToggle.forceSunSeasonal
/** The calculator's options, for this page and its workers */
const zemanim = zemanimOptionsFromConfig(config, inIsrael);
/** Whether each location's times are elevated: until the horizons are loaded, as without one (set again below)
 * @type {boolean[]} */
let usesElevation = locations.map(() => zemanim.elevation);
/** The labels that show the elevation, filled in again once it is known @type {(() => void)[]} */
const elevationLabels = [];
const amudehHoraahIndicators = [...document.querySelectorAll('[data-zfFind="luachAmudehHoraah"]')];
const ohrHachaimIndicators = [...document.querySelectorAll('[data-zfFind="luachOhrHachaim"]')];
if (useOhrHachaim) {
	amudehHoraahIndicators.forEach(elem => elem.remove());
} else {
	ohrHachaimIndicators.forEach(elem => elem.remove());
}

/** @type {HTMLElement} */
const baseTable = document.getElementById('templateZmanim');
baseTable.removeAttribute("id")

if (useOhrHachaim || config.weeklyPrint.noTzetStrict) {
	const humraTzetList = baseTable.querySelectorAll('[data-zyTzetStrict]');
	for (const humraTzet of humraTzetList)
		humraTzet.removeAttribute("data-zyTzetStrict")
}

let local = config.language == 'he' ? 'he' : 'en'
if (navigator.languages.find(lang => lang.startsWith(local)))
	local = navigator.languages.find(lang => lang.startsWith(local));

const degreeFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "degree", unitDisplay: "narrow", maximumFractionDigits: 5 });
const meterFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "meter", maximumFractionDigits: 0 });

/** 4 decimals (~11 m) is plenty where several locations share the space of one */
const shortDegreeFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "degree", unitDisplay: "narrow", maximumFractionDigits: 4 });

/**
 * "(lat, long, ↑elevation)" for one location
 * @param {number} lat @param {number} long @param {number} elevation @param {boolean} useElevation
 */
const coordinateText = (lat, long, elevation, useElevation, formatter = degreeFormatter) => `(${[
	formatter.format(lat),
	formatter.format(long),
	useElevation ? "↑" + meterFormatter.format(elevation) : ""
].filter(Boolean).join(", ")})`;

/** A text node in `parent` that `text` fills now and again once the horizons are in @param {Node} parent @param {() => string} text */
function elevationLabel(parent, text) {
	const node = parent.appendChild(document.createTextNode(""));
	const fill = () => node.textContent = text();
	fill();
	elevationLabels.push(fill);
}

if (document.querySelector('[data-zyReplace="latitude"]'))
	document.querySelector('[data-zyReplace="latitude"]')
		.appendChild(document.createTextNode(degreeFormatter.format(geoLocation.getLatitude())));
if (document.querySelector('[data-zyReplace="longitude"]'))
	document.querySelector('[data-zyReplace="longitude"]')
		.appendChild(document.createTextNode(degreeFormatter.format(geoLocation.getLongitude())));

const elevation = document.querySelector('[data-zyReplace="elevation"]');
if (elevation) {
	elevationLabel(elevation, () => geoLocation.getElevation() == 0 || !usesElevation.some(Boolean)
		? "Disabled"
		: meterFormatter.format(geoLocation.getElevation()));
}

// Several locations: one line each under the map
const locationList = document.querySelector('[data-zyFind="locationList"]');
if (locationList) {
	for (const loc of locations) {
		const li = document.createElement("li");
		const name = document.createElement("strong");
		name.appendChild(document.createTextNode(loc.name));
		li.appendChild(name);
		const i = locations.indexOf(loc);
		elevationLabel(li, () => " " + coordinateText(loc.lat, loc.long, loc.elevation, usesElevation[i], shortDegreeFormatter));
		locationList.appendChild(li);
	}
}

// Not awaited: nothing else depends on it, so it doesn't hold up the rest of the page
const lightPol = document.querySelector('[data-zyReplace="light-pollution"]')
if (lightPol)
	fetchLightPollution("https://hanetz.royzmanim.com/selfhost", geoLocation.getLatitude(), geoLocation.getLongitude())
		.then(result => lightPol.appendChild(document.createTextNode(result.artificialMcdM2.toFixed(2) + " mcd/m²")))
		.catch(err => console.warn("Light pollution:", err));

/** @type {HTMLElement} */
const locationMapElem = document.querySelector('[data-zyFind="locationMap"]')
if (locationMapElem)
	// Not awaited: the tiles load while the rest of the page is built. Several locations: all of them, each with a dot
	drawPrintMap(locationMapElem,
		multiLocation ? locations.map(loc => ({ lat: loc.lat, long: loc.long })) : [{ lat: geoLocation.getLatitude(), long: geoLocation.getLongitude() }],
		{ lang: config.language })
		.catch(err => console.warn("Print map:", err));

const footer = document.getElementsByClassName("zyCalFooter")[0];
if (footer) {
	const geoCoordinates = footer.querySelector("[data-geoCoordinates]");
	if (geoCoordinates)
		elevationLabel(geoCoordinates, () => multiLocation
			? locations.map((loc, i) => loc.name + " " + coordinateText(loc.lat, loc.long, loc.elevation, usesElevation[i])).join("; ")
			: coordinateText(geoLocation.getLatitude(), geoLocation.getLongitude(), geoLocation.getElevation(), usesElevation[0]));
	const tz = footer.querySelector("[data-timeZone]")
	if (tz)
		tz.appendChild(document.createTextNode(geoLocation.getTimeZone()))
}

const today = Temporal.Now.plainDateISO()
for (const genDate of document.querySelectorAll("[data-zydategenerated]"))
	genDate.appendChild(document.createTextNode([today.year, today.month, today.day].map(num => num.toString().padStart(2, '0')).join("-")))

/** @type {HTMLElement} */
const secondSide = document.getElementById('templateSecondPage');
secondSide.removeAttribute("id")

const baseDate = Temporal.Now.plainDateISO()
	.withCalendar(cal)
	.with({ month: dateForCal.month, day: 1, year: dateForCal.year })
const baseDateForLoop = baseDate.subtract({ days: baseDate.dayOfWeek % 7 })

const endDate = Temporal.Now.plainDateISO()
	.withCalendar(cal)
	.with({ month: 1, day: 1, year: dateForCal.year + (continueToNext ? 2 : 1) })
	.subtract({ days: 1 })
const endDateForLoop = endDate.add({ days: 7 - (endDate.dayOfWeek % 7) })

// Workers start once the refraction data is in (mRender.start below). Moon pages are for the centre.
const mRender = new MoonRender(geoLocation, {
	language: config.language,
	timeFormat: config.timeFormat,
	israel: inIsrael,
	zemanim,
}, baseDate, endDate);

const weeksForLoop = baseDateForLoop.until(endDateForLoop).total({ unit: 'week', relativeTo: baseDateForLoop });

// ─── Week worker pool ────────────────────────────────────────────────────────
// Spawned now so the module loads (and the Temporal polyfill import) overlap with the refraction fetch.
// Reserve the planned moon pool. If memory limits it, grow() takes the spare cores at dispatch.
const moonMonths = document.querySelector('[data-monthPrefix^="7"]') ? mRender.months : [];
const poolSize = preloadWeeks(weeksForLoop, navigator.hardwareConcurrency, moonMonths.length);
/**
 * Workers the whole print may run at once (moon and weeks together); one core stays with this thread.
 * The weekly pool starts at poolSize and, as moon workers finish, takes their cores up to this.
 */
const workerBudget = printWorkerBudget(navigator.hardwareConcurrency);
/** Don't start a worker for fewer weeks than this: loading it and its data would cost more than it saves */
const MIN_WEEKS_FOR_NEW_WORKER = 2;

/** @type {Worker[]} */
const pool = Array.from({ length: poolSize }, () => spawnWorker(WORKER_URL));
/** @type {ErrorEvent | null} */
let earlyWorkerError = null;
const recordEarlyWorkerError = (/** @type {ErrorEvent} */ e) => { earlyWorkerError ??= e; };
pool.forEach(worker => worker.addEventListener('error', recordEarlyWorkerError));

// ─── Refraction data ─────────────────────────────────────────────────────────
// This page is the main thread, so loadRefraction() can use localStorage (horizon + normals are
// shared with the web page's cache). Workers can't receive the provider (a closure), so we evaluate it
// here for every sunrise / sunset in range and post the plain results; dates outside the snapshot fall
// back to the monthly normals inside the worker. The moon workers get the centre's snapshot, so it also
// spans their nights: the first Hebrew month can start up to a month before the printed range.
//
// Every location gets its own (its horizon is what makes its visible sunrise); with several, the centre
// gets one too, for the moon pages and the technical specifications.
const SNAPSHOT_MARGIN_DAYS = 14; // holiday boxes look a few days before / after their week
const moonNights = mRender.nightRange();
const earlier = (/** @type {Temporal.PlainDate} */ a, /** @type {Temporal.PlainDate | undefined} */ b) => b && Temporal.PlainDate.compare(b, a) < 0 ? b : a;
const later = (/** @type {Temporal.PlainDate} */ a, /** @type {Temporal.PlainDate | undefined} */ b) => b && Temporal.PlainDate.compare(b, a) > 0 ? b : a;
const snapshotStart = earlier(baseDateForLoop.withCalendar("iso8601").subtract({ days: SNAPSHOT_MARGIN_DAYS }), moonNights?.from);
const snapshotEnd = later(endDateForLoop.withCalendar("iso8601").add({ days: SNAPSHOT_MARGIN_DAYS }), moonNights?.to);
const snapshotDays = snapshotStart.until(snapshotEnd, { largestUnit: "day" }).days + 1;

const locationGeos = multiLocation ? locationArgs.map(args => new GeoLocation(...args)) : [geoLocation];

/**
 * The zemanim this page's HTML asks for: the rows of the weekly template and the yearly tables. They decide which
 * horizons the workers are sent (horizonForWorker), so a zeman added to the HTML brings its own.
 */
const zemanimInHTML = ['data-zydata', 'data-zydatasecond', 'data-zmantocapture'].flatMap(attribute =>
	[...document.querySelectorAll(`[${attribute}]`)].map(elem => elem.getAttribute(attribute).split('|')[0]));
/** getNetz whatever the HTML has: the sunrise summary, the notices and the moon pages use it */
const horizonsNeeded = visibleHorizonsOf(['getNetz', ...zemanimInHTML]);

/**
 * @param {GeoLocation} geo
 * @param {boolean} moon also fetch the moon's horizon (the centre, for the moon pages)
 */
async function refractionFor(geo, moon) {
	// a print that runs past the forecast uses typical air on every day: no step where the forecast ends
	const loaded = await loadRefraction(geo.getLatitude(), geo.getLongitude(), {
		prefetch: { from: snapshotStart, days: snapshotDays },
		heightM: geo.getElevation(),
		humidity: zemanim.humidity,
		baseCandidates: true,                          // the horizon chart's (horizon-profile.js)
		moon,
		typical: printNeedsTypicalAir(endDateForLoop, geo.getLongitude())
	});
	if (loaded.notes.length)
		console.info(`Refraction (${geo.getLocationName()}):`, loaded.notes);

	// A year of path profiles is a large object graph, and postMessage clones it once for every worker, all on this
	// thread before the first week is sent. As one JSON string (made once, parsed in the worker) it is copied, not
	// walked. The snapshot is plain JSON (refraction-snapshot.js), so nothing is lost.
	/** @type {import('./worker.js').RefractionInit} */
	const init = {
		type: "refraction",
		tableJson: JSON.stringify(snapshotProvider(loaded.provider, geo, snapshotStart, snapshotDays)),
		normals: loaded.normals,
		horizon: horizonForWorker(loaded.horizon, { events: horizonsNeeded, base: zemanim.baseLevel === true, moon: false, geo }),
		haze: loaded.haze
	};
	return { refraction: loaded, init };
}

const [centreRefraction, ...perLocationRefraction] = await Promise.all([
	refractionFor(geoLocation, true),
	...(multiLocation ? locationGeos.map(geo => refractionFor(geo, false)) : [])
]);
/** One per location, in order (with one location, the centre's). */
const locationRefractions = multiLocation ? perLocationRefraction : [centreRefraction];
// over the base level where a location's horizon carries it (the elevation setting's default), else as before
usesElevation = locationRefractions.map(r => elevationInUse(zemanim, r.refraction.horizon));
elevationLabels.forEach(fill => fill());

const refraction = centreRefraction.refraction;

// ─── Visible sunrises ────────────────────────────────────────────────────────
// Before the pages, each day once, and kept for the next print (print/sunrises.js). Several locations: the centre's only
// for the nights of the moon pages, which start three days after the molad; the locations' for every day.
const printedDays = daysBetween(baseDateForLoop, endDateForLoop);
const moonMornings = moonMonths.flatMap(({ year, month }) =>
	daysBetween(...(/** @type {[Temporal.PlainDate, Temporal.PlainDate]} */ ([3, 15].map(day => mRender.dateOf(year, month, day))))));
/** The whole disk's too, where the page shows it */
const fullSunrise = zemanimInHTML.includes('testSunriseHBWorking') || !!document.querySelector('[data-zyFind="sunriseTable"]');
/** @param {Awaited<ReturnType<typeof refractionFor>>} r @param {GeoLocation} geo @param {Temporal.PlainDate[]} dates @param {boolean} full */
const sunrisePlace = (r, geo, dates, full) => ({ geo, zemanim, horizon: r.refraction.horizon, tableJson: r.init.tableJson, normals: r.init.normals, dates, full });
const allRefractions = multiLocation ? [centreRefraction, ...perLocationRefraction] : [centreRefraction];
(await printSunrises(multiLocation
	? [sunrisePlace(centreRefraction, geoLocation, moonMornings, false),
		...perLocationRefraction.map((r, i) => sunrisePlace(r, locationGeos[i], printedDays, fullSunrise))]
	: [sunrisePlace(centreRefraction, geoLocation, printedDays, fullSunrise)],
(done, total) => progress.set(`Calculating sunrises: ${done} / ${total}`)))
	.forEach((sunrises, i) => { allRefractions[i].init.sunrises = sunrises; });

// The moon workers take the same message as the weekly ones
// Each worker holds a copy of what it needs of the horizons (and traces it, where the sunrises weren't had): fewer workers
// for large ones, or the page can run out of memory.
// The moon workers take up to half of the budget, the weekly ones what is left (more as moon workers finish)
const bytesOf = (/** @type {(typeof locationRefractions)[number]} */ { init }) =>
	(Object.keys(init.sunrises ?? {}).length ? horizonBytes : workingBytes)([init.horizon]);
const moonWorkerBytes = bytesOf(centreRefraction);
const weekWorkerBytes = locationRefractions.reduce((sum, r) => sum + bytesOf(r), 0);
const moonHorizon = centreRefraction.refraction.horizon?.moon;
mRender.start({
	...centreRefraction.init,
	horizon: centreRefraction.init.horizon && { ...centreRefraction.init.horizon, ...(moonHorizon ? { moon: moonHorizon } : {}) }
}, workersWithin(moonWorkerBytes, WORKING_BUDGET / 2));
const maxWeekWorkers = () => Math.max(1, Math.min(workerBudget - mRender.running,
	workersWithin(weekWorkerBytes, WORKING_BUDGET - mRender.running * moonWorkerBytes)));

const yearsForDisplay = [dateForCal.year];
if (continueToNext) {
	yearsForDisplay.push(dateForCal.year + 1);
	if (baseDate.month == baseDate.monthsInYear)
		yearsForDisplay.shift();
}
const displayYears = yearsForDisplay.map(year => year > 3000 ? new HebrewNumberFormatter().formatHebrewNumber(year) : year)

const title = config.title + ` (${displayYears.join('-')})`
document.title = title + " - " + document.title;
for (const locName of document.querySelectorAll("[data-zyLocationText]"))
	locName.appendChild(document.createTextNode(title))

function renderGoldPlaques() {
	const fontSize = 28, fontWeight = 700;
	const fontFamily = getComputedStyle(document.documentElement)
		.getPropertyValue('--body-font') || 'serif';
	const font = `${fontWeight} ${fontSize}px ${fontFamily}`;
	const strokeWidth = 2.5, padX = 6, padY = 5;
	const scale = 4; // supersample so it stays crisp at print resolution

	// One measuring context for every plaque
	const measureCtx = document.createElement('canvas').getContext('2d');
	measureCtx.font = font;

	document.querySelectorAll('.plaque').forEach(plaque => {
		const source = plaque.querySelector('.goldPlaqueSourceText');
		/** @type {HTMLImageElement} */
		const img = plaque.querySelector('.goldPlaqueImg');
		if (!source || !img) return;
		const text = source.textContent;

		// Measure first
		const m = measureCtx.measureText(text);
		const ascent = m.actualBoundingBoxAscent || fontSize * 0.8;
		const descent = m.actualBoundingBoxDescent || fontSize * 0.3;
		const cw = Math.ceil(m.width + padX * 2 + strokeWidth * 2);
		const ch = Math.ceil(ascent + descent + padY * 2 + strokeWidth * 2);

		// Draw at supersampled resolution
		const canvas = document.createElement('canvas');
		canvas.width = cw * scale;
		canvas.height = ch * scale;
		const ctx = canvas.getContext('2d');
		ctx.scale(scale, scale);
		ctx.font = font;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';

		const cx = cw / 2, cy = ch / 2;
		const grad = ctx.createLinearGradient(0, cy - ascent, 0, cy + descent);
		grad.addColorStop(0.0, '#c7972f');
		grad.addColorStop(0.2, '#916718');
		grad.addColorStop(0.4, '#fde97d');
		grad.addColorStop(0.6, '#d9a941');
		grad.addColorStop(0.8, '#fddd8b');
		grad.addColorStop(1.0, '#f3c14b');

		ctx.lineJoin = 'round';
		ctx.strokeStyle = 'black';
		ctx.lineWidth = strokeWidth;
		ctx.strokeText(text, cx, cy);   // stroke first, mimicking paint-order
		ctx.fillStyle = grad;
		ctx.fillText(text, cx, cy);    // gold fill on top

		img.src = canvas.toDataURL('image/png');
		img.width = cw;
		img.height = ch;
	});
}

async function readyThenRender() {
	const fontFamily = getComputedStyle(document.documentElement)
		.getPropertyValue('--body-font') || 'serif';
	await Promise.all([
		document.fonts.load(`700 26px ${fontFamily}`),
		document.fonts.ready
	]);
	await new Promise(res => {
		if (document.readyState === 'complete') res();
		else window.addEventListener('load', res, { once: true });
	});
	renderGoldPlaques();
}

readyThenRender();

for (const locName of document.querySelectorAll('[data-zylocationname]'))
	locName.appendChild(document.createTextNode(config.title))

const prayerAngle = document.querySelector('[data-zy-prayer-angle]')
if (prayerAngle) {
	const harHabait = new GeoLocation('Jerusalem, Israel', 31.778, 35.2354, "Asia/Jerusalem");
	prayerAngle.appendChild(document.createTextNode(geoLocation.getRhumbLineBearing(harHabait).toFixed(2) + "°"))
}

const timezoneTrans = analyzeTimeZoneCycle(baseDate.withCalendar("iso8601"), endDate.withCalendar("iso8601"), geoLocation.getTimeZone());
const dstText = document.querySelector('[data-zyFind="timeZoneOutlier"]');

if (!timezoneTrans.hasTransition || !timezoneTrans.outlier.start) {
	document.querySelector('[data-zyFind="timeZoneSentence"]').remove();
} else {
	dstText.innerHTML = dstText.innerHTML.split("|")[timezoneTrans.bracketing.isDST ? 1 : 0];
	document.querySelector('[data-zyReplace="timezoneStartDate"]').innerHTML =
		timezoneTrans.outlier.start.toLocaleString(undefined, { 'month': "short" })
		+ ". "
		+ getOrdinal(timezoneTrans.outlier.start.day, true)

	document.querySelector('[data-zyReplace="timezoneEndDate"]').innerHTML =
		timezoneTrans.outlier.end.toLocaleString(undefined, { 'month': "short" })
		+ ". "
		+ getOrdinal(timezoneTrans.outlier.end.day, true)
}

// Everything that is the same for every week goes to each worker once; the weeks only carry their date.
// Built here (not earlier) so the template HTML includes the location / date text filled in above.
/** @type {import('./worker.js').WorkerInit} */
const weekInit = {
	type: "init",
	israel: inIsrael,
	zemanim,
	geoCoordinates: glArgs,
	locations: multiLocation ? locationArgs : [glArgs],
	htmlElems: baseTable.outerHTML + secondSide.outerHTML,
	calendar: cal,
	tekufaMidpoint: config.calendarToggle.tekufaMidpoint,
	timeFormat: config.timeFormat,
	lang: config.language,
	addedZemanim: [...document.querySelectorAll('[data-zmanToCapture]')].map(elem => elem.getAttribute('data-zmantocapture'))
};

/** @type {import('./worker.js').singlePageParams[]} */
const arrayOfFuncParams = Array.from({ length: weeksForLoop }, (_, week) => ({
	week,
	date: baseDateForLoop.add({ weeks: week }).toString()
}));

// The technical specifications are for the centre
const fundamentalTable = document.querySelector('[data-zyFind="adjustmentsTable"]');
if (fundamentalTable) {
	if (useOhrHachaim) {
		fundamentalTable.remove();
	} else {
		const zmanCalc = new ZemanFunctions(geoLocation, zemanimConfigFrom(zemanim,
			{ atmosphereProvider: refraction.provider, horizon: refraction.horizon, haze: refraction.haze }));

		const winterSolstice = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 21, month: 12 }))
		const summerSolstice = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 21, month: 6 }))
		const equinox = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 20, month: 3 }))

		fundamentalTable.querySelector('[data-zylengthofmil]').insertAdjacentText(
			'afterbegin',
			`${zmanCalc.timeRange.equinox.milLength.total("minutes").toFixed(2)}-seasonal-minute mil`
		);

		['dawn', 'nightfall', 'stringentNightfall']
			.forEach(zman => fundamentalTable.querySelector(`[data-zyReplace="${zman}"]`)
				.insertAdjacentText(
					'afterbegin',
					zmanCalc.timeRange.equinox[zman].total("minutes").toFixed(2)
				))

		const minuteFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "minute", maximumFractionDigits: 0 });
		fundamentalTable.querySelector('[data-zyReplace="candleLighting"]').innerHTML = config.customTimes.candleLighting.toString()
		fundamentalTable.querySelector('[data-zyReplace="tzetShabbat"]').innerHTML = [
			equinox.getShkiya().until(zDTFromFunc(equinox.getTzetMelakha())).total("minutes"),
			winterSolstice.getShkiya().until(zDTFromFunc(winterSolstice.getTzetMelakha())).total("minutes"),
			summerSolstice.getShkiya().until(zDTFromFunc(summerSolstice.getTzetMelakha())).total("minutes")
		].map((minutes, index) =>
			'~' + minuteFormatter.format(minutes)
			+ ". "
			+ "<span style='font-size: .8em'>" + ["(Spring/Fall)", "(Winter)", "(Summer)"][index] + "</span>").join("<br>")
	}
}

/** @type {Record<string, Record<string, Record<string, string>>>} */
const addedZemanim = {};

/** Per location: visible minus sea-level sunrise per date (ms), reported by the workers. @type {Record<string, number>[]} */
const sunriseOffsets = weekInit.locations.map(() => ({}));

/** Month-grid day contents from the workers. @type {Record<string, import('./worker.js').GridDay>} */
const monthGridDays = {};

const properPaging = document.querySelector('[data-insertBefore]');

/** @type {ReturnType<import('./worker.js').default>[]} */
const weekResults = new Array(arrayOfFuncParams.length);

/** @type {import('./worker.js').RefractionInit[]} */
const refractionMessages = locationRefractions.map(({ init }, index) => ({ ...init, index }));

pool.splice(maxWeekWorkers()).forEach(worker => worker.terminate());
const startedWorkers = pool.length;

const weeksStarted = performance.now();
progress.set(`Calculating weeks: 0 / ${arrayOfFuncParams.length}`);

await new Promise((resolve, reject) => {
	let nextTask = 0;
	let completed = 0;
	let failed = false;
	/** week workers not yet terminated */
	let liveWorkers = 0;
	/** week workers started on cores the moon workers freed */
	let addedWorkers = 0;

	const failAll = (/** @type {any} */ err) => {
		if (failed) return;
		failed = true;
		pool.forEach(w => w.terminate());
		// A worker's ErrorEvent says little in the console; spell it out on the page too
		const message = err instanceof ErrorEvent
			? `${err.message || "Worker failed to load"} (${err.filename || "worker"}${err.lineno ? ":" + err.lineno : ""})`
			: err instanceof Error ? err.message : String(err);
		progress.fail("The weekly pages could not be calculated: " + message.split("\n")[0]);
		reject(err);
	};

	if (earlyWorkerError)
		return failAll(earlyWorkerError);

	/** @param {Worker} worker */
	const startWorker = worker => {
		liveWorkers++;
		worker.addEventListener('error', failAll);

		// Once per worker, before any week: messages are handled in order, so all are in place in time
		refractionMessages.forEach(message => worker.postMessage(message));
		worker.postMessage(weekInit);

		const dispatch = () => {
			if (nextTask < arrayOfFuncParams.length)
				worker.postMessage(arrayOfFuncParams[nextTask++]);
			else {
				worker.terminate(); // queue drained, free the thread
				liveWorkers--;
			}
		};

		worker.addEventListener('message', (/** @type {MessageEvent<any>} */ msg) => {
			if (msg.data.error)
				return failAll(new Error(`Week ${msg.data.week}: ${msg.data.error}`));

			weekResults[msg.data.week] = msg.data;
			addedZemanim[msg.data.week] = msg.data.addedZemanim;
			Object.assign(monthGridDays, msg.data.monthGridDays);
			msg.data.sunriseOffsets.forEach((/** @type {Record<string, number>} */ offsets, /** @type {number} */ index) =>
				Object.assign(sunriseOffsets[index], offsets));

			completed++;
			const seconds = (performance.now() - weeksStarted) / 1000;
			const left = seconds / completed * (arrayOfFuncParams.length - completed);
			progress.set(`Calculating weeks: ${completed} / ${arrayOfFuncParams.length}`
				+ (completed < arrayOfFuncParams.length ? ` (about ${Math.ceil(left / 60)} min left)` : ""));

			if (completed === arrayOfFuncParams.length) {
				mRender.onWorkerExit = null;
				console.info(`Weekly pages: ${arrayOfFuncParams.length} weeks for ${weekInit.locations.length} location(s) in ${seconds.toFixed(1)} s`
					+ ` on ${startedWorkers} worker(s)` + (addedWorkers ? ` (+${addedWorkers} on cores the moon pages no longer needed)` : ""));
				resolve();
			}
			dispatch();
		});

		dispatch();
	};

	for (const worker of pool) {
		worker.removeEventListener('error', recordEarlyWorkerError);
		startWorker(worker);
	}

	// Cores the moon workers have freed (all of them if there are no moon pages) go to the weeks, while
	// enough weeks are left to be worth a new worker's start-up
	const grow = () => {
		while (!failed && liveWorkers + mRender.running < workerBudget && liveWorkers < maxWeekWorkers()
			&& arrayOfFuncParams.length - nextTask >= MIN_WEEKS_FOR_NEW_WORKER) {
			const worker = spawnWorker(WORKER_URL);
			pool.push(worker);
			addedWorkers++;
			startWorker(worker);
		}
	};
	mRender.onWorkerExit = grow;
	grow();
});

// All week workers have terminated. Drop their listeners and initialization payloads.
pool.length = 0;
refractionMessages.length = 0;

// Results are already indexed by week, so no string-key sorting is needed
const lastWeek = arrayOfFuncParams.at(-1).week;

// ─── Month prefix pages ──────────────────────────────────────────────────────
// Each week that starts a Hebrew month gets an invisible marker (a comment, so it doesn't count as a
// page for CSS) right before its pages, and the month's prefix pages are moved there.
//
// The moon (Birkat Ha'Levana) month pages are prefix pages too, but MoonRender's own workers build them,
// and those can finish after the weekly ones; a page that wasn't in the document yet was never moved.
// So this waits for them, then places everything in one pass in document order, which keeps a month's
// moon page ahead of its static prefix pages (MoonRender puts them all before the Tishrei one).
//
// The same month can start twice in one print (a Gregorian year spans two Hebrew years; continueToNext
// covers two years):
//  - a page with data-monthYear (the moon pages) belongs to that year only, so it goes to that start
//  - a page without it (the static ones) goes to every start: a copy to the earlier ones, the original
//    to the last

/** @type {{ month: number, year: number, marker: Comment }[]} */
const prefixSlots = [];

for (const weekData of weekResults) {
	if (weekData.monthPrefix && weekData.week !== lastWeek) {
		const marker = document.createComment(` ${weekData.monthPrefixYear}-${weekData.monthPrefix} `);
		properPaging.before(marker);
		prefixSlots.push({ month: weekData.monthPrefix, year: weekData.monthPrefixYear, marker });
	}

	// One HTML parse per week instead of one per page
	properPaging.insertAdjacentHTML('beforebegin', weekData.htmlContent.join(''));
}

// The DOM owns these pages now. Don't retain a second copy of the year's HTML.
weekResults.length = 0;
progress.set("Finishing the moon pages…");
await mRender.monthPagesReady;
insertMonthGrids(config.language, monthGridDays);

/**
 * A common year's Adar is month 12 (as the moon and hiloulot pages number it), yet of the two static Adar pages,
 * 12 is about Adar I, which only a leap year has, and 13 is the Purim one. So at a common year's Adar the
 * Purim page stands in for 12, and the Adar I page is left out.
 * @param {Element} page @param {number} month @param {{ month: number, year: number }} slot
 */
function staticAdarMonth(page, month, slot) {
	if ((month !== 12 && month !== 13) || page.hasAttribute('data-monthYear') || page.classList.contains('hiloulot')
		|| slot.month !== 12 || isHebrewLeapYear(slot.year))
		return month;
	return month === 13 ? 12 : -1;
}

function isHebrewLeapYear(/** @type {number} */ year) {
	return Temporal.PlainDate.from({ calendar: 'hebrew', year, month: 1, day: 1 }).monthsInYear === 13;
}

// A static list, so the copies inserted below are never picked up again
for (const page of document.querySelectorAll('[data-monthPrefix]')) {
	const month = Number(page.getAttribute('data-monthPrefix'));
	const year = page.hasAttribute('data-monthYear') ? Number(page.getAttribute('data-monthYear')) : null;
	const slots = prefixSlots.filter(slot => slot.month === staticAdarMonth(page, month, slot)
		&& (year === null || slot.year === year));
	if (!slots.length) {
		// the Adar I page in a print whose only Adar is a common year's
		if (prefixSlots.some(slot => slot.month === 12 && staticAdarMonth(page, month, slot) === -1))
			page.remove();
		continue; // its month doesn't start in this print: left where it is, as before
	}

	slots.forEach((slot, index) => {
		let placed = page;
		if (index < slots.length - 1) {
			placed = /** @type {Element} */ (page.cloneNode(true));
			// ids must stay unique; the original keeps them
			placed.removeAttribute('id');
			placed.querySelectorAll('[id]').forEach(elem => elem.removeAttribute('id'));
		}
		slot.marker.before(placed); // after the month's pages already placed, so document order is kept
		if (placed.classList.contains('hiloulot'))
			setHiloulotYear(placed, slot.year);
	});
}

if (footer)
	footer.remove();
else if (secondSide)
	secondSide.remove();
baseTable.remove();

insertBackZemanim();
await preparePrint();
await fitAllPages();
progress.done();

/**
 * Safety net for a page whose content still overflows its 4in×6in box: fit.js shrinks it (never below 90%).
 * Runs once fonts are in and the header fit and fitty have settled, as they change what a page holds.
 */
async function fitAllPages() {
	await document.fonts.ready;
	await nextFrame(); // let fitty settle after the header fit

	const pages = [...document.querySelectorAll('.page')].filter(page => page.getClientRects().length);
	const text = (/** @type {Element | null | undefined} */ el) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
	const label = (/** @type {HTMLElement} */ page, /** @type {number} */ index) => {
		const name = text(page.querySelector('.secondPageHeader'))
			|| text(page.querySelector('.templateDateInner'))
			|| text(page.querySelector('h1, h2'));
		return `page ${index + 1}${name ? ` (${name.slice(0, 60)})` : ''}`;
	};
	const { shrunk, overflowing } = fitPages(pages, label);
	if (shrunk.length || overflowing.length)
		console.info('print fit: shrunk', shrunk.map(page => label(page, pages.indexOf(page))), 'overflowing', overflowing.map(page => label(page, pages.indexOf(page))));
}

function insertBackZemanim() {
	/**
	 * @type {Record<string, Map<Temporal.PlainDate, any>>}
	 */
	const formattedBackZemanim = Object.values(addedZemanim).reduce((acc, item) => {
		Object.entries(item).forEach(([key, value]) => {
			if (!acc[key]) acc[key] = new Map();
			Object.entries(value).forEach(([k, v]) => {
				const dateKey = Temporal.PlainDate.from(k);
				if (Temporal.PlainDate.compare(dateKey, baseDate) >= 0 &&
					Temporal.PlainDate.compare(dateKey, endDate) <= 0) {
					acc[key].set(dateKey, v);
				}
			});
		});
		return acc;
	}, /** @type {Record<string, Map<Temporal.PlainDate, any>>} */({}));

	// Month names in the calendar the columns are actually in (Gregorian columns used to get Hebrew names)
	const monthNameLocale = (config.language == 'he' ? 'he' : 'en') + '-u-ca-' + (cal == 'hebrew' ? 'hebrew' : 'gregory');

	// Get all unique zeman names
	const zemanNames = Object.keys(formattedBackZemanim);

	// For each zeman, create a table
	zemanNames.forEach(zemanName => {
		const dateMap = formattedBackZemanim[zemanName];

		if (!dateMap || dateMap.size === 0) return;

		// Group dates by month
		/** @type {Map<string, Map<number, any>>} */
		const monthData = new Map();
		dateMap.forEach((value, date) => {
			const monthKey = `${date.year}-${String(date.month).padStart(2, '0')}`;
			if (!monthData.has(monthKey)) {
				monthData.set(monthKey, new Map());
			}
			monthData.get(monthKey).set(date.day, value);
		});

		// Sort month keys chronologically
		const sortedMonths = Array.from(monthData.keys()).sort();

		if (sortedMonths.length === 0) return;

		// Split months into two chunks (or one if only a few months)
		const chunkCount = zemanName == 'rambamYomi' ? 3 : 2;

		const monthChunks = (sortedMonths.length <= endDate.monthsInYear / 4)
			? [sortedMonths]
			: Array.from({ length: chunkCount }, (_, i) => {
				const start = Math.ceil(i * sortedMonths.length / chunkCount);
				const end = Math.ceil((i + 1) * sortedMonths.length / chunkCount);
				return sortedMonths.slice(start, end);
			});

		let insertAfterElement = [...document.querySelectorAll(`[data-zmanToCapture]`)]
			.find(elem => (elem instanceof HTMLElement) && elem.getAttribute('data-zmantocapture').startsWith(zemanName));

		const zemanTitle = zemanName
			.replace("get72Seasonal", "Full-Length Rabbenu Tam")
			.replace("getPlagHaminhaMaamarMordechi", "Pelag Ha'Minḥa - Ma'amar Mordekhi")
			.replace("testSunriseHBWorking", "Full Solar-Sphere Sunrise (H\"B)")

		// Create a table for each chunk
		monthChunks.forEach((monthChunk, chunkIndex) => {
			// Each month's name and length computed once, instead of a try/catch date build per cell
			const months = monthChunk.map(monthKey => {
				const [year, month] = monthKey.split('-').map(Number);
				const firstDay = Temporal.PlainDate.from({ year, month, day: 1, calendar: cal });
				return {
					name: firstDay.toLocaleString(monthNameLocale, { month: 'short' }),
					daysInMonth: firstDay.daysInMonth,
					values: monthData.get(monthKey)
				};
			});
			const maxDays = Math.max(...months.map(m => m.daysInMonth));

			const tableWrapper = document.createElement('div');
			tableWrapper.classList.add('zemanim-table-wrapper');

			// Table title (zeman name + page number if multiple pages)
			const title = document.createElement('div');
			title.classList.add('zemanim-table-title');
			title.textContent = monthChunks.length > 1
				? `${zemanTitle} (${chunkIndex + 1}/${monthChunks.length})`
				: zemanTitle;
			tableWrapper.appendChild(title);

			// Create the table
			const table = document.createElement('table');
			table.classList.add('zemanim-table');

			// Header row with months
			const thead = document.createElement('thead');
			const headerRow = document.createElement('tr');

			// Corner cell
			const cornerCell = document.createElement('th');
			cornerCell.classList.add('corner-cell');
			cornerCell.textContent = 'Day';
			headerRow.appendChild(cornerCell);

			// Month headers for this chunk only
			for (const { name } of months) {
				const th = document.createElement('th');
				th.textContent = name;
				headerRow.appendChild(th);
			}
			thead.appendChild(headerRow);
			table.appendChild(thead);

			// Body rows: as many days as the longest month in the chunk (30 Hebrew, 31 Gregorian)
			const tbody = document.createElement('tbody');

			for (let day = 1; day <= maxDays; day++) {
				const row = document.createElement('tr');

				// Day cell
				const dayCell = document.createElement('td');
				dayCell.classList.add('day-cell');
				dayCell.textContent = day.toString();
				row.appendChild(dayCell);

				// Data cells for each month in this chunk
				for (const { daysInMonth, values } of months) {
					const cell = document.createElement('td');

					if (day > daysInMonth) {
						// Day doesn't exist in this month (e.g. Feb 30)
						cell.classList.add('empty-cell');
					} else if (values && values.has(day)) {
						cell.innerHTML = values.get(day);
						cell.classList.add('data-cell');
					} else {
						cell.textContent = '—';
						cell.classList.add('no-data-cell');
					}

					row.appendChild(cell);
				}

				tbody.appendChild(row);
			}
			table.appendChild(tbody);
			tableWrapper.appendChild(table);

			const zemanTablePage = document.createElement("div")
			zemanTablePage.classList.add("page")
			if (!(chunkIndex % 2))
				zemanTablePage.classList.add("verso")
			zemanTablePage.appendChild(tableWrapper);

			insertAfterElement.insertAdjacentElement('afterend', zemanTablePage);
			insertAfterElement = zemanTablePage;
		});
	});
}

/**
 * The earliest and latest visible-minus-sea-level sunrise over the printed range
 * @param {Record<string, number>} offsets
 */
function offsetExtremes(offsets) {
	/** @type {{ earliest: { msDiff: number, date: string | null }, latest: { msDiff: number, date: string | null } }} */
	const diffs = {
		earliest: { msDiff: 0, date: null },
		latest: { msDiff: 0, date: null }
	};

	for (const [date, msDiff] of Object.entries(offsets)) {
		const plainDate = Temporal.PlainDate.from(date);
		if (Temporal.PlainDate.compare(plainDate, baseDate) < 0 || Temporal.PlainDate.compare(plainDate, endDate) > 0)
			continue;

		if (msDiff < 0 && (diffs.earliest.date === null || msDiff < diffs.earliest.msDiff))
			diffs.earliest = { msDiff, date };
		else if (msDiff > 0 && (diffs.latest.date === null || msDiff > diffs.latest.msDiff))
			diffs.latest = { msDiff, date };
	}

	return diffs;
}

/** @param {{ msDiff: number, date: string | null }} slot */
function offsetHTML(slot) {
	if (slot.date === null)
		return "N/A";
	const dur = Temporal.Duration.from({ milliseconds: Math.abs(slot.msDiff) }).round({ smallestUnit: "second" });
	return formatDuration(dur) + `<div style='font-size:.8em;'>(${slot.date})</div>`;
}

async function preparePrint() {
	await nextFrame();

	const resizeElems = /** @type {HTMLElement[]} */ ([...document.getElementsByClassName('secondPageHeader')]
		.map(elem => [elem.firstElementChild, elem.lastElementChild])
		.flat())

	/**
	 * Shrinks every header until its text fits on one line. All elements are bisected together on a
	 * 0.5px grid, writing every size first and then reading every height, so each round costs one layout
	 * for the whole document (about 7 rounds) instead of one layout per element per 0.5px step.
	 */
	function fitHeaders() {
		for (const el of resizeElems)
			el.style.fontSize = '';  // Reset to CSS default

		const fitsOneLine = (/** @type {{ el: HTMLElement, lineHeight: number }} */ s) => s.el.scrollHeight <= s.lineHeight * 1.1;

		let pending = resizeElems
			.map(el => {
				const style = getComputedStyle(el);
				return { el, lineHeight: parseFloat(style.lineHeight), lo: 4, hi: parseFloat(style.fontSize), mid: 0 };
			})
			.filter(s => s.hi > s.lo && !fitsOneLine(s));

		while (pending.length) {
			for (const s of pending) // writes
				s.el.style.fontSize = (s.mid = Math.floor(s.lo + s.hi) / 2) + 'px';

			for (const s of pending) { // reads
				if (fitsOneLine(s)) s.lo = s.mid;
				else s.hi = s.mid;
			}

			pending = pending.filter(s => {
				const done = Math.floor(s.lo + s.hi) / 2 <= s.lo;
				if (done)
					s.el.style.fontSize = s.lo + 'px';
				return !done;
			});
		}
	}

	const parshaNames = document.getElementsByClassName('parshaName');

	if (parshaNames.length) {
		const fittyElems = [...parshaNames];

		// @ts-ignore
		window.fittyElem = fitty(fittyElems, { multiLine: true, minSize: 8 })
	}

	// Subsequent resizes still refit at most once per frame.
	let resizeQueued = false;
	window.addEventListener('resize', () => {
		if (resizeQueued) return;
		resizeQueued = true;
		requestAnimationFrame(() => {
			resizeQueued = false;
			fitHeaders();
		});
	});

	// Visible-sunrise summary: the extremes of (visible - sea-level sunrise) over the printed range,
	// from the offsets the workers reported. Replaces the ChaiTables-based table and its QR code.
	const vsTable = document.querySelector('[data-zyFind="vsTable"]');
	const firstHorizon = locationRefractions[0].refraction.horizon;
	const diffs = offsetExtremes(sunriseOffsets[0]);

	if (vsTable && firstHorizon && (diffs.earliest.date || diffs.latest.date)) {
		// "radius" now describes the area the server searched for the best vantage points
		const radiusElem = vsTable.querySelector('[data-zyReplace="sunriseRadius"]');
		const areaRadius = firstHorizon.area?.radiusKm;
		if (radiusElem && areaRadius) {
			radiusElem.innerHTML = new Intl.NumberFormat(local, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 })
				.format(areaRadius);
		} else if (radiusElem) {
			radiusElem.previousElementSibling?.remove();
			radiusElem.remove();
		}

		for (const [which, slot] of /** @type {const} */ ([['earliestOffset', diffs.earliest], ['latestOffset', diffs.latest]])) {
			const cell = vsTable.querySelector(`[data-zyReplace="${which}"]`);
			if (cell)
				cell.innerHTML = offsetHTML(slot);
		}
	} else if (vsTable) {
		vsTable.remove();
	}

	// Several locations: the same summary, a row per location
	const vsTableMulti = document.querySelector('[data-zyFind="vsTableMulti"]');
	if (vsTableMulti) {
		let rows = 0;
		weekInit.locations.forEach((args, index) => {
			const locDiffs = offsetExtremes(sunriseOffsets[index]);
			if (!locDiffs.earliest.date && !locDiffs.latest.date)
				return;
			rows++;

			const name = document.createElement("div");
			name.className = "vsName";
			name.appendChild(document.createTextNode(args[0]));
			vsTableMulti.appendChild(name);

			for (const slot of [locDiffs.earliest, locDiffs.latest]) {
				const cell = document.createElement("div");
				cell.className = "vsValue";
				cell.innerHTML = offsetHTML(slot);
				vsTableMulti.appendChild(cell);
			}
		});
		if (!rows)
			vsTableMulti.remove();
	}

	// The ChaiTables QR code has nothing to point to any more
	document.getElementById('qrCodeVisualSunrise')?.remove();

	const qrCodeDigitalView = document.getElementById('qrCodeDigitalView');
	if (qrCodeDigitalView) {
		const currentPage = digitalViewURL();
		qrCodeDigitalView.setAttribute('src', QrCode.render('svg-uri', QrCode.generate(currentPage.toString())));
	}

	// Terrain profile page — horizon silhouette with base level
	if (firstHorizon?.points?.length) {
		const observerHeight = firstHorizon.points[0]?.height ?? geoLocation.getElevation();
		renderHorizonProfiles(
			firstHorizon,
			geoLocation.getLatitude(),
			observerHeight,
			baseDateForLoop.withCalendar("iso8601").year
		);
	}

	// Wait for both prerequisites before measuring all the headers once.
	await document.fonts.ready;
	await nextFrame();
	await nextFrame();
	fitHeaders();
}

/**
 * The website's calendar for the same place. A URL-param print passes its own params on; a JSON config's
 * are spelled out (for several locations, their centre).
 */
function digitalViewURL() {
	const url = new URL(location.href);
	url.protocol = 'https:';
	url.hostname = 'royzmanim.com';
	url.port = '';
	url.pathname = '/calendar';

	if (config.source == 'json') {
		url.search = '';
		url.searchParams.set('locationName', config.title);
		url.searchParams.set('lat', geoLocation.getLatitude().toString());
		url.searchParams.set('long', geoLocation.getLongitude().toString());
		url.searchParams.set('elevation', geoLocation.getElevation().toString());
		url.searchParams.set('timeZone', geoLocation.getTimeZone());
	}

	return url;
}

/** @param {Temporal.Duration} duration */
function formatDuration(duration) {
	const totalSeconds = Math.round(duration.total("seconds"));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	// Use Intl.DurationFormat when available, fallback otherwise
	// @ts-ignore
	if (typeof Intl.DurationFormat !== "undefined") {
		// @ts-ignore
		return new Intl.DurationFormat(local, { minute: "short", second: "short" })
			.format({ minutes, seconds });
	}
	return `${minutes}m ${seconds}s`; // safe fallback
}
