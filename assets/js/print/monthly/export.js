//@ts-check

import { GeoLocation } from "../../../libraries/kosherZmanim/kosher-zmanim.js";
import { settings } from "../../settings/handler.js";
import { HebrewNumberFormatter } from "../../core/WebsiteCalendar.js";
import { Previewer } from "../../../libraries/paged.js"
import fitty from "../../../libraries/fitty.js";
import QrCode from "../../../libraries/qrCode.js";
import { fitPages, overflows } from "../fit.js";

import { ZemanFunctions, visibleHorizonsOf, zDTFromFunc } from "../../core/ROYZmanim.js";
import { zemanimOptions, zemanimConfigFrom, elevationInUse } from "../../core/zmanimSettings.js";
import { loadPrintRefraction, fillVisibleSunriseTable } from "../refraction.js";
import { daysBetween, printSunrises } from "../sunrises.js";
import { horizonForWorker } from "../../core/refraction-snapshot.js";

import { drawPrintMap } from "../../ui/map.js";
import { WORKING_BUDGET, horizonBytes, spawnWorker, workersWithin, workingBytes } from "../../misc/worker.js";
import { isInIsrael } from "../../misc/israel.js";
import { detectJit } from "../../misc/detect-jit.js";
import { nextFrame, earliestYear } from "../../misc/util.js";

// paged.js lays the pages out on screen, and printing keeps that layout, so it mustn't depend on the screen.
// The headings (Bootstrap's sizes, plain.css) grow with the window's width below 75em (and the root font follows the
// browser's font-size setting), which moved the page breaks on smaller or zoomed windows. Pin them to their desktop
// sizes, and keep the light colours: in dark mode the text would print light grey.
// Added at the end of <head>: after the library and plain.css, before the page's own styles, which still win.
const fixedLayoutStyle = document.createElement("style");
fixedLayoutStyle.textContent = `
	:root {
		font-size: 16px;
		color-scheme: light;
		--text: #212529;
		--bg: #fff;
		--panel: #fff;
		--muted: rgba(33, 37, 41, 0.75);
		--link: #0d6efd;
		--border: #dee2e6;
		--card-border: rgba(0, 0, 0, .175);
	}
	h1 { font-size: 2.5rem; }
	h2 { font-size: 2rem; }
	h3 { font-size: 1.75rem; }
	h4, legend { font-size: 1.5rem; }`;
document.head.appendChild(fixedLayoutStyle);

/**
 * A status line pinned to the top of the screen (never printed) while the print is built, so a slow year or a
 * failure shows on the page and not only in the console.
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
	document.body.appendChild(bar);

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

// Some browsers run the site without their JavaScript optimizer (Edge's "Enhance your security on the web"),
// which makes the visible-sunrise ray tracing ~30x slower. Only checked in Chromium browsers: the check is
// calibrated on their engine (V8), and that's where the setting is. See print/weekly/export.js.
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

const printParam = new URLSearchParams(window.location.search);
// softerContrast (lessContrast in older links)
if (printParam.has('softerContrast') || printParam.has('lessContrast')) {
	document.documentElement.style.setProperty('--bg', 'snow');
	document.documentElement.style.setProperty('--text', '#1A0033');
}

const yearParam = parseInt(printParam.get('year'));
const monthParam = parseInt(printParam.get('month'));
/** The year given decides the calendar (above 4000 is a Hebrew year, as in the Weekly); without one, the language
 * does. The months, their headings and the first date of each row follow it (worker.js)
 * @type {'iso8601'|'hebrew'} */
const cal = !isNaN(yearParam) ? (yearParam > 4000 ? 'hebrew' : 'iso8601')
	: settings.language() == 'en' ? 'iso8601' : 'hebrew';
const dateForCal = {
	// the first month printed, in that year's calendar (the print runs from it to the year's end). currentMonth is
	// for links made outside the site, not the print dialog
	month: monthParam >= 1 ? monthParam
		: printParam.has('currentMonth') && !printParam.has('year') ? Temporal.Now.plainDateISO().withCalendar(cal).month : 1,
	// not before the Gregorian calendar's first whole year
	year: Math.max(earliestYear(cal), printParam.has('year') ? parseInt(printParam.get('year')) : Temporal.Now.plainDateISO().withCalendar(cal).year),
}

if (isNaN(settings.location.lat()) && isNaN(settings.location.long())) {
	window.location.href = "/"
}

/** @type {[string, number, number, number, string]} */
// @ts-ignore
const glArgs = Object.values(settings.location).map(numberFunc => numberFunc())
const geoLocation = new GeoLocation(...glArgs);

const inIsrael = isInIsrael(geoLocation.getLatitude(), geoLocation.getLongitude());
const useOhrHachaim = inIsrael || settings.calendarToggle.forceSunSeasonal()
/** Whether the times are elevated: until the horizon is loaded, as without one (set again below, before the
 * labels are sent to the workers) */
let useElevation = settings.calendarToggle.useElevation(inIsrael);
/** The labels that show the elevation, filled in again once it is known @type {(() => void)[]} */
const elevationLabels = [];
const amudehHoraahIndicators = [...document.querySelectorAll('[data-zfFind="luachAmudehHoraah"]')].filter(elem => elem instanceof HTMLElement);
const ohrHachaimIndicators = [...document.querySelectorAll('[data-zfFind="luachOhrHachaim"]')].filter(elem => elem instanceof HTMLElement);
if (useOhrHachaim) {
	amudehHoraahIndicators.forEach(elem => elem.remove());
} else {
	ohrHachaimIndicators.forEach(elem => elem.remove());
}

/** @type {HTMLElement} */
// @ts-ignore
const baseTable = document.getElementsByClassName('tableGrid')[0];

if (useOhrHachaim || printParam.has('mergeTzet')) {
	const humraTzet = baseTable.querySelector('[data-zyData="getTzetHumra"]');
	if (humraTzet) {
		/** @type {HTMLElement} */
		// @ts-ignore
		const headerTzet = humraTzet.previousElementSibling.previousElementSibling;
		headerTzet.removeAttribute('data-zyHeaderContainer');
		headerTzet.setAttribute('data-zyData', 'getTzet');
		headerTzet.style.removeProperty('grid-column-end');
		headerTzet.style.gridRow = '1 / span 2';

		humraTzet.previousElementSibling.remove();
		humraTzet.remove();
	}
}

const listAllShitot = Array.from(baseTable.querySelectorAll('[data-zyData]')).map(elem => [elem.getAttribute('data-zyData'), elem.getAttribute('data-round')])
baseTable.style.gridTemplateColumns = Array.from(document.getElementsByClassName('tableHeader'))
	.filter(elem => !elem.hasAttribute('data-zyHeaderContainer'))
	.map((/** @type {HTMLElement} */elem) => {
		if (elem.hasAttribute('data-wide-column'))
			return '1.25fr';
		else if (elem.getAttribute('data-zyData') == 'blank')
			return '4.5fr';

		if (printParam.has('shabbatOnly')) {
			if (['date', 'candleLightingRT'].includes(elem.getAttribute('data-zyData')))
				return '1fr';

			return (elem.style.gridRow == '1 / span 2' ? '.8fr' : '.6fr');
		} else {
			return (elem.style.gridRow == '1 / span 2' ? '1fr' : '.85fr');
		}
	})
	.join(" ");

let local = settings.language() == 'he' ? 'he' : 'en'
if (navigator.languages.find(lang => lang.startsWith(local)))
	local = navigator.languages.find(lang => lang.startsWith(local));

const degreeFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "degree", unitDisplay: "narrow", maximumFractionDigits: 5 });
const meterFormatter = new Intl.NumberFormat(local, { style: "unit", unit: "meter", maximumFractionDigits: 0 });

if (document.querySelector('[data-zyReplace="latitude"]'))
	document.querySelector('[data-zyReplace="latitude"]')
		.appendChild(document.createTextNode(degreeFormatter.format(geoLocation.getLatitude())));
if (document.querySelector('[data-zyReplace="longitude"]'))
	document.querySelector('[data-zyReplace="longitude"]')
		.appendChild(document.createTextNode(degreeFormatter.format(geoLocation.getLongitude())));

const elevation = document.querySelector('[data-zyReplace="elevation"]');
if (elevation) {
	const text = elevation.appendChild(document.createTextNode(""));
	const fill = () => text.textContent = geoLocation.getElevation() == 0 || !useElevation
		? "Disabled"
		: meterFormatter.format(geoLocation.getElevation());
	fill();
	elevationLabels.push(fill);
}

/** @type {HTMLElement} */
const locationMapElem = document.querySelector('[data-zfFind="locationMap"]')
if (locationMapElem)
	// Not awaited: the tiles load while the rest of the page is built
	drawPrintMap(locationMapElem, [{ lat: geoLocation.getLatitude(), long: geoLocation.getLongitude() }], { lang: settings.language() })
		.catch(err => console.warn("Print map:", err));

const footer = document.getElementsByClassName("zyCalFooter")[0];
if (footer) {
	const geoCoordinates = footer.querySelector("[data-geoCoordinates]");
	if (geoCoordinates) {
		const text = geoCoordinates.appendChild(document.createTextNode(""));
		const fill = () => text.textContent = `(${[
			degreeFormatter.format(geoLocation.getLatitude()),
			degreeFormatter.format(geoLocation.getLongitude()),
			useElevation ? "↑" + meterFormatter.format(geoLocation.getElevation()) : ""
		].filter(Boolean).join(", ")})`;
		fill();
		elevationLabels.push(fill);
	}
	const tz = footer.querySelector("[data-timeZone]")
	if (tz)
		tz.appendChild(document.createTextNode(geoLocation.getTimeZone()))
}

const today = Temporal.Now.plainDateISO()
for (const genDate of document.getElementsByClassName("genDate"))
	genDate.appendChild(document.createTextNode([today.year, today.month, today.day].map(num=>num.toString().padStart(2, '0')).join("/")))

const secondSide = document.getElementsByClassName("secondSide")[0];

let plainDateForLoop = Temporal.Now.plainDateISO()
	.withCalendar(cal)
	.with({ month: dateForCal.month, day: 1, year: dateForCal.year })
const monthsForCal = plainDateForLoop.monthsInYear + (printParam.has('continueToNext') ? plainDateForLoop.add({ years: 1 }).monthsInYear : 0);
const yearsForDisplay = [...new Set([plainDateForLoop.year, plainDateForLoop.with({ month: 1 }).add({ months: monthsForCal - 1 }).year])]
	.map(year => settings.language() == "he" && cal == 'hebrew' ? new HebrewNumberFormatter().formatHebrewNumber(year) : year)
	.join(" - ")

const title = geoLocation.getLocationName() + ` (${yearsForDisplay})`
document.title = title + " - " + document.title;
for (const locName of document.querySelectorAll("[data-zyLocationText]"))
	locName.appendChild(document.createTextNode(title))

/** @type {Record<string, number>} */
const jewishYears = {};

const firstYearMonths = plainDateForLoop.monthsInYear;
/** Shabbat-only outside the pocket layouts: a month a task, and the pages hold as many days as fit (packShabbatPages).
 * The pocket ones keep two months a page */
const packShabbat = printParam.has('shabbatOnly') && !location.pathname.includes('pocket');
/** @type {number[]} */
const monthsToPrint = [];
for (let mIndex = plainDateForLoop.month; mIndex <= monthsForCal;
	mIndex = !printParam.has('shabbatOnly') || packShabbat ? mIndex + 1
		: mIndex <= firstYearMonths && mIndex + 2 > firstYearMonths + 1 ? firstYearMonths + 1 : mIndex + 2) {
	const jewishYear = plainDateForLoop.with({ month: 1 }).add({ months: mIndex - 1 }).withCalendar('hebrew').year.toString();

	if (!(jewishYear in jewishYears))
		jewishYears[jewishYear] = 1;
	else
		jewishYears[jewishYear] += 1;

	monthsToPrint.push(mIndex);
}

// ─── Month worker pool ───────────────────────────────────────────────────────
// Spawned now so the module loads (and the Temporal polyfill import) overlap with the refraction fetch.
// Nothing is posted until the refraction data is in. One core is left for this thread; never more workers
// than months. Each worker takes the next month as soon as it finishes one.
const WORKER_URL = '/assets/js/print/monthly/worker.js';
const poolSize = Math.max(1, Math.min(monthsToPrint.length, (navigator.hardwareConcurrency || 4) - 1));
/** @type {Worker[]} */
const pool = Array.from({ length: poolSize }, () => spawnWorker(WORKER_URL));
/** @type {ErrorEvent | null} */
let earlyWorkerError = null;
const recordEarlyWorkerError = (/** @type {ErrorEvent} */ e) => { earlyWorkerError ??= e; };
pool.forEach(worker => worker.addEventListener('error', recordEarlyWorkerError));

// ─── Refraction data (forecast air + terrain horizon), as on the web page ───
progress.set("Loading the horizon and weather data…");
const firstPrintedDate = plainDateForLoop;
const lastPrintedDate = plainDateForLoop.with({ month: 1 }).add({ months: monthsForCal }).subtract({ days: 1 });
const { refraction, refractionInit } = await loadPrintRefraction(geoLocation, firstPrintedDate, lastPrintedDate,
	{ humidity: settings.refraction.humidity() });
// over the base level where the horizon carries it (the elevation setting's default), else as before
useElevation = elevationInUse(zemanimOptions(settings, inIsrael), refraction?.horizon);
elevationLabels.forEach(fill => fill());

// A range of path profiles is a large object graph, and postMessage clones it once for every worker, all on
// this thread before the first month is sent. As one JSON string (made once, parsed in the worker) it is
// copied, not walked. The snapshot is plain JSON (refraction-snapshot.js), so nothing is lost.
const { table: refractionTable, ...refractionRest } = refractionInit;
/** @type {import('../refraction.js').RefractionInit} */
const refractionMessage = { ...refractionRest, tableJson: JSON.stringify(refractionTable) };

// The visible sunrises first, each once and kept for the next print (print/sunrises.js); the months' workers get them,
// and of the horizon only what the zemanim in the HTML may still trace
const zemanimInUse = zemanimOptions(settings, inIsrael);
const shitotInHTML = listAllShitot.map(([name]) => name);
[refractionMessage.sunrises] = await printSunrises([{
	geo: geoLocation, zemanim: zemanimInUse, horizon: refraction?.horizon, tableJson: refractionMessage.tableJson, normals: refractionInit.normals,
	// Shabbat only: the holidays among the other days are few, and left to the months' workers
	dates: daysBetween(firstPrintedDate, lastPrintedDate).filter(date => !printParam.has('shabbatOnly') || date.dayOfWeek == 6),
	full: shitotInHTML.includes('testSunriseHBWorking')
}], (done, total) => progress.set(`Calculating sunrises: ${done} / ${total}`));
refractionMessage.horizon = horizonForWorker(refractionInit.horizon,
	{ events: visibleHorizonsOf(['getNetz', ...shitotInHTML]), base: zemanimInUse.baseLevel === true, moon: false, geo: geoLocation });

// Everything that is the same for every month goes to each worker once; the months only carry their date.
/** @type {import('./worker.js').WorkerInit} */
const workerInit = {
	type: "init",
	israel: inIsrael,
	zemanim: zemanimInUse,
	geoCoordinates: glArgs,
	htmlElems: baseTable.outerHTML + (footer ? footer.outerHTML : "") + (secondSide ? secondSide.outerHTML : ""),
	calendar: cal,
	oneYear: plainDateForLoop.year == plainDateForLoop.with({ month: 1 }).add({ months: monthsForCal - 1 }).year,
	tekufaMidpoint: settings.calendarToggle.tekufaMidpoint(),
	timeFormat: settings.timeFormat(),
	lang: settings.language(),
	// @ts-ignore
	allShitot: listAllShitot,
	shabbatOnly: printParam.has('shabbatOnly'),
	mergeTzet: printParam.has('mergeTzet') || useOhrHachaim,
	pocket: location.pathname.includes('pocket')
};

/** @type {Pick<import('./worker.js').singlePageParams, 'month'|'date'>[]} */
const arrayOfFuncParams = monthsToPrint.map(month => ({
	month,
	date: plainDateForLoop.with({ month: 1 }).add({ months: month - 1 }).toString()
}));

/** Visible minus sea-level sunrise per ISO date (ms), reported by the workers. @type {Record<string, number>} */
const sunriseOffsets = {};

const fundamentalTable = document.querySelector('[data-zyFind="adjustmentsTable"]');
if (fundamentalTable) {
	if (useOhrHachaim) {
		fundamentalTable.remove();
	} else {
		const zmanCalc = new ZemanFunctions(geoLocation, zemanimConfigFrom(workerInit.zemanim,
			{ atmosphereProvider: refraction?.provider, horizon: refraction?.horizon, haze: refraction?.haze }),
			firstPrintedDate.withCalendar("iso8601"));   // the printed year's figures, as its times

		const winterSolstice = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 21, month: 12 }))
		const summerSolstice = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 21, month: 6 }))
		const equinox = zmanCalc.chainDate(zmanCalc.coreZC.getDate().with({ day: 20, month: 3 }))

		fundamentalTable.querySelector('[data-zyReplace="dawnTzet"]').innerHTML = zmanCalc.timeRange.equinox.dawn.total("minutes").toFixed(2)
		fundamentalTable.querySelector('[data-zyReplace="nightfall"]').innerHTML = zmanCalc.timeRange.equinox.nightfall.total("minutes").toFixed(2)
		fundamentalTable.querySelector('[data-zyReplace="stringentNightfall"]').innerHTML = zmanCalc.timeRange.equinox.stringentNightfall.total("minutes").toFixed(2)
		fundamentalTable.querySelector('[data-zyReplace="tzetShabbat"]').innerHTML = [
			equinox.getShkiya().until(zDTFromFunc(equinox.getTzetMelakha())).total("minutes"),
			winterSolstice.getShkiya().until(zDTFromFunc(winterSolstice.getTzetMelakha())).total("minutes"),
			summerSolstice.getShkiya().until(zDTFromFunc(summerSolstice.getTzetMelakha())).total("minutes")
		].map((minutes, index) =>
			'~' + (new Intl.NumberFormat(local, { style: "unit", unit: "minute", maximumFractionDigits: 0 }))
				.format(minutes)
			+ " "
			+ ["(Spring/Fall)", "(Winter)", "(Summer)"][index]).join("<br>")
	}
}

/** The months' HTML, in print order. @type {string[][]} */
const monthResults = new Array(arrayOfFuncParams.length);
/** Shabbat-only: the months' days and footer items, in print order. @type {import('./worker.js').PackedMonth[]} */
const packedResults = new Array(arrayOfFuncParams.length);

// each worker holds a copy of the horizon, and traces it where the sunrises weren't had: fewer of them for a large one, or
// the page can run out of memory
pool.splice(Object.keys(refractionMessage.sunrises).length
	? workersWithin(horizonBytes([refractionMessage.horizon]))
	: workersWithin(workingBytes([refractionMessage.horizon]), WORKING_BUDGET)).forEach(worker => worker.terminate());

const monthsStarted = performance.now();
progress.set(`Calculating months: 0 / ${arrayOfFuncParams.length}`);

try {
	await new Promise((resolve, reject) => {
		let nextTask = 0;
		let completed = 0;
		let failed = false;

		const failAll = (/** @type {any} */ err) => {
			if (failed) return;
			failed = true;
			pool.forEach(worker => worker.terminate());
			reject(err);
		};

		if (earlyWorkerError)
			return failAll(earlyWorkerError);

		for (const worker of pool) {
			worker.removeEventListener('error', recordEarlyWorkerError);
			worker.addEventListener('error', failAll);

			// Once per worker, before any month: messages are handled in order, so both are in place in time
			worker.postMessage(refractionMessage);
			worker.postMessage(workerInit);

			/** Index (in arrayOfFuncParams) of the month the worker is on: it gets the next one once it answers */
			let current = -1;
			const dispatch = () => {
				if (nextTask < arrayOfFuncParams.length) {
					current = nextTask++;
					worker.postMessage(arrayOfFuncParams[current]);
				} else {
					worker.terminate(); // queue drained, free the thread
				}
			};

			worker.addEventListener("message", (/** @type {MessageEvent<ReturnType<import('./worker.js').default>>} */msg) => {
				const respData = msg.data;
				if ('error' in respData)
					return failAll(new Error(`Month ${respData.month}: ${respData.error}`));

				monthResults[current] = respData.htmlContent;
				if ('packed' in respData)
					packedResults[current] = respData.packed;
				Object.assign(sunriseOffsets, respData.sunriseOffsets);

				completed++;
				const seconds = (performance.now() - monthsStarted) / 1000;
				progress.set(`Calculating months: ${completed} / ${arrayOfFuncParams.length}`);
				if (completed === arrayOfFuncParams.length) {
					console.info(`Full print: ${arrayOfFuncParams.length} months in ${seconds.toFixed(1)} s on ${pool.length} worker(s)`);
					resolve();
				}
				dispatch();
			});

			dispatch();
		}
	});
} catch (err) {
	// A worker's ErrorEvent says little in the console; spell it out on the page too
	const message = err instanceof ErrorEvent
		? `${err.message || "Worker failed to load"} (${err.filename || "worker"}${err.lineno ? ":" + err.lineno : ""})`
		: err instanceof Error ? err.message : String(err);
	console.error(err);
	progress.fail("The calendar could not be calculated: " + message.split("\n")[0]);
	throw err;
}

progress.set("Laying out the pages…");
// One HTML parse per month instead of one per page. Each .printMonth is one printed page: print.css sizes it to
// the page and fit.js checks it holds. A grid and the footer after it share a page; in the pocket layouts the
// grid and its card side are a page each.
const partsPerPage = location.pathname.includes('pocket') ? 1 : 2;
// every month must have come back packed (a worker from before packing, still cached, sends the old pages)
if (packShabbat && packedResults.length && packedResults.every(Boolean))
	await packShabbatPages(packedResults);
else for (const htmlData of monthResults) {
	let html = '';
	for (let i = 0; i < htmlData.length; i += partsPerPage)
		html += '<div class="printMonth">' + htmlData.slice(i, i + partsPerPage).join('') + '</div>';
	baseTable.parentElement.insertAdjacentHTML('beforeend', html);
}

if (footer)
	footer.remove();
else if (secondSide)
	secondSide.remove();
baseTable.remove();

await preparePrint();

async function preparePrint() {
	const importantCardTitleText = document.getElementsByClassName('importantCardTitleText');

	if (importantCardTitleText.length) {
		const fittyElems = [...importantCardTitleText];

		if (document.getElementById('intTitleLocation'))
			fittyElems.push(document.getElementById('intTitleLocation'));

		// @ts-ignore
		window.fittyElem = fitty(fittyElems, { multiLine: true })
	}

	fillVisibleSunriseTable(document.querySelector('[data-zyFind="vsTable"]'), sunriseOffsets,
		firstPrintedDate, lastPrintedDate, refraction?.horizon, local);

	const currentPage = new URL(location.href);
	currentPage.pathname = '/calendar';
	currentPage.hostname = 'royzmanim.com';
	currentPage.port = '';

	const qrCodeDigitalView = document.getElementById('qrCodeDigitalView');
	if (qrCodeDigitalView) {
		qrCodeDigitalView.setAttribute('src', QrCode.render('svg-uri', QrCode.generate(currentPage.toString())));
	}

	/** @type {HTMLElement} */
	const finalExplanation = document.querySelector('[data-printFind]');
	if (!finalExplanation){
		await fitMonths();
		progress.done();
		if (!location.pathname.includes('pocket'))
			window.print();
		return;
	}

	for (const toExtract of document.querySelectorAll('[data-lang-extract]')) {
		const childFromExtract = Array.from(toExtract.children);
		const selectedLangChild = childFromExtract
			.find(langElem => langElem.classList.contains(`lang-${settings.language()}`))

		childFromExtract.splice(childFromExtract.indexOf(selectedLangChild), 1); // Deletes the elem from the array
		for (const otherLang of childFromExtract)
			otherLang.remove();
		if (selectedLangChild.dir)
			toExtract.dir = selectedLangChild.dir;

		while (selectedLangChild.firstChild) {
			if ((!(selectedLangChild.firstChild instanceof HTMLParagraphElement)
			 && !(selectedLangChild.firstChild instanceof HTMLUListElement))
			 || selectedLangChild.hasAttribute('data-force-regAppend')) {
				toExtract.appendChild(selectedLangChild.firstChild);
				continue;
			}

			if (selectedLangChild.firstChild instanceof HTMLParagraphElement) {
				if (selectedLangChild.firstChild.textContent.trim() !== "") {
					const newParagraph = selectedLangChild.firstChild.cloneNode();
					while (selectedLangChild.firstChild.firstChild) {
						if (selectedLangChild.firstChild.firstChild.nodeType !== selectedLangChild.TEXT_NODE) {
							newParagraph.appendChild(selectedLangChild.firstChild.firstChild)
							continue;
						}

						const words = selectedLangChild.firstChild.firstChild.textContent.split(" ")
						for (let index = 0; index < words.length; index++) {
							if (words[index].trim() === "")
								continue;

							newParagraph.appendChild(document.createTextNode(
								(index == 1 && words[0].trim() === "" ? " " : "")
								+ words[index]
								+ (index + 1 == words.length ? "" : " ")))
							if (index + 1 !== words.length)
								newParagraph.appendChild(document.createElement("span"));
						}
						selectedLangChild.firstChild.firstChild.remove()
					}
					toExtract.appendChild(newParagraph);
				}
			}

			if (selectedLangChild.firstChild instanceof HTMLUListElement) {
				const newList = selectedLangChild.firstChild.cloneNode();
				while (selectedLangChild.firstChild.firstChild) {
					const ogListItem = selectedLangChild.firstChild.firstChild;
					if (ogListItem.nodeType == selectedLangChild.TEXT_NODE) {
						if (ogListItem.textContent.trim() === "") {
							ogListItem.remove();
							continue;
						}

						throw new Error("Invalid HTML structure, expected <li> element inside <ul> or <ol>.");
					}

					if (!(ogListItem instanceof HTMLLIElement)) {
						console.log(ogListItem);
						throw new Error("Invalid HTML sturcture, expected <li> element inside <ul> or <ol>.");
					}

					const newListItem = ogListItem.cloneNode();
					const elementToScan =
						ogListItem.childElementCount == 1
						&& ogListItem.firstElementChild instanceof HTMLParagraphElement
							? ogListItem.firstElementChild
							: ogListItem;

					while (elementToScan.firstChild) {
						if (elementToScan.firstChild.nodeType !== selectedLangChild.TEXT_NODE) {
							newListItem.appendChild(elementToScan.firstChild)
							continue;
						}

						const words = elementToScan.firstChild.textContent.split(" ")
						for (let index = 0; index < words.length; index++) {
							if (words[index].trim() === "")
								continue;

							newListItem.appendChild(document.createTextNode(
								(index == 1 && words[0].trim() === "" ? " " : "")
								+ words[index]
								+ (index + 1 == words.length ? "" : " ")))
							if (index + 1 !== words.length)
								newListItem.appendChild(document.createElement("span"));
						}
						elementToScan.firstChild.remove()
					}
					selectedLangChild.firstChild.firstChild.remove()
					newList.appendChild(newListItem);
				}
				toExtract.appendChild(newList);
			}

			selectedLangChild.firstChild.remove()
		}
		selectedLangChild.remove()
	}

	if (settings.language() == 'he') {
		document.body.removeAttribute('dir');
		document.getElementsByTagName('main')[0].setAttribute('dir', 'rtl');
	}

	await nextFrame();

	// paged.js rounds on-screen positions (relative to the window) all through its page breaking, so where its
	// pages sat moved the breaks: below the month tables and the source text, both as tall as the window's width
	// makes them, and scrolled by however much (in steps of the screen's pixel size). So they are laid out at the
	// very top of the page, with the source out of the way and the page unscrolled, the same on every screen,
	// and moved back afterwards.
	// paged.js copies the content's ancestors (attributes and all) into every page, so none of this may be an
	// inline style: the rules only match the real document (:root), never those copies.
	const renderTo = finalExplanation.parentElement;
	const renderToPlace = { parent: renderTo.parentNode, next: renderTo.nextSibling };
	const measuringStyle = document.createElement("style");
	measuringStyle.textContent = `
		:root { overflow: hidden; }
		:root > body > [data-zyPagedHost] > [data-printFind] { display: none; }`;
	document.head.appendChild(measuringStyle);
	renderTo.setAttribute('data-zyPagedHost', '');
	document.body.prepend(renderTo);
	window.scrollTo(0, 0);

	// A layout with a design page area (print.css) has paged.js make its pages that size, without margins, and
	// as tall as a month (--print-page-height: the area less the slack that keeps a page from spilling over):
	// the layout's own @page gives the margins, and print.css scales everything to the paper
	const area = designPageArea();
	const pageSheets = ["/assets/css/footnotes.css"];
	if (area)
		pageSheets.push({ "/print-area.css": `@page { size: ${area.width}px ${area.height}px; margin: 0; }` });

	const paged = new Previewer();
	const flow = await paged.preview(finalExplanation, pageSheets, renderTo);
	console.log("Rendered", flow.total, "pages.");

	// paged.js's own @page rules name a paper size, which would override the layout's (orientation only)
	if (area)
		dropPagedPageRules();

	// The layout is final: without this, every resize below (moving the pages back, unsetting their heights)
	// would have paged.js re-check the pages a frame later and move content between them, or throw doing so
	for (const page of flow.pages)
		page.removeListeners();

	renderToPlace.parent.insertBefore(renderTo, renderToPlace.next);
	renderTo.removeAttribute('data-zyPagedHost');
	measuringStyle.remove();

	finalExplanation.style.display = "none";

	await nextFrame();

	for (const pagedJSPage of document.getElementsByClassName('pagedjs_page')) {
		if (!(pagedJSPage instanceof HTMLElement))
			continue;

		//const lastPage = pagedJSPage.getAttribute('data-page-number') == pagedJSPage.parentElement.style.getPropertyValue('--pagedjs-page-count')

		//if (!lastPage) {
			//pagedJSPage.style.height = 'unset';
		//}

		const pageSheet = pagedJSPage.firstElementChild;
		if (!(pageSheet instanceof HTMLElement))
			continue;

		//if (!lastPage) {
			//pageSheet.style.height = 'unset';
		//}
		pageSheet.style.overflow = 'unset';

		[
			'pagedjs_margin-top-left-corner-holder',
			'pagedjs_margin-top',
			'pagedjs_margin-top-right-corner-holder',
			'pagedjs_margin-right',
			'pagedjs_margin-left',
			'pagedjs_margin-bottom-left-corner-holder',
			'pagedjs_margin-bottom',
			'pagedjs_margin-bottom-right-corner-holder',
			'pagedjs_bleed'
		]
			.flatMap(className => Array.from(pageSheet.getElementsByClassName(className)))
			.forEach(elem => elem.remove());

		const pageBox = pageSheet.firstElementChild;
		if (!(pageBox instanceof HTMLElement))
			continue;

		//pageBox.style.height = 'unset';
		['top', 'right', 'left', 'bottom']
			.forEach(dir => pageBox.style.setProperty(`--pagedjs-margin-${dir}`, '0'));

		const pageContent = pageBox.getElementsByClassName('pagedjs_page_content')[0];
		if (!(pageContent instanceof HTMLElement))
			continue;

		pageContent.style.columnWidth = 'unset';
		pageContent.style.height = 'unset';
		pageContent.style.flex = '1 1';

		for (const pageContentChild of pageContent.children) {
			if (!(pageContentChild instanceof HTMLDivElement))
				continue;

			pageContentChild.style.height = 'unset';
		}

		if (pageContent.nextElementSibling && pageContent.nextElementSibling.classList.contains('pagedjs_footnote_area')) {
			// @ts-ignore
			pageContent.nextElementSibling.style.height = 'unset'
			// @ts-ignore
			pageContent.nextElementSibling.style.overflow = 'unset';
		}
	}

	await nextFrame();

	if (settings.language() == 'he') {
		Array.from(document.getElementsByClassName('pagedjs_area')).forEach(pageArea => pageArea.setAttribute('dir', 'rtl'));
		await nextFrame();
	}

	await fitMonths();
	progress.done();
	window.print();
}

/** The layout's page in px: its design area's width and a month's height (print.css), or null if it has no area */
function designPageArea() {
	const probe = document.createElement('div');
	probe.style.cssText = 'position: absolute; visibility: hidden; width: var(--print-area-width, 0px); height: var(--print-page-height, 0px);';
	document.body.appendChild(probe);
	const { width, height } = probe.getBoundingClientRect();
	probe.remove();
	return width && height ? { width, height } : null;
}

/** Removes the @page rules paged.js put in the document, leaving the layout's own */
function dropPagedPageRules() {
	for (const sheet of document.styleSheets) {
		const owner = sheet.ownerNode;
		if (!(owner instanceof HTMLStyleElement) || owner.closest('[data-pagedjs-ignore]'))
			continue;
		// paged.js's style elements are the ones it marks, and the one it fills as it goes, which isn't marked
		const pagedOwned = owner.hasAttribute('data-pagedjs-inserted-styles') || !owner.textContent.trim();
		if (!pagedOwned)
			continue;
		for (let i = sheet.cssRules.length - 1; i >= 0; i--)
			if (sheet.cssRules[i] instanceof CSSPageRule)
				sheet.deleteRule(i);
	}
}

/**
 * Shabbat-only pages: as many days as fit on each, not two months a page (which left a page a third empty, or half
 * on the last). Days in a row (Friday and Shabbat, Erev Yom Tov and the days after it) stay on one page. Each page
 * gets the footer items of its own days: an item belongs to the page from whose first day up to the next page's it
 * falls, so the tekufa (any day of the week) and the like aren't lost between pages.
 * @param {import('./worker.js').PackedMonth[]} months
 */
async function packShabbatPages(months) {
	await document.fonts.ready;
	const rows = months.flatMap(month => month.rows);
	const items = months.flatMap(month => month.footer);
	const levana = months.flatMap(month => month.levana);

	/** @type {{ date: string, html: string }[][]} */
	const runs = [];
	for (const row of rows) {
		const last = runs.at(-1)?.at(-1);
		if (last && Temporal.PlainDate.from(last.date).add({ days: 1 }).toString() == row.date)
			runs.at(-1).push(row);
		else
			runs.push([row]);
	}

	/** The footer with its notes side empty: each page fills its own */
	const footerBase = /** @type {HTMLElement | null} */ (footer?.cloneNode(true) ?? null);
	footerBase?.lastElementChild?.replaceChildren();
	const container = baseTable.parentElement;

	/** ISO days compare as strings. `from` null: from the first day; `until` null: to the last
	 * @param {string} date @param {string | null} from @param {string | null} until */
	const within = (date, from, until) => (from === null || date >= from) && (until === null || date < until);

	/** @param {HTMLElement} page @param {string | null} from @param {string | null} until */
	function fillFooter(page, from, until) {
		const side = page.querySelector('.zyCalFooter')?.lastElementChild;
		if (!side) return;
		const html = items.filter(item => item.kind == 'before' && within(item.date, from, until)).map(item => item.html);
		const days = levana.filter(day => within(day.date, from, until));
		if (days.length)
			html.push(levanaHTML(days));
		html.push(...items.filter(item => item.kind == 'after' && within(item.date, from, until)).map(item => item.html));
		side.innerHTML = html.join('');
	}

	const newPage = () => {
		const page = document.createElement('div');
		page.className = 'printMonth';
		page.innerHTML = months[0].grid;
		if (footerBase) page.append(footerBase.cloneNode(true));
		container.append(page);
		return page;
	};
	/** @param {HTMLElement} page @param {{ html: string }[]} run @returns {Element[]} the cells added */
	const addRun = (page, run) => {
		const grid = page.querySelector('.tableGrid');
		const before = grid.children.length;
		grid.insertAdjacentHTML('beforeend', run.map(row => row.html).join(''));
		return [...grid.children].slice(before);
	};
	/** The last row on a page has no line under it @param {HTMLElement} page */
	const closePage = (page) => {
		const cells = page.querySelectorAll('[data-row]');
		const last = cells[cells.length - 1]?.getAttribute('data-row');
		for (const cell of cells)
			if (cell.getAttribute('data-row') == last) cell.classList.remove('borderRow');
	};

	let page = newPage();
	/** The first day this page's footer covers (null: everything before it too) */
	let from = null;
	let empty = true;
	for (let i = 0; i < runs.length; i++) {
		const run = runs[i];
		const next = runs[i + 1]?.[0].date ?? null;
		const added = addRun(page, run);
		fillFooter(page, from, next);
		if (!empty && overflows(page)) {
			// doesn't fit: the page ends before this run, which starts the next one
			added.forEach(cell => cell.remove());
			fillFooter(page, from, run[0].date);
			closePage(page);
			from = run[0].date;
			page = newPage();
			addRun(page, run);
			fillFooter(page, from, next);
		}
		empty = false;
	}
	closePage(page);
}

/**
 * The Birkat Halevana note of a Shabbat-only page: each month's Motza'ei Shabbat (and Yom Tov) from its 7th to its 14th
 * @param {import('./worker.js').PackedLevana[]} days
 */
function levanaHTML(days) {
	/** @type {Map<string, import('./worker.js').PackedLevana[]>} */
	const byMonth = new Map();
	for (const day of days)
		byMonth.set(day.key, [...(byMonth.get(day.key) ?? []), day]);
	const lang = settings.language();
	const title = {
		he: "מוצאי שבת ויו\"ט לברכת הלבנה",
		en: "Shabbat & YT for Birkath Ha'Levana",
		"he-Latn": "Shabbat & YT for Birkath Ha'Levana"
	}[lang];
	const lines = [...byMonth.values()].map(month => month[0].label + " - " + (lang == "en"
		// the Gregorian month only where it changes
		? month.map((day, i) => i == 0 || day.gregorianMonth != month[i - 1].gregorianMonth ? day.gregorian : day.gregorianDay).join(', ')
		: month.map(day => day.day).join(', ')));
	return `<div><h5>${title}</h5><p class="mb-0">${lines.join('<br>')}<br></p></div>`;
}

/** Shrinks a month that overflows its page (print.css, fit.js), once its fonts are in */
async function fitMonths() {
	await document.fonts.ready;
	await nextFrame();
	const pages = [...document.getElementsByClassName('printMonth')];
	const monthOf = (/** @type {Element} */ page) =>
		page.querySelector('[data-zyData="date"], [data-zyData="datePri"]')?.textContent?.trim();
	// a pocket card side has no month title of its own: it is named after the grid before it
	fitPages(pages, (page, index) => monthOf(page)
		|| (index > 0 && monthOf(pages[index - 1]) ? monthOf(pages[index - 1]) + ' (cards)' : `page ${index + 1}`));
}
