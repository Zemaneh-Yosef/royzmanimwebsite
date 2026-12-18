// @ts-check
/**
 * horizon-profile.js — Panoramic terrain landscape for the weekly print calendar.
 *
 * Renders the horizon ridge as a panoramic mountain landscape (like the /horizon-3d view):
 * warm sky, layered terrain depth, sun disc positions across the year, and the base level marked.
 */

/** @typedef {import('../../astro/royzmanim-spa-corrections.js').HorizonSet} HorizonSet */
/** @typedef {import('../../astro/royzmanim-spa-corrections.js').HorizonSetPoint} HorizonSetPoint */
/** @typedef {import('../../astro/royzmanim-spa-corrections.js').DemHorizonPoint} DemHorizonPoint */

const R_EARTH = 6371008.8;
const K_STANDARD = 0.13;
const D2R = Math.PI / 180;
const SVG_NS = "http://www.w3.org/2000/svg";

const COMPASS_16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
	"S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

function elevationAngle(/** @type {number} */ observerM, /** @type {number} */ heightM, /** @type {number} */ distM) {
	return Math.atan2(heightM - observerM - distM * distM * (1 - K_STANDARD) / (2 * R_EARTH), distM) / D2R;
}

function declinationAt(/** @type {number} */ year, /** @type {number} */ month, /** @type {number} */ day) {
	const jd = Date.UTC(year, month - 1, day, 12) / 86400000 + 2440587.5;
	const T = (jd - 2451545) / 36525;
	const L0 = 280.46646 + T * (36000.76983 + 0.0003032 * T);
	const M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * D2R;
	const C = Math.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T))
		+ Math.sin(2 * M) * (0.019993 - 0.000101 * T) + Math.sin(3 * M) * 0.000289;
	const omega = (125.04 - 1934.136 * T) * D2R;
	const lambda = (L0 + C - 0.00569 - 0.00478 * Math.sin(omega)) * D2R;
	const eps = (23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
		+ 0.00256 * Math.cos(omega)) * D2R;
	return Math.asin(Math.sin(eps) * Math.sin(lambda));
}

/** @returns {number | null} */
function sunAzimuthAtHorizon(/** @type {number} */ latDeg, /** @type {number} */ decl, /** @type {'sunrise'|'sunset'} */ event) {
	const phi = latDeg * D2R;
	// Azimuth from north where the sun crosses the horizon: cos A = sin δ / cos φ
	// (-tan φ·tan δ is the hour angle's cosine, which only matches at the equinox)
	const c = Math.sin(decl) / Math.cos(phi);
	if (Math.abs(c) > 1) return null;
	const a = Math.acos(c) / D2R;
	return event === "sunrise" ? a : 360 - a;
}

/** @returns {{ min: number, max: number } | null} */
function yearAzimuthRange(/** @type {number} */ lat, /** @type {'sunrise'|'sunset'} */ event, /** @type {number} */ year) {
	const dSummer = declinationAt(year, 6, 21);
	const dWinter = declinationAt(year, 12, 21);
	const a1 = sunAzimuthAtHorizon(lat, dSummer, event);
	const a2 = sunAzimuthAtHorizon(lat, dWinter, event);
	if (a1 === null || a2 === null) return null;
	return { min: Math.min(a1, a2), max: Math.max(a1, a2) };
}

/**
 * @param {HorizonSet} set
 * @param {'sunrise'|'sunset'} event
 * @param {{ min: number, max: number }} azRange
 * @param {number} observerHeight
 */
function collectProfile(set, event, azRange, observerHeight) {
	/** @type {Map<number, { az: number, angle: number, heightM: number, distanceKm: number }>} */
	const best = new Map();
	for (const p of set.points) {
		const height = Number.isFinite(p.height) ? p.height : observerHeight;
		for (const e of /** @type {DemHorizonPoint[]} */ (p[event] ?? [])) {
			if (!("distanceKm" in e)) continue;
			if (e.azimuthDeg < azRange.min - 1 || e.azimuthDeg > azRange.max + 1) continue;
			const angle = elevationAngle(height, e.heightM, e.distanceKm * 1000);
			const key = Math.round(e.azimuthDeg * 10);
			const prev = best.get(key);
			if (!prev || angle < prev.angle)
				best.set(key, { az: e.azimuthDeg, angle, heightM: e.heightM, distanceKm: e.distanceKm });
		}
	}
	return [...best.values()].sort((a, b) => a.az - b.az);
}

/**
 * @param {HorizonSet} set
 * @param {'sunrise'|'sunset'} event
 * @param {number} midAz
 * @param {number} observerHeight
 */
function findBaseLevelAngle(set, event, midAz, observerHeight) {
	let bestEntry = null, bestDist = Infinity, bestHeight = observerHeight;
	for (const p of set.points) {
		const height = Number.isFinite(p.height) ? p.height : observerHeight;
		for (const e of /** @type {any[]} */ (p[event] ?? [])) {
			if (!e.baseCandidates?.length) continue;
			const d = Math.abs(((e.azimuthDeg - midAz + 540) % 360) - 180);
			if (d < bestDist) { bestDist = d; bestEntry = e; bestHeight = height; }
		}
	}
	if (!bestEntry || bestDist > 5) return null;
	let highestAngle = -Infinity;
	for (const [dKm, hM] of bestEntry.baseCandidates) {
		const angle = elevationAngle(bestHeight, hM, dKm * 1000);
		if (angle > highestAngle) highestAngle = angle;
	}
	if (highestAngle >= 0) return null;
	return highestAngle;
}

// ─── Compass ────────────────────────────────────────────────────────────────

function compassTicks(/** @type {number} */ azMin, /** @type {number} */ azMax) {
	/** @type {{ az: number, label: string }[]} */
	const ticks = [];
	for (let i = 0; i < 16; i++) {
		const az = i * 22.5;
		if (az >= azMin + 1 && az <= azMax - 1)
			ticks.push({ az, label: COMPASS_16[i] });
	}
	if (ticks.length > 6) return ticks.filter(t => t.az % 45 === 0);
	return ticks;
}

// ─── SVG helpers ────────────────────────────────────────────────────────────

function el(/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs) {
	const e = document.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
	return e;
}

function addGradient(/** @type {SVGElement} */ defs, /** @type {string} */ id, /** @type {[string, string][]} */ stops, /** @type {Record<string, string>} */ extra = {}) {
	const g = el("linearGradient", { id, x1: "0", y1: "0", x2: "0", y2: "1", ...extra });
	for (const [offset, color] of stops) g.appendChild(el("stop", { offset, "stop-color": color }));
	defs.appendChild(g);
}

/** Linearly interpolate the ridge angle at a given azimuth. */
function ridgeAngleAt(/** @type {{ az: number, angle: number }[]} */ profile, /** @type {number} */ az) {
	if (az <= profile[0].az) return profile[0].angle;
	if (az >= profile[profile.length - 1].az) return profile[profile.length - 1].angle;
	for (let i = 1; i < profile.length; i++) {
		if (profile[i].az >= az) {
			const t = (az - profile[i - 1].az) / (profile[i].az - profile[i - 1].az);
			return profile[i - 1].angle + t * (profile[i].angle - profile[i - 1].angle);
		}
	}
	return profile[profile.length - 1].angle;
}

// ─── Panoramic landscape ────────────────────────────────────────────────────

/** Terrain depth band colors — lightest at ridge (distant mountains in light) → darkest at base (close ground in shadow). */
const TERRAIN_BANDS = ["#5a6a56", "#4a5a46", "#3a4a38", "#2a3a28", "#1c2c1c"];

/**
 * @param {{ az: number, angle: number }[]} profile
 * @param {{ min: number, max: number }} azRange
 * @param {number | null} baseLevelAngle
 * @param {'sunrise'|'sunset'} event
 * @param {number} lat
 * @param {number} year
 * @param {number} width
 * @param {number} height
 */
function buildPanoramicSVG(profile, azRange, baseLevelAngle, event, lat, year, width, height) {
	if (!profile.length) return null;

	const margin = { top: 0, right: 0, bottom: 14, left: 0 };
	const plotW = width;
	const plotH = height - margin.bottom;

	const azMin = azRange.min, azMax = azRange.max;
	const azSpan = azMax - azMin || 1;

	const angles = profile.map(p => p.angle);
	const ridgeMax = Math.max(...angles);
	const ridgeMin = Math.min(...angles, baseLevelAngle ?? 0, 0);
	const terrainSpan = ridgeMax - ridgeMin || 0.5;
	const angleMax = ridgeMax + terrainSpan * 0.7;
	const angleMin = ridgeMin - terrainSpan * 0.3;
	const angleSpan = angleMax - angleMin || 1;

	const x = (/** @type {number} */ az) => (az - azMin) / azSpan * plotW;
	const y = (/** @type {number} */ angle) => (1 - (angle - angleMin) / angleSpan) * plotH;
	const bottom = plotH;

	const eid = event;

	const svg = el("svg", { xmlns: SVG_NS, viewBox: `0 0 ${width} ${height}` });
	/** @type {HTMLElement} */ (/** @type {unknown} */ (svg)).style.cssText = "width:100%;display:block";

	const defs = el("defs", {});

	// Sky: warm gradient (orange at top → lighter near horizon)
	addGradient(defs, `${eid}-sky`, [
		["0%", "#b87a58"],
		["40%", "#c99070"],
		["75%", "#d4a888"],
		["100%", "#ddb89a"]
	]);

	// Terrain clip path (ridge → bottom → back)
	const overshoot = 10;
	let clipD = `M${-overshoot},${bottom + overshoot}`;
	clipD += ` L${-overshoot},${y(profile[0].angle).toFixed(1)}`;
	for (const p of profile) clipD += ` L${x(p.az).toFixed(1)},${y(p.angle).toFixed(1)}`;
	clipD += ` L${plotW + overshoot},${y(profile[profile.length - 1].angle).toFixed(1)}`;
	clipD += ` L${plotW + overshoot},${bottom + overshoot} Z`;
	const clip = el("clipPath", { id: `${eid}-tclip` });
	clip.appendChild(el("path", { d: clipD }));
	defs.appendChild(clip);

	svg.appendChild(defs);

	// ── Sky background ──
	svg.appendChild(el("rect", { x: "0", y: "0", width: String(plotW), height: String(plotH), fill: `url(#${eid}-sky)` }));

	// ── Terrain depth bands (clipped to terrain shape) ──
	const g = el("g", { "clip-path": `url(#${eid}-tclip)` });
	const minRidgeY = Math.min(...profile.map(p => y(p.angle)));
	const bandRange = bottom - minRidgeY + overshoot;

	for (let i = 0; i < TERRAIN_BANDS.length; i++) {
		const bandY = minRidgeY + (bandRange * i) / TERRAIN_BANDS.length;
		const bandH = bandRange / TERRAIN_BANDS.length + 1;
		g.appendChild(el("rect", {
			x: String(-overshoot), y: String(bandY),
			width: String(plotW + 2 * overshoot), height: String(bandH),
			fill: TERRAIN_BANDS[i]
		}));
	}
	svg.appendChild(g);

	// ── Ridge line (subtle dark edge) ──
	let rd = `M${-overshoot},${y(profile[0].angle).toFixed(1)}`;
	for (const p of profile) rd += ` L${x(p.az).toFixed(1)},${y(p.angle).toFixed(1)}`;
	rd += ` L${plotW + overshoot},${y(profile[profile.length - 1].angle).toFixed(1)}`;
	svg.appendChild(el("path", { d: rd, fill: "none", stroke: "#1a2a1a", "stroke-width": "0.6", "stroke-linejoin": "round" }));

	// ── Base level line ──
	if (baseLevelAngle !== null && baseLevelAngle >= angleMin && baseLevelAngle <= angleMax) {
		const blY = y(baseLevelAngle);
		svg.appendChild(el("line", {
			x1: "0", x2: String(plotW), y1: String(blY), y2: String(blY),
			stroke: "#e8a040", "stroke-width": "0.7", "stroke-dasharray": "4,2", "stroke-opacity": "0.8"
		}));
		const lbl = el("text", {
			x: String(plotW - 3), y: String(blY - 2),
			"text-anchor": "end", "font-size": "4.5", "font-weight": "600", fill: "#e8a040", "fill-opacity": "0.9"
		});
		lbl.textContent = "base level";
		svg.appendChild(lbl);
	}

	// ── Sun discs (monthly positions along the ridge) ──
	for (let month = 1; month <= 12; month++) {
		const decl = declinationAt(year, month, 15);
		const az = sunAzimuthAtHorizon(lat, decl, event);
		if (az === null || az < azRange.min || az > azRange.max) continue;
		const ridgeAng = ridgeAngleAt(profile, az);
		const cx = x(az);
		const cy = y(ridgeAng);
		const r = 3.5;
		svg.appendChild(el("circle", {
			cx: String(cx), cy: String(cy - r * 0.4),
			r: String(r), fill: "#f0a030", "fill-opacity": "0.85", stroke: "#e08020", "stroke-width": "0.3"
		}));
	}

	// ── Event label ──
	const lbl = el("text", {
		x: "5", y: "11", "font-size": "7", "font-weight": "700", fill: "#fff", "fill-opacity": "0.8"
	});
	lbl.textContent = event === "sunrise" ? "Sunrise" : "Sunset";
	svg.appendChild(lbl);

	// ── Compass labels ──
	const ticks = compassTicks(azMin, azMax);
	for (const { az, label } of ticks) {
		const tx = x(az);
		svg.appendChild(el("line", {
			x1: String(tx), x2: String(tx), y1: String(bottom), y2: String(bottom + 3),
			stroke: "#999", "stroke-width": "0.3"
		}));
		const t = el("text", {
			x: String(tx), y: String(bottom + 10), "text-anchor": "middle", "font-size": "4.5", fill: "#666"
		});
		t.textContent = label;
		svg.appendChild(t);
	}

	return svg;
}

// ─── Entry point ────────────────────────────────────────────────────────────

/**
 * @param {HorizonSet & { area?: any }} horizon
 * @param {number} lat
 * @param {number} observerHeight
 * @param {number} year
 */
export function renderHorizonProfiles(horizon, lat, observerHeight, year) {
	const page = document.querySelector('[data-zyFind="horizonProfilePage"]');
	if (!page || !horizon?.points?.length) {
		page?.remove();
		return;
	}

	let rendered = false;
	for (const event of /** @type {('sunrise'|'sunset')[]} */ (["sunrise", "sunset"])) {
		const container = page.querySelector(`[data-zyFind="${event}Profile"]`);
		if (!container) continue;

		const azRange = yearAzimuthRange(lat, event, year);
		if (!azRange) { container.remove(); continue; }

		const profile = collectProfile(horizon, event, azRange, observerHeight);
		if (!profile.length) { container.remove(); continue; }

		const midAz = (azRange.min + azRange.max) / 2;
		const baseLevelAngle = findBaseLevelAngle(horizon, event, midAz, observerHeight);

		const svg = buildPanoramicSVG(profile, azRange, baseLevelAngle, event, lat, year, 400, 220);
		if (svg) {
			container.appendChild(svg);
			rendered = true;
		} else {
			container.remove();
		}
	}

	if (!rendered) page.remove();
}
