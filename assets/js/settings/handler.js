// @ts-check

import { Input } from "../../libraries/mdbootstrap/mdb.js"
import { languageTag } from "../misc/language.js"
import { zemanimSettings } from "../core/zmanimSettings.js"
import { migrateElevationDefault } from "../misc/israel.js"
const urlParams = new URLSearchParams(window.location.search);

migrateElevationDefault();

/** @param {string} param */
const settingsURLOverride = (param) => urlParams.get(param) || localStorage.getItem(param);

/**
 * The settings that change the zemanim (core/zmanimSettings.js, shared with the notification server),
 * read from the URL first and then localStorage
 */
const zemanim = zemanimSettings({
	get: settingsURLOverride,
	has: (key) => urlParams.has(key) || !!localStorage.getItem(key)
}, {
	remember: (key, value) => localStorage.setItem(key, value),
	// a degree in the URL is used as given; a stored one only for the minutes it was worked out from
	savedDegree: (minutes) => urlParams.get("tzeithIMdeg")
		|| (localStorage.getItem("tzeithIMdegMin") == minutes.toString() ? localStorage.getItem("tzeithIMdeg") : null)
});

// @ts-ignore
window.customTZAlert = false;

const settings = Object.freeze({
	seconds: () => settingsURLOverride("seconds") == "true",
	/** @return {'h11'|'h12'|'h23'} */
	timeFormat: function () {
		if (settingsURLOverride("timeFormat") == 'h24')
			return 'h23';

		if (['h11', 'h12', 'h23'].includes(settingsURLOverride("timeFormat")))
			// @ts-ignore
			return settingsURLOverride("timeFormat");

		let local = this.language() == 'he' ? 'he' : 'en'
		if (navigator.languages.find(lang => lang.startsWith(local)))
			local = navigator.languages.find(lang => lang.startsWith(local));

		return new Intl.DateTimeFormat(local, { hour: "numeric" }).resolvedOptions().hourCycle;
	},
	/** @returns {'he'|'en'|'he-Latn'} */
	language: () => {
		if (languageTag(settingsURLOverride("zmanimLanguage")))
			return languageTag(settingsURLOverride("zmanimLanguage"))

		if (window.navigator && window.navigator.languages) {
			const languagePartOfOptions = window.navigator.languages.find(language => /^(he|iw|en)(-|$)/i.test(language))
			if (languagePartOfOptions) {
				return /^en/i.test(languagePartOfOptions) ? 'en' : 'he'
			}
		}

		return 'he';
	},
	location: {
		name: () => settingsURLOverride("locationName"),
		lat: () => parseFloat(settingsURLOverride("lat")),
		long: () => parseFloat(settingsURLOverride("long")),
		// never below 0: KosherJava's GeoLocation refuses it (an old link or a hand-edited URL would stop the page)
		elevation: () => Math.max(0, parseFloat(settingsURLOverride("elevation")) || 0),
		timezone: () => {
			if (settingsURLOverride("timeZone")) {
				if (!Intl.supportedValuesOf('timeZone').includes(settingsURLOverride("timeZone"))
				// @ts-ignore
				&& !window.customTZAlert) {
					alert("custom timezone found; expect issues.");
					// @ts-ignore
					window.customTZAlert = true;
				}

				return settingsURLOverride("timeZone");
			}

			if (Intl.DateTimeFormat() && Intl.DateTimeFormat().resolvedOptions() && Intl.DateTimeFormat().resolvedOptions().timeZone) {
				// @ts-ignore
				if (!window.customTZAlert) {
					alert("timezone not found in the request; using the system local.")
					// @ts-ignore
					window.customTZAlert = true;
				}

				return Intl.DateTimeFormat().resolvedOptions().timeZone;
			}

			// @ts-ignore
			if (!window.customTZAlert) {
				alert("UTC timezone used due to inability to get system timezone. Please set the timezone via the URL params");
				// @ts-ignore
				window.customTZAlert = true;
			}

			return "UTC";
		}
	},

	calendarToggle: {
		rtKulah: zemanim.calendarToggle.rtKulah,
		/** @returns {'hatzoth'|'arbitrary'} */
		// @ts-ignore
		tekufaMidpoint: () => ['hatzoth', 'arbitrary'].includes(settingsURLOverride("tekufa")) ? settingsURLOverride("tekufa") : 'hatzoth',
		/** @returns {'shemuel'|'adabaravah'} */
		// @ts-ignore
		tekufaCalc: () => ['shemuel', 'adabaravah'].includes(settingsURLOverride("tekufaCalc")) ? settingsURLOverride("tekufaCalc") : 'shemuel',
		forceSunSeasonal: zemanim.calendarToggle.forceSunSeasonal,
		/** where there is no base level: the location's height above sea level (default on in Israel only) */
		useElevation: zemanim.calendarToggle.useElevation,
		/** the elevated sunrise and sunset over the land the horizon lies on (the base level); on unless turned off */
		useBaseLevel: zemanim.calendarToggle.useBaseLevel,
		/** whether the visitor set elevation rather than taking the default */
		elevationChosen: zemanim.calendarToggle.elevationChosen,
	},
	/** Atmosphere-model options, edited from the location modal (assets/js/ui/location-modal.js) */
	refraction: zemanim.refraction,
	customTimes: zemanim.customTimes
})

function handleLanguage(zmanimLanguage = settings.language(), save=false) {
	const langSelectors = Array.from(document.getElementById('languageSelector').getElementsByTagName('input'));

	switch (zmanimLanguage) {
		case 'he':
		default: {
			document.body.classList.remove("lang-en", "lang-he-Latn");
			document.body.classList.add("lang-he");

			const bsCSSLink = document.getElementById("bs");
			if (bsCSSLink && bsCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap.rtl.min.css")
				bsCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap.rtl.min.css")

			const mdbCSSLink = document.getElementById("mdb");
			if (mdbCSSLink && mdbCSSLink.getAttribute("href") !== "/assets/libraries/mdbootstrap/out-rtl.css")
				mdbCSSLink.setAttribute("href", "/assets/libraries/mdbootstrap/out-rtl.css")

			const bsrCSSLink = document.getElementById("bsr");
			if (bsrCSSLink && bsrCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap-reboot.rtl.min.css")
				bsrCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap-reboot.rtl.min.css")

			document.body.dir = "rtl";

			if (langSelectors.length) {
				langSelectors.filter(btnOfGroup=>btnOfGroup.id !== 'hebrew').forEach(btnOfGroup => btnOfGroup.checked = false);
				langSelectors.find(btnOfGroup=>btnOfGroup.id == 'hebrew').checked = true;
			}
			break;
		} case 'he-Latn': {
			document.body.classList.remove("lang-he", "lang-en");
			document.body.classList.add("lang-he-Latn");

			const bsCSSLink = document.getElementById("bs");
			if (bsCSSLink && bsCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap.min.css")
				bsCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap.min.css")

			const mdbCSSLink = document.getElementById("mdb");
			if (mdbCSSLink && mdbCSSLink.getAttribute("href") !== "/assets/libraries/mdbootstrap/out.css")
				mdbCSSLink.setAttribute("href", "/assets/libraries/mdbootstrap/out.css")

			const bsrCSSLink = document.getElementById("bsr");
			if (bsrCSSLink && bsrCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap-reboot.min.css")
				bsrCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap-reboot.min.css")

			document.body.dir = "ltr"

			if (langSelectors.length) {
				langSelectors.filter(btnOfGroup=>btnOfGroup.id !== 'enet').forEach(btnOfGroup => btnOfGroup.checked = false);
				langSelectors.find(btnOfGroup=>btnOfGroup.id == 'enet').checked = true;
			}
			break;
		} case 'en': {
			document.body.classList.remove("lang-he", "lang-he-Latn");
			document.body.classList.add("lang-en");

			const bsCSSLink = document.getElementById("bs");
			if (bsCSSLink && bsCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap.min.css")
				bsCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap.min.css")

			const mdbCSSLink = document.getElementById("mdb");
			if (mdbCSSLink && mdbCSSLink.getAttribute("href") !== "/assets/libraries/mdbootstrap/out.css")
				mdbCSSLink.setAttribute("href", "/assets/libraries/mdbootstrap/out.css")

			const bsrCSSLink = document.getElementById("bsr");
			if (bsrCSSLink && bsrCSSLink.getAttribute("href") !== "/assets/libraries/bootstrap/css/bootstrap-reboot.min.css")
				bsrCSSLink.setAttribute("href", "/assets/libraries/bootstrap/css/bootstrap-reboot.min.css")

			document.body.dir = "ltr"

			if (langSelectors.length) {
				langSelectors.filter(btnOfGroup=>btnOfGroup.id !== 'enli').forEach(btnOfGroup => btnOfGroup.checked = false);
				langSelectors.find(btnOfGroup=>btnOfGroup.id == 'enli').checked = true;
			}
			break;
		}
	}

	Array.from(document.getElementsByClassName('form-outline')).forEach((formOutline) => {
		new Input(formOutline).update();
		if (zmanimLanguage == "he") {
			const formLabels = [...formOutline.getElementsByTagName('label')].filter(label => label.classList.contains('form-label'));
			for (const formLabel of formLabels) {
				formLabel.style.marginRight = formLabel.style.marginLeft;
				formLabel.style.marginLeft = (0).toString();
			}
		}
	});

	if (save)
		localStorage.setItem("zmanimLanguage", zmanimLanguage)

}

/**
 * Save a setting to localStorage. A URL parameter of the same name would keep overriding it, so it is
 * dropped from both this page's address and the parameters the settings above read.
 * @param {string} key
 * @param {string | null} value null = remove (back to the default)
 */
function saveSetting(key, value) {
	if (value === null)
		localStorage.removeItem(key);
	else
		localStorage.setItem(key, value);

	if (urlParams.has(key)) {
		urlParams.delete(key);
		const url = new URL(window.location.href);
		url.searchParams.delete(key);
		history.replaceState(history.state, "", url);
	}
}

/**
 * Tell the page a setting was changed (by the visitor, after it is saved): the page decides what to redraw.
 * Pages showing a fixed calendar (Hazon Yosef) simply don't listen.
 * @param {"zmanimLanguage" | "timeFormat" | "seconds" | "useElevation"} key
 */
function announceSettingChange(key) {
	document.dispatchEvent(new CustomEvent("zmanimsettingchange", { detail: { key } }));
}

export {settings, handleLanguage, saveSetting, announceSettingChange}