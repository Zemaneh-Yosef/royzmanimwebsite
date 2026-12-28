// @ts-check

/**
 * The live list of the day's zemanim, shared by the calendar (pages/calendar.js) and the Hazon Yosef page
 * (hazon-yosef/calendar.js). It owns the place, the date, the calculator and its weather / horizon data, the
 * "up next" marker and the move to the next day at midnight, and fills in the page's
 * [data-zfFind="calendarFormatter"] rows. Everything that differs between the pages comes from a subclass:
 * the rulings and time format (the calendar's follow the visitor's settings, Hazon Yosef's never do; this
 * file imports no settings), and the rest of what each page draws.
 *
 * After every render it fires `zmanimRendered` on the document (detail: the list), for what a page draws
 * beside it from the same calculator (Hazon Yosef's Shabbat and holiday cards, /handasi-hazeman's notices).
 */

import { sameTerrain, terrainOf } from "../astro/horizon-client.js";
import * as KosherZmanim from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { ZemanFunctions, methodNamesOf, seedVisiblePlaceholders, hasCachedVisibleSunrise } from "../core/ROYZmanim.js";
import WebsiteLimudCalendar from "../core/WebsiteLimudCalendar.js";
import { refractionRecheckMs, MIN_REFRACTION_RECHECK_MS } from "../astro/refraction-data.js";
import { readStoredRefraction, refractionFromStored, refractionFromData, loadFreshRefraction } from "../astro/place-refraction.js";
import { readRows, siteTitles, fillRow } from "./zmanim-rows.js";
import { notBeforeEarliest, atNextDay } from "../misc/util.js";
import { showListLoadingAfterDelay } from "./list-loading.js";
import VisibleSunriseClient from "../astro/visible-sunrise-client.js";
import { loadVisibleSunriseStore } from "../core/visible-sunrise-store.js";
import { horizonHasBase } from "../core/zmanimSettings.js";

/** Once what was just changed on the page is drawn; a hidden page draws nothing, so at once there. @returns {Promise<void>} */
const nextPaint = () => new Promise((resolve) => {
	if (document.hidden) setTimeout(resolve);
	else requestAnimationFrame(() => setTimeout(resolve));     // a frame's callbacks run before it is drawn
});

/**
 * Tell the settings modal whether this place's horizon arrived with its base level: the elevation toggle's
 * default follows it (settings/settingsDialog.js). null: not known yet (a new place).
 * @param {boolean | null} hasBase
 */
function announceHorizon(hasBase) {
	document.dispatchEvent(new CustomEvent("zmanimhorizon", { detail: { hasBase } }));
}

/**
 * A row of the list, read from the page
 * @typedef {Object} ZmanimDisplay
 * @property {string} function - Method name from ZemanFunctions
 * @property {boolean} yomTovInclusive - Include if Yom Tov
 * @property {boolean} luachInclusive - Include if in Hebrew calendar
 * @property {string|null} condition - Custom condition
 * @property {string|null} round - Rounding strategy
 * @property {{he: string; en: string; 'he-Latn': string}} title - Display titles
 * @property {boolean} [ignoreNextUpcoming] - never marked "up next"
 */

/** @typedef {import("../astro/place-refraction.js").Refraction} Refraction */
/** @typedef {[string | string[], options?: Intl.DateTimeFormatOptions]} TimeFormat */
/** @typedef {ReturnType<WebsiteLimudCalendar['getZmanimInfo']>[string]} ZmanInfo */

export default class ZmanimList {
	/**
	 * Reads the page's rows; nothing is computed until start()
	 * @param {Temporal.PlainDate} today the first date shown
	 */
	constructor(today) {
		this.jCal = new WebsiteLimudCalendar(today);
		this.jCal.setUseModernHolidays(true);

		/** @type {KosherZmanim.GeoLocation} */
		this.geoLocation = undefined;
		/** @type {import("../core/ROYZmanim.js").ZemanFunctions} */
		this.zmanCalc = undefined;
		/** @type {TimeFormat} */
		this.dtF = ['he', { hour: 'numeric', minute: '2-digit' }];

		/** Latest full refraction data (forecast + horizon); null until the first load finishes. @type {import("../astro/refraction-data.js").RefractionData | null} */
		this.refraction = null;
		/** When the forecast currently on screen was downloaded (null = normals only), to skip no-op re-renders. @type {number | null} */
		this._shownForecastAt = null;
		/** when netz's own air on screen was downloaded @type {number | null} */
		this._shownNetzAt = null;
		/** Bumped on every location change, so a slow load for an old location is dropped. */
		this._refractionToken = 0;
		/** Bumped on every resetCalendar, so a slow read of stored data for an old location is dropped. */
		this._resetGen = 0;
		/** Cancels the pending loading shimmer of the last resetCalendar. */
		this._stopListLoading = () => {};
		/** Next check for a newer forecast. @type {ReturnType<typeof setTimeout> | null} */
		this._refractionRefresh = null;
		/** The whole horizon on its way, after a first part (_loadRest) @type {Promise<void> | null} */
		this._wholeHorizon = null;
		/** Called when the worker has no day left that is needed now (_loadRest) @type {(() => void) | null} */
		this._netzIdle = null;
		/** @type {null|ReturnType<typeof setTimeout>} */
		this.timeoutToChangeDate = null;
		/** Cancels the idle-time precomputation of the days around the shown one. */
		this._cancelPrewarm = () => {};

		/** @type {null|Temporal.ZonedDateTime} */
		this.nextUpcomingZman = null;
		/** @type {null|ReturnType<typeof setTimeout>} */
		this.nextUpcomingZmanTimeout = null;
		/** Today's and tomorrow's times that can be "up next", sorted (setNextUpcomingZman) @type {Temporal.ZonedDateTime[]} */
		this._upcoming = [];
		/** The day `_upcoming` was worked out on @type {Temporal.PlainDate | null} */
		this._upcomingFor = null;
		/**
		 * The "up next" markers of the last render, so the marker can move when a zman passes without a re-render
		 * @type {[HTMLElement, string, ZmanInfo][]}
		 */
		this._upNextMarks = [];

		/** Text shown last (parasha, day…), to skip rewriting what hasn't changed @type {Record<string, string | undefined>} */
		this.lastData = {};

		/**
		 * Visible sunrise (terrain ray tracing, up to ~100 ms a day) runs in a worker; the netz row shows
		 * sea-level sunrise until it answers. null where module workers aren't available: computed inline then.
		 * @type {VisibleSunriseClient | null}
		 */
		this.netzWorker = null;
		/** the date on screen, also while the calculator and calendar are moved for the "up next" marker @type {Temporal.PlainDate | null} */
		this._shownDate = null;
		try {
			this.netzWorker = new VisibleSunriseClient((date) => this._onVisibleSunrise(date), () => this._netzIdle?.());
		} catch (e) {
			console.warn("Visible sunrise worker unavailable; computing on the main thread", e);
		}

		/**
		 * The calculator class. A page can put its own rulings in place of ZY's by setting window.zemanClass to a
		 * subclass of ZemanFunctions (in a module script before this one); without it, ZemanFunctions.
		 * @type {typeof ZemanFunctions}
		 */
		// @ts-ignore
		this.ZemanClass = window.zemanClass ?? ZemanFunctions;
		const methodNames = methodNamesOf(this.ZemanClass);

		/** The rows, from every [data-zfFind="calendarFormatter"] on the page @type {Record<string, ZmanimDisplay>} */
		this.zmanimList = {};
		for (const calendarContainer of document.querySelectorAll('[data-zfFind="calendarFormatter"]'))
			Object.assign(this.zmanimList, readRows(calendarContainer.children, { methodNames, titles: siteTitles }));
	}

	/**
	 * Show a place (the first one, once the subclass is set up)
	 * @param {KosherZmanim.GeoLocation} geoLocation
	 */
	start(geoLocation) {
		/** Settles once the first location is rendered (from stored data, or without it). */
		this.ready = this.resetCalendar(geoLocation);
		return this.ready;
	}

	// ─── What a page supplies ─────────────────────────────────────────────────

	/**
	 * The calculator's configuration for this.geoLocation
	 * @param {Refraction} refraction
	 * @returns {{ config: import("../core/ROYZmanim.js").ZemanimConfig; inIsrael: boolean }}
	 */
	// eslint-disable-next-line no-unused-vars
	zemanimConfig(refraction) {
		throw new Error("ZmanimList: zemanimConfig() is the page's");
	}

	/** How times are shown @returns {TimeFormat} */
	timeFormat() {
		return ['he', { hourCycle: 'h23', hour: 'numeric', minute: '2-digit' }];
	}

	/** The page's language @returns {'he' | 'en' | 'he-Latn'} */
	language() {
		return 'he';
	}

	/** Options for loading the weather (refraction-data.js) @returns {{ humidity?: boolean, seaSurface?: boolean }} */
	refractionOptions() {
		return {};
	}

	/** A place is being shown (the calculator is already for it; its stored data is still being read) */
	locationShown() {}

	/** The calendar has been reset for a place, and rendered */
	calendarReset() {}

	/**
	 * Refraction data came in
	 * @param {boolean} changed whether it changed what's shown (then the page was rendered again)
	 */
	// eslint-disable-next-line no-unused-vars
	refractionLoaded(changed) {}

	/** Everything the page draws besides the rows and the date (called on every render) */
	renderPage() {}

	/**
	 * A row was filled in
	 * @param {HTMLElement} timeSlot @param {string} zmanId
	 * @param {ZmanInfo} [info] (none for a row of several opinions)
	 */
	// eslint-disable-next-line no-unused-vars
	rowRendered(timeSlot, zmanId, info) {}

	/**
	 * Times of today and tomorrow that can be "up next" besides the shown rows (the calculator is on the day)
	 * @returns {Temporal.ZonedDateTime[]}
	 */
	upcomingExtras() {
		return [];
	}

	/**
	 * The shown rows of today and tomorrow, in order of day (for notifications)
	 * @param {[string, ZmanInfo][]} rows
	 */
	// eslint-disable-next-line no-unused-vars
	upcomingRows(rows) {}

	/** The rows were filled in again, or a zman passed (the "up next" marker moved) */
	listChanged() {}

	/**
	 * Whether a row gets the "up next" marker
	 * @param {string} zmanId @param {ZmanInfo} info
	 */
	isUpNext(zmanId, info) {
		return this.isNextUpcomingZman(info.zDTObj);
	}

	// ─── Place ────────────────────────────────────────────────────────────────

	/**
	 * Reset the calendar for a place. Renders as soon as what previous visits stored (forecast snapshot,
	 * terrain horizon, monthly normals) is read; fetches a new forecast only if the stored one is stale. For
	 * the same place (a setting changed) the data already on screen is reused, with no wait.
	 * Never rejects. `zmanCalc` is for the new place as soon as this is called; the list is rendered when
	 * the returned promise settles (a newer call before then takes over, and this one renders nothing).
	 * @param {KosherZmanim.GeoLocation} [geoLocation]
	 * @returns {Promise<void>}
	 */
	async resetCalendar(geoLocation = this.geoLocation) {
		const gen = ++this._resetGen;
		this._stopListLoading();
		if (this.timeoutToChangeDate !== null)
			clearTimeout(this.timeoutToChangeDate);
		this.timeoutToChangeDate = null;

		const previous = this.geoLocation;
		const loaded = this.refraction;
		const samePlace = loaded !== null && previous !== undefined
			&& previous.getLatitude() === geoLocation.getLatitude() && previous.getLongitude() === geoLocation.getLongitude();
		this.geoLocation = geoLocation;

		if (!samePlace) {
			// drop a load still running for the old place (it would apply the old place's data)
			this._refractionToken++;
			if (this._refractionRefresh !== null) {
				clearTimeout(this._refractionRefresh);
				this._refractionRefresh = null;
			}
			this.refraction = null;
			this._wholeHorizon = null;
			this._netzIdle?.();
			announceHorizon(null);
			// a calculator for the new place right away (no refraction yet), so nothing that runs while the
			// stored data is read computes for the old place
			this._setupZmanCalc({ atmosphereProvider: null, horizon: null, haze: null });
		}
		this.dtF = this.timeFormat();
		this.locationShown();

		/** @type {Refraction} */
		let refraction;
		if (samePlace) {
			const data = /** @type {import("../astro/refraction-data.js").RefractionData} */ (loaded);
			this._shownForecastAt = data.forecastFetchedAt;
			this._shownNetzAt = data.netzFetchedAt ?? null;
			refraction = refractionFromData(data);
		} else {
			const stopLoading = this._stopListLoading = showListLoadingAfterDelay();
			const cached = await readStoredRefraction(geoLocation.getLatitude(), geoLocation.getLongitude());
			stopLoading();
			if (gen !== this._resetGen)
				return; // another location (or setting) came in while this was read

			this._shownForecastAt = cached?.forecast?.fetchedAt ?? null;
			this._shownNetzAt = cached?.netz?.fetchedAt ?? null;
			refraction = refractionFromStored(cached);
		}
		// same place: its visible sunrises stay on screen until the worker computes them again
		this._setupZmanCalc(refraction, samePlace ? this.zmanCalc.config : undefined);

		this.lastData = {};
		this.setNextUpcomingZman();
		this.changeDate(this.jCal.getDate());

		if (!samePlace)
			this._warmUp(gen);
		this._loadRefraction();
		this.calendarReset();
	}

	/**
	 * Starts the workers while the place's data download, unless the day on screen has its visible sunrise from an earlier
	 * visit: they may then not be needed.
	 * @param {number} gen resetCalendar's
	 * @private
	 */
	async _warmUp(gen) {
		await loadVisibleSunriseStore();
		if (gen === this._resetGen && this._shownDate && !hasCachedVisibleSunrise(this.zmanCalc.config, this._shownDate))
			this.netzWorker?.warm();
	}

	/**
	 * Get current refraction data (from storage when fresh, else the network), re-render only if it
	 * differs from what's shown, and schedule the next check for when the forecast goes stale.
	 * Failures are logged, never thrown: the page keeps the stored / default model.
	 * @param {{ force?: boolean }} [options] force: download a new forecast even if the stored one is fresh
	 *   (the location modal's "Refresh forecast")
	 * @returns {Promise<boolean>} whether a new forecast was downloaded
	 */
	async _loadRefraction(options = {}) {
		const token = ++this._refractionToken;
		if (this._refractionRefresh !== null) {
			clearTimeout(this._refractionRefresh);
			this._refractionRefresh = null;
		}

		// null: failed, or the location changed while we were loading
		const data = await loadFreshRefraction(this.geoLocation.getLatitude(), this.geoLocation.getLongitude(), {
			...this.refractionOptions(),
			// the base level's candidates for this place and eye (the calculator's elevation)
			heightM: this.geoLocation.getElevation(),
			force: options.force === true,
			// a new place's first times need only the next days' horizon; the rest follows (_loadRest)
			quick: true
		}, () => token === this._refractionToken);
		if (token !== this._refractionToken)
			return false;
		// no horizon (the server couldn't be reached, or has none for this place): elevation's default is as before
		// horizons; one still being computed (horizonRetryS) is not known yet
		if (data?.horizon || !data?.horizonRetryS)
			announceHorizon(horizonHasBase(data?.horizon ?? this.zmanCalc.config.horizon));
		if (!data)
			return false;

		this.refraction = data;

		// Same forecast and horizon as on screen (the usual case on a reload): nothing to redo
		const shownHaze = this.zmanCalc.config.haze ?? null;
		const changed = data.forecastFetchedAt !== this._shownForecastAt
			|| (data.netzFetchedAt ?? null) !== this._shownNetzAt
			|| !!data.horizon !== !!this.zmanCalc.config.horizon
			|| !sameTerrain(terrainOf(data.horizon), terrainOf(this.zmanCalc.config.horizon))
			|| !!data.haze !== !!shownHaze
			|| (data.haze?.forecastFetchedAt ?? null) !== (shownHaze?.forecastFetchedAt ?? null);
		if (changed)
			this._applyRefraction();
		this.refractionLoaded(changed);
		if (data.loadRest)
			this._loadRest(data, data.loadRest, token);

		this._refractionRefresh = setTimeout(() => this._loadRefraction(), refractionRecheckMs(data));
		return !data.fromCache && data.forecastFetchedAt !== null;
	}

	/**
	 * The whole horizon of a place whose first part is shown (loadRefraction's quick): loaded, and put in, once no time on
	 * screen is being computed and the last one is drawn (reading it holds up the page). The times stay what they are: the part gives the same ones, for its days.
	 * @param {import("../astro/refraction-data.js").RefractionData} data @param {() => Promise<any>} loadRest @param {number} token
	 * @private
	 */
	_loadRest(data, loadRest, token) {
		const timesDrawn = async () => {
			while (token === this._refractionToken && this.netzWorker?.busy)
				await /** @type {Promise<void>} */ (new Promise((resolve) => { this._netzIdle = resolve; }));
			await nextPaint();
		};
		const whole = this._wholeHorizon = timesDrawn().then(() => token === this._refractionToken ? loadRest() : null).then(async (horizon) => {
			if (horizon)
				await timesDrawn();
			if (token !== this._refractionToken)
				return;
			if (this._wholeHorizon === whole)
				this._wholeHorizon = null;
			if (!horizon) {
				// asked again as a horizon still being computed is
				if (this._refractionRefresh !== null)
					clearTimeout(this._refractionRefresh);
				this._refractionRefresh = setTimeout(() => this._loadRefraction(), MIN_REFRACTION_RECHECK_MS);
				return;
			}
			this.refraction = { ...data, horizon, loadRest: null };
			this._applyRefraction();
			this.refractionLoaded(true);
		});
	}

	/** Once the horizon is the whole one, or none is on its way: for what covers more than the days shown (an export). */
	async horizonComplete() {
		await this._wholeHorizon;
	}

	/**
	 * Rebuild the calculator with the latest refraction data and re-render the selected date.
	 * @private
	 */
	_applyRefraction() {
		if (!this.refraction)
			return;

		const selectedDate = this.zmanCalc.coreZC.getDate();
		this._shownForecastAt = this.refraction.forecastFetchedAt;
		this._shownNetzAt = this.refraction.netzFetchedAt ?? null;
		this._setupZmanCalc(refractionFromData(this.refraction), this.zmanCalc.config);
		this.setNextUpcomingZman();
		this.changeDate(selectedDate);
	}

	/**
	 * The calculator for the current geoLocation
	 * @param {Refraction} refraction
	 * @param {import("../core/ROYZmanim.js").ZemanimConfig} [replacing] the config this one replaces for the SAME
	 *   place: its visible sunrises stay on screen until the worker computes the new ones
	 * @private
	 */
	_setupZmanCalc(refraction, replacing) {
		const { config, inIsrael } = this.zemanimConfig(refraction);
		this.jCal.setInIsrael(inIsrael);
		if (horizonHasBase(refraction.horizon))
			announceHorizon(true);

		if (this.netzWorker && refraction.horizon) {
			const netzWorker = this.netzWorker;
			// needed now: the day on screen; the "up next" marker's other days come after it
			config.deferVisibleSunrise = (date) => netzWorker.request(date, date.equals(this._shownDate ?? date) ? 0 : 1);
			netzWorker.configure(config, this.geoLocation, refraction.refractionStamp ?? null);
			seedVisiblePlaceholders(config, replacing);
		}

		this.zmanCalc = new this.ZemanClass(this.geoLocation, config);
	}

	/**
	 * A visible sunrise arrived from the worker (already in the calculator's cache). Only what shows sunrise
	 * depends on it, so a re-render is enough; today / tomorrow also feed the "up next" marker.
	 * @param {Temporal.PlainDate} date
	 * @private
	 */
	_onVisibleSunrise(date) {
		// marker first: updateZmanimList() draws it
		const today = Temporal.Now.plainDateISO(this.geoLocation.getTimeZone());
		if (date.equals(today) || date.equals(today.add({ days: 1 })))
			this.setNextUpcomingZman();

		if (date.equals(this.jCal.getDate().withCalendar("iso8601")))
			this.updateZmanimList();

		if (!this.netzWorker?.busy)
			this._netzIdle?.();
	}

	// ─── Date ─────────────────────────────────────────────────────────────────

	/**
	 * @param {Temporal.PlainDate} date
	 * @param {boolean} internal only move the calculator and calendar (no render)
	 */
	changeDate(date, internal = false) {
		// nothing before the Gregorian calendar (15 October 1582)
		date = notBeforeEarliest(date);
		this.zmanCalc.setDate(date);
		this.jCal.setDate(date);

		if (!internal) {
			this._shownDate = date.withCalendar("iso8601");
			// re-renders (e.g. after a forecast refresh) must not stack midnight timers
			if (this.timeoutToChangeDate !== null)
				clearTimeout(this.timeoutToChangeDate);
			this._cancelPrewarm();
			this.updateZmanimList();
			// With forecast refraction each new day costs ~100 ms of ray tracing; do the neighbours while
			// the user reads this one, so the next / previous click is instant
			this._cancelPrewarm = this.zmanCalc.prewarm(date);
			// Visible sunrises for the surrounding week, queued in the worker behind the day on screen
			if (this.netzWorker && this.zmanCalc.config.deferVisibleSunrise)
				this.netzWorker.prefetchAround(date.withCalendar("iso8601"), 7,
					(d) => hasCachedVisibleSunrise(this.zmanCalc.config, d));
			// showing today: move on to tomorrow at midnight
			if (date.equals(Temporal.Now.plainDateISO(this.geoLocation.getTimeZone()))) {
				this.timeoutToChangeDate = atNextDay(this.geoLocation.getTimeZone(), day => this.changeDate(day));
			} else {
				this.timeoutToChangeDate = null;
			}
		}
	}

	// ─── Render ───────────────────────────────────────────────────────────────

	updateZmanimList() {
		for (const dateContainer of queryAllElements('[data-zfFind="dateContainer"]'))
			this.renderDateContainer(dateContainer);

		this._renderCalendarFormatter();
		this.renderPage();

		document.dispatchEvent(new CustomEvent("zmanimRendered", { detail: this }));
	}

	/**
	 * The date, its arrows and the date picker
	 * @param {HTMLElement} dateContainer
	 */
	renderDateContainer(dateContainer) {
		const date = this.jCal.dateRenderer(this.language());

		/** @type {(keyof date)[]} */
		// @ts-ignore
		const dateKeys = Object.keys(date);
		for (const dateName of dateKeys) {
			const dateDisplay = dateContainer.querySelector(`[data-zfReplace="${dateName}Date"]`);
			dateDisplay.setAttribute('dir', date[dateName].dir);
			dateDisplay.innerHTML = date[dateName].text;
		}

		const boldDateHandler = (this.jCal.getDate().equals(Temporal.Now.plainDateISO(this.geoLocation.getTimeZone()))) ? 'add' : 'remove';
		dateContainer.classList[boldDateHandler]("text-bold");

		// wired once per container
		if (!dateContainer.dataset.buttonsWired) {
			for (const dateChanger of Array.from(dateContainer.getElementsByTagName('button')).filter(btn => btn.hasAttribute('data-dateAlter'))) {
				const days = parseInt(dateChanger.getAttribute("data-dateAlter"));
				if (isNaN(days))
					continue;

				dateChanger.addEventListener("click", () => this.changeDate(this.zmanCalc.coreZC.getDate().add({ days })));
			}

			for (const calendarBtn of dateContainer.getElementsByTagName('input')) {
				calendarBtn.addEventListener('calendarInsert',
					() => this.changeDate(Temporal.PlainDate.from(calendarBtn.getAttribute("date-value")))
				);
			}

			dateContainer.dataset.buttonsWired = "true";
		}

		// the date picker (misc/date-picker.js) opens on the date shown
		for (const calendarBtn of dateContainer.getElementsByTagName('input'))
			calendarBtn.setAttribute("date-value", this.jCal.getDate().withCalendar("iso8601").toString());
	}

	/**
	 * Set a row's name (a ruling can rename it): one name, or one per language
	 * @param {HTMLElement} timeSlot @param {ZmanInfo['title']} title
	 * @param {string} [scope] where the language spans are
	 */
	_setRowTitle(timeSlot, title, scope = '') {
		const single = timeSlot.querySelector('.zmanTitleText');
		if (single) {
			if (title.he)
				single.innerHTML = title.he;
			return;
		}
		for (const lang of /** @type {const} */ (['he', 'en', 'he-Latn']))
			if (title[lang])
				timeSlot.querySelector(scope + '.lang-' + lang).innerHTML = title[lang];
	}

	_renderCalendarFormatter() {
		const zmanInfo = this.jCal.getZmanimInfo(false, this.zmanCalc, this.zmanimList, this.dtF);
		this._upNextMarks = [];
		for (const calendarContainer of document.querySelectorAll('[data-zfFind="calendarFormatter"]')) {
			for (const timeSlot of calendarContainer.children) {
				if (!(timeSlot instanceof HTMLElement))
					continue;

				if (!timeSlot.hasAttribute('data-zmanid')) {
					timeSlot.style.setProperty('display', 'none', 'important');
					continue;
				}

				const zmanId = timeSlot.getAttribute('data-zmanid');
				const timeDisplay = timeSlot.getElementsByClassName('timeDisplay')[0];
				if (!(zmanId in zmanInfo)) {
					// a row of several opinions: data-subZmanId entries "<row>-<opinion>"
					if (!Object.keys(zmanInfo).find((value) => value.startsWith(zmanId))) {
						timeSlot.style.setProperty('display', 'none', 'important');
						continue;
					}

					let allRowsHidden = true;
					let firstAlreadyGone = false;
					let invalidShitot = 0;
					const shitot = timeDisplay.querySelectorAll('[data-subZmanId]');
					for (const shita of shitot) {
						if (!(shita instanceof HTMLElement))
							return;

						const completeName = zmanId + '-' + shita.getAttribute('data-subZmanId');
						const info = zmanInfo[completeName];

						if (info.display == -1) {
							shita.style.setProperty('display', 'none', 'important');
							continue;
						}

						if (info.display == -2) {
							allRowsHidden = false;
							timeSlot.style.removeProperty("display");
							timeDisplay.lastElementChild.innerHTML = "XX:XX";
							continue;
						}

						/** @type {HTMLElement} */
						// @ts-ignore
						const upNextElem = shita.firstElementChild;
						this._upNextMarks.push([upNextElem, completeName, info]);
						this._showUpNext(upNextElem, completeName, info);

						shita.lastElementChild.innerHTML = info.zDTObj.toLocaleString(...info.dtF);

						const merged = 'merge_title' in info ? /** @type {any} */ (info).merge_title : {};
						this._setRowTitle(timeSlot, {
							he: merged.he || info.title.he,
							en: merged.en || info.title.en,
							'he-Latn': merged["he-Latn"] || info.title["he-Latn"]
						});

						if (!info.display) {
							shita.style.setProperty('display', 'none', 'important');
							invalidShitot++;
						} else {
							allRowsHidden = false;
							shita.style.removeProperty('display');

							if (!firstAlreadyGone) {
								firstAlreadyGone = true;
								shita.classList.remove("leftBorderForShita");

								if (invalidShitot == 1 && shitot.length == 2)
									shita.style.gridColumn = "span 2";
							} else {
								shita.classList.add("leftBorderForShita");
								shita.style.removeProperty('grid-column');
							}
						}
					}

					if (allRowsHidden)
						timeSlot.style.setProperty('display', 'none', 'important');
					else
						timeSlot.style.removeProperty('display');

					this.rowRendered(timeSlot, zmanId);
				} else {
					const info = zmanInfo[zmanId];
					// the name's own spans: sunrise / sunset have language-switched icons in front of them
					if (!fillRow(timeSlot, info, (slot, title) => this._setRowTitle(slot, title, '.accordianText > ')))
						continue;

					if (!this.zmanimList[zmanId]?.ignoreNextUpcoming) {
						/** @type {HTMLElement} */
						// @ts-ignore
						const upNextElem = timeDisplay.firstElementChild;
						this._upNextMarks.push([upNextElem, zmanId, info]);
						this._showUpNext(upNextElem, zmanId, info);
					}

					this.rowRendered(timeSlot, zmanId, info);
				}
			}
			calendarContainer.classList.remove("loading");
		}
		this.listChanged();
	}

	// ─── Next Upcoming Zman ───────────────────────────────────────────────────

	/**
	 * Work out today's and tomorrow's times that can be "up next", and last night's midnight (and hand the rows to the notifications),
	 * then mark the next one. Call it whenever the times change (place, settings, refraction, a visible
	 * sunrise); a zman passing only moves the marker (_upcomingPassed).
	 */
	setNextUpcomingZman() {
		/** @type {Temporal.ZonedDateTime[]} */
		const zmanim = [];
		/** @type {[string, ZmanInfo][]} */
		const rows = [];
		// the calendar has the date shown (a calculator just set up for a place starts on today)
		const currentSelectedDate = this._shownDate = this.jCal.getDate().withCalendar("iso8601");
		const today = Temporal.Now.plainDateISO(this.geoLocation.getTimeZone());

		for (const days of [0, 1]) {
			this.changeDate(today.add({ days }), true);
			for (const [zmanId, zman] of Object.entries(this.jCal.getZmanimInfo(false, this.zmanCalc, this.zmanimList, this.dtF))) {
				if (zman.display != 1)
					continue;
				if (zman.zDTObj) {
					zmanim.push(zman.zDTObj);
					rows.push([zmanId, zman]);
				}
			}
			zmanim.push(...this.upcomingExtras());
		}

		// Last night's midnight may still be ahead when it falls after 12 AM (daylight saving time, or west in the time
		// zone); the rest of yesterday's list has passed by then, so only it is worked out, and only in the morning
		this.changeDate(today, true);
		if (Temporal.Instant.compare(Temporal.Now.instant(), this.zmanCalc.getHatzoth().toInstant()) < 0) {
			this.changeDate(today.subtract({ days: 1 }), true);
			const midnight = /** @type {typeof this.zmanimList} */ (Object.fromEntries(Object.entries(this.zmanimList).filter(([, zman]) => zman.function == 'getSolarMidnight')));
			for (const [zmanId, zman] of Object.entries(this.jCal.getZmanimInfo(false, this.zmanCalc, midnight, this.dtF)))
				if (zman.display == 1 && zman.zDTObj) {
					zmanim.push(zman.zDTObj);
					rows.push([zmanId, zman]);
				}
			zmanim.push(...this.upcomingExtras());
		}

		this.changeDate(currentSelectedDate, true);
		this.upcomingRows(rows);
		this._upcoming = zmanim.filter(Boolean).sort(Temporal.ZonedDateTime.compare);
		this._upcomingFor = today;
		this._scheduleUpcoming();
	}

	/** Point nextUpcomingZman at the first of `_upcoming` still ahead, and wake up when it passes */
	_scheduleUpcoming() {
		if (this.nextUpcomingZmanTimeout !== null) {
			clearTimeout(this.nextUpcomingZmanTimeout);
			this.nextUpcomingZmanTimeout = null;
		}

		const now = Temporal.Now.instant();
		this.nextUpcomingZman = this._upcoming.find(zman => Temporal.Instant.compare(zman.toInstant(), now) > 0) ?? null;
		if (this.nextUpcomingZman)
			this.nextUpcomingZmanTimeout = setTimeout(() => this._upcomingPassed(),
				now.until(this.nextUpcomingZman.toInstant()).total({ unit: "milliseconds" }));
	}

	/** The marked zman passed: move the marker to the next one. A new day works the list out again. */
	_upcomingPassed() {
		const today = Temporal.Now.plainDateISO(this.geoLocation.getTimeZone());
		if (this._upcomingFor && !today.equals(this._upcomingFor))
			this.setNextUpcomingZman();
		else
			this._scheduleUpcoming();

		for (const [upNextElem, zmanId, info] of this._upNextMarks)
			this._showUpNext(upNextElem, zmanId, info);
		this.listChanged();
	}

	/** @param {HTMLElement} upNextElem @param {string} zmanId @param {ZmanInfo} info */
	_showUpNext(upNextElem, zmanId, info) {
		if (this.isUpNext(zmanId, info))
			upNextElem.style.removeProperty("display");
		else
			upNextElem.style.display = "none";
	}

	/**
	 * @param {Temporal.ZonedDateTime} zman
	 */
	isNextUpcomingZman(zman) {
		return this.nextUpcomingZman !== null && !!zman && zman.equals(this.nextUpcomingZman);
	}
}

/**
 * @template {HTMLElement} [T=HTMLElement]
 * @param {string} selector
 * @returns {Array<T>}
 */
export function queryAllElements(selector) {
	/** @type {NodeListOf<T>} */
	const allNodes = (document.querySelectorAll(selector));
	return [...allNodes].filter(node => node instanceof HTMLElement);
}
