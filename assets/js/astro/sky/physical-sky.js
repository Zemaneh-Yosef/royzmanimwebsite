// @ts-check
/**
 * physical-sky.js
 *
 * The sky's brightness and colour in any direction, from the Sun's place (and the Moon's) and the day's air, and the
 * sky as the eye sees it on a screen:
 *
 *   sunlit / moonlit  the light's spectrum along each line of sight (sky-spectrum.js: the air and the day's haze,
 *                 scattered once and many times, through the ozone layer, with the Earth's shadow): its luminance
 *                 (cd/m^2) and its colour. The Moon's light is the Sun's, reflected (a little redder), as bright as
 *                 its phase makes it (Allen's magnitudes); counted only once the Sun is 3 degrees down.
 *   night glow    the night sky's own light (airglow, zodiacal light, starlight, with the solar cycle), brighter toward
 *                 the horizon and dimmed by the air: the one term of B. Schaefer's model (Sky & Telescope, May 1998)
 *                 kept. Its extinction K (mag per airmass, V): Rayleigh, ozone, water vapour, haze.
 *   light pollution  the server's blpCdM2 (light-pollution-client.js) is the WHOLE SKY's mean (zenith x 2.25, the
 *                 server's skyAverageFactor), not pi x cd/m^2. Drawn as blp / 2.25 at the zenith rising toward the
 *                 horizon as the night glow does (the hemisphere's mean then is blp), in the colour of 3500 K lamps'
 *                 light as the air scatters it (skyglowXy: ~xy 0.334 / 0.345), not the lamps' own orange.
 *
 * Display (render / display), as argued over for the app and kept:
 *   exposure      from a FIXED field around the heading, not the screen's crop: altitudes 1-58 deg in 7 steps,
 *                 azimuth +-60 deg in 10 deg steps, the cos(alt)-weighted log-average of luminance. Zooming in on the
 *                 glow over the Sun shows it as dazzling as it is, not as the mid grey of a view that is all glow.
 *   local adaptation  each point adapts half to that field and half to a ~10 deg blur of the log-luminance around it,
 *                 so the glow doesn't push the blue sky above it to grey.
 *   tone          iCAM06 (Kuang, Johnson & Fairchild 2007): Reinhard's curve (key 0.5) on each cone's signal in
 *                 Hunt-Pointer-Estevez LMS, normalised so D65 gives equal responses (greys stay grey; light far above
 *                 the adaptation saturates all three cones and whitens), then its Hunt-effect chroma scale in IPT,
 *                 (FL+1)^0.15 (1.29C^2 - 0.27C + 0.42) / (C^2 - 0.31C + 0.42), FL from CIECAM02 with La = the adaptation.
 *   night         H. W. Jensen et al. 2000's mesopic shift (colour fades to night blue below ~4 cd/m^2); and below
 *                 3 cd/m^2 the scene keeps its brightness relative to a twilit one by G. Ward's visibility-matching
 *                 scale (Graphics Gems IV, 1994), so a city-glow night doesn't look like twilight.
 *   output        sRGB, colours outside it brought in toward the grey of their own brightness.
 *   NO chromatic adaptation / white balance: to the ground's light (after sunrise ~D65, it warms the dawn sky) or to
 *                 the view's mean (it greys the blue sky) were both tried and dropped.
 *   the ground    dimmed and desaturated from the ground's illuminance (the eye adapted to the whole sky's light,
 *                 not to the glow in view, which would leave the land a silhouette all twilight).
 *
 * Pure: no DOM. horizon-3d/sky-worker.js runs it off the page's thread.
 */

import { SkySpectrum, skyglowXy } from "./sky-spectrum.js";
import { SkyAir, AOD_TYPICAL, TYPICAL_OZONE_DU } from "./sky-air.js";

const DEG = Math.PI / 180;
/** how much of the eye's adaptation is to a point's surroundings rather than to the field */
const LOCAL_ADAPT = 0.5;
/** the surroundings a point's local adaptation is to (degrees each way) */
const LOCAL_DEG = 10;
const RAYLEIGH_K = 0.1066, OZONE_K = 0.031, AOD_TO_MAG = 1.0857;
/** night vision's colour (xy), and the colour where there is no light at all */
const NIGHT_X = 0.25, NIGHT_Y = 0.25;
/** Schaefer's standard air, when the weather is unknown */
export const DEFAULT_TEMPERATURE_C = 15, DEFAULT_HUMIDITY = 40;
const NANOLAMBERT_CDM2 = 3.183e-6;
/** the Sun's illuminance above the air at its mean distance (lux) */
const SOLAR_LUX = 1.275e5;
/** the night sky's own glow: about white (airglow's green line and the stars' yellow) */
const GLOW_X = 0.31, GLOW_Y = 0.33;
const SUN_V = -26.74;
export const MEAN_MOON_KM = 384_400;
/** the Sun's altitude below which the Moon's light is worked out (above it, it is lost in the twilight's) */
const MOON_FROM_SUN_ALT = -3;
/** the lamps' colour temperature (K): between 3000 K LED street lights and the as common 4000 K (and the last sodium) */
const LAMP_K = 3_500;
/** the server's sky average of light pollution over its zenith value (its skyAverageFactor) */
export const LP_SKY_AVERAGE = 2.25;
/**
 * The light pollution's rise toward the horizon (1 at the zenith), shaped as the night glow's and scaled so its mean
 * over the sky is LP_SKY_AVERAGE (the hemisphere's mean of 1 / sqrt(0.04 + 0.96 cos^2 z) is asinh(sqrt(0.96) / 0.2) / sqrt(0.96)).
 */
const LP_RISE = (LP_SKY_AVERAGE - 1) / (Math.asinh(Math.sqrt(0.96) / 0.2) / Math.sqrt(0.96) - 1);
export const lightPollutionShape = (/** @type {number} */ cosZ) => 1 + LP_RISE * (1 / Math.sqrt(0.04 + 0.96 * cosZ * cosZ) - 1);
/** Reinhard's key: the adaptation luminance shows as this */
const KEY = 0.5;
/**
 * The adaptation is never taken as darker than this (cd/m^2): below even a natural night sky's, only a guard (a dark
 * night's darkness is nightScale's, not this floor's; at 0.1 it held every night past nautical twilight as bright)
 */
export const MIN_ADAPT_CDM2 = 1e-4;
/** the least the ground is shown, so the ridge stays readable at night */
export const MIN_GROUND = 0.16;
/** the scene's average (cd/m^2) below which it is drawn dimmer: about where colour vision starts to fade */
const NIGHT_FROM_CDM2 = 3;
/** a screen's mid level (cd/m^2): half of ~100 */
const DISPLAY_ADAPT_CDM2 = 50;

const airmass = (/** @type {number} */ cosZ) => 1 / (cosZ + 0.025 * Math.exp(-11 * cosZ));
/** the unit vector (east, north, up) toward an altitude and azimuth (deg) */
const unit = (/** @type {number} */ altDeg, /** @type {number} */ azDeg) => {
	const a = altDeg * DEG, z = azDeg * DEG;
	return [Math.cos(a) * Math.sin(z), Math.cos(a) * Math.cos(z), Math.sin(a)];
};
/** adds light of chromaticity x, y and luminance lum to XYZ c */
function add(/** @type {number[]} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ lum) {
	c[0] += x / y * lum; c[1] += lum; c[2] += (1 - x - y) / y * lum;
}

/**
 * The Moon: where it is (apparent altitude, azimuth), its phase angle (0 full, 180 new) and distance (km).
 * @typedef {{ altDeg: number, azDeg: number, phaseAngleDeg: number, distanceKm?: number }} Moon
 */
/** its light above the air as a share of the Sun's (V band): Allen's magnitude by phase, at its distance @param {Moon} m */
export function moonShareOfSun(m) {
	const p = Math.min(Math.abs(m.phaseAngleDeg), 180);
	const v = -12.73 + 0.026 * p + 4e-9 * p ** 4 + 5 * Math.log10((m.distanceKm ?? MEAN_MOON_KM) / MEAN_MOON_KM);
	return 10 ** (-0.4 * (v - SUN_V));
}

/**
 * The view a sky is drawn for: Cesium's perspective camera (heading and pitch in deg, vertical field of view), over a
 * screen width x height (px), sampled on cols x rows cells to be stretched over it.
 * @typedef {{ cols: number, rows: number, width: number, height: number, headingDeg: number, pitchDeg: number, vFovDeg: number }} SkyView
 */
/**
 * The sky as drawn: RGBA per cell; the luminance the eye is adapted to; how bright the ground shows (0-1, 1: as its
 * daylight imagery) and how much of its colour (1: all; less as the eye turns to night vision).
 * @typedef {{ cols: number, rows: number, rgba: Uint8ClampedArray, adaptCdM2: number, ground: number, groundColour: number }} SkyImage
 */

export class PhysicalSky {
	/**
	 * @param {{ sunAltDeg: number, sunAzDeg: number, air?: SkyAir, elevationM?: number, lightPollutionBlp?: number | null,
	 *           year: number, moon?: Moon | null }} o
	 *   sunAltDeg: the Sun's apparent altitude; elevationM: the observer's height above sea level; lightPollutionBlp:
	 *   the server's blpCdM2 (the sky's mean, cd/m^2), null if unknown; moon: null to leave its light out.
	 */
	constructor({ sunAltDeg, sunAzDeg, air = SkyAir.TYPICAL, elevationM = 0, lightPollutionBlp = null, year, moon = null }) {
		this.air = air;
		const h = Math.max(0, elevationM);
		const aod = air.aod ?? AOD_TYPICAL;
		const t = air.temperatureC ?? DEFAULT_TEMPERATURE_C;
		const rh = air.relativeHumidity ?? DEFAULT_HUMIDITY;
		// Rayleigh by the pressure at the observer's height and ozone as star-nightfall.js has them; water vapour as
		// Schaefer has it (more in warm, damp air); haze from its optical depth (1.0857 mag per unit)
		const rayleigh = RAYLEIGH_K * (1 - 0.0065 * h / 288.15) ** 5.25588;
		const water = 0.031 * 0.94 * (rh / 100) * Math.exp(t / 15) * Math.exp(-h / 8200);
		/** the air's extinction (mag per airmass, V band) */
		this.extinction = rayleigh + OZONE_K * air.ozone / TYPICAL_OZONE_DU + water + AOD_TO_MAG * aod;
		this.nightTerm = 1.0e-13 + 0.3e-13 * Math.cos(0.57118 * (year - 1992));
		/** the light pollution's colour, and its luminance at the zenith (cd/m^2) */
		this.lpXy = skyglowXy(LAMP_K, aod, air.angstrom);
		this.lp = Math.max(0, lightPollutionBlp ?? 0) / LP_SKY_AVERAGE;
		this.sun = unit(sunAltDeg, sunAzDeg);
		this.sunAltDeg = sunAltDeg;
		// rounded, so the tables built for an air are reused for the next moment's sky
		const r = (/** @type {number} */ x, /** @type {number} */ step) => Math.round(x / step) * step;
		this.optics = {
			aod: r(aod, 0.001), temperatureC: r(t, 1), elevationM: r(h, 10),
			hazeScaleM: r(air.hazeScaleHeightM, 50), angstrom: r(air.angstrom, 0.05), g: r(air.asymmetry, 0.01),
			albedoBlue: r(air.albedoBlue, 0.01), albedoRed: r(air.albedoRed, 0.01), ozoneDu: r(air.ozone, 5)
		};
		/** whether this sky had to build its air's tables (the worker's timing) */
		this.newTables = !SkySpectrum.has(this.optics);
		this.spectrum = SkySpectrum.of(this.optics);
		// the Moon's light counts once the twilight has faded enough (it is ~1/400,000 of the Sun's), and while it is
		// up or just set (the air above still catches it)
		const useMoon = !!moon && moon.altDeg > -5 && sunAltDeg < MOON_FROM_SUN_ALT;
		this.moonDir = useMoon && moon ? unit(moon.altDeg, moon.azDeg) : null;
		this.moonShare = useMoon && moon ? moonShareOfSun(moon) : 0;
		this.moonAlt = moon?.altDeg ?? -90;
	}

	/** The sky's luminance (cd/m^2) toward altDeg / azDeg, light pollution included; below the horizon as far above it. */
	luminance(/** @type {number} */ altDeg, /** @type {number} */ azDeg) { return this.xyz(unit(altDeg, azDeg))[1]; }

	/** All the sky's light toward p, as CIE XYZ (Y in cd/m^2). @param {number[]} p */
	xyz(p) {
		const c = this.spectrum.xyz(p, this.sun);
		if (this.moonDir) {
			const m = this.spectrum.moonXyz(p, this.moonDir, this.moonShare);
			for (let i = 0; i < 3; i++) c[i] += m[i];
		}
		// the night sky's own light, dimmed by the air below it, brighter toward the horizon
		const cosZ = Math.abs(p[2]);
		const glow = (0.4 + 0.6 / Math.sqrt(0.04 + 0.96 * cosZ * cosZ)) * this.nightTerm *
			10 ** (-0.4 * this.extinction * airmass(cosZ)) / 1.11e-15 * NANOLAMBERT_CDM2;
		add(c, GLOW_X, GLOW_Y, glow);
		if (this.lp > 0) add(c, this.lpXy[0], this.lpXy[1], this.lp * lightPollutionShape(cosZ));
		return c;
	}

	/** The sunlight scattered toward altDeg / azDeg alone (no Moon, glow or light pollution), as XYZ: for tests. */
	sunlitXyz(/** @type {number} */ altDeg, /** @type {number} */ azDeg) { return this.spectrum.xyz(unit(altDeg, azDeg), this.sun); }

	/** Chromaticity x, y and luminance Y (cd/m^2) toward altDeg / azDeg, before the eye. */
	xyY(/** @type {number} */ altDeg, /** @type {number} */ azDeg) { return xyYOf(this.xyz(unit(altDeg, azDeg))); }

	/** Illuminance (lux) on level ground: the sky's light over the dome (a coarse sum) plus the Sun's and Moon's own. */
	groundIlluminance() {
		let e = 0;
		const nAlt = 9, nAz = 16, dAlt = Math.PI / 2 / nAlt, dAz = 2 * Math.PI / nAz;
		for (let i = 0; i < nAlt; i++) {
			const alt = (i + 0.5) * dAlt;
			const w = Math.sin(alt) * Math.cos(alt) * dAlt * dAz;
			for (let j = 0; j < nAz; j++) e += this.luminance(alt / DEG, (j + 0.5) * dAz / DEG) * w;
		}
		const direct = (/** @type {number} */ altDeg) => { const s = Math.sin(altDeg * DEG); return s * 10 ** (-0.4 * this.extinction * airmass(s)); };
		if (this.sunAltDeg > 0) e += SOLAR_LUX * direct(this.sunAltDeg);
		if (this.moonDir && this.moonAlt > 0) e += SOLAR_LUX * this.moonShare * direct(this.moonAlt);
		return e;
	}

	/** The log-average luminance (cd/m^2) over the eye's fixed field around headingDeg (alt 1-58, +-60 deg). */
	fieldAverage(/** @type {number} */ headingDeg) {
		let logSum = 0, wSum = 0;
		for (let i = 0; i < 7; i++) {
			const alt = 1 + i * 9.5, w = Math.cos(alt * DEG);
			for (let j = -6; j <= 6; j++) { logSum += w * Math.log(Math.max(this.luminance(alt, headingDeg + j * 10), 1e-6)); wSum += w; }
		}
		return Math.exp(logSum / wSum);
	}

	/**
	 * The sky over a view, cell by cell, as the eye sees it. Cells below the horizon get the sky as far above it (the
	 * terrain covers them). @param {SkyView} v @returns {SkyImage}
	 */
	render(v) {
		const { cols, rows, width, height } = v;
		const f = (height / 2) / Math.tan(v.vFovDeg / 2 * DEG);
		// the camera's axes (east-north-up): forward, right, up
		const fw = unit(v.pitchDeg, v.headingDeg);
		const hz = v.headingDeg * DEG;
		const rt = [Math.cos(hz), -Math.sin(hz), 0];
		const up = [rt[1] * fw[2] - rt[2] * fw[1], rt[2] * fw[0] - rt[0] * fw[2], rt[0] * fw[1] - rt[1] * fw[0]];
		const n = cols * rows;
		const xyy = new Float64Array(n * 3);
		for (let r = 0; r < rows; r++) {
			const dy = height / 2 - (r + 0.5) * height / rows;
			for (let c = 0; c < cols; c++) {
				const dx = (c + 0.5) * width / cols - width / 2;
				const d = [0, 1, 2].map(k => fw[k] * f + rt[k] * dx + up[k] * dy);
				const len = Math.hypot(d[0], d[1], d[2]);
				const p = this.xyz([d[0] / len, d[1] / len, d[2] / len]);
				const q = xyYOf(p);
				xyy.set(q, (r * cols + c) * 3);
			}
		}
		// the eye adapts to what is around it standing there, not to the screen's crop of it
		const adapt = Math.max(MIN_ADAPT_CDM2, this.fieldAverage(v.headingDeg));
		// and to where it looks: half to that field, half to the point's own surroundings
		const logA = Math.log(adapt);
		const local = new Float64Array(n);
		for (let i = 0; i < n; i++) local[i] = Math.log(Math.max(xyy[i * 3 + 2], MIN_ADAPT_CDM2));
		const perDegX = f * DEG / (width / cols), perDegY = f * DEG / (height / rows);
		blur(local, cols, rows, Math.min(cols, Math.max(1, Math.round(LOCAL_DEG * perDegX))),
			Math.min(rows, Math.max(1, Math.round(LOCAL_DEG * perDegY))));
		// one night scale for the whole view, from what the eye is adapted to standing there (Ward 1994 scales the
		// picture as a whole: taken point by point, the bright glow would be dimmed less than the sky around it)
		const scale = nightScale(adapt);
		const rgba = new Uint8ClampedArray(n * 4);
		for (let i = 0; i < n; i++) {
			const a = Math.max(MIN_ADAPT_CDM2, Math.exp((1 - LOCAL_ADAPT) * logA + LOCAL_ADAPT * local[i]));
			const c = display(xyy[i * 3], xyy[i * 3 + 1], xyy[i * 3 + 2], a, scale);
			rgba[i * 4] = (c >> 16) & 0xff; rgba[i * 4 + 1] = (c >> 8) & 0xff; rgba[i * 4 + 2] = c & 0xff; rgba[i * 4 + 3] = 255;
		}
		// the ground as the eye sees it: adapted to the whole sky's light, about as in daylight through civil twilight,
		// then fading, and dimmed at night by the same scale as the sky
		const white = this.groundIlluminance() / Math.PI;   // a white surface's luminance
		const adaptGround = Math.max(MIN_ADAPT_CDM2, white);
		const ground = Math.min(1, Math.max(MIN_GROUND, scale * toneOf(perceived(white), adaptGround) / toneOf(adaptGround, adaptGround)));
		return { cols, rows, rgba, adaptCdM2: adapt, ground, groundColour: photopic(white) };
	}
}

/** XYZ to x, y, Y (no light: night blue, 0) @param {number[]} c @returns {[number, number, number]} */
function xyYOf(c) {
	const s = c[0] + c[1] + c[2];
	return s > 0 && c[1] > 0 ? [c[0] / s, c[1] / s, c[1]] : [NIGHT_X, NIGHT_Y, 0];
}

/** A box blur of a cols x rows grid, rx and ry cells each way, twice (about a Gaussian); edges held. */
function blur(/** @type {Float64Array} */ v, /** @type {number} */ cols, /** @type {number} */ rows, /** @type {number} */ rx, /** @type {number} */ ry) {
	const t = new Float64Array(v.length);
	const at = (/** @type {number} */ x, /** @type {number} */ hi) => Math.min(hi, Math.max(0, x));
	for (let pass = 0; pass < 2; pass++) {
		for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
			let s = 0;
			for (let k = -rx; k <= rx; k++) s += v[r * cols + at(c + k, cols - 1)];
			t[r * cols + c] = s / (2 * rx + 1);
		}
		for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
			let s = 0;
			for (let k = -ry; k <= ry; k++) s += t[at(r + k, rows - 1) * cols + c];
			v[r * cols + c] = s / (2 * ry + 1);
		}
	}
}

/** The tone curve's level (0-1) of a luminance, the eye adapted to adaptCdM2 (Reinhard et al. 2002). */
export function toneOf(/** @type {number} */ lumCdM2, /** @type {number} */ adaptCdM2) {
	const l = KEY * Math.max(0, lumCdM2) / adaptCdM2;
	return l / (1 + l);
}

/** Ward's scale times the adaptation: what the view's average shows as, in the screen's light */
const ward = (/** @type {number} */ la) => la * ((1.219 + DISPLAY_ADAPT_CDM2 ** 0.4) / (1.219 + la ** 0.4)) ** 2.5;
/**
 * How much dimmer a dark scene shows than the tone curve alone would draw it: 1 from 3 cd/m^2 up; below, Ward's
 * visibility-matching scale relative to 3 cd/m^2 (the tone curve shows any view's average as mid grey, so a city-glow
 * night would look like twilight).
 */
export function nightScale(/** @type {number} */ adaptCdM2) {
	return adaptCdM2 >= NIGHT_FROM_CDM2 ? 1 : ward(adaptCdM2) / ward(NIGHT_FROM_CDM2);
}

/** 1 above ~4 cd/m^2 (colour vision), 0 below 0.01 (night vision), smoothly between (Jensen et al. 2000). */
function photopic(/** @type {number} */ lum) {
	if (lum <= 0.01) return 0;
	if (lum > 3.981) return 1;
	const o = (Math.log10(lum) + 2) / 2.6;
	return o * o * (3 - 2 * o);
}
/** The light as the eye feels it: below ~4 cd/m^2 the rods take over, and see less. */
export function perceived(/** @type {number} */ lum) { const s = photopic(lum); return 0.4468 * (1 - s) * lum + s * lum; }

const mul = (/** @type {number[]} */ m, /** @type {number[]} */ v) => [0, 1, 2].map(i => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const D65 = [0.95047, 1, 1.08883];
const HPE = [0.38971, 0.68898, -0.07868, -0.22981, 1.18340, 0.04641, 0, 0, 1];
const HPE_INV = [1.910197, -1.112124, 0.201908, 0.370950, 0.629054, -0.000008, 0, 0, 1];
const HPE_D65 = mul(HPE, D65);
/** CIE XYZ to IPT and back (Ebner & Fairchild 1998) */
const IPT_LMS = [0.4002, 0.7075, -0.0807, -0.2280, 1.1500, 0.0612, 0, 0, 0.9184];
const IPT_LMS_INV = [1.8502, -1.1383, 0.2385, 0.3668, 0.6439, -0.0107, 0, 0, 1.0889];
const IPT_FWD = [0.4, 0.4, 0.2, 4.455, -4.851, 0.396, 0.8056, 0.3572, -1.1628];
const IPT_BACK = [1, 0.0976, 0.2052, 1, -0.1139, 0.1332, 1, 0.0326, -0.6769];
const spow = (/** @type {number} */ x, /** @type {number} */ e) => x >= 0 ? x ** e : -((-x) ** e);
const toIpt = (/** @type {number[]} */ xyz) => mul(IPT_FWD, mul(IPT_LMS, xyz).map(v => spow(v, 0.43)));
const fromIpt = (/** @type {number[]} */ ipt) => mul(IPT_LMS_INV, mul(IPT_BACK, ipt).map(v => spow(v, 1 / 0.43)));

function srgb(/** @type {number} */ c) {
	const l = Math.min(1, Math.max(0, c));
	const v = l < 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
	return Math.min(255, Math.max(0, Math.round(v * 255)));
}

/**
 * A colour as the eye sees it, as 0xRRGGBB: the mesopic fade to night blue and dimming, Ward's night scale, iCAM06's
 * per-cone tone curve and Hunt effect, then sRGB with gamut mapping toward grey. No chromatic adaptation: the sky is
 * both the light and what is looked at, and adapting to its colour would turn the blue of dawn grey.
 * @param {number} x0 @param {number} y0 @param {number} lum cd/m^2 @param {number} adaptCdM2 the adaptation where it is looked at
 * @param {number} [scale] the night scale: the view's as a whole (nightScale of its adaptation); alone, the point's
 */
export function display(x0, y0, lum, adaptCdM2, scale = nightScale(adaptCdM2)) {
	const s = photopic(lum);
	const x = NIGHT_X + (x0 - NIGHT_X) * s;
	const y = NIGHT_Y + (y0 - NIGHT_Y) * s;
	// the light as the eye feels it, scaled so that the adaptation shows as KEY
	const l0 = KEY * perceived(lum) * scale / adaptCdM2;
	// the tone curve on each cone's signal, scaled so the screen's white (D65) gives equal ones
	const lms = mul(HPE, [x / y * l0, l0, (1 - x - y) / y * l0]);
	for (let k = 0; k < 3; k++) { const v = Math.max(0, lms[k] / HPE_D65[k]); lms[k] = v / (1 + v) * HPE_D65[k]; }
	const ipt = toIpt(mul(HPE_INV, lms));
	// the Hunt effect: colours look more colourful in brighter light
	const c = Math.hypot(ipt[1], ipt[2]);
	if (c > 0) {
		const la = Math.max(0, adaptCdM2);
		const k = 1 / (5 * la + 1), k4 = k ** 4;
		const fl = 0.2 * k4 * 5 * la + 0.1 * (1 - k4) ** 2 * Math.cbrt(5 * la);
		const hunt = (fl + 1) ** 0.15 * (1.29 * c * c - 0.27 * c + 0.42) / (c * c - 0.31 * c + 0.42);
		ipt[1] *= hunt; ipt[2] *= hunt;
	}
	const [X, Y, Z] = fromIpt(ipt);
	let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
	let g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
	let b = 0.0557 * X - 0.2040 * Y + 1.0570 * Z;
	// outside the screen's colours: in toward the grey of its own brightness (clipping turns the warm glow pure yellow)
	const m = Math.min(r, g, b);
	if (m < 0 && Y > 0) {
		const q = Y / (Y - m);
		r = Y + (r - Y) * q; g = Y + (g - Y) * q; b = Y + (b - Y) * q;
	}
	return (srgb(r) << 16) | (srgb(g) << 8) | srgb(b);
}
