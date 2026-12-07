// @ts-check
/**
 * sky-air.js
 *
 * The air a sunrise or sunset is seen through, as far as the drawn sky (physical-sky.js) cares: how much haze there
 * is (aerosol optical depth at 550 nm, the haze data's value at that moment), how damp and warm the air near the
 * ground is, how high the haze is mixed, what it is made of, and the ozone overhead. Any may be missing: missing
 * means typical air (SkyAir.TYPICAL: a world-average haze, Schaefer's standard 15 C and 40%, 300 DU).
 *
 * The air's temperature itself hardly changes the sky's colour. What does is what it carries: little haze (often cold,
 * dry air after a front) gives a deeper blue overhead and a cleaner, more coloured twilight; much haze (dust, smoke,
 * pollution held down under an inversion) washes the sky toward white and mutes the twilight. What the haze is made of
 * and how high it reaches matter too: dust is coarse and absorbs blue (a yellowish sky, a broad whitish glow round the
 * Sun), sea salt is coarse and bright, smoke and city haze are fine (bluer haze, a redder low Sun); haze held in a
 * shallow layer leaves the sky above it clearer than the same haze stirred high. Those come from the air-quality
 * forecast (CAMS: dust, sea salt, PM2.5 / PM10) and the boundary layer (sky-air-client.js); the ozone, which makes the
 * blue hour, from its climatology (ozoneClimatologyDu).
 *
 * The values are rounded (SkyAir.of) so that a sky keyed by them stays the same while the data barely change.
 */

/** @typedef {import('../royzmanim-spa-corrections.js').AtmosphereSpec} AtmosphereSpec */
/**
 * What the haze is made of and how high it reaches (sky-air-client.js), any part null when unknown.
 * @typedef {{ depthM: number | null, fineShare: number | null, dustShare: number | null, seaSaltShare: number | null }} HazeMakeUp
 *   depthM: how high the haze is mixed (m); fineShare: PM2.5 / PM10; dustShare, seaSaltShare: their shares of PM10.
 */

const clamp = (/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, x));
const finite = (/** @type {unknown} */ x) => typeof x === "number" && Number.isFinite(x);

/** A typical optical depth at 550 nm (the world's average over land is ~0.15). */
export const AOD_TYPICAL = 0.15;
const AEROSOL_LAYER_KM = 1.5;
const RAYLEIGH_PER_KM = 0.0116;
const TYPICAL_HAZE_SCALE_M = 45_000;
const TYPICAL_HAZE_MAX = 0.75;
const MIN_HAZE_SCALE_M = 6_000, MAX_HAZE_SCALE_M = 200_000;
const TYPICAL_HAZE_COLOUR = 0xc4ccd6, CLEAN_HAZE_COLOUR = 0xa8bcda, DRY_HAZE_COLOUR = 0xcfc3aa, WET_HAZE_COLOUR = 0xd8dadd;
export const TYPICAL_HAZE_HEIGHT_M = 1_200;
const MIN_HAZE_HEIGHT_M = 300, MAX_HAZE_HEIGHT_M = 3_000;
export const TYPICAL_ANGSTROM = 1.3;
const TYPICAL_ASYMMETRY = 0.76;
const TYPICAL_ALBEDO = 0.9;
const CONTINENTAL_ALBEDO_BLUE = 0.91, CONTINENTAL_ALBEDO_RED = 0.89;
export const TYPICAL_OZONE_DU = 300;

/** a + (b - a) * f per channel of two 0xRRGGBB colours */
export function mixRgb(/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ f) {
	let out = 0;
	for (const shift of [16, 8, 0]) {
		const x = (a >> shift) & 0xff, y = (b >> shift) & 0xff;
		out |= Math.round(x + (y - x) * f) << shift;
	}
	return out;
}

export class SkyAir {
	/** the typical air (set below) @type {SkyAir} */
	static TYPICAL;

	/**
	 * @param {{ aod?: number | null, relativeHumidity?: number | null, temperatureC?: number | null, hazeDepthM?: number | null,
	 *           fineShare?: number | null, dustShare?: number | null, seaSaltShare?: number | null, ozoneDu?: number | null }} [v]
	 */
	constructor(v = {}) {
		this.aod = v.aod ?? null;
		this.relativeHumidity = v.relativeHumidity ?? null;
		this.temperatureC = v.temperatureC ?? null;
		this.hazeDepthM = v.hazeDepthM ?? null;
		this.fineShare = v.fineShare ?? null;
		this.dustShare = v.dustShare ?? null;
		this.seaSaltShare = v.seaSaltShare ?? null;
		this.ozoneDu = v.ozoneDu ?? null;
	}

	/** A copy with some values replaced. @param {ConstructorParameters<typeof SkyAir>[0]} v */
	with(v) { return new SkyAir({ ...this, ...v }); }

	/** A key that is the same for equal airs. */
	get key() { return JSON.stringify(this); }

	/** The haze's scale height (m): half the depth it is mixed to (an even layer's middle); 1.2 km when unknown. */
	get hazeScaleHeightM() {
		return this.hazeDepthM != null ? clamp(this.hazeDepthM / 2, MIN_HAZE_HEIGHT_M, MAX_HAZE_HEIGHT_M) : TYPICAL_HAZE_HEIGHT_M;
	}

	/** The Angstrom exponent: ~0.3 for coarse dust and sea salt, ~2 for fine smoke and city haze; 1.3 when unknown. */
	get angstrom() { return this.fineShare != null ? clamp(0.2 + 1.8 * this.fineShare, 0.1, 2.2) : TYPICAL_ANGSTROM; }

	/** How much the haze scatters forward (Henyey-Greenstein g at 550 nm): coarse particles more (0.8), fine less (0.7). */
	get asymmetry() { return this.fineShare != null ? clamp(0.80 - 0.10 * this.fineShare, 0.6, 0.85) : TYPICAL_ASYMMETRY; }

	/**
	 * The single-scattering albedo at 440 and 670 nm: dust absorbs blue (0.92 / 0.97, AERONET's Saharan dust), sea
	 * salt hardly anything (0.98), the rest as continental haze (0.91 / 0.89).
	 */
	get albedoBlue() { return this.mixAlbedo(0.92, 0.98, CONTINENTAL_ALBEDO_BLUE); }
	get albedoRed() { return this.mixAlbedo(0.97, 0.98, CONTINENTAL_ALBEDO_RED); }

	/** @param {number} dust @param {number} salt @param {number} rest */
	mixAlbedo(dust, salt, rest) {
		if (this.dustShare == null && this.seaSaltShare == null) return TYPICAL_ALBEDO;
		const d = clamp(this.dustShare ?? 0, 0, 1);
		const s = clamp(this.seaSaltShare ?? 0, 0, 1 - d);
		return d * dust + s * salt + (1 - d - s) * rest;
	}

	/** The total ozone (Dobson units); 300 when unknown. */
	get ozone() { return this.ozoneDu ?? TYPICAL_OZONE_DU; }

	/** How hazy, -1 (a quarter of the typical haze or less) through 0 to 1 (four times or more), on a log scale. */
	get haziness() {
		return this.aod != null ? clamp(Math.log(Math.max(this.aod, 1e-3) / AOD_TYPICAL) / Math.log(4), -1, 1) : 0;
	}

	/** How damp, 0 (40% and below) to 1 (90% and above); 0.5 when unknown. */
	get wetness() { return this.relativeHumidity != null ? clamp((this.relativeHumidity - 40) / 50, 0, 1) : 0.5; }

	/**
	 * The extinction near the ground (per km): the haze's optical depth over a ~1.5 km layer (deeper or shallower with
	 * the haze's height) plus the clear air's. Visibility is 3.912 / this (Koschmieder).
	 */
	get extinctionPerKm() {
		return (this.aod ?? AOD_TYPICAL) / (AEROSOL_LAYER_KM * this.hazeScaleHeightM / TYPICAL_HAZE_HEIGHT_M) + RAYLEIGH_PER_KM;
	}

	/** Visibility (km). */
	get visibilityKm() { return 3.912 / this.extinctionPerKm; }

	/** Distance (m) at which haze over terrain reaches 63% of hazeMax: 45 km in typical air, following the visibility. */
	get hazeScaleM() {
		return clamp(TYPICAL_HAZE_SCALE_M * TYPICAL_EXTINCTION / this.extinctionPerKm, MIN_HAZE_SCALE_M, MAX_HAZE_SCALE_M);
	}

	/** The most the haze covers the farthest terrain: 0.75 typical, 0.6 in very clean air, 0.9 in thick haze. */
	get hazeMax() { return TYPICAL_HAZE_MAX + 0.15 * this.haziness; }

	/** The haze's colour over terrain (0xRRGGBB): blue-grey; bluer in clean air; in haze whiter when damp, browner when dry. */
	get hazeColour() {
		const t = this.haziness;
		return t <= 0 ? mixRgb(TYPICAL_HAZE_COLOUR, CLEAN_HAZE_COLOUR, -t)
			: mixRgb(TYPICAL_HAZE_COLOUR, mixRgb(DRY_HAZE_COLOUR, WET_HAZE_COLOUR, this.wetness), t);
	}

	/**
	 * The air from the haze at the moment (aod, null if unknown), the weather there (spec), the haze's make-up and
	 * the ozone. Rounded: aod to steps of ~5%, humidity to 5%, temperature to 1 C, shares to 0.05, depth to 100 m,
	 * ozone to 5 DU.
	 * @param {number | null | undefined} aod @param {AtmosphereSpec | null | undefined} spec
	 * @param {HazeMakeUp | null} [haze] @param {number | null} [ozoneDu]
	 */
	static of(aod, spec, haze = null, ozoneDu = null) {
		const a = finite(aod) && /** @type {number} */ (aod) >= 0 ? roundLog(/** @type {number} */ (aod)) : null;
		const h = humidityOf(spec);
		const rh = finite(h) ? Math.round(clamp(/** @type {number} */ (h), 0, 100) / 5) * 5 : null;
		const t0 = temperatureOf(spec);
		const t = finite(t0) && /** @type {number} */ (t0) > -90 && /** @type {number} */ (t0) < 60 ? Math.round(/** @type {number} */ (t0)) : null;
		const share = (/** @type {number | null | undefined} */ x) => finite(x) ? Math.round(clamp(/** @type {number} */ (x), 0, 1) * 20) / 20 : null;
		const depth = haze?.depthM;
		return new SkyAir({
			aod: a, relativeHumidity: rh, temperatureC: t,
			hazeDepthM: finite(depth) && /** @type {number} */ (depth) > 0 ? Math.round(/** @type {number} */ (depth) / 100) * 100 : null,
			fineShare: share(haze?.fineShare), dustShare: share(haze?.dustShare), seaSaltShare: share(haze?.seaSaltShare),
			ozoneDu: finite(ozoneDu) && /** @type {number} */ (ozoneDu) > 50 ? Math.round(/** @type {number} */ (ozoneDu) / 5) * 5 : null
		});
	}
}

/** The typical air. */
SkyAir.TYPICAL = new SkyAir();
const TYPICAL_EXTINCTION = SkyAir.TYPICAL.extinctionPerKm;

/**
 * The total ozone (Dobson units) at a place and day of the year, from its climatology (T. K. van Heuklon,
 * "Estimating atmospheric ozone for solar radiation models", Solar Energy 22, 1979): ~235 at the equator, more toward
 * the poles, most in spring, with the planetary waves' pattern in longitude. Within ~10% of measured monthly means.
 * @param {number} latDeg @param {number} lonDeg @param {number} dayOfYear
 */
export function ozoneClimatologyDu(latDeg, lonDeg, dayOfYear) {
	const north = latDeg >= 0;
	const a = north ? 150 : 100, beta = north ? 1.28 : 1.5, c = north ? 40 : 30;
	const f = north ? -30 : 152.625, h = north ? 3 : 2, i = north ? 20 : -75;
	const sinD = (/** @type {number} */ x) => Math.sin(x * Math.PI / 180);
	const s = sinD(beta * latDeg);
	return 235 + (a + c * sinD(0.9865 * (dayOfYear + f)) + 20 * sinD(h * (lonDeg + i))) * s * s;
}

/** the lowest level of the first profile along a path @param {AtmosphereSpec} spec */
function lowestLevel(spec) {
	if (!("path" in spec)) return null;
	const levels = spec.path?.[0]?.levels;
	if (!levels?.length) return null;
	return levels.reduce((a, b) => b.h < a.h ? b : a);
}

/** The air's temperature (C) near the ground. @param {AtmosphereSpec | null | undefined} spec */
export function temperatureOf(spec) {
	if (!spec) return null;
	if ("temperatureC" in spec) return spec.temperatureC;
	return lowestLevel(spec)?.t ?? null;
}

/** Relative humidity (%) near the ground: as given, or from temperature and dew point (Magnus). @param {AtmosphereSpec | null | undefined} spec */
export function humidityOf(spec) {
	if (!spec) return null;
	if ("temperatureC" in spec) {
		if (spec.relativeHumidity != null) return spec.relativeHumidity;
		return spec.dewPointC != null ? magnusRh(spec.temperatureC, spec.dewPointC) : null;
	}
	const l = lowestLevel(spec);
	if (!l) return null;
	if (l.rh != null) return l.rh;
	return l.td != null ? magnusRh(l.t, l.td) : null;
}

function magnusRh(/** @type {number} */ tC, /** @type {number} */ tdC) {
	return 100 * Math.exp(17.625 * tdC / (243.04 + tdC)) / Math.exp(17.625 * tC / (243.04 + tC));
}

/** To the nearest step of a 5% ratio (0.01 at the least): stable keys, below what the eye can tell apart. */
function roundLog(/** @type {number} */ x) {
	if (x < 0.01) return 0.01;
	const step = Math.log(1.05);
	return Math.round(Math.exp(Math.round(Math.log(x) / step) * step) * 1000) / 1000;
}
