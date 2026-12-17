// @ts-check
/**
 * location-modal.js — the calendar's location modal (_includes/modals/location.html), in three tabs:
 *   1. Prayer direction: rhumb-line bearing to Har HaBayit, compass, map
 *   2. Technical details: coordinates, elevation, timezone, then the atmosphere the zemanim are computed
 *      with for the selected date (climate / forecast, humidity, haze, light pollution, terrain)
 *   3. Edit: the location (reopens the calendar with new URL parameters) and the atmosphere-model options
 *      (saved to localStorage, applied in place)
 *
 * Reads everything from the zmanimListUpdater that owns it; holds no data of its own besides the map.
 */

import * as KosherZmanim from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { hazeOn } from "../astro/star-nightfall.js";
import { settings, saveSetting } from "../settings/handler.js";
import { isInIsrael, applyLocationDefaults } from "../misc/israel.js";
import { horizonHasBase } from "../core/zmanimSettings.js";
import { planElevationProfile, drawElevationProfile } from "./elevation-profile.js";
import { fetchGroundHeight } from "../astro/ground-height.js";
import { REFRACTION_SERVER } from "../astro/refraction-data.js";

/** @typedef {import("../core/refraction-snapshot.js").AtmosphereSpec} AtmosphereSpec */
/** @typedef {import("../core/refraction-snapshot.js").Horizon} Horizon */
/** @typedef {import("../core/refraction-snapshot.js").Normals} Normals */
/** @typedef {import("../astro/star-nightfall.js").HazeData} HazeData */

/**
 * Text in the site's three languages. `en` falls back to `he-Latn`.
 * @typedef {{ he: string, "he-Latn": string, en?: string }} Tri
 */

const harHabait = new KosherZmanim.GeoLocation('Jerusalem, Israel', 31.778, 35.2354, "Asia/Jerusalem");

/** Natural night-sky brightness (µcd/m²) that artificial brightness is compared with (Falchi et al. 2016). */
const NATURAL_SKY_UCD = 174;

/**
 * The elevation picture's scale (ui/elevation-profile.js): each side to its own distance ('fit', the default) or
 * both to the farther's ('same'). The viewer's own choice of how to look at it, kept in this browser; it changes
 * no time.
 */
const ELEVATION_SCALE_KEY = "elevationPictureScale";
/** The choice made on this page, where the browser keeps none @type {'fit' | 'same' | null} */
let elevationScaleChosen = null;
/** @returns {'fit' | 'same'} */
function elevationScale() {
	let stored = elevationScaleChosen;
	try {
		stored = /** @type {any} */ (localStorage.getItem(ELEVATION_SCALE_KEY)) ?? stored;
	} catch { /* storage blocked */ }
	return stored === "same" ? "same" : "fit";
}

/** The localStorage keys of the atmosphere options (settings.refraction). */
const KEYS = Object.freeze({
	hazeTzet: "hazeTzet",
	hazeMaxDelay: "hazeMaxDelay",
	humidity: "refrHumidity",
	seaSurfaceLayer: "seaSurfaceLayer"
});

// ─── Small DOM helpers ───────────────────────────────────────────────────────

/**
 * Three spans, one per language, for the page's .lang switching.
 * @param {Tri} t
 */
export function tri(t) {
	const frag = document.createDocumentFragment();
	for (const [cls, text] of /** @type {[string, string][]} */ ([["lang-he", t.he], ["lang-he-Latn", t["he-Latn"]], ["lang-en", t.en ?? t["he-Latn"]]])) {
		const span = document.createElement("span");
		span.className = "lang " + cls;
		span.textContent = text;
		frag.appendChild(span);
	}
	return frag;
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {...(Node | string | null | undefined)} children
 */
export function el(tag, className, ...children) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	for (const child of children)
		if (child != null) node.append(child);
	return node;
}

/** A language-neutral value (numbers, units), kept left-to-right inside Hebrew text. @param {string} text */
export function ltr(text) {
	const span = el("span", undefined, text);
	span.dir = "ltr";
	return span;
}

/** A muted note after a value. @param {Tri} t */
const note = (t) => el("span", "text-body-secondary", " (", tri(t), ")");

/**
 * One section: a heading and a <dl> of rows.
 * @param {Tri} title
 * @param {[Tri, Node][]} rows
 */
function section(title, rows) {
	const dl = el("dl", "zf-facts small");
	for (const [label, value] of rows)
		dl.append(el("dt", undefined, tri(label)), el("dd", undefined, value));
	return el("section", "mt-3", el("h5", "mb-2", tri(title)), dl);
}

/** @param {...(Node | string | null | undefined)} parts */
const val = (...parts) => el("span", undefined, ...parts);

// ─── Formatting ──────────────────────────────────────────────────────────────

/** @param {number} c */
const fmtTemp = (c) => `${c.toFixed(1)} °C`;
/** @param {number} n @param {number} [digits] */
const fmt = (n, digits = 0) => n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Elapsed time since an epoch-ms stamp. @param {number} at @returns {Tri} */
function ago(at) {
	const min = Math.max(0, Math.round((Date.now() - at) / 60000));
	if (min < 1) return { he: "זה עתה", "he-Latn": "just now" };
	if (min < 90) return { he: `לפני ${min} דק'`, "he-Latn": `${min} min ago` };
	const h = Math.round(min / 60);
	return { he: `לפני ${h} שע'`, "he-Latn": `${h} h ago` };
}

/** @param {number} deg 0..360 @returns {Tri} */
function cardinal(deg) {
	const i = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
	return [
		{ he: "צפון", "he-Latn": "N" }, { he: "צפון-מזרח", "he-Latn": "NE" }, { he: "מזרח", "he-Latn": "E" }, { he: "דרום-מזרח", "he-Latn": "SE" },
		{ he: "דרום", "he-Latn": "S" }, { he: "דרום-מערב", "he-Latn": "SW" }, { he: "מערב", "he-Latn": "W" }, { he: "צפון-מערב", "he-Latn": "NW" }
	][i];
}

/** @param {number} ms @returns {string} signed minutes, e.g. "+3.2 min" */
function fmtShift(ms) {
	const min = ms / 60000;
	if (Math.abs(min) < 0.05) return "±0 min";
	return `${min > 0 ? "+" : "−"}${fmt(Math.abs(min), 1)} min`;
}

/**
 * Falchi et al. (2016) classes of artificial sky brightness, as a ratio to the natural sky.
 * @param {number} ratio @returns {Tri}
 */
function lightClass(ratio) {
	if (ratio < 0.01) return { he: "שמיים טבעיים", "he-Latn": "pristine sky" };
	if (ratio < 0.08) return { he: "פגיעה קלה באופק", "he-Latn": "degraded near the horizon" };
	if (ratio < 0.5) return { he: "פגיעה עד לזנית", "he-Latn": "degraded to the zenith" };
	if (ratio < 3) return { he: "השמיים הטבעיים אבדו", "he-Latn": "natural sky lost" };
	if (ratio < 30) return { he: "שביל החלב אינו נראה", "he-Latn": "Milky Way not visible" };
	return { he: "עיר מוארת מאוד", "he-Latn": "very bright city sky" };
}

/**
 * The surface air of a spec: one temperature, or the observer's end of a path profile.
 * @param {AtmosphereSpec} spec
 * @returns {{ t: number, p: number | null, td: number | null, rh: number | null, path: number | null, water: boolean }}
 */
function surfaceOf(spec) {
	if ("path" in spec) {
		const near = [...spec.path].sort((a, b) => a.distanceKm - b.distanceKm)[0];
		const lowest = [...(near?.levels ?? [])].filter(l => Number.isFinite(l.t)).sort((a, b) => a.h - b.h)[0];
		return {
			t: lowest?.t ?? NaN,
			p: Number.isFinite(lowest?.p) ? lowest.p : null,
			td: Number.isFinite(lowest?.td) ? lowest.td : null,
			rh: Number.isFinite(lowest?.rh) ? lowest.rh : null,
			path: spec.path.length,
			water: spec.path.some(p => p.water)
		};
	}
	return {
		t: spec.temperatureC,
		p: Number.isFinite(spec.pressureMb) ? spec.pressureMb : null,
		td: Number.isFinite(spec.dewPointC) ? spec.dewPointC : null,
		rh: Number.isFinite(spec.relativeHumidity) ? spec.relativeHumidity : null,
		path: null,
		water: false
	};
}

/** @param {AtmosphereSpec | null | undefined} spec */
function describeAir(spec) {
	if (!spec) return val(tri({ he: "אטמוספרה תקנית", "he-Latn": "standard atmosphere" }));
	const air = surfaceOf(spec);
	if (!Number.isFinite(air.t)) return val("—");
	const parts = [fmtTemp(air.t)];
	if (air.p !== null) parts.push(`${fmt(air.p)} mb`);
	const out = val(ltr(parts.join(" · ")));
	if (air.td !== null)
		out.append(" · ", tri({ he: "נקודת טל", "he-Latn": "dew point" }), " ", ltr(fmtTemp(air.td)));
	else if (air.rh !== null)
		out.append(" · ", tri({ he: "לחות", "he-Latn": "humidity" }), " ", ltr(`${fmt(air.rh)}%`));
	if (air.path !== null)
		out.append(note({ he: `פרופילים לאורך ${air.path} נקודות בכיוון השמש`, "he-Latn": `profiles at ${air.path} points towards the sun` }));
	return out;
}

/** @param {AtmosphereSpec | null | undefined} spec */
function hasMoisture(spec) {
	if (!spec) return false;
	if ("path" in spec) return spec.path.some(p => (p.levels ?? []).some(l => Number.isFinite(l.td) || Number.isFinite(l.rh)));
	return Number.isFinite(spec.dewPointC) || Number.isFinite(spec.relativeHumidity);
}

// ─── The modal ───────────────────────────────────────────────────────────────

export default class LocationModal {
	/**
	 * @param {import("../pages/calendar.js").default} updater
	 */
	constructor(updater) {
		this.updater = updater;
		/** @type {HTMLElement | null} */
		this.root = document.getElementById("locationModal");
		/** The direction map, while the modal is open (drawn once the tiles' address is in) @type {Promise<import("ol/Map.js").default> | null} */
		this.map = null;
		/** What the elevation picture shows, to redraw only when it changes @type {{ config: object, horizon: any, date: string, rtl: boolean, geo: object } | null} */
		this._elevationKey = null;
		/** The latest elevation drawing; an older one that finishes late is dropped @type {object | null} */
		this._elevationToken = null;
		/** The elevation picture last drawn, to redraw in the other scale @type {{ plan: any, rtl: boolean, format: (t: Temporal.ZonedDateTime) => string, token: object } | null} */
		this._elevationDrawn = null;
		/** The ground height at the place's coordinates, per place (_groundHeight) @type {{ key: string, state: "loading" | "done", value: number | null } | null} */
		this._ground = null;
		if (!this.root) return;

		this.root.querySelector('[data-zfFind="locationElevScale"]')?.addEventListener("change", (event) => {
			const input = event.target;
			if (!(input instanceof HTMLInputElement) || input.name !== "locElevScale") return;
			try {
				localStorage.setItem(ELEVATION_SCALE_KEY, input.value);
			} catch { /* not kept: this view only */ }
			elevationScaleChosen = /** @type {'fit' | 'same'} */ (input.value);
			this._rescaleElevation();
		});

		const mapTab = this.root.querySelector("#locModal-direction-tab");
		mapTab?.addEventListener("shown.bs.tab", () => this.map?.then(map => map.updateSize()).catch(() => {}));
		this.root.querySelector("#locModal-technical-tab")
			?.addEventListener("shown.bs.tab", () => this.renderTechnical());
		this.root.querySelector("#locModal-edit-tab")
			?.addEventListener("shown.bs.tab", () => this.fillEditForms());
		this.root.querySelector("#locModal-edit-tab")
			?.addEventListener("ui:shown", () => this.fillEditForms());

		this._wireLocationForm();
		this._wireAtmosphereForm();
	}

	/** Whether the modal is on screen. */
	get isOpen() {
		if (!this.root) return false;
		return this.root.classList.contains("dialog") ? !this.root.hidden : this.root.classList.contains("show");
	}

	/** On shown.bs.modal. */
	open() {
		if (!this.root) return;
		this.renderDirection();
		this._drawMap();
		this.renderTechnical();
		this.fillEditForms();
	}

	/** On hidden.bs.modal. */
	close() {
		const drawing = this.map;
		this.map = null;
		drawing?.then(map => map.setTarget(undefined)).catch(() => {});
	}

	/**
	 * New data or a new location: redraw what is on screen. Nothing to do while the modal is closed
	 * (open() renders from scratch).
	 * @param {{ redrawMap?: boolean }} [options]
	 */
	refresh(options = {}) {
		if (!this.root) return;
		this._fillLocationFields();
		if (!this.isOpen) return;
		this.renderDirection();
		if (options.redrawMap) {
			this.close();
			this._drawMap();
		}
		this.renderTechnical();
	}

	get geo() {
		return this.updater.geoLocation;
	}

	// ─── Tab 1: direction ──────────────────────────────────────────────────

	renderDirection() {
		if (!this.root) return;
		const bearing = this.geo.getRhumbLineBearing(harHabait);
		const distanceKm = this.geo.getRhumbLineDistance(harHabait) / 1000;

		this._setText("locationBearing", `${bearing.toFixed(2)}°`);
		this._setNodes("locationBearingCardinal", tri(cardinal(bearing)));
		const km = `${fmt(distanceKm)} km`;
		this._setNodes("locationDistance", tri({ he: km, "he-Latn": `${km} (${fmt(distanceKm * 0.621371)} mi)` }));

		const needle = this.root.querySelector('[data-zfFind="locationCompassNeedle"]');
		needle?.setAttribute("transform", `rotate(${bearing.toFixed(2)})`);
		const compass = this.root.querySelector('[data-zfFind="locationCompass"]');
		compass?.setAttribute("aria-label", `${bearing.toFixed(0)}°`);
	}

	_drawMap() {
		/** @type {HTMLElement | null} */
		const mapElem = this.root?.querySelector('[data-zfFind="locationMap"]');
		if (!mapElem || this.map) return;
		// The rhumb line to Har HaBayit, a 30 m accuracy halo and the centre dot
		// map.js (and OpenLayers) only load once a map is shown
		const drawing = import("./map.js").then(({ drawScreenMap }) => drawScreenMap(mapElem, { lat: this.geo.getLatitude(), long: this.geo.getLongitude() }, {
			lang: settings.language(), zoom: 16, minZoom: 14, halo: 30,
			toward: { lat: harHabait.getLatitude(), long: harHabait.getLongitude() }
		}));
		this.map = drawing;
		drawing.catch(err => {
			console.warn("Location map:", err);
			if (this.map === drawing) this.map = null;
		});
	}

	// ─── Tab 2: technical details ──────────────────────────────────────────

	/** The static fields of tab 2 (coordinates, elevation, timezone, ground height). */
	_fillLocationFields() {
		const geo = this.geo;
		this._setText("locationLat", geo.getLatitude().toString());
		this._setText("locationLng", geo.getLongitude().toString());
		// the edit form's elevation only while the calendar computes with it
		const shown = this._elevationInUse();
		this._all("locationElevRow").forEach(node => {
			if (node instanceof HTMLElement) node.style.display = shown ? "" : "none";
		});

		let offset = "";
		try {
			offset = ` (UTC${Temporal.Now.zonedDateTimeISO(geo.getTimeZone()).offset})`;
		} catch { /* custom timezone */ }
		this._setText("locationTimeZone", geo.getTimeZone() + offset);

		this._showGroundHeight();
	}

	/** The ground height row and the edit form's "Use ground" button, from _groundHeight(). */
	_showGroundHeight() {
		const ground = this._groundHeight();
		this._setNodes("locationGroundHeight", ground.state === "loading"
			? val(tri({ he: "טוען…", "he-Latn": "loading…" }))
			: ground.value === null
				? val(tri({ he: "לא זמין", "he-Latn": "not available" }))
				: val(`${ground.value.toFixed(1)} m`));
		/** @type {HTMLButtonElement | null | undefined} */
		const groundBtn = this._form("locationEditForm")?.querySelector('[data-zfFind="locationUseGround"]');
		if (groundBtn) groundBtn.disabled = ground.value === null;
	}

	/**
	 * Whether the calendar computes with the location's own elevation: the elevation setting is on and the
	 * horizon carries no base level (with one, sunrise and sunset are measured above the land the horizon lies
	 * on instead). False until the calculator is set up.
	 */
	_elevationInUse() {
		const config = this.updater.zmanCalc?.config;
		if (!config) return false;
		return config.elevation && !(config.baseLevel && horizonHasBase(this._horizon()));
	}

	/**
	 * The elevation picture (ui/elevation-profile.js) for the selected date. Redrawn only when the date, the
	 * settings, the horizon or the language changed; the terrain loads in the background, and an older drawing
	 * that finishes late is dropped.
	 */
	_renderElevationProfile() {
		const box = this.root?.querySelector('[data-zfFind="locationElevProfile"]');
		const zc = this.updater.zmanCalc;
		if (!(box instanceof HTMLElement) || !zc) return;
		const horizon = this._horizon();
		const rtl = settings.language() == "he";
		const date = zc.coreZC.getDate().withCalendar("iso8601").toString();
		const key = this._elevationKey;
		if (key && key.config === zc.config && key.horizon === horizon && key.date === date && key.rtl === rtl && key.geo === this.geo)
			return;
		this._elevationKey = { config: zc.config, horizon, date, rtl, geo: this.geo };
		const token = {};
		this._elevationToken = token;
		// its own calculator at the date, so the calendar can move on meanwhile; after a frame, so the tab
		// shows first (the netz's vantage points are ray traced)
		const day = zc.chainDate(zc.coreZC.getDate());
		const dtF = this.updater.dtF;
		// while it loads (the terrain can take seconds the first time): the old picture dimmed, or a note
		if (box.firstElementChild instanceof SVGElement) box.style.opacity = "0.5";
		else box.replaceChildren(el("p", "small text-body-secondary mb-0", tri({ he: "טוען את פני השטח…", "he-Latn": "Loading the terrain…" })));
		setTimeout(async () => {
			try {
				// the calendar moved to another date meanwhile (chainDate gives the calendar's own calculator
				// for its current date): that date's drawing follows
				if (this._elevationToken !== token || day.coreZC.getDate().withCalendar("iso8601").toString() !== date) return;
				const plan = planElevationProfile(day, horizon);
				/** @param {Temporal.ZonedDateTime} t */
				const format = t => t.toLocaleString(...dtF);
				const svg = await drawElevationProfile(plan, { rtl, format, scale: elevationScale() });
				if (this._elevationToken !== token) return;
				this._elevationDrawn = { plan, rtl, format, token };
				box.replaceChildren(svg);
				box.style.opacity = "";
				this._showElevationScale(plan.kind === 'base');
			} catch (e) {
				console.warn("Elevation profile:", e);
				if (this._elevationToken === token) {
					box.replaceChildren();
					box.style.opacity = "";
					this._showElevationScale(false);
				}
			}
		}, 50);
	}

	/**
	 * The picture's scale switch: shown with the base-level picture (the simple ones have no sides to scale),
	 * on the viewer's choice.
	 * @param {boolean} shown
	 */
	_showElevationScale(shown) {
		const group = this.root?.querySelector('[data-zfFind="locationElevScale"]');
		if (!(group instanceof HTMLElement)) return;
		group.style.display = shown ? "" : "none";
		const current = elevationScale();
		group.querySelectorAll('input[name="locElevScale"]').forEach(input => {
			if (input instanceof HTMLInputElement) input.checked = input.value === current;
		});
	}

	/** The viewer switched the picture's scale: keep the choice, and redraw the same picture in it. */
	async _rescaleElevation() {
		const drawn = this._elevationDrawn;
		const box = this.root?.querySelector('[data-zfFind="locationElevProfile"]');
		if (!drawn || drawn.token !== this._elevationToken || !(box instanceof HTMLElement)) return;
		try {
			const svg = await drawElevationProfile(drawn.plan, { rtl: drawn.rtl, format: drawn.format, scale: elevationScale() });
			if (drawn.token === this._elevationToken) box.replaceChildren(svg);
		} catch (e) {
			console.warn("Elevation profile:", e);
		}
	}

	/**
	 * The ground's height (m) at the place's own coordinates, from the refraction server's terrain (the heights
	 * its horizons use; AWS's where it is slow), as the location search fills the elevation in. Not a horizon
	 * set's point: an area's set holds many vantage points, the first of them anywhere in the area, and each
	 * point's height is its ground plus the eye. Looked up once per place; the row and the button follow when
	 * it is in.
	 * @returns {{ state: "loading" | "done", value: number | null }}
	 */
	_groundHeight() {
		const lat = this.geo.getLatitude(), lon = this.geo.getLongitude();
		const key = `${lat},${lon}`;
		if (this._ground?.key !== key) {
			const entry = { key, state: /** @type {"loading" | "done"} */ ("loading"), value: /** @type {number | null} */ (null) };
			this._ground = entry;
			fetchGroundHeight(REFRACTION_SERVER, lat, lon)
				.then(h => { if (Number.isFinite(h)) entry.value = h; })
				.catch(e => console.warn("Ground height:", e))
				.finally(() => {
					entry.state = "done";
					if (this._ground === entry) this._showGroundHeight();
				});
		}
		return /** @type {{ state: "loading" | "done", value: number | null }} */ (this._ground);
	}

	/** @returns {Horizon | null} */
	_horizon() {
		return this.updater.refraction?.horizon ?? this.updater.zmanCalc?.config.horizon ?? null;
	}

	renderTechnical() {
		/** @type {HTMLElement | null} */
		const container = this.root?.querySelector('[data-zfFind="locationTechnical"]');
		if (!container || !this.updater.zmanCalc) return;
		this._fillLocationFields();
		this._renderElevationProfile();

		const zc = this.updater.zmanCalc;
		const config = zc.config;
		const date = zc.coreZC.getDate().withCalendar("iso8601");
		const provider = config.atmosphereProvider ?? null;

		/** @param {'sunrise'|'sunset'} event @returns {AtmosphereSpec | null} */
		const specAt = (event) => {
			if (!provider) return null;
			try {
				return provider(date, event, zc.coreZC.getGeoLocation()) ?? null;
			} catch (e) {
				console.error("Atmosphere provider failed", e);
				return null;
			}
		};
		const sunrise = specAt("sunrise"), sunset = specAt("sunset");

		let dateText = date.toString();
		try {
			// via Date: a Temporal.PlainDate only formats in a locale whose calendar matches its own
			dateText = new Date(Date.UTC(date.year, date.month - 1, date.day))
				.toLocaleDateString(settings.language() == "he" ? "he" : "en", { dateStyle: "medium", timeZone: "UTC" });
		} catch { /* ISO is fine */ }

		const nodes = [
			el("p", "small text-body-secondary mt-3 mb-0",
				tri({ he: "נתוני האטמוספרה לתאריך הנבחר: ", "he-Latn": "Atmosphere for the selected date: " }), ltr(dateText)),
			this._climateSection(sunrise, sunset, date.month),
			this._humiditySection(sunrise, sunset),
			this._hazeSection(date),
			this._otherSection(sunrise, sunset)
		];
		container.replaceChildren(...nodes);
	}

	/**
	 * @param {AtmosphereSpec | null} sunrise @param {AtmosphereSpec | null} sunset @param {number} month 1..12
	 */
	_climateSection(sunrise, sunset, month) {
		const forecastAt = this.updater._shownForecastAt;
		const provider = this.updater.zmanCalc.config.atmosphereProvider;

		/** @type {HTMLElement} */
		let source;
		if (forecastAt != null) {
			source = val(tri({ he: "תחזית מזג אוויר", "he-Latn": "Weather forecast" }),
				note(ago(forecastAt)));
			source.appendChild(el("div", "text-body-secondary",
				tri({ he: "כשבועיים קדימה; אחר כך ממוצעים אקלימיים.", "he-Latn": "About two weeks ahead; later dates use climate averages." })));
		} else if (provider) {
			source = val(tri({ he: "ממוצעים חודשיים (אין תחזית)", "he-Latn": "Monthly averages (no forecast)" }));
		} else {
			source = val(tri({ he: "אטמוספרה תקנית (34.48′) — אין נתונים", "he-Latn": "Standard atmosphere (34.48′) — no data" }));
		}

		/** @type {[Tri, Node][]} */
		const rows = [
			[{ he: "מקור", "he-Latn": "Source" }, source],
			[{ he: "אוויר בזריחה", "he-Latn": "Air at sunrise" }, describeAir(sunrise)],
			[{ he: "אוויר בשקיעה", "he-Latn": "Air at sunset" }, describeAir(sunset)]
		];

		/** @type {Normals | null} */
		const normals = this.updater.refraction?.normals ?? null;
		if (normals?.meanC?.length === 12 && normals.minC?.length === 12) {
			const m = month - 1;
			const v = val(ltr(`${fmtTemp(normals.meanC[m])}`), " ", tri({ he: "ממוצע", "he-Latn": "average" }),
				" · ", ltr(fmtTemp(normals.minC[m])), " ", tri({ he: "מינימום", "he-Latn": "low" }));
			if (Number.isFinite(normals.pressureMb))
				v.append(" · ", ltr(`${fmt(normals.pressureMb)} mb`));
			rows.push([{ he: "אקלים החודש", "he-Latn": "This month's climate" }, v]);
		}

		return section({ he: "אקלים ומזג אוויר", "he-Latn": "Climate & weather" }, rows);
	}

	/** @param {AtmosphereSpec | null} sunrise @param {AtmosphereSpec | null} sunset */
	_humiditySection(sunrise, sunset) {
		const on = this.updater.zmanCalc.config.humidity === true;
		const data = hasMoisture(sunrise) || hasMoisture(sunset);

		/** @type {HTMLElement} */
		let status;
		if (on && data)
			status = val(tri({ he: "פעיל", "he-Latn": "On" }));
		else if (on)
			status = val(tri({ he: "פעיל", "he-Latn": "On" }), note({ he: "אין נתוני לחות לתאריך זה", "he-Latn": "no humidity data for this date" }));
		else
			status = val(tri({ he: "כבוי", "he-Latn": "Off" }), note({ he: "אוויר יבש", "he-Latn": "dry air" }));

		return section({ he: "לחות", "he-Latn": "Humidity" }, [
			[{ he: "בחישוב השבירה", "he-Latn": "In the refraction" }, status]
		]);
	}

	/** @param {Temporal.PlainDate} date */
	_hazeSection(date) {
		const zc = this.updater.zmanCalc;
		/** @type {HazeData | null} */
		const haze = zc.config.haze ?? null;
		if (!haze)
			return section({ he: "אובך וזיהום אור", "he-Latn": "Haze & light pollution" }, [
				[{ he: "נתונים", "he-Latn": "Data" }, val(tri({ he: "לא זמינים (עדיין)", "he-Latn": "not available (yet)" }))]
			]);

		// read when the Sun is at the Tzet's degree after sunset, as the delay below reads it
		const reading = hazeOn(haze, date, { depressionDeg: zc.hazeDegree(), rising: false });
		if (!reading)
			return section({ he: "אובך וזיהום אור", "he-Latn": "Haze & light pollution" }, [
				[{ he: "נתונים", "he-Latn": "Data" }, val(tri({ he: "השמש אינה יורדת די הצורך", "he-Latn": "the Sun doesn't get low enough here" }))]
			]);
		const { aod, aodRef, forecast } = reading;
		const evening = val(ltr(`AOD ${aod.toFixed(2)}`));
		if (forecast)
			evening.append(note(haze.forecastSource === "gefs"
				? { he: "תחזית NOAA GEFS", "he-Latn": "NOAA GEFS forecast" }
				: { he: "תחזית CAMS", "he-Latn": "CAMS forecast" }));
		else
			evening.append(note({ he: "ממוצע חודשי", "he-Latn": "monthly average" }));

		const comparison = aod > aodRef * 1.15 ? { he: "אובך מהרגיל", "he-Latn": "hazier than usual" }
			: aod < aodRef * 0.85 ? { he: "צלול מהרגיל", "he-Latn": "clearer than usual" }
			: { he: "כרגיל", "he-Latn": "about usual" };

		/** @type {[Tri, Node][]} */
		const rows = [
			[{ he: "הערב", "he-Latn": "This evening" }, evening],
			[{ he: "ממוצע המקום", "he-Latn": "Place's average" }, val(ltr(`AOD ${aodRef.toFixed(2)}`), note(comparison))]
		];

		if (Number.isFinite(haze.aodScale) && haze.aodScale !== 1)
			rows.push([{ he: "כיול AERONET", "he-Latn": "AERONET calibration" }, val(ltr(`× ${haze.aodScale.toFixed(2)}`))]);

		/** @type {HTMLElement} */
		let effect;
		if (zc.config.hazeTzet === false) {
			effect = val(tri({ he: "כבוי", "he-Latn": "Off" }));
		} else {
			const delay = zc.getHazeDelay();
			const ms = delay ? delay.total({ unit: "milliseconds" }) : 0;
			effect = val(ltr(fmtShift(ms)));
			const cap = zc.config.hazeMaxDelayMinutes === undefined ? 15 : zc.config.hazeMaxDelayMinutes;
			const status = zc.getHazeDelayStatus?.() ?? "modeled";
			if (status === "at-least" || status === "at-most")
				effect.append(note({
					he: "הכוכבים לא נראים במודל לפני שהשמש 18° מתחת לאופק: הגבול במקום זמן מחושב",
					"he-Latn": "the model sees no stars before the Sun is 18° down: the limit stands in, not a computed time"
				}));
			else if (status === "unresolved")
				effect.append(note({
					he: "הכוכבים לא נראים במודל לפני 18° בשני המצבים: ללא הזזה",
					"he-Latn": "the model sees no stars before 18° either way: no shift applied"
				}));
			else if (cap !== null && Math.abs(ms) >= cap * 60000 - 1)
				effect.append(note({ he: `הגיע לגבול של ${cap} דק'`, "he-Latn": `at the ${cap}-minute limit` }));
		}
		rows.push([{ he: "השפעה על צאת הכוכבים במעלות", "he-Latn": "Effect on Tzet by degrees" }, effect]);

		if (Number.isFinite(haze.blpCdM2)) {
			const ucd = haze.blpCdM2 * 1e6;
			const ratio = ucd / NATURAL_SKY_UCD;
			rows.push([{ he: "זיהום אור", "he-Latn": "Light pollution" },
				val(ltr(`${fmt(ucd, ucd < 10 ? 1 : 0)} µcd/m² (×${fmt(ratio, ratio < 1 ? 2 : 1)})`), note(lightClass(ratio)))]);
		} else {
			rows.push([{ he: "זיהום אור", "he-Latn": "Light pollution" }, val(tri({ he: "לא ידוע", "he-Latn": "unknown" }))]);
		}

		return section({ he: "אובך וזיהום אור", "he-Latn": "Haze & light pollution" }, rows);
	}

	/** @param {AtmosphereSpec | null} sunrise @param {AtmosphereSpec | null} sunset */
	_otherSection(sunrise, sunset) {
		const horizon = this._horizon();

		/** @type {HTMLElement} */
		let terrain;
		if (horizon) {
			terrain = val(tri({ he: "זריחה נראית מחושבת לפי פני השטח", "he-Latn": "Visible sunrise from the terrain" }));
			const spots = horizon.points?.length ?? 0;
			if (horizon.area?.radiusKm > 0)
				terrain.append(note({
					he: `${spots} נקודות ברדיוס ${fmt(horizon.area.radiusKm, 1)} ק"מ`,
					"he-Latn": `${spots} spots within ${fmt(horizon.area.radiusKm, 1)} km`
				}));
		} else {
			terrain = val(tri({ he: "לא זמין — הנץ לפי גובה פני הים", "he-Latn": "Not available — netz at sea level" }));
		}
		// the terrain in 3D, from where the observer stands (pages/horizon-3d.html); it reads the same horizon set
		const view3d = /** @type {HTMLAnchorElement} */ (el("a", "d-block", tri({ he: "צפייה באופק בתלת־ממד", "he-Latn": "View the horizon in 3D" })));
		// The calendar's own parameters (the place: locationName, lat, long, elevation, timeZone; and any settings
		// given in the address), so the 3D page reads the place and settings as this page does; back: this page
		const params = new URLSearchParams(location.search);
		params.set("locationName", this.geo.getLocationName() ?? "");
		params.set("lat", String(this.geo.getLatitude()));
		params.set("long", String(this.geo.getLongitude()));
		params.set("elevation", String(this.geo.getElevation()));
		params.set("timeZone", this.geo.getTimeZone());
		params.set("date", this.updater.zmanCalc.coreZC.getDate().toString());
		params.set("back", location.pathname + location.search);
		view3d.href = `/horizon-3d?${params}`;
		view3d.target = "_blank";
		view3d.rel = "noopener";
		if (Math.abs(this.geo.getLatitude()) <= 60) terrain.append(view3d);   // the elevation data's reach

		// the sea surface layer's row is hidden with its switch (found unreliable; zmanimSettings.js keeps it off)
		/** @type {[Tri, Node][]} */
		const rows = [
			[{ he: "אופק", "he-Latn": "Horizon" }, terrain]
		];

		const notes = this.updater.refraction?.notes ?? [];
		if (notes.length) {
			const details = el("details", undefined, el("summary", undefined, ltr(String(notes.length))));
			details.append(el("ul", "mb-0 ps-3", ...notes.map(n => el("li", undefined, ltr(n)))));
			rows.push([{ he: "הערות טעינה", "he-Latn": "Loading notes" }, details]);
		}

		return section({ he: "אחר", "he-Latn": "Other" }, rows);
	}

	// ─── Tab 3: edit ───────────────────────────────────────────────────────

	fillEditForms() {
		const loc = this._form("locationEditForm");
		if (loc) {
			this._input(loc, "locationName").value = this.geo.getLocationName() ?? "";
			this._input(loc, "lat").value = this.geo.getLatitude().toString();
			this._input(loc, "long").value = this.geo.getLongitude().toString();
			this._input(loc, "elevation").value = this.geo.getElevation().toString();
			this._input(loc, "timeZone").value = this.geo.getTimeZone();
			this._setText("locationEditError", "");

			this._showGroundHeight();
		}

		const atm = this._form("atmosphereEditForm");
		if (atm) {
			const cap = settings.refraction.hazeMaxDelay();
			this._input(atm, "hazeTzet").checked = settings.refraction.hazeTzet();
			this._input(atm, "hazeMaxDelay").value = cap === null ? "" : String(cap);
			this._input(atm, "hazeNoCap").checked = cap === null;
			this._input(atm, "humidity").checked = settings.refraction.humidity();
			const seaSwitch = this._input(atm, "seaSurfaceLayer");   // hidden (commented out) for now
			if (seaSwitch) seaSwitch.checked = settings.refraction.seaSurfaceLayer();
			this._syncHazeInputs(atm);
		}
	}

	_wireLocationForm() {
		const form = this._form("locationEditForm");
		if (!form) return;

		/** @type {HTMLDataListElement | null} */
		const zones = form.querySelector("#locModal-timeZones");
		if (zones && "supportedValuesOf" in Intl) {
			for (const tz of Intl.supportedValuesOf("timeZone"))
				zones.appendChild(el("option")).setAttribute("value", tz);
		}

		form.querySelector('[data-zfFind="locationUseGround"]')?.addEventListener("click", () => {
			const ground = this._groundHeight().value;
			// the calendar keeps no height below sea level (as the location search)
			if (ground !== null) this._input(form, "elevation").value = Math.max(0, ground).toFixed(1);
		});

		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const name = this._input(form, "locationName").value.trim();
			const lat = parseFloat(this._input(form, "lat").value);
			const long = parseFloat(this._input(form, "long").value);
			const elevationRaw = this._input(form, "elevation").value.trim();
			const elevation = elevationRaw === "" ? 0 : parseFloat(elevationRaw);
			const timeZone = this._input(form, "timeZone").value.trim();

			/** @type {Tri | null} */
			let error = null;
			if (!(Number.isFinite(lat) && Math.abs(lat) <= 90))
				error = { he: "קו הרוחב חייב להיות בין ‎-90 ל-90.", "he-Latn": "Latitude must be between -90 and 90." };
			else if (!(Number.isFinite(long) && Math.abs(long) <= 180))
				error = { he: "קו האורך חייב להיות בין ‎-180 ל-180.", "he-Latn": "Longitude must be between -180 and 180." };
			else if (!Number.isFinite(elevation))
				error = { he: "הגובה אינו מספר.", "he-Latn": "Elevation is not a number." };
			else if (elevation < 0)
				error = { he: "הגובה אינו יכול להיות מתחת לפני הים.", "he-Latn": "Elevation cannot be below sea level." };
			else if (!isValidTimeZone(timeZone))
				error = { he: "אזור הזמן אינו מוכר.", "he-Latn": "Unknown timezone." };

			if (error) {
				this._setNodes("locationEditError", tri(error));
				return;
			}

			const url = new URL(window.location.href);
			url.searchParams.set("locationName", name);
			url.searchParams.set("lat", lat.toString());
			url.searchParams.set("long", long.toString());
			url.searchParams.set("elevation", elevation.toString());
			url.searchParams.set("timeZone", timeZone);
			applyLocationDefaults(isInIsrael(lat, long), url);
			window.location.assign(url);
		});
	}

	_wireAtmosphereForm() {
		const form = this._form("atmosphereEditForm");
		if (!form) return;

		for (const name of ["hazeTzet", "hazeNoCap"])
			this._input(form, name).addEventListener("change", () => this._syncHazeInputs(form));

		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const noCap = this._input(form, "hazeNoCap").checked;
			const cap = parseFloat(this._input(form, "hazeMaxDelay").value);

			saveSetting(KEYS.hazeTzet, String(this._input(form, "hazeTzet").checked));
			saveSetting(KEYS.hazeMaxDelay, noCap ? "none" : Number.isFinite(cap) && cap >= 0 ? String(cap) : null);
			saveSetting(KEYS.humidity, String(this._input(form, "humidity").checked));
			const seaSwitch = this._input(form, "seaSurfaceLayer");
			if (seaSwitch) saveSetting(KEYS.seaSurfaceLayer, String(seaSwitch.checked));
			this._applyAtmosphere({ he: "נשמר", "he-Latn": "Saved" });
		});

		form.querySelector('[data-zfFind="atmosphereDefaults"]')?.addEventListener("click", () => {
			for (const key of Object.values(KEYS))
				saveSetting(key, null);
			this.fillEditForms();
			this._applyAtmosphere({ he: "הוחזר לברירת המחדל", "he-Latn": "Back to defaults" });
		});

		form.querySelector('[data-zfFind="atmosphereRefresh"]')?.addEventListener("click", async (event) => {
			const btn = /** @type {HTMLButtonElement} */ (event.currentTarget);
			btn.disabled = true;
			this._setNodes("atmosphereStatus", tri({ he: "טוען…", "he-Latn": "Loading…" }));
			try {
				const updated = await this.updater._loadRefraction({ force: true });
				this._setNodes("atmosphereStatus", tri(updated
					? { he: "התחזית עודכנה", "he-Latn": "Forecast updated" }
					: { he: "עדכון התחזית נכשל", "he-Latn": "Forecast update failed" }));
			} finally {
				btn.disabled = false;
			}
		});
	}

	/**
	 * Rebuild the calendar with the saved options (resetCalendar re-reads settings, and fetches humidity
	 * data if it was just turned on and isn't stored).
	 * @param {Tri} message
	 */
	_applyAtmosphere(message) {
		this.updater.resetCalendar();
		this._setNodes("atmosphereStatus", tri(message));
	}

	/** @param {HTMLFormElement} form */
	_syncHazeInputs(form) {
		const on = this._input(form, "hazeTzet").checked;
		const noCap = this._input(form, "hazeNoCap");
		noCap.disabled = !on;
		this._input(form, "hazeMaxDelay").disabled = !on || noCap.checked;
	}

	// ─── Helpers ───────────────────────────────────────────────────────────

	/** @param {string} find @returns {HTMLFormElement | null} */
	_form(find) {
		return this.root?.querySelector(`form[data-zfFind="${find}"]`) ?? null;
	}

	/** @param {HTMLFormElement} form @param {string} name @returns {HTMLInputElement} */
	_input(form, name) {
		return /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
	}

	/** @param {string} key data-zfReplace or data-zfFind value @param {string} text */
	_setText(key, text) {
		for (const node of this._all(key))
			node.textContent = text;
	}

	/** @param {string} key @param {Node} content */
	_setNodes(key, content) {
		const targets = this._all(key);
		targets.forEach((node, i) => node.replaceChildren(i === targets.length - 1 ? content : content.cloneNode(true)));
	}

	/** @param {string} key */
	_all(key) {
		return this.root ? [...this.root.querySelectorAll(`[data-zfReplace="${key}"], [data-zfFind="${key}"]`)] : [];
	}
}

/** @param {string} tz */
export function isValidTimeZone(tz) {
	if (!tz) return false;
	try {
		new Intl.DateTimeFormat("en", { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}
