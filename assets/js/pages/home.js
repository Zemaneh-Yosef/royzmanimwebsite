// @ts-check
/**
 * The home page's location search (location.js) for the zmanim site: in the visitor's language, and once a
 * place is chosen, the defaults for Israel or abroad and the calendar for that place.
 * The home page on the site's UI library (pages/home-preview.html) lists the places found and tells of a failed
 * search with the library; the old one (pages/index.html, Bootstrap) with Material Web and Bootstrap's toasts.
 */

import { configureLocationSearch } from "../ui/location.js";
import { settings } from "../settings/handler.js";
import { isInIsrael, applyLocationDefaults } from "../misc/israel.js";

const onLibrary = !!document.querySelector("[data-search-icons]");
/** @type {typeof import("../../libraries/ui/ui.js") | null} */
// @ts-ignore
const ui = onLibrary ? await import("../../libraries/ui/ui.js") : null;

/** A failed search, by the old page's toast ids */
const SEARCH_ERRORS = {
	inaccessibleToast: "Location inaccessible. Please try again!",
	zipToast: "Multiple ZIP codes coordinates detected. Please use Location Name instead."
};

/** The places found, under the search box (the library's suggestions) */
function librarySuggestions() {
	if (!ui) return undefined;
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
	showError: ui ? (toastId) => { ui.toast(SEARCH_ERRORS[/** @type {keyof SEARCH_ERRORS} */ (toastId)] ?? SEARCH_ERRORS.inaccessibleToast); } : undefined
});

// A link to the home page can open the tekufa explanation (?modalShow=tekufa)
function showTekufa() {
	if (new URLSearchParams(window.location.search).get('modalShow') != 'tekufa') return;
	const dialog = document.getElementById("tekufaModal");
	if (ui && dialog) ui.openDialog(dialog);
	// @ts-ignore
	else window.bootstrap.Modal.getOrCreateInstance(dialog).show();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showTekufa);
else showTekufa();
