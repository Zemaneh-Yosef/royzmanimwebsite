// @ts-check
/**
 * elevation-profile.js — the location modal's picture of the elevation the calendar computes with (Technical
 * Details): a side view of the ground along the selected date's two sun lines, the sunrise side to the east and
 * the sunset side to the west, with the person in the middle.
 *
 *   - Each side's base level (ROYSPACalculator.getBaseLevelFromSet: the land the horizon lies on, without the
 *     mountains) is dashed, with the line of sight from the person's eye that grazes it: the listed sunrise and
 *     sunset are when the Sun crosses that line.
 *   - On the sunrise side, the vantage point the calendar's visible sunrise (netz) is seen from (the best of
 *     getVisibleEvents, as getNetz() takes it) and the ridge the Sun clears there, chosen as the calculator
 *     chooses it: the horizon entry or alternate seen highest in the day's air (getRefractionFor). The calendar's
 *     sunset is the listed one, so the sunset side has no such point.
 *   - The ground in between, sampled along each line from the person's own place (the netz spot is drawn above
 *     it, at its own height; it is a few km off at most, while the ridge it sees over is usually much farther), the refraction server's terrain tiles (AWS's where it
 *     is slow; horizon-3d/terrain.js).
 *
 * The Earth's curve is drawn with an effective radius: the one that puts the sea horizon where that side's air
 * shows it (the day's air bends the line of sight; curveRadiusKm), so both sides are drawn in the day's air. Heights are stretched to fit and
 * the stretch is printed. Each side runs a little past its grazing point or its ridge, its Sun at its edge, or (the
 * 'same' scale) both as far as the farther, so the two compare.
 * Without base levels (no horizon data, or elevation turned off) the picture is a simple one: the eye above sea
 * level, or sea level.
 */

import { GeoLocation } from "../../libraries/kosherZmanim/kosher-zmanim.js";
import { unpackSunrise } from "../astro/sunrise-candidates.js";
import { terrainSource } from "../horizon-3d/terrain.js";
import { REFRACTION_SERVER } from "../astro/refraction-data.js";

/** @typedef {import("../core/ROYZmanim.js").default} ROYZmanim */
/** @typedef {{ he: string, "he-Latn": string, en?: string }} Tri */

const SVG_NS = "http://www.w3.org/2000/svg";
const R_KM = 6371.0088;
/** Standard terrestrial refraction (the coefficient of refraction): the curve when the day's air gives none. */
const K_STANDARD = 0.13;
/** Ground samples per side. */
const SAMPLES = 200;
/** How far past the farther of the base horizon and the ridge a side runs. */
const MARGIN = 1.15;
const D2R = Math.PI / 180;

// ─── Terrain ─────────────────────────────────────────────────────────────────

/** @type {ReturnType<typeof terrainSource> | null} */
let terrain = null;
function terrainHeights() {
	if (!terrain) {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 256;
		const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d", { willReadFrequently: true }));
		terrain = terrainSource({ server: REFRACTION_SERVER, decode: async (blob) => {
			// the colours are numbers: no colour management or premultiplying
			const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
			ctx.clearRect(0, 0, 256, 256);
			ctx.drawImage(bmp, 0, 0);
			bmp.close?.();
			return ctx.getImageData(0, 0, 256, 256).data;
		} });
	}
	return terrain;
}

/**
 * The point `km` from (lat, lon) along azimuth `az` (degrees east of north), on the great circle.
 * @param {number} lat @param {number} lon @param {number} az @param {number} km @returns {[number, number]}
 */
function along(lat, lon, az, km) {
	const d = km / R_KM, a = az * D2R, la = lat * D2R, lo = lon * D2R;
	const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(a));
	const lo2 = lo + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
	return [la2 / D2R, ((lo2 / D2R + 540) % 360) - 180];
}

/**
 * The ground along a line, SAMPLES + 1 heights (m, the sea at 0, a basin below it; NaN where unknown), from the Mercator zoom whose
 * pixels are about the sample spacing.
 * @param {number} lat @param {number} lon @param {number} az @param {number} farKm
 * @returns {Promise<[number, number][]>} [km, height]
 */
async function sampleGround(lat, lon, az, farKm) {
	const step = farKm / SAMPLES;
	const metresPerPixelZ0 = 156543.03 * Math.cos(lat * D2R);
	const z = Math.max(8, Math.min(13, Math.round(Math.log2(metresPerPixelZ0 / (step * 1000)))));
	const kms = [...Array(SAMPLES + 1).keys()].map(i => i * step);
	let heights;
	try {
		heights = await terrainHeights().heightsAt(z, kms.map(km => along(lat, lon, az, km)));
	} catch (e) {
		console.warn("Elevation profile: terrain", e);
		heights = kms.map(() => NaN);
	}
	// below sea level as it is (the Dead Sea's shore); AWS's sea bed is already at 0 (terrain.js)
	return kms.map((km, i) => [km, heights[i]]);
}

// ─── What to draw ────────────────────────────────────────────────────────────

/**
 * One side of the base-level picture.
 * @typedef {{
 *   event: 'sunrise' | 'sunset',
 *   az: number,                        the line's azimuth (deg): the netz's from its spot, else sea-level sunrise / sunset's
 *   origin: [number, number],          where the ground is sampled from: the person, so the middle is where they stand
 *   eyeM: number,                      the person's eye as the calculator takes it (getBaseLevelFromSet)
 *   baseM: number, aboveM: number,     the base level and how far the eye is above it
 *   tangentKm: number,                 where the eye's line of sight grazes the base
 *   rpKm: number,                      the effective Earth radius it is drawn with
 *   fitKm: number, sameKm: number,     how far the side runs on its own (a little past its grazing point or its
 *                                      ridge: its Sun at its edge), and with both sides as far (one scale)
 *   farKm: number,                     how far it runs in the drawing (drawElevationProfile's scale)
 *   time: Temporal.ZonedDateTime | null, the calendar's time: the netz, or the listed sunset
 *   spot: { km: number, heightM: number } | null, the netz's vantage point: its distance from the person, its eye
 *   ridge: { km: number, heightM: number } | null, what the Sun clears at the netz
 *   grounds?: Map<number, Promise<[number, number][]>>  the ground sampled out to each distance drawn
 * }} Side
 * @typedef {{ kind: 'sea' } | { kind: 'elevation', eyeM: number } | { kind: 'base', eyeM: number, sides: Side[] }} Plan
 */

/**
 * The effective Earth radius (km) a side is drawn with, in that side's air: the line of sight bends with the air,
 * so drawn straight over a curve of this radius it meets the ground where the eye sees it meet. Fitted to the sea
 * horizon's dip in the day's air for that event (getRefractionFor: a level surface h below the eye is seen
 * sqrt(2 h / R') below the horizontal), the eye above sea level; standard refraction with the eye at sea level.
 * Not fitted to the base's horizonKm: that is the distance of the land seen highest, not where the line of sight
 * grazes the base (fitted to it, the sunset side at Pico-Robertson came out 2.4 times too flat).
 * @param {any} calc @param {Temporal.PlainDate} date @param {any} geo @param {'sunrise'|'sunset'} event
 * @param {number} eyeM
 */
function curveRadiusKm(calc, date, geo, event, eyeM) {
	if (eyeM > 0.5) {
		try {
			const dip = -calc.getRefractionFor(date, geo, event, { heightM: eyeM }).seaHorizonDeg * D2R;
			if (dip > 0) return 2 * eyeM / dip ** 2 / 1000;
		} catch (e) {
			console.warn("Elevation profile: sea horizon", e);
		}
	}
	return R_KM / (1 - K_STANDARD);
}

/**
 * The picture for the calculator's date and settings (synchronous: no terrain yet).
 * @param {ROYZmanim} zc @param {any} horizon
 * @returns {Plan}
 */
export function planElevationProfile(zc, horizon) {
	const config = zc.config;
	const geo = zc.coreZC.getGeoLocation();
	const eyeM = geo.getElevation();
	const fallback = /** @type {Plan} */ (config.elevation && eyeM > 0 ? { kind: 'elevation', eyeM } : { kind: 'sea' });
	if (!horizon || config.baseLevel !== true) return fallback;

	const calc = zc.astroCalc;
	const date = zc.coreZC.getDate().withCalendar("iso8601");
	/** @type {Side[]} */
	const sides = [];
	for (const event of /** @type {const} */ (['sunrise', 'sunset'])) {
		const t = event === 'sunrise' ? zc.coreZC.getSeaLevelSunrise() : zc.coreZC.getSeaLevelSunset();
		if (!t) return fallback;
		const az = calc.getSolarAzimuth(t.toInstant(), geo);
		const b = calc.getBaseLevelFromSet(date, geo, horizon, event, az);
		// as baseLevelDay: both events or neither
		if (!b) return fallback;
		const aboveM = Math.max(0, b.eyeM - b.baseM);
		const rpKm = Math.max(R_KM, Math.min(10 * R_KM, curveRadiusKm(calc, date, geo, event, b.eyeM)));
		sides.push({
			event, az, origin: [geo.getLatitude(), geo.getLongitude()],
			eyeM: b.eyeM, baseM: b.baseM, aboveM, rpKm,
			tangentKm: Math.sqrt(2 * rpKm * aboveM / 1000),
			fitKm: 0, sameKm: 0, farKm: 0, time: event === 'sunset' ? zc.getShkiya() : null, spot: null, ridge: null
		});
	}

	// the netz: from the vantage point the calendar sees it from, over the ridge it clears in the day's air
	const rise = sides[0];
	try {
		const best = calc.getBestVisibleSunrise(date, geo, horizon, { inversionCorrection: true, ...config.visibleOptions });
		const point = best && horizon.points.concat(horizon.sunriseCandidates ?? []).find((/** @type {any} */ p) => p.lat === best.lat && p.lon === best.lon);
		if (point) {
			const tz = geo.getTimeZone();
			const spotGeo = new GeoLocation("netz", point.lat, point.lon, Math.max(0, point.height), tz);
			const instant = Temporal.Instant.fromEpochMilliseconds(Math.round(best.epochMs));
			const az = calc.getSolarAzimuth(instant, spotGeo);
			const kx = Math.cos(geo.getLatitude() * D2R);
			rise.time = instant.toZonedDateTimeISO(tz);
			rise.az = az;
			rise.spot = {
				km: Math.hypot((point.lat - geo.getLatitude()) * 111.19, (point.lon - geo.getLongitude()) * 111.19 * kx),
				heightM: point.height
			};
			const entry = (point.rays ? unpackSunrise(point.rays) : point.sunrise ?? []).filter((/** @type {any} */ e) => "distanceKm" in e)
				.reduce((/** @type {any} */ a, /** @type {any} */ e) => !a
					|| Math.abs(((e.azimuthDeg - az) % 360 + 540) % 360 - 180) < Math.abs(((a.azimuthDeg - az) % 360 + 540) % 360 - 180) ? e : a, null);
			if (entry) {
				const refr = calc.getRefractionFor(date, spotGeo, 'sunrise', { heightM: point.height, groundM: point.ground });
				/** @type {[number, number][]} */
				const candidates = [[entry.distanceKm, entry.heightM], ...(entry.alternates ?? [])];
				let top = -Infinity;
				for (const [km, heightM] of candidates) {
					const e = refr.elevationOf(heightM, km * 1000);
					if (e > top) { top = e; rise.ridge = { km, heightM }; }
				}
			}
		}
	} catch (e) {
		console.warn("Elevation profile: netz", e);
	}

	// each side as far as it needs (its Sun at its edge), or both as far as the farther (one scale, so the two
	// curves and slopes compare)
	for (const s of sides) s.fitKm = Math.min(300, Math.max(2, s.tangentKm, s.ridge?.km ?? 0) * MARGIN);
	const sameKm = Math.max(...sides.map(s => s.fitKm));
	for (const s of sides) s.farKm = s.sameKm = sameKm;
	return { kind: 'base', eyeM: sides[0].eyeM, sides };
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

/** @param {string} tag @param {Record<string, string | number>} [attrs] */
function svgEl(tag, attrs = {}) {
	const node = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
	return node;
}

/**
 * A label in the site's three languages (the page's .lang rules show one).
 * @param {Tri | string} t @param {Record<string, string | number>} attrs
 */
function label(t, attrs) {
	const text = svgEl("text", { fill: "#fff", "paint-order": "stroke", stroke: "rgba(20,28,16,.85)", "stroke-width": 3, ...attrs });
	if (typeof t === "string") {
		text.textContent = t;
		return text;
	}
	for (const [cls, s] of /** @type {[string, string][]} */ ([["lang-he", t.he], ["lang-he-Latn", t["he-Latn"]], ["lang-en", t.en ?? t["he-Latn"]]])) {
		const span = svgEl("tspan", { class: "lang " + cls });
		// the picture lays out left to right (its anchors are placed so); Hebrew reads right to left inside an isolate
		span.textContent = cls === "lang-he" ? `\u2067${s}\u2069` : s;
		text.appendChild(span);
	}
	return text;
}

/** @param {number} m @param {boolean} [he] */
const metres = (m, he = false) => {
	// a tenth below 100 m (20.5 m), whole metres above; no ".0"
	const r = Math.abs(m) < 100 ? Math.round(m * 10) / 10 : Math.round(m);
	return `${Object.is(r, -0) ? 0 : r} ${he ? "מ'" : "m"}`;
};
/** @param {number} km @param {boolean} [he] */
const kms = (km, he = false) => `${km.toFixed(km < 10 ? 1 : 0)} ${he ? 'ק"מ' : "km"}`;

const COLORS = { sunrise: "#ffc107", sunset: "#fd7e14", eye: "#4dabf7", water: "#4a90c8" };

/** The two ways the sides are scaled: each to its own distance, or both to the farther's. @typedef {'fit' | 'same'} Scale */

/**
 * @param {Plan} plan
 * @param {{ rtl: boolean, format: (t: Temporal.ZonedDateTime) => string, scale?: Scale }} options
 *   rtl: east on the right (Hebrew); format: a time as the calendar shows it; scale: 'fit' (default) each side
 *   to its own distance, its Sun at its edge; 'same' both sides as far, one scale. Drawing the same plan again
 *   in the other scale reuses its ground where the distance is the same (the tiles are cached either way).
 * @returns {Promise<SVGSVGElement>}
 */
export async function drawElevationProfile(plan, { rtl, format, scale = 'fit' }) {
	if (plan.kind !== 'base') return drawSimple(plan, rtl);

	/** @type {Map<Side, [number, number][]>} */
	const groundOf = new Map();
	await Promise.all(plan.sides.map(async s => {
		s.farKm = scale === 'same' ? s.sameKm : s.fitKm;
		s.grounds ??= new Map();
		let g = s.grounds.get(s.farKm);
		if (!g) {
			g = sampleGround(s.origin[0], s.origin[1], s.az, s.farKm);
			s.grounds.set(s.farKm, g);
		}
		groundOf.set(s, await g);
	}));

	const W = 600, H = 250, CX = W / 2, HALF = 270, TOP = 52, BOT = 212;
	const [rise, set] = plan.sides;
	/** @param {Side} s @param {number} km */
	const drop = (s, km) => km * km / (2 * s.rpKm) * 1000;
	/** @param {Side} s @param {number} km */
	const X = (s, km) => CX + ((s.event === 'sunrise') === rtl ? 1 : -1) * km / s.farKm * HALF;

	// the heights to fit: the ground, the eyes, the far ends of the lines of sight
	const ys = [plan.eyeM, rise.spot?.heightM ?? plan.eyeM];
	for (const s of plan.sides) {
		for (const [km, h] of groundOf.get(s) ?? []) if (Number.isFinite(h)) ys.push(h - drop(s, km));
		ys.push(s.baseM - drop(s, s.farKm), -drop(s, s.farKm));
	}
	const yMin = Math.min(...ys), yMax = Math.max(...ys);
	const pad = (yMax - yMin) * 0.08 + 1;
	const lo = yMin - pad, hi = yMax + pad;
	/** @param {number} m */
	const Y = m => BOT - (m - lo) / (hi - lo) * (BOT - TOP);
	const stretch = plan.sides.map(s => Math.round((s.farKm * 1000 / HALF) / ((hi - lo) / (BOT - TOP))));

	const svg = /** @type {SVGSVGElement} */ (svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img",
		"font-family": "system-ui, sans-serif", "font-size": 12, class: "d-block", direction: "ltr" }));
	svg.style.maxWidth = `${W}px`;
	const defs = svgEl("defs");
	defs.innerHTML = '<linearGradient id="zfElevSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2a4a"/><stop offset="1" stop-color="#e8a25c"/></linearGradient>'
		+ '<linearGradient id="zfElevLand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b7f4e"/><stop offset="1" stop-color="#2f3a26"/></linearGradient>';
	svg.append(defs, svgEl("rect", { width: W, height: BOT, fill: "url(#zfElevSky)", rx: 6 }));

	/** @param {[number, number][]} pts */
	const poly = pts => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
	for (const s of plan.sides) {
		const ground = groundOf.get(s) ?? [];
		const known = ground.filter(([, h]) => Number.isFinite(h));
		if (known.length > 1) {
			svg.append(svgEl("polygon", { points: poly([...known.map(([km, h]) => [X(s, km), Y(h - drop(s, km))]),
				[X(s, known[known.length - 1][0]), BOT], [CX, BOT]]), fill: "url(#zfElevLand)", stroke: "#9bb07a", "stroke-width": 0.8 }));
			// stretches at sea level: water (a basin's own lake is not told from its dry floor, and is left as land)
			/** @type {[number, number][]} */
			let run = [];
			for (const [km, h] of [...known, [NaN, Infinity]]) {
				if (Math.abs(h) <= 0.5) run.push([X(s, km), Y(-drop(s, km))]);
				else {
					if (run.length > 1) svg.append(svgEl("polyline", { points: poly(run), fill: "none", stroke: COLORS.water, "stroke-width": 4 }));
					run = [];
				}
			}
		}
		const color = COLORS[s.event];
		// the base level the times use, on the curve: never above the eye (baseLevelDay takes the lower of the two),
		// so where the land under the horizon is higher than the person it is their own height
		const usedM = Math.min(s.baseM, s.eyeM);
		const steps = [...Array(61).keys()].map(i => i / 60 * s.farKm);
		svg.append(svgEl("polyline", { points: poly(steps.map(km => [X(s, km), Y(usedM - drop(s, km))])),
			fill: "none", stroke: color, "stroke-width": 1.5, "stroke-dasharray": "5 4" }));
		// the eye's line of sight, out to where the Sun meets it at the listed time: the point where it grazes the
		// base (drawn straight, the line rises off the curve beyond it, so a Sun at the picture's edge would float
		// far above the horizon); with no grazing (the base is the eye: a level line), where that line meets the land, but clear of the
		// middle's marks
		const slope = s.tangentKm > 0 ? -2 * s.aboveM / s.tangentKm : 0;     // m per km, falling away from the eye
		const lineM = (/** @type {number} */ km) => plan.eyeM + slope * km;
		let sunKm = s.tangentKm;
		if (!(sunKm > 0))
			sunKm = Math.max(s.farKm * 0.3, (groundOf.get(s) ?? []).find(([km, h]) => km >= 1 && Number.isFinite(h) && h - drop(s, km) >= lineM(km))?.[0] ?? s.farKm * 0.97);
		const sunX = X(s, sunKm), sunY = Y(lineM(sunKm));
		svg.append(svgEl("line", { x1: CX, y1: Y(plan.eyeM), x2: sunX, y2: sunY, stroke: color, "stroke-width": 1.4 }),
			svgEl("circle", { cx: sunX, cy: sunY - 4, r: 9, fill: color, stroke: "#fff", "stroke-width": 1 }));
		// under the dashed line (above it run the lines of sight): at the grazing point, or (no grazing: the base is the eye) out toward the far end,
		// clear of the labels in the middle; the text runs toward the middle
		// (at least a third of the way out, clear of the person's label)
		const atKm = Math.max(s.tangentKm || s.farKm * 0.8, s.farKm * 0.35);
		const outward = X(s, 1) > CX;
		svg.append(label(s.aboveM > 0 ? { he: `בסיס ${metres(s.baseM, true)}`, "he-Latn": `base ${metres(s.baseM)}` }
			: { he: `בסיס: גובהך (הקרקע ${metres(s.baseM, true)})`, "he-Latn": `base: your height (land ${metres(s.baseM)})` },
			{ x: X(s, atKm) + (outward ? -6 : 6), y: Y(usedM - drop(s, atKm)) + 16, "text-anchor": outward ? "end" : "start", "font-size": 11 }));
	}

	// the netz: its vantage point, and the line from it over the ridge the Sun clears
	if (rise.spot) {
		const y0 = Y(rise.spot.heightM);
		if (rise.ridge) {
			const rx = X(rise, rise.ridge.km), ry = Y(rise.ridge.heightM - drop(rise, rise.ridge.km));
			svg.append(svgEl("line", { x1: CX, y1: y0, x2: rx, y2: ry, stroke: "#fff", "stroke-width": 1.2, "stroke-dasharray": "2 3" }),
				svgEl("path", { d: `M${rx - 5},${ry - 10} L${rx + 5},${ry - 10} L${rx},${ry - 3}Z`, fill: "#fff" }));
		}
		svg.append(svgEl("circle", { cx: CX, cy: y0, r: 4.5, fill: "#fff", stroke: COLORS.sunrise, "stroke-width": 2 }),
			label({ he: "נקודת הנץ", "he-Latn": "netz spot" }, { x: CX, y: Math.min(y0, Y(plan.eyeM)) - 10, "text-anchor": "middle", "font-size": 11 }));
	}
	// the person
	svg.append(svgEl("circle", { cx: CX, cy: Y(plan.eyeM), r: 5, fill: COLORS.eye, stroke: "#fff", "stroke-width": 1.5 }),
		label({ he: `מיקומך · ${metres(plan.eyeM, true)}`, "he-Latn": `you · ${metres(plan.eyeM)}` }, { x: CX, y: Y(plan.eyeM) + 20, "text-anchor": "middle", "font-weight": 600 }));

	// headings: the calendar's times, and where the netz is seen from
	for (const s of plan.sides) {
		const right = X(s, 1) > CX;
		const x = right ? W - 12 : 12, anchor = right ? "end" : "start";
		const dir = s.event === 'sunrise' ? { he: "מזרח", "he-Latn": "East" } : { he: "מערב", "he-Latn": "West" };
		const name = s.event === 'sunrise' ? (s.spot ? { he: "הנץ", "he-Latn": "Netz" } : { he: "זריחה", "he-Latn": "Sunrise" })
			: { he: "שקיעה", "he-Latn": "Sunset" };
		const time = s.time ? " " + format(s.time) : "";
		svg.append(label({ he: `${name.he}${time} · ${dir.he}`, "he-Latn": `${name["he-Latn"]}${time} · ${dir["he-Latn"]}` },
			{ x, y: 20, "text-anchor": anchor, "font-weight": 600 }));
		/** @type {Tri | null} */
		let sub = null;
		if (s.spot && s.ridge)
			sub = { he: `נראה מגובה ${metres(s.spot.heightM, true)}, ${kms(s.spot.km, true)} ממך, מעל ${metres(s.ridge.heightM, true)} במרחק ${kms(s.ridge.km, true)}`,
				"he-Latn": `seen from ${metres(s.spot.heightM)}, ${kms(s.spot.km)} away, over ${metres(s.ridge.heightM)} at ${kms(s.ridge.km)}` };
		else if (s.aboveM > 0)
			sub = { he: `${metres(s.aboveM, true)} מעל הבסיס`, "he-Latn": `${metres(s.aboveM)} above the base` };
		if (sub) svg.append(label(sub, { x, y: 36, "text-anchor": anchor, "font-size": 11 }));
	}

	// distances, and the stretch
	for (const s of plan.sides) {
		const unit = s.farKm > 60 ? 20 : s.farKm > 25 ? 10 : s.farKm > 8 ? 5 : 1;
		for (let km = unit; km < s.farKm; km += unit)
			svg.append(label({ he: kms(km, true), "he-Latn": kms(km) },
				{ x: X(s, km), y: BOT + 14, "text-anchor": "middle", fill: "currentColor", stroke: "none", opacity: .65, "font-size": 10 }));
	}
	const [s0, s1] = [Math.min(...stretch), Math.max(...stretch)];
	const ratio = s1 > s0 * 1.1 ? `×${s0}–${s1}` : `×${s1}`;
	svg.append(label({ he: `גבהים מוגדלים ${ratio}`, "he-Latn": `heights ${ratio}` },
		{ x: CX, y: H - 8, "text-anchor": "middle", "font-size": 10, fill: "currentColor", stroke: "none", opacity: .65 }));

	const title = svgEl("title");
	title.textContent = `${rise.time ? "Netz " + format(rise.time) : "Sunrise"}, sunset${set.time ? " " + format(set.time) : ""}: `
		+ `eye ${metres(plan.eyeM)}, base ${metres(rise.baseM)} east and ${metres(set.baseM)} west`;
	svg.prepend(title);
	return svg;
}

/**
 * Without base levels: the eye above sea level and its sea horizon on either side, or just sea level.
 * @param {{ kind: 'sea' } | { kind: 'elevation', eyeM: number }} plan @param {boolean} rtl
 */
function drawSimple(plan, rtl) {
	const W = 600, H = plan.kind === 'elevation' ? 110 : 56, CX = W / 2;
	const sea = H - 26;
	const svg = /** @type {SVGSVGElement} */ (svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img",
		"font-family": "system-ui, sans-serif", "font-size": 12, class: "d-block", direction: "ltr" }));
	svg.style.maxWidth = `${W}px`;
	svg.append(svgEl("line", { x1: 10, y1: sea, x2: W - 10, y2: sea, stroke: "currentColor", opacity: .5, "stroke-dasharray": "4 4" }));
	const seaLabel = { he: "גובה פני הים", "he-Latn": "sea level" };
	if (plan.kind === 'sea') {
		svg.append(svgEl("circle", { cx: CX, cy: sea, r: 5, fill: COLORS.eye, stroke: "#fff", "stroke-width": 1.5 }),
			label(seaLabel, { x: CX, y: sea + 20, "text-anchor": "middle", fill: "currentColor", stroke: "none" }));
		return svg;
	}
	const eyeY = 28;
	for (const [event, side] of /** @type {const} */ ([["sunrise", rtl ? 1 : -1], ["sunset", rtl ? -1 : 1]])) {
		const x = CX + side * 250;
		svg.append(svgEl("line", { x1: CX, y1: eyeY, x2: x, y2: sea, stroke: COLORS[event], "stroke-width": 1.4 }),
			svgEl("circle", { cx: x, cy: sea - 2, r: 9, fill: COLORS[event] }));
	}
	svg.append(svgEl("circle", { cx: CX, cy: eyeY, r: 5, fill: COLORS.eye, stroke: "#fff", "stroke-width": 1.5 }),
		label({ he: metres(plan.eyeM, true), "he-Latn": metres(plan.eyeM) }, { x: CX + 10, y: eyeY - 8, fill: "currentColor", stroke: "none", "font-weight": 600 }),
		label({ he: `${seaLabel.he} · אין נתוני אופק`, "he-Latn": `${seaLabel["he-Latn"]} · no horizon data` },
			{ x: CX, y: sea + 18, "text-anchor": "middle", fill: "currentColor", stroke: "none", opacity: .65, "font-size": 11 }));
	return svg;
}
