// @ts-check
/**
 * The Hazon Yosef calendar's location search (location.js). This calendar is in Hebrew and doesn't use the
 * zmanim site's settings: a chosen place is added to its own list of places (hycal-customLocation),
 * selected, and the page reloads with it.
 */

import { configureLocationSearch } from "../ui/location.js";
import { isValidJSON } from "../misc/util.js";
import * as ui from "../../libraries/ui/ui.js";

/** A failed search, by its id in location.js */
const SEARCH_ERRORS = {
	inaccessibleToast: "לא ניתן לגשת למיקום. נסה שוב!",
	zipToast: "נמצאו כמה מיקודים עם קואורדינטות שונות. חפש לפי שם המקום."
};

/** The places found, under the search box: the library's suggestions, as on the home page */
const suggest = new ui.Suggest(
	/** @type {HTMLInputElement} */ (document.getElementById("Main")),
	/** @type {HTMLElement} */ (document.getElementById("locationMenu")),
	{ onPick: (/** @type {() => void} */ pick) => pick() });

configureLocationSearch({
	language: () => 'he',
	onChosen(geoLocation) {
		const saved = localStorage.getItem('hycal-customLocation');
		/** @type {{ name: string, lat: number, lng: number, elevation: number, timeZone: string }[]} */
		const locationArr = isValidJSON(saved) ? JSON.parse(saved) : [];

		locationArr.push({
			name: geoLocation.locationName,
			lat: geoLocation.lat,
			lng: geoLocation.long,
			elevation: geoLocation.elevation,
			timeZone: geoLocation.timeZone
		});

		localStorage.setItem('hycal-customLocation', JSON.stringify(locationArr));
		localStorage.setItem('hycal-selectedLocation', geoLocation.locationName);
		// The URL's ?hycal-selectedLocation= (from an earlier switch) is read before storage, so it names the new place too
		const url = new URL(window.location.href);
		url.searchParams.set('hycal-selectedLocation', geoLocation.locationName);
		window.location.assign(url);
	},
	suggestions: {
		show: (items) => suggest.show(items.map(({ label, pick }) => ({ label, value: pick }))),
		hide: () => suggest.hide()
	},
	showError: (toastId) => { ui.toast(SEARCH_ERRORS[/** @type {keyof SEARCH_ERRORS} */ (toastId)] ?? SEARCH_ERRORS.inaccessibleToast, { closeLabel: "סגור" }); }
});
