// @ts-check
/**
 * The calendar page's print dialog (_includes/dialogs/calendar-print.html): it builds a Full-Print link
 * (pages/print/full.html, script print/monthly/export.js) for the place on the page and opens it in a new tab.
 *
 * What it sets, all as URL parameters:
 *   year, month          the first month printed; the year decides the calendar (above 4000 = a Jewish year), and
 *                        the print runs to that year's end (export.js)
 *   continueToNext       ... and on through the following year
 *   shabbatOnly          Shabbat and holiday rows only
 *   mergeTzet            the second Tzet only where needed (outside Israel only: inside, the print always merges)
 *   softerContrast       a softer black on a softer white
 *   zmanimLanguage, timeFormat   the site's settings unless changed here, for this printout only
 * The place and the page's own URL settings go along as they are, so the print shows the same times.
 */
import { settings } from "../settings/handler.js";
import { isInIsrael } from "../misc/israel.js";
import { earliestYear } from "../misc/util.js";

/** Parameters this dialog owns: dropped from the page's URL before its own are set */
const PRINT_PARAMS = ["year", "month", "continueToNext", "shabbatOnly", "mergeTzet", "softerContrast", "lessContrast", "currentMonth"];

/** @param {number} year @returns {'hebrew'|'iso8601'} */
const calendarOf = (year) => year > 4000 ? "hebrew" : "iso8601";

/** The language the dialog's own text is in (the site's) */
const uiLocale = () => settings.language() == "he" ? "he" : "en";

/** @param {string} id */
const input = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

export function bindPrintDialog() {
	const dialog = document.getElementById("printModal");
	if (!dialog) return;
	const yearInput = input("print-year");
	const monthSelect = /** @type {HTMLSelectElement} */ (document.getElementById("print-month"));
	const range = /** @type {HTMLElement} */ (document.getElementById("print-range"));
	const openBtn = /** @type {HTMLButtonElement} */ (document.getElementById("printOpenBtn"));
	const mergeRow = /** @type {HTMLElement} */ (document.getElementById("print-mergeTzet-row"));

	/** The year as typed, if it is one the print can do (the Gregorian calendar's first whole year on) */
	const chosenYear = () => {
		const year = parseInt(yearInput.value);
		return !isNaN(year) && year >= earliestYear(calendarOf(year)) ? year : null;
	};

	/** The months of the chosen year, in its calendar; the one chosen stays chosen where the year has it */
	function fillMonths() {
		const year = chosenYear();
		const kept = monthSelect.value;
		monthSelect.replaceChildren();
		monthSelect.disabled = year === null;
		if (year === null) return;
		const calendar = calendarOf(year);
		const first = Temporal.PlainDate.from({ year, month: 1, day: 1, calendar });
		const format = uiLocale() + (calendar == "hebrew" ? "-u-ca-hebrew" : "-u-ca-gregory");
		for (let month = 1; month <= first.monthsInYear; month++) {
			const option = document.createElement("option");
			option.value = month.toString();
			option.textContent = first.with({ month }).withCalendar("iso8601").toLocaleString(format, { month: "long" });
			monthSelect.append(option);
		}
		if (kept && +kept <= first.monthsInYear) monthSelect.value = kept;
	}

	/** What will be printed: the first and last day, in the print's calendar and in the other one */
	function showRange() {
		const year = chosenYear();
		openBtn.disabled = year === null;
		if (year === null) {
			range.textContent = settings.language() == "he" ? "אין אפשרות להדפיס את השנה הזאת." : "This year can't be printed.";
			return;
		}
		const calendar = calendarOf(year);
		const start = Temporal.PlainDate.from({ year, month: parseInt(monthSelect.value) || 1, day: 1, calendar });
		const end = Temporal.PlainDate.from({ year: year + (input("print-continueToNext").checked ? 2 : 1), month: 1, day: 1, calendar })
			.subtract({ days: 1 });
		const other = calendar == "hebrew" ? "-u-ca-gregory" : "-u-ca-hebrew";
		const inPrint = uiLocale() + (calendar == "hebrew" ? "-u-ca-hebrew" : "-u-ca-gregory");
		/** Temporal only formats a date in another calendar from an ISO one
		 * @param {Temporal.PlainDate} d @param {string} locale @param {Intl.DateTimeFormatOptions} options */
		const fmt = (d, locale, options) => d.withCalendar("iso8601").toLocaleString(locale, options);
		const month = { month: "long", year: "numeric" };
		const day = { day: "numeric", month: "short", year: "numeric" };
		const months = `${fmt(start, inPrint, month)} – ${fmt(end, inPrint, month)}`;
		const days = `${fmt(start, uiLocale() + other, day)} – ${fmt(end, uiLocale() + other, day)}`;
		range.textContent = (settings.language() == "he" ? "יודפס: " : "Prints ") + `${months} (${days})`;
	}

	function update() {
		fillMonths();
		showRange();
	}

	/** Each time the dialog opens: the site's settings and this year, in the language's calendar (as the print
	 * does without a year). The choices made in the Calendar tab stay while the page is open */
	function reset() {
		const language = settings.language();
		input(`print-lang-${language}`).checked = true;
		input(`print-time-${settings.timeFormat() == "h23" ? "h23" : "h12"}`).checked = true;
		if (!yearInput.value) {
			yearInput.value = Temporal.Now.plainDateISO().withCalendar(language == "en" ? "iso8601" : "hebrew").year.toString();
			monthSelect.value = "";
		}
		// in Israel (or with the sun-based seasonal hours forced) the print always lists one Tzet
		const lat = settings.location.lat(), lon = settings.location.long();
		mergeRow.hidden = isInIsrael(lat, lon) || settings.calendarToggle.forceSunSeasonal();
		update();
	}

	dialog.addEventListener("ui:shown", reset);
	yearInput.addEventListener("input", update);
	monthSelect.addEventListener("change", showRange);
	input("print-continueToNext").addEventListener("change", showRange);
	for (const preset of dialog.querySelectorAll("[data-print-year]")) {
		preset.addEventListener("click", () => {
			const calendar = /** @type {'hebrew'|'iso8601'} */ (preset.getAttribute("data-print-year"));
			yearInput.value = Temporal.Now.plainDateISO().withCalendar(calendar).year.toString();
			monthSelect.value = "1";
			update();
		});
	}

	openBtn.addEventListener("click", () => {
		const year = chosenYear();
		if (year === null) return;
		const params = new URLSearchParams(window.location.search);
		PRINT_PARAMS.forEach(key => params.delete(key));
		// the place, as the page has it (from its URL, else what was saved)
		params.set("locationName", settings.location.name() ?? "");
		params.set("lat", settings.location.lat().toString());
		params.set("long", settings.location.long().toString());
		params.set("elevation", settings.location.elevation().toString());
		params.set("timeZone", settings.location.timezone());

		params.set("year", year.toString());
		if (monthSelect.value && monthSelect.value != "1") params.set("month", monthSelect.value);
		for (const flag of ["continueToNext", "shabbatOnly", "softerContrast"])
			if (input(`print-${flag}`).checked) params.set(flag, "");
		if (!mergeRow.hidden && input("print-mergeTzet").checked) params.set("mergeTzet", "");

		params.set("zmanimLanguage", /** @type {HTMLInputElement} */ (dialog.querySelector('[name="print-language"]:checked')).value);
		params.set("timeFormat", /** @type {HTMLInputElement} */ (dialog.querySelector('[name="print-timeFormat"]:checked')).value);
		window.open(`/print/full?${params}`, "_blank");
	});
}
