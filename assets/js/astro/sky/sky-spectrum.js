// @ts-check
/**
 * sky-spectrum.js
 *
 * The colour of the sky's light in any direction, worked out wavelength by wavelength (400-700 nm, every 20 nm)
 * through a round Earth's air:
 *
 *   the air        its molecules (Rayleigh, ~lambda^-4: the blue), with the U.S. Standard Atmosphere's (1976)
 *                  temperatures from the day's at the ground, so the cold stratosphere is as thin as it is
 *   the haze       Mie: the day's aerosol optical depth at 550 nm, its colour (Angstrom exponent), how much it
 *                  scatters forward (Henyey-Greenstein g) and how much it absorbs (single-scattering albedo at
 *                  440 and 670 nm); in three layers: the boundary layer from the ground up on the day's scale
 *                  height, the free troposphere above (30%, ~2.7 km), and the stratosphere's thin background
 *                  (the AFGL / MODTRAN profile, Shettle 1989), still sunlit long after the low air is in shadow
 *   the ozone      the AFGL profile (peak ~22 km) scaled to the day's total; its Chappuis band takes out orange
 *                  and yellow: little by day, but the twilight's grazing light crosses so much of it that it
 *                  makes the blue hour
 *   the shadow     air the Sun no longer reaches is lit only by the rest of the sky: the twilight's colours
 *                  and the Earth's shadow rising in the west come out by themselves
 *   many scatterings  after S. Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering
 *                  Technique" (Eurographics 2020): at every height and Sun angle, the light reaching that air from
 *                  all around after one scattering (the lit ground's included). Each higher order is gathered the
 *                  same way from the order before where it was scattered, so light scattered high in the still
 *                  sunlit air reaches the shadowed air below, as in the deep twilight it does; five orders, then
 *                  a geometric tail. Unlike Hillaire's, not taken as even all around: kept as its first three
 *                  Legendre terms and scattered on with the molecules' and the haze's own phase functions (the
 *                  twilight's shadowed air is lit from one side, and passes that light on mostly forward); and the
 *                  second order gathered over directions crowded toward the horizon, where the twilight's sunlit
 *                  layer is. It depends only on the air, not on the Sun's place: worked out once per air
 *                  (SkySpectrum.of keeps the last few) and looked up.
 *
 * Checked against libRadtran 2.0.6 (MYSTIC, spherical; 60 to 102 degrees from the zenith, three hazes): daylight
 * and the sunrise mostly within 10-25% and 0.02 in xy; twilight to 9 degrees down mostly within 0.6-1.4 times;
 * 12 degrees down mostly within 0.6-1.3 (the glow low toward the Sun at 0.4-0.7). See
 * _tests/sky/sky-reference.test.js.
 *
 * Gives luminance in cd/m^2 and CIE XYZ. Pure: no DOM, so the sky worker, the page and the tests share it.
 */

/**
 * The air as the spectrum needs it.
 * @typedef {{ aod: number, temperatureC: number, elevationM: number, hazeScaleM?: number, angstrom?: number,
 *             g?: number, albedoBlue?: number, albedoRed?: number, ozoneDu?: number }} Optics
 *   aod: the haze's optical depth at 550 nm; temperatureC: the air's at the ground; elevationM: the observer's
 *   height above sea level; hazeScaleM: the boundary layer haze's scale height (m); angstrom: its Angstrom
 *   exponent; g: its asymmetry; albedoBlue / albedoRed: its single-scattering albedo at 440 / 670 nm;
 *   ozoneDu: the total ozone (Dobson units).
 */

const PI = Math.PI;
const R = 6_371_000;
/** the air's top: high enough that its thin last layers still catch the deep twilight's light */
const TOP = R + 100_000;
const RHO_STEP_M = 100;
const N_PROFILE = Math.floor((TOP - R) / RHO_STEP_M) + 1;
/** the ground's reflectance (land on average) */
const GROUND_ALBEDO = 0.15;
const PU = 1 / (4 * PI);
/** 683 lm/W times the 20 nm step: the sums to cd/m^2 */
const LUMEN = 683 * 20;
/** a Dobson unit (molecules per cm^2) */
const DOBSON_CM2 = 2.687e16;

/** steps along a line of sight */
const NV = 24;
/** the path-to-the-Sun table: heights x Sun angles */
const NH = 48, NM = 160, MU_MIN = -0.5;
/** the multiple-scattering table: heights x Sun angles; steps along each of the directions around a point */
const NHM = 12, NMM = 48, NS = 16;
/** the least multiple-scattered light kept (W m^-2 sr^-1 nm^-1): far below a starlit sky's */
const MS_FLOOR = 1e-30;
/** the orders of scattering gathered one by one (the rest as a series) */
const MS_ORDERS = 5;
/**
 * The way the many-times-scattered light comes from, per table entry, relative to its mean radiance: its dipole
 * (x, z) and its second moments (xx, yy, zz, xz) in the point's frame (z up, x toward the Sun's side). The rest
 * (y, xy, yz) is nothing by symmetry: the Sun is in the x-z plane.
 */
const FIELD_TERMS = 6;
const SPHERE_N = 36;
/** the second order's directions: elevations x azimuths over half the sphere */
const FINE_ELEVATIONS = 12, FINE_AZIMUTHS = 6;

/** wavelengths (nm) */
const L = Array.from({ length: 16 }, (_, i) => 400 + 20 * i);
const NL = L.length;
/** the Sun's spectrum above the air (W m^-2 nm^-1, roughly as ASTM E-490, at 20 nm steps) */
const SOLAR = [1.69, 1.75, 1.80, 2.05, 2.03, 1.92, 1.83, 1.86, 1.80, 1.77, 1.74, 1.67, 1.60, 1.51, 1.48, 1.42];
/** ozone's absorption cross-section (cm^2): the Chappuis band, peaking at ~5e-21 near 600 nm, rounded */
const OZONE_XS = [0.01e-21, 0.06e-21, 0.2e-21, 0.4e-21, 0.85e-21, 1.5e-21, 2.3e-21, 3.0e-21,
	3.9e-21, 4.6e-21, 5.1e-21, 4.6e-21, 3.4e-21, 2.3e-21, 1.7e-21, 1.2e-21];
/** CIE 1931 2-degree colour matching functions */
const CIE_X = [0.01431, 0.13438, 0.34828, 0.29080, 0.09564, 0.00490, 0.06327, 0.29040, 0.59450, 0.91630, 1.06220, 0.85445, 0.44790, 0.16490, 0.04677, 0.01136];
const CIE_Y = [0.000396, 0.004, 0.023, 0.060, 0.13902, 0.323, 0.710, 0.954, 0.995, 0.870, 0.631, 0.381, 0.175, 0.061, 0.017, 0.004102];
const CIE_Z = [0.06785, 0.6456, 1.74706, 1.6692, 0.81295, 0.272, 0.07825, 0.0203, 0.0039, 0.00165, 0.0008, 0.00019, 0.00002, 0, 0, 0];

/** the Moon's colour against the Sun's: reflectance ~ wavelength, scaled to keep the V band's (photopic) light */
const MOON_TINT = (() => {
	const t = L.map(l => l / 550);
	let a = 0, b = 0;
	for (let l = 0; l < NL; l++) { a += SOLAR[l] * CIE_Y[l]; b += SOLAR[l] * t[l] * CIE_Y[l]; }
	return t.map(x => x * a / b);
})();

/**
 * The ozone's density by height, relative to its peak, every 2 km from 0 to 60 km: the U.S. Standard Atmosphere's
 * (AFGL) profile, peaking at ~22 km, a little in the troposphere and a tail to ~45 km (the deep twilight's light
 * grazes through it). OZONE_THICKNESS_M: its column, in metres of peak density.
 */
const OZONE_PROFILE = [0.138, 0.138, 0.118, 0.115, 0.133, 0.231, 0.410, 0.487, 0.615, 0.820, 0.974,
	1.000, 0.923, 0.791, 0.638, 0.513, 0.407, 0.321, 0.248, 0.183, 0.124, 0.084, 0.056, 0.036, 0.022, 0.014, 0.010, 0.006,
	0.004, 0.003, 0.001];
const OZONE_THICKNESS_M = 18_988;
/** @param {number} h */
function ozone(h) {
	const f = h / 2_000;
	if (f <= 0) return OZONE_PROFILE[0];
	const i = Math.floor(f);
	if (i >= OZONE_PROFILE.length - 1) return 0;
	return OZONE_PROFILE[i] + (OZONE_PROFILE[i + 1] - OZONE_PROFILE[i]) * (f - i);
}

/**
 * The haze above the troposphere (extinction at 550 nm, per km, by height in km): the stratosphere's background
 * layer (the Junge layer, with no volcano adding to it; ~0.007 in all) and the upper atmosphere's thin dust, as
 * the AFGL / MODTRAN standard profiles (Shettle 1989, spring-summer) have them. The same every day.
 */
const STRATOSPHERE_KM = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 30, 35, 40, 45, 50, 70, 100];
const STRATOSPHERE_EXT = [0, 7.99e-4, 6.41e-4, 5.17e-4, 4.42e-4, 3.95e-4, 3.82e-4, 4.25e-4, 5.20e-4,
	5.81e-4, 5.89e-4, 5.02e-4, 4.20e-4, 3.00e-4, 1.98e-4, 1.31e-4, 3.32e-5, 1.64e-5, 7.99e-6, 4.01e-6, 2.10e-6, 1.60e-7, 1e-9];
/** the free troposphere's share of the haze above the boundary layer, and its scale height (m) */
const FREE_TROPOSPHERE_SHARE = 0.3;
const FREE_TROPOSPHERE_SCALE_M = 2_700;

/** the stratosphere's haze (per m) at height h (m): straight between the table's heights, exponential above 25 km */
function stratosphere(/** @type {number} */ h) {
	const km = h / 1000;
	if (km <= STRATOSPHERE_KM[0] || km >= STRATOSPHERE_KM[STRATOSPHERE_KM.length - 1]) return 0;
	let i = 0;
	while (STRATOSPHERE_KM[i + 1] < km) i++;
	const f = (km - STRATOSPHERE_KM[i]) / (STRATOSPHERE_KM[i + 1] - STRATOSPHERE_KM[i]);
	const a = STRATOSPHERE_EXT[i], b = STRATOSPHERE_EXT[i + 1];
	return (km > 25 && a > 0 && b > 0 ? a * (b / a) ** f : a + (b - a) * f) / 1000;
}

/**
 * The air's density with height (relative to sea level's), as the U.S. Standard Atmosphere (1976) has its
 * temperature (falling 6.5 K/km from the day's to the tropopause at -56.5 C, then the stratosphere's and
 * mesosphere's layers) and the barometric law; scaled so its column is the standard one (8 km of sea-level air,
 * the Rayleigh optical depth's). @param {number} temperatureC @param {number} elevationM
 */
function densityProfile(temperatureC, elevationM) {
	const t0 = temperatureC + 273.15 + 0.0065 * Math.max(0, elevationM);   // at sea level
	const trop = Math.max(1, (t0 - 216.65) / 6.5);
	const temperature = (/** @type {number} */ hKm) =>
		hKm < trop ? t0 - 6.5 * hKm
			: hKm < 20 ? 216.65
				: hKm < 32 ? 216.65 + (hKm - 20)
					: hKm < 47 ? 228.65 + 2.8 * (hKm - 32)
						: hKm < 51 ? 270.65
							: hKm < 71 ? 270.65 - 2.8 * (hKm - 51)
								: hKm < 86 ? 214.65 - 2 * (hKm - 71)
									: 184.65;
	const out = new Float64Array(N_PROFILE);
	// d ln(rho) / dh = -(g M / (R T) + d ln T / dh)
	let lnRho = 0, tPrev = temperature(0);
	out[0] = 1;
	for (let i = 1; i < N_PROFILE; i++) {
		const t = temperature(i * RHO_STEP_M / 1000);
		lnRho += -(0.0341632 / ((t + tPrev) / 2)) * RHO_STEP_M - Math.log(t / tPrev);
		out[i] = Math.exp(lnRho);
		tPrev = t;
	}
	let column = 0;
	for (let i = 0; i < N_PROFILE - 1; i++) column += (out[i] + out[i + 1]) / 2 * RHO_STEP_M;
	const k = 8000 / column;
	for (let i = 0; i < N_PROFILE; i++) out[i] *= k;
	return out;
}

/**
 * Where the haze is, by height above sea level (per m; its column is 1): most in the boundary layer, falling off
 * from the ground on the day's scale height; 30% of the rest in the free troposphere; the stratosphere's
 * background on top (at most half the day's haze, for the very clearest air).
 * @param {number} aod @param {number} scaleM @param {number} elevationM
 */
function hazeProfile(aod, scaleM, elevationM) {
	const ground = Math.max(0, elevationM);
	const strat = new Float64Array(N_PROFILE);
	for (let i = 0; i < N_PROFILE; i++) strat[i] = stratosphere(i * RHO_STEP_M);
	let stratAod = 0;
	for (let i = 0; i < N_PROFILE - 1; i++) stratAod += (strat[i] + strat[i + 1]) / 2 * RHO_STEP_M;
	const s = aod <= 0 ? 0 : Math.min(0.5, stratAod / aod);
	const ft = (1 - s) * FREE_TROPOSPHERE_SHARE;
	const bl = 1 - s - ft;
	const out = new Float64Array(N_PROFILE);
	for (let i = 0; i < N_PROFILE; i++) {
		const above = i * RHO_STEP_M - ground;
		let v = stratAod > 0 ? s * strat[i] / stratAod : 0;
		if (above >= 0) v += bl * Math.exp(-above / scaleM) / scaleM + ft * Math.exp(-above / FREE_TROPOSPHERE_SCALE_M) / FREE_TROPOSPHERE_SCALE_M;
		out[i] = v;
	}
	return out;
}

/** a profile's value at height h (m above sea level), straight between its 100 m steps */
function profileAt(/** @type {Float64Array} */ p, /** @type {number} */ h) {
	const f = Math.min(Math.max(h, 0), TOP - R - 1) / RHO_STEP_M;
	const i = f | 0;
	return p[i] + (p[i + 1] - p[i]) * (f - i);
}

const hOf = (/** @type {number} */ i) => { const u = i / (NH - 1); return u * u * (TOP - R); };
const hIndex = (/** @type {number} */ h) => Math.sqrt(h / (TOP - R)) * (NH - 1);
const muOf = (/** @type {number} */ j) => MU_MIN + (1 - MU_MIN) * j / (NM - 1);
const hOfMs = (/** @type {number} */ i) => { const u = i / (NHM - 1); return u * u * (TOP - R); };
/**
 * @typedef {{ d: number[][], w: number[] }} Directions  directions around a point and the share of the sphere each
 *   stands for (summing to 1)
 */
/** directions spread evenly over the sphere (a Fibonacci lattice): for the third order up, lit from all around */
/** @type {Directions} */
const SPHERE = {
	d: Array.from({ length: SPHERE_N }, (_, i) => {
		const z = 1 - 2 * (i + 0.5) / SPHERE_N;
		const ph = i * PI * (3 - Math.sqrt(5));
		const s = Math.sqrt(1 - z * z);
		return [s * Math.cos(ph), s * Math.sin(ph), z];
	}),
	w: Array(SPHERE_N).fill(1 / SPHERE_N),
};
/**
 * For the second order: sunlight scattered once comes, in the twilight, from a thin sunlit layer seen just over the
 * horizon toward the Sun, which an even spread of directions mostly misses (with 36 even ones the sky 9-12 degrees
 * down came out 2-5 times too dark). So the elevations crowd toward the horizon (their sines as the signed square of
 * an even spread), the azimuths are even, and only the Sun's side of the x-z plane is gathered: the light is the same
 * mirrored across it (each direction stands for both).
 */
/** @type {Directions} */
const FINE = (() => {
	/** @type {Directions} */
	const out = { d: [], w: [] };
	for (let i = 0; i < FINE_ELEVATIONS; i++) {
		const t0 = -1 + 2 * i / FINE_ELEVATIONS, t1 = -1 + 2 * (i + 1) / FINE_ELEVATIONS, t = (t0 + t1) / 2;
		const sinOf = (/** @type {number} */ u) => Math.sign(u) * u * u;
		const z = sinOf(t), band = (sinOf(t1) - sinOf(t0)) / 2;   // this band's share of the sphere
		const s = Math.sqrt(1 - z * z);
		for (let j = 0; j < FINE_AZIMUTHS; j++) {
			const ph = PI * (j + 0.5) / FINE_AZIMUTHS;
			out.d.push([s * Math.cos(ph), s * Math.sin(ph), z]);
			out.w.push(band / FINE_AZIMUTHS);
		}
	}
	return out;
})();

/** The defaults of an Optics' optional parts: a typical continental haze, 300 DU of ozone. */
const OPTICS_DEFAULTS = { hazeScaleM: 1_200, angstrom: 1.3, g: 0.76, albedoBlue: 0.9, albedoRed: 0.9, ozoneDu: 300 };

/** How many airs' tables are kept: the horizon view goes between a day's sunrise and sunset air (and back). */
const KEPT = 4;
/** @type {Map<string, SkySpectrum>} */
const kept = new Map();

/**
 * An order's light by cell and wavelength, FIELD_STRIDE numbers each: the mean radiance, then the FIELD_TERMS (not
 * relative: as gathered).
 * @typedef {Float64Array} Field
 */
const FIELD_STRIDE = 1 + FIELD_TERMS;

/**
 * @typedef {{ dirs: Directions, cx: Float64Array, cy: Float64Array, cz: Float64Array, h: Float64Array, scR: Float64Array,
 *             scM: Float64Array, ground: Uint8Array, gx: Float64Array, gz: Float64Array, tg: Float64Array }} Around
 *   The air around one height of the multiple-scattering table, along each of SPHERE's directions: at each step
 *   its up direction (x and z give the Sun's angle there for any Sun in the x-z plane; with y, the way the light
 *   there leaves toward here), its height, and how much its molecules and its haze scatter toward here, dimmed on
 *   the way (per wavelength); where a direction meets the ground, the same for the ground. None of it depends on
 *   the Sun: every Sun angle and every order uses the same.
 */

export class SkySpectrum {
	/**
	 * The tables for an air (the last few are kept: the air changes far less often than the Sun moves).
	 * @param {Optics} optics
	 */
	static of(optics) {
		const o = { ...OPTICS_DEFAULTS, ...optics };
		const key = JSON.stringify([o.aod, o.temperatureC, o.elevationM, o.hazeScaleM, o.angstrom, o.g, o.albedoBlue, o.albedoRed, o.ozoneDu]);
		let s = kept.get(key);
		if (s) { kept.delete(key); kept.set(key, s); return s; }
		s = new SkySpectrum(o);
		kept.set(key, s);
		while (kept.size > KEPT) kept.delete(/** @type {string} */ (kept.keys().next().value));
		return s;
	}

	/** whether SkySpectrum.of would build new tables for this air (for the worker's timing) @param {Optics} optics */
	static has(optics) {
		const o = { ...OPTICS_DEFAULTS, ...optics };
		return kept.has(JSON.stringify([o.aod, o.temperatureC, o.elevationM, o.hazeScaleM, o.angstrom, o.g, o.albedoBlue, o.albedoRed, o.ozoneDu]));
	}

	/** @param {Required<Optics>} o (use SkySpectrum.of: it keeps the tables) */
	constructor(o) {
		this.r0 = R + Math.max(0, o.elevationM);
		/** the air's density (relative to sea level's) every RHO_STEP_M */
		this.rho = densityProfile(o.temperatureC, o.elevationM);
		/** the haze's (per m; its column is 1) */
		this.haze = hazeProfile(o.aod, o.hazeScaleM, o.elevationM);
		this.g = o.g;
		this.betaR = new Float64Array(NL);
		this.betaMe = new Float64Array(NL);
		this.betaMs = new Float64Array(NL);
		this.betaO = new Float64Array(NL);
		for (let l = 0; l < NL; l++) {
			this.betaR[l] = 0.0088 * (L[l] / 1000) ** -4.05 / 8000;   // per m at sea level
			this.betaMe[l] = Math.max(0, o.aod) * (L[l] / 550) ** -o.angstrom;
			const f = Math.min(1, Math.max(0, (L[l] - 440) / (670 - 440)));
			this.betaMs[l] = (o.albedoBlue + (o.albedoRed - o.albedoBlue) * f) * this.betaMe[l];
			this.betaO[l] = OZONE_XS[l] * o.ozoneDu * DOBSON_CM2 / OZONE_THICKNESS_M;
		}
		// to the top of the air toward the Sun, from height h with the Sun at cos mu from the zenith: the path through
		// each kind of air (m of sea-level-dense air); NaN: the Sun is below that point's horizon
		this.lutR = new Float32Array(NH * NM);
		this.lutM = new Float32Array(NH * NM);
		this.lutO = new Float32Array(NH * NM);
		for (let i = 0; i < NH; i++) {
			const h = hOf(i), r = R + h;
			for (let j = 0; j < NM; j++) {
				const mu = muOf(j), k = i * NM + j;
				if (mu < 0 && r * Math.sqrt(1 - mu * mu) < R) { this.lutR[k] = NaN; continue; }
				const b = r * mu;
				const len = -b + Math.sqrt(b * b - (r * r - TOP * TOP));
				const n = 96, ds = len / n;
				let dR = 0, dM = 0, dO = 0;
				for (let s = 0; s < n; s++) {
					const t = (s + 0.5) * ds;
					const hs = Math.sqrt(r * r + t * t + 2 * r * t * mu) - R;
					dR += profileAt(this.rho, hs) * ds; dM += profileAt(this.haze, hs) * ds; dO += ozone(hs) * ds;
				}
				this.lutR[k] = dR; this.lutM[k] = dM; this.lutO[k] = dO;
			}
		}
		/** the light scattered more than once, by height, Sun angle and wavelength: its mean radiance (ln) */
		this.ms = new Float32Array(NHM * NMM * NL);
		/** and the way it comes from, relative to the mean: FIELD_TERMS per entry (see buildMultipleScattering) */
		this.msDir = new Float32Array(NHM * NMM * NL * FIELD_TERMS);
		this.buildMultipleScattering();
	}

	/**
	 * The table of light scattered more than once: at height h with the Sun at cos mu from the zenith, the light
	 * reaching that air from all around, from every order from the second up. The second is Hillaire's (sunlight
	 * scattered once, toward here, from all around, plus the lit ground's), but scattered with the molecules' and
	 * the haze's own phase functions rather than evenly; each higher order is gathered the same way from the one
	 * before, looked up where it was scattered; the orders past the last gathered are a geometric series of the
	 * last two.
	 *
	 * Not only how much light, but from where: in the deep twilight the air in the Earth's shadow is lit from one
	 * side, by the still sunlit air toward the Sun, and passes that light on mostly forward (the haze strongly, the
	 * molecules 1.5 times as much as sideways). Taken as even all around (Hillaire's simplification, harmless by
	 * day) the sky above the glow came out 3-6 times too dark against libRadtran. So the light around each point is
	 * kept as its first three Legendre terms (the mean, the dipole and the quadrupole, in the frame of the point's
	 * up and the Sun's side), and each scattering takes from them by the Funk-Hecke theorem: a phase function whose
	 * Legendre moments are chi_l passes on chi_l of the l-th term. The molecules' (Rayleigh) are 1, 0, 0.1; the
	 * haze's (Henyey-Greenstein) 1, g, g^2.
	 */
	buildMultipleScattering() {
		const size = NHM * NMM * NL;
		const total = new Float64Array(size * FIELD_STRIDE);
		/** @type {Field | null} */
		let cur = null, prev = null;
		const fine = Array.from({ length: NHM }, (_, i) => this.around(i, FINE));
		const even = Array.from({ length: NHM }, (_, i) => this.around(i, SPHERE));
		for (let order = 2; order <= MS_ORDERS; order++) {
			const next = new Float64Array(size * FIELD_STRIDE);
			this.gather(cur, next, order === 2 ? fine : even);
			for (let k = 0; k < next.length; k++) total[k] += next[k];
			prev = cur; cur = next;
		}
		const c = /** @type {Field} */ (cur), p = /** @type {Field} */ (prev);
		for (let k = 0; k < size; k++) {
			const b = k * FIELD_STRIDE;
			const q = p[b] > 0 ? Math.min(0.9, Math.max(0, c[b] / p[b])) : 0;
			const tail = q / (1 - q);
			for (let j = 0; j < FIELD_STRIDE; j++) total[b + j] += c[b + j] * tail;
			// kept as a logarithm: across the Earth's shadow it falls by orders of magnitude within a cell, which a
			// straight interpolation would overstate; the way it comes from relative to it, which stays in bounds
			const l0 = total[b];
			this.ms[k] = Math.log(Math.max(l0, MS_FLOOR));
			for (let j = 0; j < FIELD_TERMS; j++)
				this.msDir[k * FIELD_TERMS + j] = l0 > MS_FLOOR ? total[b + 1 + j] / l0 : (j >= 2 && j <= 4 ? 1 / 3 : 0);
		}
	}

	/** @param {number} i @param {Directions} dirs @returns {Around} */
	around(i, dirs) {
		const r = R + hOfMs(i);
		const nd = dirs.d.length, n = nd * NS;
		const cx = new Float64Array(n), cy = new Float64Array(n), cz = new Float64Array(n), hs = new Float64Array(n);
		const scR = new Float64Array(n * NL), scM = new Float64Array(n * NL);
		const ground = new Uint8Array(nd), gx = new Float64Array(nd), gz = new Float64Array(nd);
		const tg = new Float64Array(nd * NL);
		const { betaR, betaMe, betaMs, betaO } = this;
		for (let di = 0; di < nd; di++) {
			const d = dirs.d[di];
			const b = r * d[2];
			const disc = b * b - (r * r - R * R);
			const hitsGround = d[2] < 0 && disc >= 0;
			const len = hitsGround ? -b - Math.sqrt(disc) : -b + Math.sqrt(b * b - (r * r - TOP * TOP));
			const ds = len / NS;
			let vR = 0, vM = 0, vO = 0;
			for (let s = 0; s < NS; s++) {
				const t = (s + 0.5) * ds;
				const px = d[0] * t, py = d[1] * t, pz = r + d[2] * t;
				const ry = Math.sqrt(px * px + py * py + pz * pz);
				const h = ry - R;
				const rhoR = profileAt(this.rho, h), rhoM = profileAt(this.haze, h), rhoO = ozone(h);
				const aR = vR + rhoR * ds / 2, aM = vM + rhoM * ds / 2, aO = vO + rhoO * ds / 2;
				vR += rhoR * ds; vM += rhoM * ds; vO += rhoO * ds;
				const k = di * NS + s;
				cx[k] = px / ry; cy[k] = py / ry; cz[k] = pz / ry; hs[k] = h;
				for (let l = 0; l < NL; l++) {
					const t = Math.exp(-(betaR[l] * aR + betaMe[l] * aM + betaO[l] * aO)) * ds;
					scR[k * NL + l] = betaR[l] * rhoR * t;
					scM[k * NL + l] = betaMs[l] * rhoM * t;
				}
			}
			if (hitsGround) {
				const px = d[0] * len, py = d[1] * len, pz = r + d[2] * len;
				const rg = Math.sqrt(px * px + py * py + pz * pz);
				ground[di] = 1; gx[di] = px / rg; gz[di] = pz / rg;
				for (let l = 0; l < NL; l++) tg[di * NL + l] = Math.exp(-(betaR[l] * vR + betaMe[l] * vM + betaO[l] * vO));
			}
		}
		return { dirs, cx, cy, cz, h: hs, scR, scM, ground, gx, gz, tg };
	}

	/**
	 * One order of scattering into out (by cell and wavelength: the light reaching that air, as its mean and the
	 * way it comes from): from sunlight scattered once (src null) or from the previous order's light src, scattered
	 * by the molecules' and the haze's phase functions; plus the ground's reflection of either (a Lambertian ground
	 * under a sky of mean radiance J and dipole m: pi (J + 2 m_up)).
	 * @param {Field | null} src @param {Field} out @param {Around[]} arounds
	 */
	gather(src, out, arounds) {
		const { betaR, betaMe, betaO, g } = this;
		const g2 = g * g;
		const sp = new Float64Array(3), w = new Float64Array(4), v = new Float64Array(3);
		const dirs = arounds[0].dirs, nd = dirs.d.length;
		const ld = new Float64Array(nd * NL), acc = new Float64Array(NL * FIELD_STRIDE);
		const row = NMM * NL, S = FIELD_STRIDE;
		for (let cell = 0; cell < NHM * NMM; cell++) {
			const a = arounds[(cell / NMM) | 0];
			const mu = -1 + 2 * (cell % NMM) / (NMM - 1);
			const sx = Math.sqrt(Math.max(0, 1 - mu * mu)), sz = mu;
			ld.fill(0);
			for (let di = 0; di < nd; di++) {
				const d = dirs.d[di], o = di * NL;
				// sunlight scattered once toward here: the angle between the Sun and this direction
				const cosSun = d[0] * sx + d[2] * sz;
				const phR = 3 / (16 * PI) * (1 + cosSun * cosSun);
				const phM = (1 - g2) / (4 * PI * (1 + g2 - 2 * g * cosSun) ** 1.5);
				for (let s = 0; s < NS; s++) {
					const k = di * NS + s, q = k * NL;
					const ux = a.cx[k], uz = a.cz[k];
					const muP = ux * sx + uz * sz;
					const h = a.h[k];
					if (src == null) {
						const lit = this.sunPath(h, muP, sp);
						if (lit <= 0) continue;
						for (let l = 0; l < NL; l++)
							ld[o + l] += (a.scR[q + l] * phR + a.scM[q + l] * phM) * lit * Math.exp(-(betaR[l] * sp[0] + betaMe[l] * sp[1] + betaO[l] * sp[2])) * SOLAR[l];
						continue;
					}
					const c = msCorners(h, muP, w);
					// this direction in that point's frame (its up, and toward the Sun's side), as the weights of the
					// dipole and the second moments in the light's first and second Legendre terms toward here
					localDirection(d[0], d[1], d[2], ux, a.cy[k], uz, sx, 0, sz, muP, v);
					const e0 = 3 * v[0], e1 = 3 * v[2];
					const q0 = 7.5 * v[0] * v[0], q1 = 7.5 * v[1] * v[1], q2 = 7.5 * v[2] * v[2], q3 = 15 * v[0] * v[2];
					const b0 = c * S, b1 = (c + NL) * S, b2 = (c + row) * S, b3 = (c + row + NL) * S;
					for (let l = 0; l < NL; l++) {
						let l0 = 0, l1 = 0, l2 = 0;
						for (let n = 0; n < 4; n++) {
							const wt = w[n];
							if (wt === 0) continue;
							const b = (n === 0 ? b0 : n === 1 ? b1 : n === 2 ? b2 : b3) + l * S;
							l0 += wt * src[b];
							l1 += wt * (e0 * src[b + 1] + e1 * src[b + 2]);
							l2 += wt * (q0 * src[b + 3] + q1 * src[b + 4] + q2 * src[b + 5] + q3 * src[b + 6]);
						}
						if (l0 <= 0) continue;
						l2 -= 2.5 * l0;
						ld[o + l] += a.scR[q + l] * Math.max(0, l0 + 0.1 * l2) + a.scM[q + l] * Math.max(0, l0 + g * l1 + g2 * l2);
					}
				}
				if (!a.ground[di]) continue;
				const muG = a.gx[di] * sx + a.gz[di] * sz;
				if (src == null) {
					const lit = muG > 0 ? this.sunPath(0, muG, sp) : 0;
					if (lit > 0) for (let l = 0; l < NL; l++)
						ld[o + l] += a.tg[o + l] * lit * Math.exp(-(betaR[l] * sp[0] + betaMe[l] * sp[1] + betaO[l] * sp[2])) * SOLAR[l] * muG * GROUND_ALBEDO / PI;
				} else {
					const c = msCorners(0, muG, w);
					for (let l = 0; l < NL; l++) {
						let e = 0;
						for (let n = 0; n < 4; n++) {
							const b = (c + (n & 1 ? NL : 0) + (n & 2 ? row : 0) + l) * S;
							e += w[n] * (src[b] + 2 * src[b + 2]);
						}
						ld[o + l] += a.tg[o + l] * GROUND_ALBEDO * Math.max(0, e);
					}
				}
			}
			// the light all around, as its mean, dipole (x, z) and second moments (xx, yy, zz, xz)
			acc.fill(0);
			for (let di = 0; di < nd; di++) {
				const d = dirs.d[di], x = d[0], y = d[1], z = d[2], o = di * NL, wt = dirs.w[di];
				for (let l = 0; l < NL; l++) {
					const L = ld[o + l] * wt;
					if (L === 0) continue;
					const b = l * S;
					acc[b] += L;
					acc[b + 1] += L * x; acc[b + 2] += L * z;
					acc[b + 3] += L * x * x; acc[b + 4] += L * y * y; acc[b + 5] += L * z * z; acc[b + 6] += L * x * z;
				}
			}
			out.set(acc, cell * NL * S);
		}
	}

	/**
	 * The path to the Sun from height h with the Sun at cos mu from the zenith, bilinear in the table, into out;
	 * returns how much of the point is lit (the lit corners' share: the shadow's edge fades rather than stepping).
	 * @param {number} h @param {number} mu @param {Float64Array} out
	 */
	sunPath(h, mu, out) {
		const fi = hIndex(Math.min(Math.max(h, 0), TOP - R));
		const fj = (mu - MU_MIN) / (1 - MU_MIN) * (NM - 1);
		if (fj < 0) return 0;
		const i = Math.min(fi | 0, NH - 2), j = Math.min(fj | 0, NM - 2);
		const a = fi - i, c = Math.min(fj - j, 1);
		let wSum = 0;
		out[0] = 0; out[1] = 0; out[2] = 0;
		for (let di = 0; di <= 1; di++) for (let dj = 0; dj <= 1; dj++) {
			const k = (i + di) * NM + j + dj;
			if (Number.isNaN(this.lutR[k])) continue;
			const wt = (di === 0 ? 1 - a : a) * (dj === 0 ? 1 - c : c);
			out[0] += wt * this.lutR[k]; out[1] += wt * this.lutM[k]; out[2] += wt * this.lutO[k]; wSum += wt;
		}
		if (wSum <= 0) return 0;
		out[0] /= wSum; out[1] /= wSum; out[2] /= wSum;
		return wSum;
	}

	/**
	 * The light from direction d (unit, east-north-up; below the horizon: as far above it) with the Sun toward sun,
	 * as CIE XYZ, Y in cd/m^2. @param {ArrayLike<number>} d @param {ArrayLike<number>} sun
	 */
	xyz(d, sun) { return toXyz(this.spectrum(d, sun)); }

	/**
	 * The same for moonlight: the Moon toward moon, its light share of the Sun's (V band); the Moon reflects red a
	 * little better than blue (its reflectance rises about in proportion to the wavelength).
	 * @param {ArrayLike<number>} d @param {ArrayLike<number>} moon @param {number} share
	 */
	moonXyz(d, moon, share) {
		const s = this.spectrum(d, moon);
		for (let l = 0; l < NL; l++) s[l] *= share * MOON_TINT[l];
		return toXyz(s);
	}

	/** @param {ArrayLike<number>} d0 @param {ArrayLike<number>} sun */
	spectrum(d0, sun) {
		const out = new Float64Array(NL);
		const dx = d0[0], dy = d0[1], dz = Math.abs(d0[2]);
		const r0 = this.r0, g = this.g;
		const b = r0 * dz;
		const len = -b + Math.sqrt(b * b - (r0 * r0 - TOP * TOP));
		const cosT = dx * sun[0] + dy * sun[1] + dz * sun[2];
		const pR = 3 / (16 * PI) * (1 + cosT * cosT);
		const pM = (1 - g * g) / (4 * PI * (1 + g * g - 2 * g * cosT) ** 1.5);
		const { betaR, betaMe, betaMs, betaO, ms, msDir } = this;
		const sp = new Float64Array(3), w = new Float64Array(4), v = new Float64Array(3);
		const row = NMM * NL;
		let vR = 0, vM = 0, vO = 0, prev = 0;
		for (let s = 1; s <= NV; s++) {
			// samples closer together near the eye, where the air is dense
			const u = s / NV;
			const t1 = len * u * u, ds = t1 - prev, t = prev + ds / 2;
			prev = t1;
			const px = dx * t, py = dy * t, pz = r0 + dz * t;
			const r = Math.sqrt(px * px + py * py + pz * pz);
			const h = r - R;
			const rhoR = profileAt(this.rho, h), rhoM = profileAt(this.haze, h), rhoO = ozone(h);
			// the view's path to the midpoint
			const aR = vR + rhoR * ds / 2, aM = vM + rhoM * ds / 2, aO = vO + rhoO * ds / 2;
			vR += rhoR * ds; vM += rhoM * ds; vO += rhoO * ds;
			const mu = (px * sun[0] + py * sun[1] + pz * sun[2]) / r;
			const lit = this.sunPath(h, mu, sp);
			const k = msCorners(h, mu, w);
			// the line of sight in this point's frame, for the way the many-times-scattered light comes from
			localDirection(dx, dy, dz, px / r, py / r, pz / r, sun[0], sun[1], sun[2], mu, v);
			const e0 = 3 * v[0], e1 = 3 * v[2];
			const q0 = 7.5 * v[0] * v[0], q1 = 7.5 * v[1] * v[1], q2 = 7.5 * v[2] * v[2], q3 = 15 * v[0] * v[2];
			for (let l = 0; l < NL; l++) {
				const tv = betaR[l] * aR + betaMe[l] * aM + betaO[l] * aO;
				if (tv > 50) continue;
				const e = Math.exp(-tv) * ds;
				const msL = Math.exp(w[0] * ms[k + l] + w[1] * ms[k + NL + l] + w[2] * ms[k + row + l] + w[3] * ms[k + row + NL + l]);
				let l1 = 0, l2 = -2.5;
				for (let n = 0; n < 4; n++) {
					const b = (k + (n & 1 ? NL : 0) + (n & 2 ? row : 0) + l) * FIELD_TERMS;
					l1 += w[n] * (e0 * msDir[b] + e1 * msDir[b + 1]);
					l2 += w[n] * (q0 * msDir[b + 2] + q1 * msDir[b + 3] + q2 * msDir[b + 4] + q3 * msDir[b + 5]);
				}
				let add = (betaR[l] * rhoR * Math.max(0, 1 + 0.1 * l2) + betaMs[l] * rhoM * Math.max(0, 1 + g * l1 + g * g * l2)) * msL;
				if (lit > 0) {
					const ts = betaR[l] * sp[0] + betaMe[l] * sp[1] + betaO[l] * sp[2];
					if (ts < 50) add += lit * SOLAR[l] * (betaR[l] * rhoR * pR + betaMs[l] * rhoM * pM) * Math.exp(-ts);
				}
				out[l] += add * e;
			}
		}
		return out;
	}
}

/**
 * A direction (x, y, z) in a point's own frame: z its up (ux, uy, uz), x toward the Sun's side (the Sun (sx, sy, sz)
 * is at cos mu from its up), y across, into out. Straight under or over the Sun any x will do (the light is the same
 * all round there).
 */
function localDirection(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ ux,
	/** @type {number} */ uy, /** @type {number} */ uz, /** @type {number} */ sx, /** @type {number} */ sy, /** @type {number} */ sz,
	/** @type {number} */ mu, /** @type {Float64Array} */ out) {
	let ax = sx - mu * ux, ay = sy - mu * uy, az = sz - mu * uz;
	let n = Math.sqrt(ax * ax + ay * ay + az * az);
	if (n < 1e-9) {
		// any horizontal direction there
		ax = uz; ay = 0; az = -ux; n = Math.sqrt(ax * ax + az * az);
		if (n < 1e-9) { ax = 1; ay = 0; az = 0; n = 1; }
	}
	ax /= n; ay /= n; az /= n;
	const bx = uy * az - uz * ay, by = uz * ax - ux * az, bz = ux * ay - uy * ax;
	out[0] = x * ax + y * ay + z * az; out[1] = x * bx + y * by + z * bz; out[2] = x * ux + y * uy + z * uz;
}

/** The multiple-scattering table's corner (its first wavelength's index) for h, mu; the bilinear weights into w. */
function msCorners(/** @type {number} */ h, /** @type {number} */ mu, /** @type {Float64Array} */ w) {
	const fi = Math.sqrt(Math.min(Math.max(h, 0), TOP - R) / (TOP - R)) * (NHM - 1);
	const fj = (Math.min(1, Math.max(-1, mu)) + 1) / 2 * (NMM - 1);
	const i = Math.min(fi | 0, NHM - 2), j = Math.min(fj | 0, NMM - 2);
	const a = fi - i, c = fj - j;
	w[0] = (1 - a) * (1 - c); w[1] = (1 - a) * c; w[2] = a * (1 - c); w[3] = a * c;
	return (i * NMM + j) * NL;
}

/** A spectrum at the model's wavelengths as CIE XYZ (Y in cd/m^2 for radiance in W m^-2 sr^-1 nm^-1). @param {ArrayLike<number>} s */
export function toXyz(s) {
	let X = 0, Y = 0, Z = 0;
	for (let l = 0; l < NL; l++) { X += s[l] * CIE_X[l]; Y += s[l] * CIE_Y[l]; Z += s[l] * CIE_Z[l]; }
	return [X * LUMEN, Y * LUMEN, Z * LUMEN];
}

/**
 * The colour (CIE xy) of lamplight as the sky glows with it: lamps of colour temperature lampK (as a black body),
 * scattered by the air (Rayleigh) and the haze (aod at 550 nm, Angstrom exponent) in proportion to each one's
 * optical depth: the blue is scattered more, so the glow is bluer than the lamps (~0.334 / 0.345 for 3500 K lamps
 * in typical air, against the lamps' own ~0.405 / 0.390).
 * @param {number} lampK @param {number} aod @param {number} angstrom @returns {[number, number]}
 */
export function skyglowXy(lampK, aod, angstrom) {
	const s = L.map(l => {
		const um = l / 1000;
		const planck = 1 / (um ** 5 * (Math.exp(14_388 / (um * lampK)) - 1));
		return planck * (0.0088 * um ** -4.05 + Math.max(0, aod) * (l / 550) ** -angstrom);
	});
	const c = toXyz(s), t = c[0] + c[1] + c[2];
	return [c[0] / t, c[1] / t];
}
