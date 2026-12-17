// @ts-check
/**
 * The home page's location search (location.js) for the zmanim site: in the visitor's language, and once a
 * place is chosen, the defaults for Israel or abroad and the calendar for that place.
 * The places found and a failed search are shown with the site's UI library (pages/index.html).
 */

import { configureLocationSearch } from "../ui/location.js";
import { settings } from "../settings/handler.js";
import { isInIsrael, applyLocationDefaults } from "../misc/israel.js";
import * as ui from "../../libraries/ui/ui.js";

/** A failed search, by the old page's toast ids */
const SEARCH_ERRORS = {
	inaccessibleToast: "Location inaccessible. Please try again!",
	zipToast: "Multiple ZIP codes coordinates detected. Please use Location Name instead."
};

/** The places found, under the search box (the library's suggestions) */
function librarySuggestions() {
	const input = /** @type {HTMLInputElement} */ (document.getElementById("Main"));
	const menu = /** @type {HTMLElement} */ (document.getElementById("locationMenu"));
	const suggest = new ui.Suggest(input, menu, { onPick: (/** @type {() => void} */ pick) => pick() });
	return {
		/** @param {{ label: string, pick: () => void }[]} items */
		show: (items) => suggest.show(items.map(({ label, pick }) => ({ label, value: pick }))),
		hide: () => suggest.hide()
	};
}

configureLocationSearch({
	language: settings.language,
	onChosen(geoLocation) {
		applyLocationDefaults(isInIsrael(geoLocation.lat, geoLocation.long));

		const typedGL = Object.entries(geoLocation).map(([key, value]) => [key, (typeof value == 'number' ? value.toString() : value)]);
		window.location.href = "calendar?" + new URLSearchParams(Object.fromEntries(typedGL)).toString();
	},
	suggestions: librarySuggestions(),
	showError: (toastId) => { ui.toast(SEARCH_ERRORS[/** @type {keyof SEARCH_ERRORS} */ (toastId)] ?? SEARCH_ERRORS.inaccessibleToast); }
});

// A link to the home page can open the tekufa explanation (?modalShow=tekufa)
function showTekufa() {
	if (new URLSearchParams(window.location.search).get('modalShow') != 'tekufa') return;
	const dialog = document.getElementById("tekufaModal");
	if (dialog) ui.openDialog(dialog);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showTekufa);
else showTekufa();
