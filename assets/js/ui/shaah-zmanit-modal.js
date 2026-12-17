// @ts-check
/**
 * shaah-zmanit-modal.js — the GR"A seasonal-hour modal (_includes/modals/shaahZmanit.html), opened from the
 * (i) in the Seasonal Hour card. For the selected date it fills in the sunrise, sunset and seasonal hour
 *   - at sea level,
 *   - at the location's elevation (over a sea-level horizon),
 *   - over the lower terrain (the base level, ZemanimMathBase.baseLevelDay), the default with elevation on,
 *   - and, as an aside, as seen over the terrain (visible sunrise / sunset), which the hours are not counted from,
 * as tables and a graphic comparing the sunrises and the sunsets. Renders only while the modal is open.
 */

import { tri, el, ltr } from "./location-modal.js";

/** @typedef {{ he: string, "he-Latn": string, en?: string }} Tri */
/** @typedef {'sea' | 'elevation' | 'base' | 'visible'} Method */
/** @typedef {{ sunrise: Temporal.ZonedDateTime | null, sunset: Temporal.ZonedDateTime | null }} Pair */

const SVG_NS = "http://www.w3.org/2000/svg";

/** @type {Record<Method, Tri>} */
const METHOD_NAMES = {
	sea: { he: "מישור", "he-Latn": "Sea level" },
	elevation: { he: "גובה", "he-Latn": "Elevation" },
	base: { he: "קרקע נמוכה", "he-Latn": "Lower terrain" },
	visible: { he: "נראה", "he-Latn": "Visible" }
};

/** @type {Record<string, Tri>} */
const LABELS = {
	sunrise: { he: "הנץ החמה", "he-Latn": "Sunrise" },
	sunset: { he: "שקיעה", "he-Latn": "Sunset" },
	hour: { he: "שעה זמנית", "he-Latn": "Seasonal hour" },
	elevation: { he: "גובה המיקום", "he-Latn": "Your elevation" },
	baseRise: { he: "גובה הקרקע במזרח", "he-Latn": "Land level (east)" },
	baseSet: { he: "גובה הקרקע במערב", "he-Latn": "Land level (west)" },
	hoursFrom: { he: "השעות נמנות מ־", "he-Latn": "Hours counted from" },
	middle: { he: "אמצע היום הנראה", "he-Latn": "Middle of the visible day" },
	hatzoth: { he: "חצות", "he-Latn": "Ḥatzot" },
	inUse: { he: "בשימוש בלוח", "he-Latn": "Used by the calendar" },
	estimate: { he: "הערכה, מחושב כעת", "he-Latn": "estimate, still calculating" },
	calculating: { he: "מחשב...", "he-Latn": "Calculating..." },
	none: { he: "אין", "he-Latn": "none" }
};

/** @type {Record<string, Tri>} */
const UNAVAILABLE = {
	noHorizon: {
		he: "נתוני השטח אינם זמינים למיקום זה כרגע, ולכן לא ניתן לחשב זאת.",
		"he-Latn": "Terrain data isn't available for this location right now, so this can't be calculated."
	},
	elevationOff: {
		he: "הגובה כבוי בהגדרות, ולכן תיקון זה אינו מופעל.",
		"he-Latn": "Elevation is turned off in the settings, so this adjustment isn't applied."
	},
	noBase: {
		he: "נתוני השטח למיקום זה אינם כוללים את גובה הקרקע לתאריך זה.",
		"he-Latn": "The terrain data for this location doesn't include the land level for this date."
	}
};

/**
 * Visible sunsets per config (they are ray traced here, on opening the modal): ISO date -> epoch ms (NaN = none)
 * @type {WeakMap<object, Map<string, number>>}
 */
const visibleSunsets = new WeakMap();

/** @param {Tri} t @returns {Tri} */
const withEn = (t) => ({ ...t, en: t.en ?? t["he-Latn"] });

/** h:mm:ss of a length in milliseconds @param {number} ms */
function clockLength(ms) {
	const s = Math.round(ms / 1000);
	const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
	return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

export default class ShaahZmanitModal {
	/**
	 * @param {any} updater the calendar's zmanimListUpdater (zmanCalc, dtF)
	 */
	constructor(updater) {
		this.updater = updater;
		this.root = document.getElementById("shaahZmanitModal");
		this.open = false;
		/** the visible sunset being traced, so a render doesn't queue it twice @type {string | null} */
		this.pendingSunset = null;
		if (!this.root)
			return;
		this.root.addEventListener("show.bs.modal", () => { this.open = true; this.render(); });
		this.root.addEventListener("hidden.bs.modal", () => { this.open = false; });
		// the library's dialog (scripts/ui), whose events bubble
		this.root.addEventListener("ui:show", (event) => { if (event.target === this.root) { this.open = true; this.render(); } });
		this.root.addEventListener("ui:hidden", (event) => { if (event.target === this.root) this.open = false; });
	}

	/** Re-render while open: the calendar calls this whenever it re-renders (new date, data, settings). */
	refresh() {
		if (this.open)
			this.render();
	}

	render() {
		const zc = this.updater.zmanCalc;
		if (!this.root || !zc)
			return;

		const geo = zc.coreZC.getGeoLocation();
		const tz = geo.getTimeZone();
		const horizon = zc.config.horizon ?? null;
		/** @param {number} ms */
		const fromMs = (ms) => Number.isFinite(ms) ? Temporal.Instant.fromEpochMilliseconds(Math.round(ms)).toZonedDateTimeISO(tz) : null;

		/** @type {Pair} */
		const sea = { sunrise: zc.coreZC.getSeaLevelSunrise(), sunset: zc.coreZC.getSeaLevelSunset() };
		/** @type {Pair} */
		const elevated = { sunrise: zc.coreZC.getSunrise(), sunset: zc.coreZC.getSunset() };
		const day = zc.baseLevelDay();
		/** @type {Pair | null} */
		const base = day ? { sunrise: day.listed[0], sunset: day.listed[1] } : null;

		/** @type {Pair | null} */
		let visible = null;
		let visibleEstimate = false, sunsetPending = false;
		if (horizon) {
			const riseMs = zc.getVisibleSunriseEpochMs();
			visibleEstimate = zc.visibleSunriseIsEstimate;
			const setMs = this.visibleSunset(zc, horizon);
			sunsetPending = setMs === undefined;
			visible = { sunrise: fromMs(riseMs), sunset: fromMs(setMs ?? NaN) };
		}

		/** @type {Method} */
		const inUse = day ? 'base' : zc.coreZC.isUseElevation() ? 'elevation' : 'sea';

		const tf = [this.updater.dtF[0], { ...this.updater.dtF[1], second: '2-digit' }];
		/** @param {Temporal.ZonedDateTime | null} t */
		const time = (t) => t ? ltr(t.toLocaleString(...tf)) : tri(withEn(LABELS.none));
		/** @param {Temporal.ZonedDateTime | null} a @param {Temporal.ZonedDateTime | null} b */
		const hour = (a, b) => a && b ? ltr(clockLength((b.epochMilliseconds - a.epochMilliseconds) / 12)) : tri(withEn(LABELS.none));

		/** @type {Record<Method, Node>} */
		const tables = {
			sea: this.table(inUse == 'sea', [
				[LABELS.sunrise, time(sea.sunrise)],
				[LABELS.sunset, time(sea.sunset)],
				[LABELS.hour, hour(sea.sunrise, sea.sunset)]
			]),
			elevation: this.table(inUse == 'elevation', [
				[LABELS.elevation, ltr(`${geo.getElevation().toFixed(1)} m`)],
				[LABELS.sunrise, time(elevated.sunrise)],
				[LABELS.sunset, time(elevated.sunset)],
				[LABELS.hour, hour(elevated.sunrise, elevated.sunset)]
			]),
			base: day
				? this.table(true, [
					[LABELS.baseRise, ltr(`${day.base.sunrise.toFixed(1)} m`)],
					[LABELS.baseSet, ltr(`${day.base.sunset.toFixed(1)} m`)],
					[LABELS.sunrise, time(day.listed[0])],
					[LABELS.sunset, time(day.listed[1])],
					// the hours' pair differs from the listed one at the end over the higher land
					...(/** @type {[Tri, Node][]} */ (day.hours[0].epochMilliseconds != day.listed[0].epochMilliseconds
						|| day.hours[1].epochMilliseconds != day.listed[1].epochMilliseconds
						? [[LABELS.hoursFrom, ltr(`${day.hours[0].toLocaleString(...tf)} – ${day.hours[1].toLocaleString(...tf)}`)]]
						: [])),
					[LABELS.hour, hour(day.hours[0], day.hours[1])]
				])
				: this.unavailable(!horizon ? UNAVAILABLE.noHorizon : zc.config.baseLevel !== true ? UNAVAILABLE.elevationOff : UNAVAILABLE.noBase),
			visible: visible ? this.visibleTable(zc, visible, visibleEstimate, sunsetPending, time, hour) : this.unavailable(UNAVAILABLE.noHorizon)
		};

		for (const node of this.root.querySelectorAll('[data-zfFind="szTable"]')) {
			const method = /** @type {Method} */ (node.getAttribute("data-zfIndex"));
			if (tables[method])
				node.replaceChildren(tables[method]);
		}

		this.root.querySelector('[data-zfFind="szGraphic"]')?.replaceChildren(
			this.graphic({ sea, elevation: elevated, base, visible }, inUse, tf, sunsetPending));
	}

	/**
	 * The visible sunset over the terrain, traced once per date and config (after this render, so the modal
	 * opens at once). undefined while it is being traced; NaN when the Sun isn't seen to set.
	 * @param {any} zc @param {any} horizon
	 * @returns {number | undefined}
	 */
	visibleSunset(zc, horizon) {
		let cache = visibleSunsets.get(zc.config);
		if (!cache) {
			cache = new Map();
			visibleSunsets.set(zc.config, cache);
		}
		const date = zc.coreZC.getDate().withCalendar("iso8601");
		const key = date.toString({ calendarName: "never" });
		if (cache.has(key))
			return cache.get(key);

		if (this.pendingSunset !== key) {
			this.pendingSunset = key;
			const geo = zc.coreZC.getGeoLocation();
			setTimeout(() => {
				let ms = NaN;
				try {
					ms = zc.astroCalc.getVisibleSunset(date, geo, horizon, { ...zc.config.visibleOptions });
				} catch (e) {
					console.error("Visible sunset failed", e);
				}
				cache.set(key, ms);
				if (this.pendingSunset === key)
					this.pendingSunset = null;
				this.refresh();
			}, 50);
		}
		return undefined;
	}

	/**
	 * @param {boolean} inUse
	 * @param {[Tri, Node][]} rows
	 */
	table(inUse, rows) {
		const tbody = el("tbody");
		for (const [label, value] of rows)
			tbody.append(el("tr", undefined, el("th", "fw-normal pe-3", tri(withEn(label))), el("td", "text-end text-nowrap", value)));
		const table = el("table", "table table-sm mb-0", tbody);
		table.style.width = "100%";
		table.style.maxWidth = "26rem";
		return inUse
			? el("div", undefined, el("span", "badge text-bg-primary mb-1", tri(withEn(LABELS.inUse))), table)
			: table;
	}

	/** @param {Tri} reason */
	unavailable(reason) {
		return el("p", "text-body-secondary fst-italic mb-0", tri(withEn(reason)));
	}

	/**
	 * @param {any} zc
	 * @param {Pair} visible
	 * @param {boolean} estimate the visible sunrise is still being computed (a neighbouring day's estimate)
	 * @param {boolean} sunsetPending
	 * @param {(t: Temporal.ZonedDateTime | null) => Node} time
	 * @param {(a: Temporal.ZonedDateTime | null, b: Temporal.ZonedDateTime | null) => Node} hour
	 */
	visibleTable(zc, visible, estimate, sunsetPending, time, hour) {
		const calculating = () => tri(withEn(LABELS.calculating));
		const sunrise = estimate
			? el("span", undefined, time(visible.sunrise), el("span", "text-body-secondary", " (", tri(withEn(LABELS.estimate)), ")"))
			: time(visible.sunrise);

		/** @type {[Tri, Node][]} */
		const rows = [
			[LABELS.sunrise, sunrise],
			[LABELS.sunset, sunsetPending ? calculating() : time(visible.sunset)],
			[LABELS.hour, sunsetPending ? calculating() : hour(visible.sunrise, visible.sunset)]
		];

		// the visible day's middle against the true midday: how far the terrain skews the day
		const hatzoth = zc.getHatzoth();
		if (!sunsetPending && visible.sunrise && visible.sunset && hatzoth) {
			const midMs = (visible.sunrise.epochMilliseconds + visible.sunset.epochMilliseconds) / 2;
			const middle = Temporal.Instant.fromEpochMilliseconds(Math.round(midMs)).toZonedDateTimeISO(hatzoth.timeZoneId);
			const diffS = Math.round((midMs - hatzoth.epochMilliseconds) / 1000);
			const diff = `${diffS < 0 ? "−" : "+"}${Math.floor(Math.abs(diffS) / 60)}:${String(Math.abs(diffS) % 60).padStart(2, "0")}`;
			rows.push([LABELS.middle, el("span", undefined, time(middle), el("span", "text-body-secondary", " (", ltr(diff), ")"))]);
			rows.push([LABELS.hatzoth, time(hatzoth)]);
		}
		return this.table(false, rows);
	}

	/**
	 * Two dot plots, one for the sunrises and one for the sunsets, each on its own minutes scale (on a scale of
	 * the whole day the methods' few minutes apart would be one dot). A row per method, direct-labelled; the
	 * calendar's method filled in the site's colour, visible (not used for the hours) hollow.
	 * @param {Record<Method, Pair | null>} pairs
	 * @param {Method} inUse
	 * @param {any[]} tf time format
	 * @param {boolean} sunsetPending
	 */
	graphic(pairs, inUse, tf, sunsetPending) {
		/** @type {Method[]} */
		const methods = ['sea', 'elevation', 'base', 'visible'];
		const W = 560, labelW = 118, x0 = 128, x1 = W - 70, rowH = 24, titleH = 22, axisH = 22;
		const panelH = titleH + methods.length * rowH + axisH;
		const svg = svgEl("svg", { viewBox: `0 0 ${W} ${panelH * 2 + 10}`, width: "100%", role: "img", direction: "ltr" });
		svg.setAttribute("aria-label", "Sunrise and sunset by method");
		svg.style.maxWidth = `${W}px`;
		svg.style.fontSize = "12px";

		(/** @type {('sunrise'|'sunset')[]} */ (['sunrise', 'sunset'])).forEach((event, p) => {
			const top = p * (panelH + 10);
			const g = svgEl("g", { transform: `translate(0, ${top})` });
			svg.append(g);
			g.append(...svgTri(0, 14, withEn(LABELS[event]), { "font-weight": "600" }));

			const points = methods.map(m => ({ m, t: pairs[m]?.[event] ?? null }));
			const known = points.filter(pt => pt.t).map(pt => /** @type {Temporal.ZonedDateTime} */ (pt.t).epochMilliseconds);
			if (!known.length)
				return;
			let lo = Math.min(...known), hi = Math.max(...known);
			if (hi - lo < 120000) {
				const mid = (lo + hi) / 2;
				lo = mid - 60000; hi = mid + 60000;
			}
			const pad = (hi - lo) * 0.12;
			lo -= pad; hi += pad;
			const x = (/** @type {number} */ ms) => x0 + (ms - lo) / (hi - lo) * (x1 - x0);
			const plotBottom = titleH + methods.length * rowH;

			// ticks on whole local minutes, a step that gives at most five
			const spanMin = (hi - lo) / 60000;
			const step = [1, 2, 5, 10, 15, 30, 60, 120].find(s => spanMin / s <= 5) ?? 240;
			const tz = /** @type {Temporal.ZonedDateTime} */ (points.find(pt => pt.t)?.t).timeZoneId;
			let tick = Temporal.Instant.fromEpochMilliseconds(Math.ceil(lo / 60000) * 60000).toZonedDateTimeISO(tz);
			while (tick.epochMilliseconds <= hi && (tick.hour * 60 + tick.minute) % step)
				tick = tick.add({ minutes: 1 });
			for (; tick.epochMilliseconds <= hi; tick = tick.add({ minutes: step })) {
				const tx = x(tick.epochMilliseconds);
				g.append(
					svgEl("line", { x1: tx, x2: tx, y1: titleH, y2: plotBottom, stroke: "currentColor", "stroke-opacity": ".12" }),
					svgText(tx, plotBottom + 15, tick.toLocaleString(tf[0], { hour: 'numeric', minute: '2-digit', hourCycle: tf[1].hourCycle }),
						{ "text-anchor": "middle", "fill-opacity": ".7" })
				);
			}

			points.forEach(({ m, t }, i) => {
				const cy = titleH + i * rowH + rowH / 2;
				g.append(...svgTri(labelW, cy + 4, withEn(METHOD_NAMES[m]), { "text-anchor": "end", "font-weight": m == inUse ? "600" : "400" }));
				g.append(svgEl("line", { x1: x0, x2: x1, y1: cy, y2: cy, stroke: "currentColor", "stroke-opacity": ".12" }));
				if (!t) {
					const pending = m == 'visible' && event == 'sunset' && sunsetPending && pairs.visible;
					g.append(...svgTri(x0 + 4, cy + 4, withEn(pending ? LABELS.calculating : LABELS.none), { "fill-opacity": ".6", "font-style": "italic" }));
					return;
				}
				const cx = x(t.epochMilliseconds);
				const dot = svgEl("circle", m == 'visible'
					? { cx, cy, r: 5, fill: "none", stroke: "currentColor", "stroke-width": 2 }
					: { cx, cy, r: 5, fill: m == inUse ? "var(--bs-primary)" : "currentColor", "fill-opacity": m == inUse ? "1" : ".55" });
				const label = t.toLocaleString(...tf);
				const title = svgEl("title", {});
				title.textContent = `${METHOD_NAMES[m]["he-Latn"]} ${event}: ${label}`;
				dot.append(title);
				g.append(dot, svgText(cx + 9, cy + 4, label, { "fill-opacity": ".85" }));
			});
		});

		const key = el("p", "small text-body-secondary mb-0",
			tri({
				he: "● מלא בצבע: החישוב שבשימוש בלוח · ○ חלול: נראה (לא משמש למניית השעות)",
				"he-Latn": "● Filled in color: the calculation the calendar uses · ○ Hollow: visible (not used for counting the hours)"
			}));
		return el("figure", "mb-0", svg, key);
	}
}

// ─── SVG helpers ──────────────────────────────────────────────────────────────

/** @param {string} tag @param {Record<string, string | number>} attrs */
function svgEl(tag, attrs) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs))
		node.setAttribute(k, String(v));
	return node;
}

/** @param {number} x @param {number} y @param {string} text @param {Record<string, string | number>} [attrs] */
function svgText(x, y, text, attrs = {}) {
	const node = svgEl("text", { x, y, fill: "currentColor", ...attrs });
	node.textContent = text;
	return node;
}

/** One <text> per language, for the page's .lang switching. @param {number} x @param {number} y @param {Tri} t @param {Record<string, string | number>} [attrs] */
function svgTri(x, y, t, attrs = {}) {
	return /** @type {[string, string][]} */ ([["lang-he", t.he], ["lang-he-Latn", t["he-Latn"]], ["lang-en", t.en ?? t["he-Latn"]]])
		.map(([cls, text]) => {
			const node = svgText(x, y, text, attrs);
			node.setAttribute("class", "lang " + cls);
			return node;
		});
}
