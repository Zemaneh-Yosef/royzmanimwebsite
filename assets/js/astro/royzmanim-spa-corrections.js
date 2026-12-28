// @ts-check
/**
 * royzmanim-spa-corrections.js
 *
 * Extends KosherJava's SPACalculator (kosher-zmanim, JavaScript port) with the accuracy corrections
 * discussed for ROYZmanim, plus the parts of Chaim Keller's ChaiTables (netzski6) model that hold up
 * physically. Usage:
 *
 *     import ROYSPACalculator, { monthlyClimate } from "./royzmanim-spa-corrections.js";
 *
 *     const calc = new ROYSPACalculator();                  // defaults = corrections 1-3 and 11 on
 *     calc.configureForLocation(geoLocation);               // sets the per-latitude Earth radius
 *     zmanimCalendar.setAstronomicalCalculator(calc);
 *
 *     // optional: real air instead of the 34.48' average (see 6)
 *     calc.setAtmosphereProvider(monthlyClimate({ minC: [...12 values], meanC: [...12 values] }));
 *
 *     // optional: visible sunrise / sunset over terrain (see 7)
 *     const ms = calc.getVisibleSunrise(date, geoLocation, horizonProfile);   // epoch ms, or NaN
 *
 * WHAT IT CHANGES (1-10 only the geometric 90 degree zenith, i.e. sunrise/sunset and anything defined from
 * them; depression-angle zmanim such as 16.1 degrees or 7.165 degrees are untouched, as in KosherJava;
 * 11, the Sun's position, applies to every time):
 *
 *  1. Refraction constant: 34.478885263888294' (Calendrical Calculations' value) instead of 34'. It is a
 *     convention for average air, not a law: within 0.0014' of Bennett's (1982) formula at 0 degrees
 *     (34.477534'), above the 33.0' of standard air ray traced (6) - an allowance for the colder, more
 *     stable air near the ground at dawn - and short of Minnaert's 35' observed average; real days scatter
 *     rise and set times by 1-2 minutes either way (Minnaert, Light and Colour, sec. 29). More refraction
 *     makes sunrise earlier: 34.48' instead of 34' brings it ~2.3-2.6 s earlier at sea level.
 *  2. Elevation model ('physical', default): replaces `refraction + acos(R / (R + h))` with the dip and
 *     horizon-ray refraction from Sweer's (1938) ray equations in a standard atmosphere. KosherJava's
 *     geometric dip is ~9% too large (52.9' against 48.4' at 755 m; it ignores terrestrial refraction) and its refraction is the value
 *     for a body at 0 degrees altitude, while the sea horizon seen from above is below that, where
 *     refraction is larger. At 800 m the old total depression was ~5.7' too shallow. Sea-level results
 *     are unchanged. Pass { elevationModel: 'kosherjava' } to get the original behaviour back.
 *  3. Earth radius: radius of curvature of the WGS84 ellipsoid along the line of sight (east-west by
 *     default) instead of a single mean radius. (ChaiTables uses 6356.766 km, the US Standard Atmosphere
 *     geopotential constant, which is not a radius of curvature; not ported.)
 *  4. (Removed: setHorizonAtmosphere(pressureMb, temperatureC). It first scaled by SPA's
 *     (P/1010)(283/(273+T)), about half as temperature-sensitive as the true horizon refraction (exponent
 *     ~1.68, see 6). For a constant atmosphere, use (6):
 *     setAtmosphereProvider(() => ({ temperatureC, pressureMb, heightM: 0 })).)
 *  5. Optional: setSolarRadiusKm(km). 695,700 km (IAU 2015) instead of the table's 696,000 km.
 *  6. Optional, from ChaiTables: ray-traced refraction for the actual air (setAtmosphereProvider).
 *     The provider is asked separately for sunrise and sunset, so it can return the morning minimum and
 *     the daytime mean temperature as ChaiTables does (monthlyClimate() builds such a provider from 12
 *     monthly WorldClim-style values). With a provider set, the 34.48' constant is NOT used: the whole
 *     horizon depression (dip + refraction) is ray traced through van der Werf's modified US1976
 *     atmosphere (his REF2023 program: standard lapse up to the US1976 tropopause temperature, the US1976
 *     layers above, Ciddor refractivity at 574 nm, gravity by latitude and height) anchored to the
 *     supplied temperature and pressure. It agrees with REF2023 to within 0.6" from -45 C to 35 C. In ISA
 *     air this gives 33.0' at sea level - Sweer's integral and the ray tracing used by ChaiTables give
 *     32.9' - and it reproduces van der Werf's scaling laws (T exponent 1.68, P exponent 1.09, falling
 *     with altitude) without curve fits.
 *     Note the 34.48' average implicitly assumes colder-than-ISA air; do not combine the two.
 *  7. Optional, from ChaiTables: visible sunrise/sunset over a horizon profile (getVisibleSunrise /
 *     getVisibleSunset). Profile points come from a DEM (distance + height) or are measured apparent
 *     angles. With weather-model air along the path (8), a DEM point's apparent elevation is the ray from
 *     the eye to it traced through the same air as the Sun's rays (terrainElevation). ChaiTables'
 *     one-curvature terrestrial refraction (-dn/dh x L / 2 at the endpoints' mean height) agrees within
 *     ~0.6 s of sunrise in smooth air, but missed by 10-60 s in synthetic inversion tests (October 2026
 *     review) and cannot see the air change along the path; it stays for one-temperature air (6), which
 *     has no inversion. The server sends, per azimuth, the highest terrain point under standard refraction
 *     and any other that would be highest in other air; the highest in the day's air is used. Where the air
 *     holds a duct (rays bending more sharply than the Earth curves), a ridge can show several images;
 *     the search for the highest is off by default (setTerrainImageSearch). The whole
 *     solar limb is tested against the profile, each point at its own azimuth (ChaiTables' 2022 limb-sampling
 *     fix, but exactly: _visibleEvent; 24 points around it came up to 2.9 s late), and the
 *     refraction for each point is ray traced at its own apparent altitude for the observer's height.
 *     The semidiameter is date-based (ChaiTables' visible branch uses a fixed 16').
 *
 *  8. Optional: air that varies along the path. A provider may return { path: [...] } - weather-model
 *     temperature profiles at several distances along the Sun's azimuth (see path-atmosphere.js and
 *     refraction-server) - instead of one temperature. Rays are then traced through that 2D field
 *     (Dormand-Prince 5(4) in the vertical plane of the azimuth, rayTracer; agrees with the 1D tracer to ~1-2" (~0.1 s) for uniform
 *     air). chainProviders(a, b, c) uses the first provider that has data.
 *     Sea surface layer (OFF by default, setSeaSurfaceLayer(true)): over water the lowest 2 m follow a
 *     neutral log profile in potential temperature from the water temperature to the 2 m air; rays below
 *     0.5 m (wave crests) count as blocked; over warm water the Sun is taken to vanish at the
 *     inferior-mirage vanishing line, not the sea edge. It omits stability corrections, and over water
 *     colder than the air the grazing ray's refraction through it is ill-conditioned (a sea-level eye's
 *     ray meets the wave line, and 0.2 K of sea temperature moved the elevated sunset by up to a minute),
 *     so it stays off for zmanim until it has been checked against observations. Off, the sea is a
 *     smooth surface at sea level under the weather model's air.
 *  9. Observers below sea level (Jordan Valley, Kinneret, Dead Sea). KosherJava's GeoLocation rejects
 *     negative elevations, so the visible sunrise takes the eye's real height separately (the server's
 *     HorizonSet points carry it; for a plain profile pass options.observerHeightM). Rays are then traced
 *     down to the basin floor instead of to sea level. Sea-level / elevated sunrise treat such an
 *     observer as at sea level (no sea horizon lies below them), as KosherJava's callers clamp anyway.
 * 10. Optional (OFF by default, setHumidity(true)): water vapour. Moist air bends visible light slightly
 *     less than dry air at the same pressure and temperature: refractivity (A P - B e) / T with
 *     B / A = 0.137 (Ciddor 1996 at 574 nm; e = vapour pressure), and moist air is lighter, so its
 *     pressure falls off more slowly with height (as in REF2023). Only
 *     data that carry humidity are affected: a single-temperature spec with dewPointC or
 *     relativeHumidity (vapour then falls off with a 2 km scale height, capped at saturation), or path
 *     profile levels with td (dew point, C) or rh (%). Without such data, or with it off, results are
 *     unchanged to the bit. Size: on the most humid mornings in the US (dew point ~24 C) sunrise comes
 *     ~2-2.5 s later and sunset ~2-2.5 s earlier than in dry air; at the world-record Persian Gulf dew
 *     points ~3-4 s, more when the moist air is a shallow layer over the sea. Elsewhere ~1 s or less.
 *     Small next to temperature profiles and terrain, hence off unless asked for.
 * 11. The Sun's apparent place, everywhere SPA uses it (sunrise, sunset, noon, twilight angles):
 *     - VSOP87D with 412 terms (vsop87-earth.js) instead of Meeus's 195-term Appendix III;
 *     - IAU 2000B nutation (nutation.js) instead of Meeus's 4-term series (off by up to 0.33");
 *     - the VSOP87 to FK5 correction (Meeus 32.3), which SPA leaves out;
 *     - IAU 2006 precession (equinox, obliquity) and sidereal time instead of IAU 1976 / 1982;
 *     - Delta-T from IERS measurements of the Earth's rotation (delta-t.js) instead of the Espenak-Meeus
 *       polynomial, which puts 2026 at 75.6 s against the measured 69.1 s;
 *     - the Earth's rotation from UT1 rather than the clock's UTC: UT1 - UTC = 32.184 s + leap seconds
 *       - Delta-T (ut1MinusUtc in delta-t.js), up to 0.9 s, so TT is UTC + 32.184 s + leap seconds exactly.
 *     Against JPL's DE421 over 2000-2050 the Sun's right ascension and declination are now within 0.08"
 *     (0.6" before) and the sidereal time within 0.005" (0.34" before). Zmanim move by under 0.1 s, mostly
 *     ~0.025 s earlier from Delta-T. setDeltaTOverride() still overrides Delta-T.
 *     The full place is computed once per day (0h UT) and interpolated between the five nearest days
 *     (Meeus 3.8), within 0.04 ms of computing it in full at every instant: 0.7 us a call against
 *     SPACalculator's 3.8 us, so sunrise is faster than before, not slower.
 *
 * 12. KosherJava's result cache: every setter here clears it, as KosherJava asks of a cacheable calculator, and
 *     sunrise / sunset are keyed also by the air the provider gives for the date and event. A provider that gets
 *     better data later, or ensembleTimes() swapping providers, can share one calculator without old times coming
 *     back. setUseApparentSolarRadius(false) uses the fixed radius.
 * 13. Elevated sunrise and sunset over a raised base (ON by default; setRefractionAtRealHeights(false) for the
 *     old behaviour). KosherJava's horizon setters (setHorizonElevationAtSunrise / AtSunset) give the height of
 *     the land the horizon lies on; the calculator is passed only the observer's height above it. Treating that
 *     land as if it were at sea level, in sea-level air, bends the Sun's light by its sea-level amount however
 *     high the land is: on a level plain at 1600 m the elevated sunset then came ~25 s after the visible sunset
 *     over the same plain, which this calculator already traces at the real heights. Now the horizon depression
 *     is traced from the eye at its real height down to the base at its own, as the visible sunrise does, in the
 *     same air: the provider's, or without one the ISA trace scaled so the sea-level horizon refraction is the
 *     34.48' (getRefraction()). Without a provider it is added to the Sweer model as a correction, the trace at
 *     the real heights minus the trace with the base at sea level, so a base at sea level (or no horizon
 *     elevation set) gives exactly the result of before. Sea-level sunrise / sunset are unchanged: whether they
 *     too should follow the ground's altitude is a separate question. On a high plain the elevated sunset can
 *     now come a little before the sea-level one (~25 s at Denver with the base at eye level): the air there
 *     bends the light less. Elevation-adjusted times use the GeoLocation's elevation as the eye's real height,
 *     so observers below sea level are still treated as at sea level (9).
 *     A provider's air without a heightM is taken at the observer's real height, not at the height above
 *     the base: before, a temperature with no height was put near sea level, at sea-level pressure.
 * 14. The base level itself (getBaseLevel, getBaseLevelFromSet): from the refraction server's baseCandidates,
 *     the land the horizon lies on with the mountains removed (its terrain_base.py: hills narrower than 80 km
 *     removed, dips narrower than 5 km filled), the calculator traces each candidate as the visible sunrise
 *     traces a horizon point, takes the one seen highest as the horizon, and returns the height of the level
 *     surface whose horizon is seen at that same angle in the same air. The eye is the person's own place and
 *     height; the candidates are the server's for that place and eye (/v1/base), else, while those can't be had,
 *     the area's vantage point nearest it (whose candidates were chosen for its own eye, and moved the times by
 *     up to ~2 minutes where the two differ in height, e.g. Beitar Illit's sunrise). ROYZmanim.js passes it to
 *     KosherJava's horizon setters (baseLevelDay there).
 * 15. Keller & Hall's dawn-inversion correction (visible sunrise option inversionCorrection: 15 s earlier when
 *     the night is longer than 13 h and the horizon at the Sun's azimuth is at most 0.01 deg apparent). The
 *     15 s is multiplied by a weight w in [0, 1] (ON by default; setInversionRamp(false) selects the hard
 *     switch above instead), w = ramp(night length, 12.5 h to 13.5 h) x ramp(horizon apparent altitude, +0.1 deg
 *     to -0.1 deg), each ramp linear (0 at its first end, 1 at its second), so the time moves by w x 15 s and no
 *     morning jumps by the full 15 s across a threshold. The option is ignored whenever the air for the event
 *     is a forecast or ERA5 path profile ({ path: [...] }, item 8), which already contains any inversion its model
 *     forecasts; a path whose source starts with "climatology" (the server's climatology) gets the rule;
 *     temperature-only air (monthlyClimate, NWS, a plain spec) and standard air (no provider) keep it.
 *     A sunrise in a forecast's air is a weighted average of the times that air gives as its most sharply bending steps are
 *     taken out one by one: the less a time moves when the forecast's corners are rounded, the more it counts
 *     (sunrise-rule.js). Where even that gives none, as the air holds every ray from the horizon, it is worked out in the
 *     place's average air (getAverageSunrise), and so with this rule.
 *
 * NOT ported from ChaiTables: its low-precision solar ephemeris (SPA is far better), the 6356.766 km
 * radius, the fixed 16' semidiameter, and the +/-15 s winter "inversion" cushion (a safety margin, not a
 * physical model - add your own margin on top if you want one).
 */

import { sunriseRule, GROUND_LIMIT } from './sunrise-rule.js';
import { SPACalculator, GeoLocation } from '../../libraries/kosherZmanim/kosher-zmanim.js';
import { GEOPOTENTIAL_R, gravityAtLatitude } from './geopotential.js';
import { nutation } from './nutation.js';
import { EARTH_L, EARTH_B, EARTH_R } from './vsop87-earth.js';
import { deltaT, ut1MinusUtc } from './delta-t.js';
import { specProblem, groundTemperature, anomalyProblem, report } from './atmosphere-guard.js';
import { eventSpots } from './event-spots.js';

export { gravityAtLatitude };

/** Seconds by which the inversion correction advances the sunrise (Keller & Hall 2022). */
const INVERSION_SECONDS = 15;
/**
 * Added to the longer night of a place's northernmost and southernmost points (_longestNight), hours: far more than the
 * points between differ by from the longitude or the air, and 0.75 s of the 15 on the ramp at most.
 */
const NIGHT_SPARE_HOURS = 0.05;
/** The refraction table's step above its refined lowest degree (RefractionLadder), deg */
const LADDER_STEP_DEG = 0.1;
/**
 * How far below a single ray's threshold (HorizonThresholds.thrFloor) the table's can lie, in degrees: the table
 * checks its interpolation to 1e-4 deg at the midpoints (RefractionLadder), and between them it was found off by up
 * to 4.2e-4 deg (four places, 25 points each, standard air and monthly air at -15, 10 and 30 C), so twenty times
 * that or more. It only decides which vantage
 * points are traced, never a time; it costs points within ~3 s of the best being traced (the Sun climbs at most
 * ~0.004 deg/s), which changes nothing but the work.
 */
const THRESHOLD_SLACK_DEG = 0.01;
/**
 * The steps (deg of apparent elevation) at which _cannotBeat takes single rays, each standing for the elevations up
 * to the next: finer costs more rays, coarser rules out fewer points. 0.02 deg is ~5 s of the Sun's climb, against
 * the minutes between the vantage points' times. Like THRESHOLD_SLACK_DEG it decides only which points are traced.
 */
const THRESHOLD_LEVEL_DEG = 0.02;
/** How often a 0.1 deg gap of the refraction table is halved at most (RefractionLadder); a choice */
const GAP_HALVINGS = 5;
/** How far (deg) above the Sun's edge every ray is to lead for a ridge to surely hide it (clearFrom): the table is to 1e-4 */
const LEAST_SLACK_DEG = 0.001;
/** How many rays sureFrom may take for a spot (a choice: its ridges cost some 40 such rays), and how far (deg) above one that shows nothing it tries next */
const SURE_RAYS = 16, SURE_STEP_DEG = 0.02;
/** For how many ridges not yet traced sureFrom may take one ray (measured: fewer slows small vantage sets, more gains less in an inversion) */
const RIDGES_PER_SURE_RAY = 2;
/** How closely a visible sunrise / sunset is searched for, s */
const SEARCH_TOLERANCE_S = 1e-3;
/**
 * How much farther below level than the small-angle formula the sea horizon's bound is taken (_computeThresholds): within
 * 2 degrees of level its error is under 0.1%
 */
const SEA_BOUND_MARGIN = 1.01;
/** The lowest land (m): the Dead Sea shore, about -430 */
const LOWEST_LAND_M = -440;
/** How far below the sea horizon's threshold the coarse search of a visible sunrise stops: the Sun moves < 1.25 deg in its 5 min steps */
const COARSE_MARGIN_DEG = 1.5;
/** The height bands (m) a path medium keeps its least curvature by (Medium.minCurvature); a choice, a multiple of COL_D1 */
const CURVATURE_BAND_M = 100;
/** How near a traced ray comes to the ridge it is aimed at (m), at worst (secantElevation) */
const RAY_MISS_M = 1;
/** 0 at x = a, 1 at x = b, linear between, clamped (a may exceed b). @param {number} x @param {number} a @param {number} b */
function linearRamp(x, a, b) { return Math.min(1, Math.max(0, (x - a) / (b - a))); }

export const ROY_REFRACTION_ARCMIN = 34.478885263888294;

const DEG = Math.PI / 180;

// ------------------------------------------------------------------------------------------------
// Sweer (1938), "The Path of a Ray of Light Tangent to the Surface of the Earth", J. Opt. Soc. Am. 28:327.
// Same algorithm as the 'physical' dip model in moon-calc.ts. Used for the default (no provider) path.
// ------------------------------------------------------------------------------------------------
const SWEER_A = 0.000277;                         // Dale-Gladstone constant (5800 A, 15 C, 760 mmHg)
const ISA_T0 = 288.15, ISA_LAPSE = 0.0065, ISA_EXP = 4.2559;
const ISA_RHO11 = Math.pow(216.65 / ISA_T0, ISA_EXP), ISA_H11 = 11000, ISA_SCALE_H = 6341.6;
const SWEER_TOP_M = 45000;

/** @param {number} h metres above sea level @returns {number} density relative to sea-level standard */
function isaDensityRatio(h) {
	return h <= ISA_H11 ? Math.pow(1 - ISA_LAPSE * h / ISA_T0, ISA_EXP)
		: ISA_RHO11 * Math.exp(-(h - ISA_H11) / ISA_SCALE_H);
}
/** @param {number} h @returns {number} |d(rho)/dh| per metre */
function isaDensityGradient(h) {
	return h <= ISA_H11 ? ISA_EXP * ISA_LAPSE / ISA_T0 * Math.pow(1 - ISA_LAPSE * h / ISA_T0, ISA_EXP - 1)
		: isaDensityRatio(h) / ISA_SCALE_H;
}
/**
 * Dip (radians) at height s above the ground for the ray tangent to the surface (Sweer eq. 2).
 * @param {number} s
 * @param {number} g
 * @param {number} R
 */
function sweerDip(s, g, R) {
	const rho0 = isaDensityRatio(g), rho = isaDensityRatio(g + s);
	const mu = 1 + SWEER_A * rho;
	const oneMinusX = (s * mu - R * SWEER_A * (rho0 - rho)) / ((R + s) * mu);   // cancellation-free form
	return 2 * Math.asin(Math.sqrt(Math.max(oneMinusX, 0) / 2));
}
/**
 * Refraction (radians) accumulated by that ray between the ground and height s (Sweer eq. 4).
 * @param {number} s
 * @param {number} g
 * @param {number} R
 */
function sweerDelta(s, g, R, steps = 400) {
	if (s <= 0) return 0;
	const ds = Math.sqrt(s) / steps;                // z = u^2 removes the 1/sqrt(z) singularity
	let sum = 0;
	for (let i = 0; i < steps; i++) {
		const u = (i + 0.5) * ds, z = u * u;
		const mu = 1 + SWEER_A * isaDensityRatio(g + z);
		sum += (SWEER_A * isaDensityGradient(g + z) / mu) / Math.tan(sweerDip(z, g, R)) * 2 * u * ds;
	}
	return sum;
}
/**
 * @param {number} heightM observer height above the horizon surface
 * @param {number} groundElevM elevation of that surface above sea level (0 for KosherJava's sea-level horizon)
 * @param {number} R radius of curvature, metres
 * @returns {{dipDeg:number, refractionRatio:number}} refractionRatio = (delta_inf + delta(h)) / delta_inf
 */
export function sweerHorizon(heightM, groundElevM, R) {
	const h = Math.max(0, heightM);
	if (h === 0) return { dipDeg: 0, refractionRatio: 1 };
	const dInf = sweerDelta(SWEER_TOP_M, groundElevM, R, 800);
	return {
		dipDeg: sweerDip(h, groundElevM, R) * 180 / Math.PI,
		refractionRatio: (dInf + sweerDelta(h, groundElevM, R)) / dInf
	};
}

// ------------------------------------------------------------------------------------------------
// General ray tracer (ChaiTables / van der Werf physics, without their curve fits)
//
// Spherically symmetric atmosphere, as van der Werf's "modified US1976 atmosphere" (REF2023): the
// standard 6.5 K/km lapse from the supplied air up to the US1976 tropopause temperature (216.65 K, so
// the tropopause is lower in cold air and higher in warm air), then the US1976 layers above it.
// Heights are geopotential, so gravity falls off with height; surface gravity follows the latitude when
// it is given. Hydrostatic pressure, with water vapour lighter than dry air (virtual temperature).
// Refractivity from Ciddor (1996) at 574 nm, for the dry air and the vapour. Refraction of a ray
// leaving the observer at apparent altitude a is integral of (-dn/dr / n) tan z dr with Bouguer's
// invariant n r sin z = const. Rays below the horizontal are integrated down to their perigee and back.
// ------------------------------------------------------------------------------------------------
const G0 = 9.80665, R_DRY = 287.053, P_EXP = G0 / (R_DRY * ISA_LAPSE);
const RAY_TOP_M = 90000;
/** effective wavelength of sunlight for refraction (um), as REF2023 */
const WAVELENGTH_UM = 0.574;
const SIGMA2 = 1 / (WAVELENGTH_UM * WAVELENGTH_UM);
/** n - 1 = REFR_K (P - VAPOUR_BETA e) / T, with P and e in mb and T in K: Ciddor's dry air (15 C, 1013.25 mb) */
const REFR_K = 1e-8 * (5792105 / (238.0185 - SIGMA2) + 167917 / (57.362 - SIGMA2)) * 288.15 / 1013.25;
/** Ciddor's water vapour (20 C, 13.33 mb), per mb / K like REFR_K */
const REFR_KW = 1.022e-8 * (295.235 + 2.6422 * SIGMA2 - 0.03238 * SIGMA2 ** 2 + 0.004028 * SIGMA2 ** 3) * 293.15 / 13.33;
/** a mb of vapour in place of a mb of dry air lowers the refractivity by this fraction (0.137; header, item 10) */
const VAPOUR_BETA = 1 - REFR_KW / REFR_K;
/** 1 - (molar mass of water / of dry air): moist air's lightness in the hydrostatic balance */
const VAPOUR_LIGHT = 1 - 18.016 / 28.964;
/** scale height of water vapour above a single measured value (typical 1.5-2.5 km) */
const VAPOUR_SCALE_M = 2000;
/** US1976 temperature nodes above the tropopause: [geopotential height (m), K]; isothermal past the last */
const US76_UPPER = [[20000, 216.65], [32000, 228.65], [47000, 270.65], [51000, 270.65], [71000, 214.65], [84852, 186.946]];
const US76_TROPOPAUSE_K = 216.65;

/**
 * Saturation vapour pressure over water (mb) at a temperature (C), Bolton (1980).
 * @param {number} tC
 */
export function saturationVapourMb(tC) {
	return 6.112 * Math.exp(17.67 * tC / (tC + 243.5));
}

/**
 * Vapour pressure (mb) from a dew point or a relative humidity at temperature tC; NaN if neither is
 * given. Never above saturation.
 * @param {number} tC @param {number | null | undefined} dewPointC @param {number | null | undefined} rhPercent
 */
export function vapourPressureMb(tC, dewPointC, rhPercent) {
	const es = saturationVapourMb(tC);
	if (Number.isFinite(dewPointC)) return Math.min(saturationVapourMb(/** @type {number} */ (dewPointC)), es);
	if (Number.isFinite(rhPercent)) return Math.min(Math.max(/** @type {number} */ (rhPercent), 0), 100) / 100 * es;
	return NaN;
}

/**
 * @typedef {{ temperatureC: number, pressureMb?: number, heightM?: number, dewPointC?: number,
 *             relativeHumidity?: number, source?: 'forecast' | 'normals' } | { path: PathProfile[], key?: string, source?: string }} AtmosphereSpec
 *   Either one temperature (temperatureC / pressureMb: air at heightM metres above sea level, default the
 *   observer's height; pressureMb defaults to the standard pressure for that height), or `path`: weather-
 *   model profiles at several distances along the Sun's azimuth (see createPathAtmosphere).
 *   dewPointC / relativeHumidity (%): the air's moisture at heightM; used only with setHumidity(true).
 *   source: where one temperature came from (a weather forecast or monthly normals), for display only.
 * @typedef {{ T0: number, P0: number, nm1: (h:number)=>number, dndh: (h:number)=>number, both: (h:number)=>[number,number], key: string, exactKey?: string, kinks: number[] }} Atmosphere
 * kinks: the heights (m) where its temperature's slope changes
 */

/**
 * Standard-atmosphere pressure (mb) at a height.
 * @param {number} heightM
 */
export function standardPressure(heightM) {
	return 1013.25 * Math.pow(1 - ISA_LAPSE * heightM / ISA_T0, P_EXP);
}

/**
 * Build the refractivity profile for a given surface temperature / pressure (see the section header).
 * @param {number} temperatureC
 * @param {number} pressureMb
 * @param {number} heightM height at which temperatureC / pressureMb apply
 * @param {number} [vapourMb] water vapour pressure at heightM (mb); 0 / omitted = dry air (header, item 10).
 *   Above and below it falls off with a 2 km scale height, never above saturation.
 * @param {number} [latitudeDeg] sets the surface gravity; omitted = standard gravity (9.80665)
 * @returns {Atmosphere}
 */
export function createAtmosphere(temperatureC, pressureMb, heightM, vapourMb = 0, latitudeDeg = NaN) {
	const g = Number.isFinite(latitudeDeg) ? gravityAtLatitude(latitudeDeg) : G0, gR = g / R_DRY;
	const geo = (/** @type {number} */ h) => GEOPOTENTIAL_R * h / (GEOPOTENTIAL_R + h);
	const Ts = temperatureC + 273.15, za = geo(heightM), T0 = Ts + ISA_LAPSE * za;
	// Above the troposphere the US1976 layers, lowered by d where the supplied air is already colder than
	// them (only very cold air, or a level above the tropopause), so the profile passes through it.
	// The tropopause is where the lapse line meets them; the line falls faster than any layer, so once.
	const upperAt = (/** @type {number} */ z) => {
		if (z <= US76_UPPER[0][0]) return US76_UPPER[0][1];
		for (let i = 1; i < US76_UPPER.length; i++) {
			const [z0, t0] = US76_UPPER[i - 1], [z1, t1] = US76_UPPER[i];
			if (z <= z1) return t0 + (t1 - t0) * (z - z0) / (z1 - z0);
		}
		return US76_UPPER[US76_UPPER.length - 1][1];
	};
	const d = Math.max(0, upperAt(za) - Ts);
	let ztp = (T0 - US76_TROPOPAUSE_K + d) / ISA_LAPSE;
	for (let i = 0; i < US76_UPPER.length && ztp > US76_UPPER[i][0]; i++) {
		const [zb, tb] = US76_UPPER[i], next = US76_UPPER[i + 1];
		const s = next ? (next[1] - tb) / (next[0] - zb) : 0;
		ztp = (T0 - tb + d + s * zb) / (ISA_LAPSE + s);
		if (!next || ztp <= next[0]) break;
	}
	// layers above the tropopause: base height, base T, lapse dT/dz, ln P at the base
	const lnPtp = Math.log(pressureMb) + g / (R_DRY * ISA_LAPSE) * Math.log((T0 - ISA_LAPSE * ztp) / Ts);
	/** @type {{ z: number, T: number, s: number, lnP: number }[]} */
	const layers = [];
	{
		const nodes = [[ztp, T0 - ISA_LAPSE * ztp], ...US76_UPPER.filter(([z]) => z > ztp).map(([z, t]) => [z, t - d])];
		let lnP = lnPtp;
		for (let i = 0; i < nodes.length; i++) {
			const [z, T] = nodes[i], next = nodes[i + 1];
			const s = next ? (next[1] - T) / (next[0] - z) : 0;
			layers.push({ z, T, s, lnP });
			if (next) lnP += s === 0 ? -gR * (next[0] - z) / T : -gR / s * Math.log(next[1] / T);
		}
	}
	/** T, ln P (dry hydrostatics), dT/dz, d(ln P)/dz at geopotential height z @param {number} z @returns {[number, number, number, number]} */
	const stateZ = z => {
		if (z <= ztp) {
			const T = T0 - ISA_LAPSE * z;
			return [T, Math.log(pressureMb) + g / (R_DRY * ISA_LAPSE) * Math.log(T / Ts), -ISA_LAPSE, -gR / T];
		}
		let i = layers.length - 1;
		while (layers[i].z > z) i--;
		const L = layers[i], T = L.T + L.s * (z - L.z);
		const lnP = L.s === 0 ? L.lnP - gR * (z - L.z) / L.T : L.lnP - gR / L.s * Math.log(T / L.T);
		return [T, lnP, L.s, -gR / T];
	};
	const P0 = Math.exp(stateZ(0)[1]), kinks = layers.map(l => GEOPOTENTIAL_R * l.z / (GEOPOTENTIAL_R - l.z));
	const baseKey = T0.toFixed(4) + '|' + P0.toFixed(4) + '|g' + g.toFixed(5);
	if (!(vapourMb > 0)) {
		/** @param {number} h @returns {[number, number]} N, dN/dh */
		const both = h => {
			const k = GEOPOTENTIAL_R / (GEOPOTENTIAL_R + h), [T, lnP, dT, dlnP] = stateZ(GEOPOTENTIAL_R * h / (GEOPOTENTIAL_R + h));
			const N = REFR_K * Math.exp(lnP) / T;
			return [N, N * (dlnP - dT / T) * k * k];
		};
		return {
			T0, P0, key: baseKey, kinks,
			nm1: h => both(h)[0],
			dndh: h => both(h)[1],
			/** [nm1(h), dndh(h)] from one evaluation of the state (same values) */
			both,
		};
	}
	/** e, de/dh at height h (dT/dh given), capped at saturation @param {number} h @param {number} T @param {number} dTdh */
	const vapour = (h, T, dTdh) => {
		const e = vapourMb * Math.exp(-(h - heightM) / VAPOUR_SCALE_M), tC = T - 273.15, es = saturationVapourMb(tC);
		return es < e ? [es, es * 17.67 * 243.5 / ((tC + 243.5) * (tC + 243.5)) * dTdh] : [e, -e / VAPOUR_SCALE_M];
	};
	/** the vapour's lightness: d(ln P)/dh beyond the dry value @param {number} h */
	const light = h => {
		const k = GEOPOTENTIAL_R / (GEOPOTENTIAL_R + h), [T, lnP, dT] = stateZ(geo(h));
		return gR / T * VAPOUR_LIGHT * vapour(h, T, dT * k * k)[0] / Math.exp(lnP) * k * k;
	};
	// its integral from heightM, tabulated (it is second order in e / P to treat P as the dry value here);
	// above the table's top the vapour has run out, below its bottom the integrand is held
	const VL_STEP = 20, vlLo = Math.min(heightM, 0) - 1000, vlN = Math.ceil((30000 - vlLo) / VL_STEP);
	const vlTab = new Float64Array(vlN + 1);
	for (let i = 1, prev = light(vlLo); i <= vlN; i++) {
		const cur = light(vlLo + i * VL_STEP);
		vlTab[i] = vlTab[i - 1] + (prev + cur) / 2 * VL_STEP;
		prev = cur;
	}
	const vlAt = (/** @type {number} */ h) => {
		const x = (h - vlLo) / VL_STEP;
		if (x <= 0) return x * VL_STEP * light(vlLo);
		if (x >= vlN) return vlTab[vlN];
		const i = Math.floor(x);
		return vlTab[i] + (vlTab[i + 1] - vlTab[i]) * (x - i);
	};
	const vlA = vlAt(heightM);
	/** @param {number} h @returns {[number, number]} N, dN/dh */
	const both = h => {
		const k = GEOPOTENTIAL_R / (GEOPOTENTIAL_R + h), [T, lnP, dTz, dlnPz] = stateZ(geo(h));
		const dT = dTz * k * k, P = Math.exp(lnP + vlAt(h) - vlA);
		const [e, de] = vapour(h, T, dT);
		const dP = P * (dlnPz * k * k + gR / T * VAPOUR_LIGHT * e / P * k * k);
		const N = REFR_K * (P - VAPOUR_BETA * e) / T;
		return [N, REFR_K * (dP - VAPOUR_BETA * de) / T - N * dT / T];
	};
	return {
		T0, P0, kinks,
		key: baseKey + '|e' + vapourMb.toFixed(4) + '@' + heightM.toFixed(1),
		nm1: h => both(h)[0],
		dndh: h => both(h)[1],
		/** [nm1(h), dndh(h)] from one evaluation of the state (same values) */
		both
	};
}

/**
 * Built path media, per profile array. Providers hand back the same array for a date / event, and this is
 * called on every sunrise / sunset calculation: rebuilding the columns each time cost more than the
 * cached ray trace the medium feeds (and a path medium does not depend on the observer's height).
 * One cache per combination of the sea-surface-layer and humidity settings; in it, a profile array's media by
 * latitude (a vantage set can lie on both sides of a step of it).
 * @type {WeakMap<object, Map<number, Medium>>[]}
 */
const pathMediumCache = [new WeakMap(), new WeakMap(), new WeakMap(), new WeakMap()];

/**
 * @param {number} heightM @param {AtmosphereSpec | null | undefined} spec
 * @param {boolean} [surfaceLayer] model the sea surface layer over water (see header, item 8)
 * @param {boolean} [humidity] use the water vapour the spec carries (see header, item 10)
 * @param {number} [latitudeDeg] sets only the surface gravity (see createAtmosphere), and is taken to the 0.01 deg
 *   the path media's keys give it: a vantage set's points then share one air (built once, and what is cached by its
 *   key doesn't depend on which point came first). Within 0.005 deg gravity changes by less than 1 part in 2 million
 *   (its whole change from equator to pole is 0.5 %)
 * @returns {Medium}
 */
function atmosphereFromSpec(heightM, spec, surfaceLayer = false, humidity = false, latitudeDeg = NaN) {
	if (!spec) return mediumOf(createAtmosphere(ISA_T0 - 273.15, 1013.25, 0));
	if (Number.isFinite(latitudeDeg)) latitudeDeg = Math.round(latitudeDeg * 100) / 100;
	if ('path' in spec) {
		const cache = pathMediumCache[(surfaceLayer ? 1 : 0) + (humidity ? 2 : 0)];
		let media = cache.get(spec.path);
		if (!media) cache.set(spec.path, media = new Map());
		let medium = media.get(latitudeDeg);
		if (!medium) media.set(latitudeDeg, medium = createPathAtmosphere(spec.path, spec.key, { surfaceLayer, humidity, latitudeDeg }));
		return medium;
	}
	const h = spec.heightM ?? heightM;
	const e = humidity ? vapourPressureMb(spec.temperatureC, spec.dewPointC, spec.relativeHumidity) : 0;
	return mediumOf(createAtmosphere(spec.temperatureC, spec.pressureMb ?? standardPressure(h), h, Number.isFinite(e) ? e : 0, latitudeDeg));
}

/**
 * Total refraction (degrees) of the ray leaving an observer at height ho (m) with apparent altitude
 * aDeg, out to the top of the atmosphere. NaN if the ray meets the surface before its perigee.
 * @param {Atmosphere} atm
 * @param {number} ho observer height above sea level (may be negative in a depression)
 * @param {number} aDeg
 * @param {number} R radius of curvature, metres
 * @param {number} [steps]
 * @param {number} [floorM] height of the lowest surface the ray can reach (0 = the sea; a basin floor
 *   below sea level for an observer in a depression)
 */
export function rayRefraction(atm, ho, aDeg, R, steps = 600, floorM = 0) {
	const a = aDeg * DEG, ro = R + ho, Rb = R + floorM;
	const k = (1 + atm.nm1(ho)) * ro * Math.cos(a);
	/** @param {number} r */
	const nr = r => (1 + atm.nm1(r - R)) * r;
	/** @param {number} r */
	const g = r => {
		const n = 1 + atm.nm1(r - R), q = n * r, d = q * q - k * k;
		// d <= 0 only within rounding of the perigee, where the u^2 substitution leaves the integrand finite
		return d > 0 ? -atm.dndh(r - R) / n * k / Math.sqrt(d) : 0;
	};
	/** integral from rb (singular end) to re, substituting r = rb + u^2 @param {number} rb @param {number} re @param {number} m */
	const seg = (rb, re, m) => {
		const du = Math.sqrt(re - rb) / m;
		let s = 0;
		for (let i = 0; i < m; i++) { const u = (i + 0.5) * du; s += g(rb + u * u) * 2 * u * du; }
		return s;
	};
	let total;
	if (a < 0) {
		if (nr(Rb) > k) return NaN;
		let lo = Rb, hi = ro;
		for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (nr(mid) < k) lo = mid; else hi = mid; }
		total = 2 * seg(hi, ro, Math.max(60, steps >> 2)) + seg(ro, R + RAY_TOP_M, steps);
	} else {
		total = seg(ro, R + RAY_TOP_M, steps);
	}
	return total / DEG;
}

/**
 * Apparent altitude (degrees, <= 0) of the sea horizon (or, with floorM < 0, of a level basin floor)
 * for an observer at height ho.
 * @param {Atmosphere} atm @param {number} ho @param {number} R @param {number} [floorM]
 */
export function seaHorizonAltitude(atm, ho, R, floorM = 0) {
	if (ho <= floorM) return 0;
	return -Math.acos(Math.min(1, (1 + atm.nm1(floorM)) * (R + floorM) / ((1 + atm.nm1(ho)) * (R + ho)))) / DEG;
}

/**
 * Ground distance (m) from the eye to where its level horizon over a surface at floorM lies, with rays bent by
 * one curvature, -dn/dh at the mean height of the eye and the floor (as terrestrialRefraction bends them): over
 * an Earth of radius 1 / (1/R - curvature) they are straight, and touch it at Re * acos(Re / (Re + ho - floorM)).
 * 0 when the eye is not above the floor; Infinity where the rays bend as sharply as the Earth curves (they never
 * come down to it).
 * @param {{ dndh: (h: number) => number }} atm any Atmosphere or Medium
 * @param {number} ho @param {number} floorM @param {number} R
 */
export function floorTangentM(atm, ho, floorM, R) {
	if (!(ho > floorM)) return 0;
	const inv = 1 / R + atm.dndh((ho + floorM) / 2);
	if (!(inv > 0)) return Infinity;
	const Re = 1 / inv;
	return Re * Math.acos(Re / (Re + ho - floorM));
}

/**
 * Terrestrial refraction (degrees) toward a target: the ray's curvature (-dn/dh) at the mean height
 * times half the path length. Same physics as the "Wikipedia" formula ChaiTables uses
 * (8.15 L P (0.0342 - lapse) / T^2 arcsec); ChaiTables' L^0.9965 exponent is a fit and is not used.
 * @param {{ dndh: (h: number) => number }} atm any Atmosphere or Medium
 * @param {number} h1 @param {number} h2 @param {number} pathM
 */
export function terrestrialRefraction(atm, h1, h2, pathM) {
	// negative when the air at that height is superadiabatic (rays bend upward): the target looks lower
	return -atm.dndh((h1 + h2) / 2) * pathM / 2 / DEG;
}

/**
 * Apparent elevation (degrees) of a terrain point at ground distance distM and height targetM: the ray from
 * the observer that reaches it, traced through the air (rayHeightAt) rather than bent by one curvature
 * (terrestrialRefraction, which takes dn/dh at the endpoints' mean height and so misses inversions the ray
 * dips through, and any change of the air along a path medium). Solved by the secant method from the
 * one-curvature estimate; the ray's height at the target grows with its elevation by ~distM per radian, so
 * two or three traces reach 1 cm. Where the air bends level rays more sharply than the Earth curves (a duct:
 * maxCurvature > 1 / R near the heights the ray passes), the ridge can show more than one image, one above
 * the other; the Sun is hidden behind it up to the highest. `images` says how that is handled:
 *  - 'auto': search only where some ray aimed above the secant's solution can be turned back
 *    down at all (Medium.trapLimit, from Bouguer's invariant), and only up to the steepest such ray;
 *  - 'scan': search wherever a duct lies within the band of heights below (several hundred traces a point;
 *    in ERA5 air such a duct is there on 10-40% of mornings, while a higher image changed the time on 4 of
 *    about 3,200 mornings tested: Jerusalem 1985-96 and 2009-13, Toronto, Chicago and Montreal 2023);
 *  - 'off' (default): keep the secant's solution. Against timed sunrises and sunsets (Edmonton 1990-94, Chile
 *    and Hawaii 1987-89) the search changed 2 of 474 events, both for the worse, so it stays off until
 *    observations show it helps.
 * The search itself (scanBetween) steps 0.005 deg (a choice: finer than the 0.1-0.15 deg between images
 * reported by Minnaert, The Nature of Light and Colour in the Open Air, sections 30 and 34, so an image
 * thinner than 0.005 deg can be missed) and bisects the highest crossing to 1e-5 deg.
 * A one-temperature atmosphere (createAtmosphere: standard lapse rate, no inversion, the same everywhere)
 * keeps the one-curvature estimate: there the two differ by under 2" out to 80 km and 8" (~0.6 s of
 * sunrise) at 150 km, and the trace would cost ~0.5 ms a point on every day of a calendar. Weather-model
 * path media, which can hold inversions and change along the path, are traced.
 * @param {Atmosphere | Medium} atm @param {number} ho observer height @param {number} targetM
 * @param {number} distM @param {number} R @param {number} [floorM]
 * @param {'auto'|'scan'|'off'} [images] @param {NearFloor | null} [near] the surface near the eye (see NearFloor)
 */
export function terrainElevation(atm, ho, targetM, distM, R, floorM = 0, images = 'off', near = null) {
	const geo = geometricElevation(ho, targetM, distM, R);
	const chord = Math.hypot(distM, (R + targetM) * Math.cos(distM / R) - (R + ho));
	const est = geo + terrestrialRefraction(atm, ho, targetM, chord);
	const heightAt = 'heightAt' in atm ? atm.heightAt : undefined;
	if (!heightAt) return est;
	const f = (/** @type {number} */ a) => heightAt(ho, a, R, distM, floorM, near) - targetM;
	const slope = distM * DEG;                                 // metres of height per degree, near enough
	if (images === 'scan') {
		// a duct (rays bending more sharply than the Earth curves, the ITU-R P.453 criterion) anywhere in the
		// band the ray could pass: from the sagitta d^2/8R below the lower end (geometry) with 100 m to spare
		// (a choice), to 100 m above the higher end (a choice)
		const sag = distM * distM / (8 * R);
		const duct = 'maxCurvature' in atm && atm.maxCurvature
			&& atm.maxCurvature(Math.min(ho, targetM) - sag - 100, Math.max(ho, targetM) + 100) > 1 / R;
		if (duct) {
			// the highest image is never below the first solution
			const first = firstSolution(f, est, slope);
			return Math.max(highestImage(f, first), first);
		}
	}
	const first = firstSolution(f, est, slope);
	if (images !== 'auto' || !('trapLimit' in atm) || !atm.trapLimit) return first;
	const top = atm.trapLimit(ho, first, R);
	if (top === null) return first;
	// the highest image's ray lies between the first solution and the steepest ray a duct can still turn
	return scanBetween(f, first, top);
}

/** f, called when its value is first asked for, and kept @template T @param {() => T} f @returns {() => T} */
function once(f) {
	/** @type {{ v: T } | null} */
	let known = null;
	return () => (known ??= { v: f() }).v;
}

/**
 * The least a ray between heights zLo and zHi bends towards the Earth (per metre; negative: away from it).
 * @param {Medium} atm @param {number} zLo @param {number} zHi @param {number} steepest the sine of the steepest ray
 */
function leastCurvature(atm, zLo, zHi, steepest) {
	if (atm.minCurvature) return atm.minCurvature(zLo, zHi, steepest);
	// air that changes only with height: by whole bands too, kept by the air's key (such air is built anew each time)
	let least = Infinity;
	for (let k = Math.floor(zLo / CURVATURE_BAND_M); k < Math.max(Math.ceil(zHi / CURVATURE_BAND_M), Math.floor(zLo / CURVATURE_BAND_M) + 1); k++)
		least = Math.min(least, bandCurvatures.get(atm.key + '|' + k, () => {
			let band = Infinity;
			for (let z = k * CURVATURE_BAND_M; z <= (k + 1) * CURVATURE_BAND_M; z += COL_D1) band = Math.min(band, -atm.dndh(z));
			return band;
		}));
	return least;
}

/**
 * The secant solution, or where the secant finds none, the lowest elevation at which rays stop being
 * blocked (by the point, or by the water or ground before it) and start to clear it: bisected between the
 * highest blocked and the lowest clear elevation the secant tried (from there, 0.05 deg steps find a pair if
 * it tried none). For a point no ray reaches, hidden below the water or ground in front of it, that is the
 * edge of that surface, so the point adds nothing above it. The one-curvature estimate is no answer there:
 * in a duct it can put such a point well above the water horizon.
 * @param {(a: number) => number} f @param {number} est @param {number} slope
 */
function firstSolution(f, est, slope) {
	/** @type {[number, number][]} */
	const tried = [];
	const g = (/** @type {number} */ a) => { const v = f(a); tried.push([a, v]); return v; };
	const a = secantElevation(g, est, slope);
	if (a !== null) return a;
	tried.sort((x, y) => x[0] - y[0]);
	let lo = NaN, hi = NaN;
	for (let i = 0; i < tried.length - 1; i++)
		if (tried[i][1] < 0 && !(tried[i + 1][1] < 0)) { lo = tried[i][0]; hi = tried[i + 1][0]; break; }
	if (Number.isNaN(lo)) {
		const bottom = tried[0], top = tried[tried.length - 1];
		if (bottom[1] < 0) {                                          // all blocked: aim higher
			lo = top[0];
			for (let k = 1; k <= 40 && Number.isNaN(hi); k++) if (!(f(lo + 0.05) < 0)) hi = lo + 0.05; else lo += 0.05;
		} else {                                                      // all clear: aim lower
			hi = bottom[0];
			for (let k = 1; k <= 40 && Number.isNaN(lo); k++) if (f(hi - 0.05) < 0) lo = hi - 0.05; else hi -= 0.05;
		}
		if (Number.isNaN(lo) || Number.isNaN(hi)) return est;
	}
	while (hi - lo > 1e-5) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
	return hi;
}

/**
 * The secant solution of f(a) = 0 from est, or null where it fails (no ray reaches the target, or no
 * convergence to 1 m). @param {(a: number) => number} f @param {number} est @param {number} slope
 * @returns {number | null}
 */
function secantElevation(f, est, slope) {
	let a0 = est, f0 = f(a0);
	// a ray that came down before the target: aim higher until one gets there
	for (let i = 0; i < 20 && f0 === -Infinity; i++) { a0 += 0.05; f0 = f(a0); }
	if (f0 === -Infinity) return null;
	if (Math.abs(f0) <= 0.01) return a0;                     // the start already meets it to 1 cm
	let a1 = a0 - f0 / slope, f1 = f(a1);
	for (let i = 0; i < 8 && Math.abs(f1) > 0.01; i++) {
		const d = f1 - f0;
		const a2 = Number.isFinite(f1) && d !== 0 ? a1 - f1 * (a1 - a0) / d : a1 + 0.01;
		a0 = a1; f0 = f1; a1 = a2; f1 = f(a1);
	}
	return Number.isFinite(f1) && Math.abs(f1) < RAY_MISS_M ? a1 : null;
}

/**
 * The highest elevation (degrees) whose ray still meets the ridge (f < 0: below its top, or down before it),
 * for air that can give it several images ('scan'): from an elevation known to be blocked (found going down
 * est - 0.05 * 2^k, up to 12 tries), up in 0.005 deg steps until 0.15 deg in a row clear it (at most 3 deg),
 * then bisected to 1e-5 deg. The 0.005, 0.15, 3, 0.05 * 2^k and 12 are choices, not from a source.
 * @param {(a: number) => number} f the ray's height at the ridge minus the ridge's @param {number} est a first guess
 */
function highestImage(f, est) {
	let start = est;
	for (let k = 0; k < 12 && !(f(start) < 0); k++) start = est - 0.05 * 2 ** k;
	if (!(f(start) < 0)) return est;
	return scanUp(f, start);
}

/**
 * The highest elevation in [lo, hi] (degrees) whose ray still meets the ridge, stepping 0.005 deg (see
 * terrainElevation) and bisecting the last crossing to 1e-5 deg; lo if none above it does.
 * @param {(a: number) => number} f @param {number} lo @param {number} hi
 */
function scanBetween(f, lo, hi) {
	let below = NaN;
	for (let a = lo + 0.005; a <= hi + 0.005; a += 0.005) if (f(a) < 0) below = a;
	if (Number.isNaN(below)) return lo;
	let l = below, h = below + 0.005;
	while (h - l > 1e-5) { const m = (l + h) / 2; if (f(m) < 0) l = m; else h = m; }
	return h;
}

/**
 * From an elevation whose ray meets the ridge, the highest that still does (see highestImage).
 * @param {(a: number) => number} f @param {number} start
 */
function scanUp(f, start) {
	let below = start, clear = 0;
	for (let a = start + 0.005; clear < 0.15 && a < start + 3; a += 0.005) {
		if (f(a) < 0) { below = a; clear = 0; } else clear += 0.005;
	}
	let lo = below, hi = below + 0.005;
	while (hi - lo > 1e-5) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
	return hi;
}

/**
 * Geometric (unrefracted) elevation angle, degrees, of a point at surface distance distM and height
 * targetM, seen from observerM, on a sphere of radius R.
 * @param {number} observerM @param {number} targetM @param {number} distM @param {number} R
 */
export function geometricElevation(observerM, targetM, distM, R) {
	const phi = distM / R, rt = R + targetM;
	return Math.atan2(rt * Math.cos(phi) - (R + observerM), rt * Math.sin(phi)) / DEG;
}

// ------------------------------------------------------------------------------------------------
// Path-varying atmosphere (temperature profiles at several distances along the Sun's azimuth)
//
// Each profile is a column of { h (m above sea level), t (C), p (mb) } from a weather model, plus the
// water surface temperature where the column is over water. Between levels T is linear and ln p is
// linear in height; above the top level the standard lapse rate continues; between columns the
// refractivity is interpolated linearly in distance. Over water the lowest 2 m follow a neutral
// logarithmic surface-layer profile from the water temperature to the 2 m air temperature
// (roughness length 1e-4 m; stability corrections are not modelled).
// Rays are traced in the vertical plane of the azimuth, in polar coordinates, with steps fitted to the air (rayTracer).
// ------------------------------------------------------------------------------------------------

/**
 * @typedef {{ h: number, t: number, p: number, td?: number | null, rh?: number | null }} ProfileLevel
 *   td / rh: dew point (C) or relative humidity (%) at the level; used only with humidity on (header, item 10)
 * @typedef {{ distanceKm: number, water?: boolean, skinC?: number | null, levels: ProfileLevel[] }} PathProfile
 * @typedef {{ key: string, nm1: (h:number)=>number, dndh: (h:number)=>number,
 *             refraction: (ho:number, aDeg:number, R:number, floorM?:number, near?:NearFloor|null)=>number,
 *             seaHorizon: (ho:number, R:number, floorM?:number, near?:NearFloor|null)=>number,
 *             heightAt?: (ho:number, aDeg:number, R:number, distM:number, floorM?:number, near?:NearFloor|null)=>number,
 *             boundRefraction?: (ho:number, aDeg:number, R:number, floorM:number)=>number,
 *             maxCurvature?: (zLo:number, zHi:number)=>number,
 *             sharpest?: ()=>number,
 *             minCurvature?: (zLo:number, zHi:number, steepest:number)=>number,
 *             thresholdDip?: (zLo:number, ho:number, R:number)=>number,
 *             fallBelow?: (zLo:number, ho:number, R:number, scale:number)=>((a:number, b:number)=>number)|null,
 *             trapLimit?: (ho:number, aDeg:number, R:number)=>number|null }} Medium
 *   boundRefraction: refraction, traced to BOUND_RAY_TOLERANCE; path media only
 *   heightAt: the height at ground distance distM of the ray leaving ho at apparent altitude aDeg (rayHeightAt);
 *   path media only (see terrainElevation)
 * @typedef {{ m: number, floorM: number }} NearFloor
 *   The surface rays come down to near the eye, where it differs from floorM: within m metres (ground distance)
 *   of the eye rays come down no lower than near.floorM, and floorM holds only from there out. The server's
 *   floorM (DemHorizonPoint) describes the terrain from its min_km out only, and from a hill that can all be
 *   higher than the eye; from the eye it would put every ray underground.
 */

const SURFACE_Z0H = 1e-4;
const PATH_TOP_M = 60000;
// Over water, rays passing below typical wave-crest height are treated as blocked. Without this the
// "sea horizon" would hinge on the bottom millimetres of air over a perfectly smooth sphere.
/** how far below the surface the sea horizon's probes follow a ray that reaches it (run, clear): enough for its
 * clearance to say how far it missed, near the edge where that matters (a choice) */
const CLEAR_DEPTH_M = 50;
const WAVE_CLEARANCE_M = 0.5;

/**
 * ln(vapour pressure) at every level, or null when no level carries humidity. Levels without it get it
 * from their neighbours: ln e linear in height between known levels, the 2 km scale height above the
 * highest, the lowest known value below it.
 * @param {{z:number, T:number}[]} pts @param {ProfileLevel[]} levels same order as pts
 * @returns {number[] | null}
 */
function vapourColumn(pts, levels) {
	const le = levels.map((l, i) => {
		const e = vapourPressureMb(pts[i].T - 273.15, l.td, l.rh);
		return e > 0 ? Math.log(e) : NaN;
	});
	const known = le.map((v, i) => Number.isFinite(v) ? i : -1).filter(i => i >= 0);
	if (!known.length) return null;
	return le.map((v, i) => {
		if (Number.isFinite(v)) return v;
		const lo = known.filter(k => k < i).pop(), hi = known.find(k => k > i);
		if (lo != null && hi != null) return le[lo] + (le[hi] - le[lo]) * (pts[i].z - pts[lo].z) / (pts[hi].z - pts[lo].z);
		if (lo != null) return le[lo] - (pts[i].z - pts[lo].z) / VAPOUR_SCALE_M;
		return le[/** @type {number} */ (hi)];
	});
}

/**
 * @param {PathProfile} prof @param {boolean} surfaceLayer @param {boolean} [humidity]
 * @param {number} [latitudeDeg] surface gravity for the air above and below the levels (see createAtmosphere)
 */
function buildColumn(prof, surfaceLayer, humidity = false, latitudeDeg = NaN) {
	const levels = (prof.levels ?? [])
		.filter(l => Number.isFinite(l.h) && Number.isFinite(l.t) && Number.isFinite(l.p) && l.p > 0)
		.sort((a, b) => a.h - b.h)
		.filter((l, i, arr) => i === 0 || l.h > arr[i - 1].h + 1e-6);
	/** @type {{z:number, T:number, lp:number, le?:number}[]} */
	let pts = levels.map(l => ({ z: l.h, T: l.t + 273.15, lp: Math.log(l.p) }));
	if (!pts.length) throw new Error('Path profile has no usable levels');
	const vap = humidity ? vapourColumn(pts, levels) : null;
	if (vap) pts.forEach((q, i) => { q.le = vap[i]; });
	const s = pts[0];
	if (surfaceLayer && prof.water && Number.isFinite(prof.skinC) && s.z > 0 && s.z <= 10) {
		// log profile in potential temperature (theta = T + GAMMA_D z), so equal water and air temperatures
		// give the dry-adiabatic (neutral) lapse rate rather than an isothermal layer
		const GAMMA_D = G0 / 1004.7;
		const Ts = /** @type {number} */ (prof.skinC) + 273.15, L = Math.log(1 + s.z / SURFACE_Z0H);
		const dTheta = s.T + GAMMA_D * s.z - Ts;
		const low = [0, 0.002, 0.01, 0.03, 0.1, 0.3, 0.7, 1.2].filter(z => z < s.z * 0.95).map(z => {
			const T = Ts + dTheta * Math.log(1 + z / SURFACE_Z0H) / L - GAMMA_D * z;
			// vapour held at the lowest level's (the 2 m air's) value through the surface layer
			return { z, T, lp: s.lp + (s.z - z) * G0 / (R_DRY * (T + s.T) / 2), le: s.le };
		});
		pts = low.concat(pts);
	}
	const top = pts[pts.length - 1];
	const eOf = (/** @type {{le?: number}} */ q) => vap && Number.isFinite(q.le) ? Math.exp(/** @type {number} */ (q.le)) : 0;
	const above = createAtmosphere(top.T - 273.15, Math.exp(top.lp), top.z, eOf(top), latitudeDeg);
	// (its key is rounded)
	above.exactKey = [top.T, top.lp, top.z, eOf(top), latitudeDeg].join('|');
	const bottom = pts[0];
	const below = createAtmosphere(bottom.T - 273.15, Math.exp(bottom.lp), bottom.z, eOf(bottom), latitudeDeg);
	const zs = pts.map(q => q.z);
	// Bind all coefficients once. Each stage of a step uses the same piece, even past its border.
	/** @type {ColumnPiece[]} */
	const layers = pts.slice(1).map((q, i) => {
		const p = pts[i], dz = q.z - p.z;
		const le = vap ? /** @type {number} */ (p.le) : null;
		return { z: p.z, T: p.T, lp: p.lp, dT: (q.T - p.T) / dz, dlp: (q.lp - p.lp) / dz,
			le, dle: le === null ? 0 : (/** @type {number} */ (q.le) - le) / dz };
	});
	const pieces = { z: zs, layers, below, above };
	/** the piece the last height was in */
	let layer = 0;
	/** N = n - 1 and dN/dz at height z (exact for this column model) @param {number} z @returns {[number, number]} */
	const exact = z => {
		/** @type {[number, number]} */
		const out = [0, 0];
		if (z >= top.z) layer = zs.length - 1;
		else if (z <= bottom.z) layer = -1;
		else if (!(layer >= 0 && zs[layer] <= z && z < zs[layer + 1])) {
			let lo = 0, hi = zs.length - 1;
			while (hi - lo > 1) { const m = (lo + hi) >> 1; if (zs[m] <= z) lo = m; else hi = m; }
			layer = lo;
		}
		pieceInto(columnPiece(pieces, layer), z, out);
		return out;
	};
	// Tabulated for what looks through all heights at once (the bounds on how rays bend: minCurvature, fallBelow and the like; the
	// rays themselves use the exact air, rayTracer): 2 m steps to 3 km, 20 m steps to the top (COL_* below). The lowest few metres
	// (the surface layer over water) stay exact, and so do the steps that hold a level of the profile: there the temperature's
	// slope jumps, and with it dN/dz, which the table would smear over 2 m. The table is filled as its heights are asked for, and
	// its memory taken a page of COL_PAGE heights at a time.
	const size = COL_N1 + COL_N2 + 2;
	/** @type {ColumnTable} */
	const table = {
		pages: new Array(Math.ceil(size / COL_PAGE)).fill(null), filled: new Uint8Array(size), exact, thin: [],
		/** @param {number} i */
		fill(i) {
			const z = i <= COL_N1 ? i * COL_D1 : COL_Z1 + (i - COL_N1) * COL_D2;
			const v = exact(z);
			const page = table.pages[i >> COL_PAGE_BITS] ??= new Float64Array(2 * COL_PAGE);
			const k = (i & (COL_PAGE - 1)) << 1;
			page[k] = v[0]; page[k + 1] = v[1]; table.filled[i] |= 1;
		},
	};
	zs.forEach((z, j) => {
		const x = z < COL_Z1 ? z / COL_D1 : COL_N1 + (z - COL_Z1) / COL_D2;
		// (a level at one of the table's own heights: the steps on both sides, since that height can have only one of its slopes)
		for (const i of [Math.ceil(x) - 1, Math.floor(x)]) if (i >= 0 && i < size) table.filled[i] |= 2;
		if (j && z - zs[j - 1] <= (z < COL_Z1 ? COL_D1 : COL_D2)) table.thin.push((zs[j - 1] + z) / 2);
	});
	const pair = new Float64Array(2);
	/** @type {((z: number) => [number, number]) & { table: ColumnTable, pieces: ColumnPieces }} */
	const column = Object.assign((/** @type {number} */ z) => {
		columnInto(table, z, pair, 0);
		return /** @type {[number, number]} */ ([pair[0], pair[1]]);
	}, { table, pieces });
	return column;
}

/**
 * Temperature, ln P and (in moist air) ln e at the lower level and their slopes above it.
 * @typedef {{ z: number, T: number, lp: number, dT: number, dlp: number, le: number | null, dle: number }} ColumnPiece
 * @typedef {{ z: number[], layers: ColumnPiece[], below: Atmosphere, above: Atmosphere }} ColumnPieces
 */

/** @param {ColumnPieces} c @param {number} k */
function columnPiece(c, k) {
	return k < 0 ? c.below : k >= c.layers.length ? c.above : c.layers[k];
}

/**
 * N and dN/dz at height z by the selected piece's formula, to out[0..1]. A
 * height outside the piece gets what the formula gives there: the ray tracer's trial steps reach past a border.
 * @param {ColumnPiece | Atmosphere} c @param {number} z @param {Float64Array | number[]} out
 */
function pieceInto(c, z, out) {
	if ('both' in c) { const v = c.both(z); out[0] = v[0]; out[1] = v[1]; return; }
	const h = z - c.z, dT = c.dT, dlp = c.dlp, T = c.T + dT * h, P = Math.exp(c.lp + dlp * h);
	if (c.le === null) {
		const N = REFR_K * P / T;
		out[0] = N; out[1] = N * (dlp - dT / T);
		return;
	}
	const dle = c.dle, e = Math.exp(c.le + dle * h), N = REFR_K * (P - VAPOUR_BETA * e) / T;
	out[0] = N; out[1] = REFR_K * (P * dlp - VAPOUR_BETA * e * dle) / T - N * dT / T;
}

// Column tables: 2 m steps to 3 km, 20 m steps to the top (see buildColumn)
const COL_Z1 = 3000, COL_D1 = 2, COL_D2 = 20, COL_ZEXACT = 3;
const COL_N1 = COL_Z1 / COL_D1, COL_N2 = Math.ceil((PATH_TOP_M + 2000 - COL_Z1) / COL_D2);
/** Heights per page of a column table (a power of two): N and dN/dz side by side, allocated when first written */
const COL_PAGE_BITS = 6, COL_PAGE = 1 << COL_PAGE_BITS;

/**
 * A column's lazily filled table of N and dN/dz, plus the exact model for what the table doesn't cover.
 * Height i is at pages[i >> COL_PAGE_BITS][2k] (N) and [2k + 1] (dN/dz), k = i & (COL_PAGE - 1); a page is
 * null until one of its heights is filled (filled[i] & 1). filled[i] & 2: a level lies from height i to i + 1, where the exact model
 * is used. thin: the middle of each layer between two levels no thicker than a step, which sampling by steps can miss.
 * Plain data rather than a closure per column, so the lookups all go through one function
 * (columnInto) that the engine can inline: a closure per column made that call site see one function per
 * column, too many to inline.
 * @typedef {{ pages: (Float64Array | null)[], filled: Uint8Array, thin: number[],
 *             exact: (z: number) => [number, number], fill: (i: number) => void }} ColumnTable
 */

/**
 * N and dN/dz at z written to out[o], out[o + 1] (no allocation).
 * The lowest few metres (the surface layer over water), the steps holding a level and anything above the table stay exact.
 * @param {ColumnTable} t @param {number} z @param {Float64Array} out @param {number} o
 */
function columnInto(t, z, out, o) {
	if (z < COL_ZEXACT) { const v = t.exact(z); out[o] = v[0]; out[o + 1] = v[1]; return; }
	const x = z < COL_Z1 ? z / COL_D1 : COL_N1 + (z - COL_Z1) / COL_D2;
	const i = Math.floor(x);
	if (i >= COL_N1 + COL_N2 + 1) { const v = t.exact(z); out[o] = v[0]; out[o + 1] = v[1]; return; }
	const filled = t.filled;
	if (filled[i] !== 1) {
		if (filled[i] & 2) { const v = t.exact(z); out[o] = v[0]; out[o + 1] = v[1]; return; }
		t.fill(i);
	}
	if (!(filled[i + 1] & 1)) t.fill(i + 1);
	const f = x - i, k = (i & (COL_PAGE - 1)) << 1;
	const a = /** @type {Float64Array} */ (t.pages[i >> COL_PAGE_BITS]);
	// height i + 1 is on the same page, or first on the next
	const b = k + 2 < 2 * COL_PAGE ? a : /** @type {Float64Array} */ (t.pages[(i + 1) >> COL_PAGE_BITS]), kb = (k + 2) & (2 * COL_PAGE - 1);
	out[o] = a[k] + (b[kb] - a[k]) * f;
	out[o + 1] = a[k + 1] + (b[kb + 1] - a[k + 1]) * f;
}

/**
 * The most a step of a ray may be off by itself (radians): of the ray's direction, and of its height as an angle seen from the eye. The
 * Sun climbs at most 15" a second, so 0.01 s of sunrise is 0.15" or 7e-7 rad; a step's error grows along the ray that follows, most in
 * a strong inversion where it skims along a layer (there 1e-10 left 0.3 s, 1e-11 0.03 s). Of 645 times in strong inversions and other
 * hard air, 1e-12 gave each the same as 1e-13.
 */
const RAY_TOLERANCE = 1e-12;
/**
 * RAY_TOLERANCE for the rays that only bound what a vantage point can see (thrFloor), let down past the surface: under half the steps. They led
 * up to 1.1e-3 deg from where RAY_TOLERANCE's did (380,000 rays of eight areas in random air, ducts among it, 27 December 2026), a ninth of
 * the THRESHOLD_SLACK_DEG those bounds are lowered by. Not for rays that come near the surface: there even 1e-10 left thresholds up to
 * 0.1 deg off.
 */
const BOUND_RAY_TOLERANCE = 1e-9;
/** How far (m) a ray held in a duct is followed: about 40 % of the way round the Earth (a choice) */
const RAY_REACH_M = 1.6e7;
/**
 * How near level (rad) a ray that meets a forecast level counts as running along it, where the air on both sides turns it back to the level:
 * a seventh of the 7e-7 rad that 0.01 s of sunrise is (RAY_TOLERANCE). Stepped across the level instead, it takes the more steps the nearer
 * it is, without end at the level itself. With this the most any took was 600,000 (4,000 rays aimed within 0.1 mm of a level, in made-up air
 * 3 to 20 C warmer 23 m up, 27 December 2026); real air of 2,828 mornings and evenings took 209.
 */
const ALONG_LEVEL_RAD = 1e-7;
/** The least stretch (m) a ray is carried along a level at once; a shorter one is stepped (a choice: it only has to get on) */
const ALONG_LEVEL_MIN_M = 1;
/** The most steps tried for one ray: five times the most any took (see ALONG_LEVEL_RAD), a few seconds (a choice) */
const RAY_MOST_STEPS = 3e6;

/**
 * The rest of a ray's way, once it climbs past the last column and above the forecast (skyBend), is looked up between rays this far apart
 * in elevation (deg), by the polynomial through SKY_POINTS of them.
 */
const SKY_STEP_DEG = 0.1, SKY_POINTS = 8;

/** A ray took more than RAY_MOST_STEPS. That says nothing about where it leads, unlike NaN: it leads nowhere */
export class RayWorkError extends Error {
	constructor() {
		super(`A ray took more than ${RAY_MOST_STEPS} steps`);
		this.name = 'RayWorkError';
	}
}

/**
 * Traces rays through columns of air at distances ds (m) in the vertical plane: height z and elevation b against the ground angle th,
 *     dz/dth = r tan b,   db/dth = 1 + (r dN/dz - R dN/dd tan b) / (1 + N),   r = R + z,
 * by Dormand and Prince's 5(4) Runge-Kutta pair (J. Comput. Appl. Math. 6, 1980), whose error estimate sets each step's length
 * (Hairer, Norsett and Wanner, Solving Ordinary Differential Equations I, II.4-II.6: the 0.9, 0.2 and 5 below are theirs).
 * The temperature's slope, and with it the ray's curvature, jumps at every level of the forecast. Steps end on those borders, as van
 * der Werf does (Applied Optics 42, 354, 2003, section 5), and each is worked out with one piece's formulas throughout. Steps of a
 * fixed 80 m jumped through thin layers: with 1.9 m of warm air just above the eye they put
 * one spot's visible sunrise 13 s off and its town's 3.6 s (Five Towns, 28 December 2026).
 * @param {ColumnPieces[]} cols @param {number[]} ds ascending @param {number[]} marks distances (m) steps end at as well, ascending
 */
function rayTracer(cols, ds, marks) {
	/**
	 * The air between two columns, a and b (one: a alone): the borders of their pieces in height, merged, and which piece of each lies
	 * below border i (the last: above them all). from, width: where b's share starts and is whole (m); end: where the cell ends.
	 * @typedef {{ a: (ColumnPiece | Atmosphere)[], b: (ColumnPiece | Atmosphere)[], one: boolean, zs: number[], from: number, width: number, end: number }} Cell
	 */
	/** @type {Cell[]} by the column before it, plus one (0: before the first column) */
	const cells = [];
	const borders = (/** @type {ColumnPieces} */ c) => [...c.z, ...c.above.kinks.filter(z => z > c.z[c.z.length - 1] && z < PATH_TOP_M)];
	/** @param {number} j */
	const cellAfter = j => {
		if (cells[j + 1]) return cells[j + 1];
		const one = j < 0 || j === cols.length - 1, a = cols[Math.max(0, j)], b = one ? a : cols[j + 1];
		const zs = [...new Set([...borders(a), ...borders(b), PATH_TOP_M])].sort((x, y) => x - y);
		const pieces = (/** @type {ColumnPieces} */ c) => {
			let k = -1;
			return [-Infinity, ...zs].map(z => {
				while (k + 1 < c.z.length && c.z[k + 1] <= z) k++;
				return columnPiece(c, k);
			});
		};
		const left = pieces(a);
		return cells[j + 1] = { a: left, b: one ? left : pieces(b), one, zs, from: one ? 0 : ds[j], width: one ? 1 : ds[j + 1] - ds[j],
			end: j < 0 ? ds[0] : one ? Infinity : ds[j + 1] };
	};

	/** the cell the ray is in, the column before it, and the piece of the cell */
	let cell = cellAfter(cols.length === 1 || ds[0] <= 0 ? 0 : -1), j = 0, piece = 0;
	let R = 0, eye = 0, th = 0, z = 0, b = 0;
	/** the next step's length, and whether the slopes at its start are yet to be worked out */
	let h = 0, fresh = true, tolerance = RAY_TOLERANCE;
	/** the steps tried since aim */
	let tried = 0;
	/** the ray's end (rad), and the distances (rad) on the way where a step ends, with the next one's place */
	let end = 0, at = 0;
	/** @type {number[]} */
	let stops = [];

	const A = new Float64Array(2), B = new Float64Array(2);
	/** the slopes at the seven stages (1 to 7) of z and b */
	const kz = new Float64Array(8), kb = new Float64Array(8);
	/** the step as polynomials in its fraction */
	const pz = new Float64Array(5), pb = new Float64Array(5);
	/** the slopes at a point, to stage i @param {number} i @param {number} t @param {number} y @param {number} e */
	const slopes = (i, t, y, e) => {
		pieceInto(cell.a[piece], y, A);
		let N = A[0], dz = A[1], dd = 0;
		if (!cell.one) {
			pieceInto(cell.b[piece], y, B);
			const w = (R * t - cell.from) / cell.width;
			dd = (B[0] - A[0]) / cell.width;
			N += (B[0] - A[0]) * w; dz += (B[1] - A[1]) * w;
		}
		const r = R + y, tan = Math.tan(e);
		kz[i] = r * tan; kb[i] = 1 + (r * dz - R * dd * tan) / (1 + N);
	};
	/** the pair's stages, its 5th-order step and that less the 4th-order one, for slopes k and a step H */
	const y2 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H / 5 * k[1];
	const y3 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (3 / 40 * k[1] + 9 / 40 * k[2]);
	const y4 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (44 / 45 * k[1] - 56 / 15 * k[2] + 32 / 9 * k[3]);
	const y5 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (19372 / 6561 * k[1] - 25360 / 2187 * k[2] + 64448 / 6561 * k[3] - 212 / 729 * k[4]);
	const y6 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (9017 / 3168 * k[1] - 355 / 33 * k[2] + 46732 / 5247 * k[3] + 49 / 176 * k[4] - 5103 / 18656 * k[5]);
	const y7 = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (35 / 384 * k[1] + 500 / 1113 * k[3] + 125 / 192 * k[4] - 2187 / 6784 * k[5] + 11 / 84 * k[6]);
	const off = (/** @type {Float64Array} */ k, /** @type {number} */ H) => H * (71 / 57600 * k[1] - 71 / 16695 * k[3] + 71 / 1920 * k[4] - 17253 / 339200 * k[5] + 22 / 525 * k[6] - 1 / 40 * k[7]);
	/** the pair's 4th-order interpolant from y0 to y1 as a polynomial in the step's fraction (Hairer et al., II.6) */
	const between = (/** @type {Float64Array} */ k, /** @type {number} */ y0, /** @type {number} */ y1, /** @type {number} */ H, /** @type {Float64Array} */ p) => {
		const c2 = y1 - y0, c3 = H * k[1] - c2, c4 = c2 - H * k[7] - c3;
		const c5 = H * (-12715105075 / 11282082432 * k[1] + 87487479700 / 32700410799 * k[3] - 10690763975 / 1880347072 * k[4]
			+ 701980252875 / 199316789632 * k[5] - 1453857185 / 822651844 * k[6] + 69997945 / 29380423 * k[7]);
		p[0] = y0; p[1] = c2 + c3; p[2] = c4 + c5 - c3; p[3] = -c4 - 2 * c5; p[4] = c5;
	};
	const value = (/** @type {Float64Array} */ p, /** @type {number} */ x) => (((p[4] * x + p[3]) * x + p[2]) * x + p[1]) * x + p[0];
	/** where p crosses v between lo and hi: Newton's steps, halving where they leave the bracket @param {Float64Array} p @param {number} v @param {number} lo @param {number} hi */
	const crossing = (p, v, lo, hi) => {
		const rising = value(p, hi) > value(p, lo);
		let x = (lo + hi) / 2;
		for (let i = 0; i < 60; i++) {
			const y = value(p, x) - v;
			if (y === 0) break;
			if ((y < 0) === rising) lo = x; else hi = x;
			let to = x - y / (((4 * p[4] * x + 3 * p[3]) * x + 2 * p[2]) * x + p[1]);
			if (!(to > lo && to < hi)) to = (lo + hi) / 2;
			if (Math.abs(to - x) < 1e-15) break;                       // (as fine as the fraction can tell)
			x = to;
		}
		return x;
	};
	/** @param {number} column */
	const enter = column => {
		j = column; cell = cellAfter(j); fresh = true; piece = 0;
		while (piece < cell.zs.length && (cell.zs[piece] < z || (cell.zs[piece] === z && b >= 0))) piece++;
	};

	/**
	 * How far (rad) a level ray at the border above piece `lower` is held to it, up to `limit`: while it climbs in the air below and falls in
	 * the air above. Between columns both slopes change evenly with the distance. th: not at all.
	 * @param {number} lower @param {number} limit
	 */
	const heldUntil = (lower, limit) => {
		const was = piece;
		/** the slope of a level ray's elevation in a piece @param {number} p @param {number} t */
		const slope = (p, t) => { piece = p; slopes(1, t, z, 0); return kb[1]; };
		const below = slope(lower, th), above = slope(lower + 1, th);
		let share = 0;
		if (below > 0 && above < 0) {
			const belowEnd = slope(lower, limit), aboveEnd = slope(lower + 1, limit);
			share = Math.min(1, belowEnd > 0 ? 1 : below / (below - belowEnd), aboveEnd < 0 ? 1 : above / (above - aboveEnd));
		}
		piece = was;
		return share === 1 ? limit : th + (limit - th) * share;
	};

	const ray = {
		/** the ray after its last step: height (m), elevation (rad) and ground distance (m) */
		height: 0, angle: 0, distanceM: 0,
		/** the least height in that step, and the middle of the step (m): the surface under it is the same all along */
		low: 0, lowM: 0,
		/** whether that step ended on a border of the air's pieces */
		atBorder: false,
		/** @param {number} ho @param {number} aDeg @param {number} earthM @param {number} distM where it ends @param {NearFloor | null} near @param {number} [tol] see RAY_TOLERANCE */
		aim(ho, aDeg, earthM, distM, near, tol = RAY_TOLERANCE) {
			R = earthM; tolerance = tol; th = 0; tried = 0; z = eye = ho; b = aDeg * DEG; at = 0;
			end = Math.min(distM, RAY_REACH_M) / R;
			stops = (near ? [...marks, near.m].sort((x, y) => x - y) : marks).map(d => d / R);
			enter(cols.length === 1 || ds[0] <= 0 ? 0 : -1);
			h = 1;                                                     // (a radian: the error estimate brings it down)
		},
		/** One step, as far as the first border it meets, or along the border that holds it. False once the ray is at its end. */
		step() {
			ray.atBorder = false;
			while (at < stops.length && stops[at] <= th) at++;
			while (cell.end / R <= th) enter(j + 1);
			const limit = Math.min(end, cell.end / R, at < stops.length ? stops[at] : Infinity);
			const floor = piece > 0 ? cell.zs[piece - 1] : -Infinity, roof = piece < cell.zs.length ? cell.zs[piece] : Infinity;
			if (Math.abs(b) <= ALONG_LEVEL_RAD && (z === roof || z === floor)) {
				const to = heldUntil(z === roof ? piece : piece - 1, limit);
				fresh = true;                                              // (its slopes took the place of the ray's)
				if (R * (to - th) > ALONG_LEVEL_MIN_M) {
					ray.low = ray.height = z; ray.lowM = R * (th + to) / 2;
					th = to; b = ray.angle = 0;
					ray.distanceM = th === cell.end / R ? cell.end : R * th;
					return th < end;
				}
			}
			if (fresh) { slopes(1, th, z, b); fresh = false; }
			let H = 0, z1 = 0, b1 = 0, next = 0, whole = false;
			for (;;) {
				if (++tried > RAY_MOST_STEPS) throw new RayWorkError();
				whole = th + h >= limit; H = whole ? limit - th : h;
				slopes(2, th + H / 5, z + y2(kz, H), b + y2(kb, H));
				slopes(3, th + H * 3 / 10, z + y3(kz, H), b + y3(kb, H));
				slopes(4, th + H * 4 / 5, z + y4(kz, H), b + y4(kb, H));
				slopes(5, th + H * 8 / 9, z + y5(kz, H), b + y5(kb, H));
				slopes(6, th + H, z + y6(kz, H), b + y6(kb, H));
				z1 = z + y7(kz, H); b1 = b + y7(kb, H);
				slopes(7, th + H, z1, b1);
				// (an error in height moves the ray sideways by its cosine's share, seen from as far as the ray has come)
				const err = Math.max(Math.abs(off(kb, H)), Math.abs(off(kz, H) * Math.cos(b)) / Math.hypot(R * (th + H), z1 - eye)) / tolerance;
				// (no number: far too long a step)
				next = err >= 0 ? H * Math.min(5, Math.max(0.2, 0.9 * Math.pow(err, -0.2))) : H * 0.2;
				if (err <= 1) break;
				if (th + next === th) { ray.low = ray.height = NaN; return false; }
				h = next;
			}
			ray.low = z;
			// where it turns (b passes 0) within the step: one way up to there, the other after it
			const turns = b !== 0 && (b < 0) !== (b1 < 0), up = b > 0 || (b === 0 && b1 > 0);
			if (turns || z1 > roof || z1 < floor) {
				between(kz, z, z1, H, pz); between(kb, b, b1, H, pb);
				const turn = turns ? crossing(pb, 0, 0, 1) : 1, zTurn = turns ? value(pz, turn) : z1;
				let to = NaN, x = 1;
				if (up ? zTurn > roof : zTurn < floor) { to = up ? roof : floor; x = crossing(pz, to, 0, turn); }
				else if (turns && (up ? z1 < floor : z1 > roof)) { to = up ? floor : roof; x = crossing(pz, to, turn, 1); }
				if (turns && turn < x) ray.low = Math.min(ray.low, zTurn);
				if (!Number.isNaN(to)) {
					ray.lowM = R * (th + H * x / 2);
					b = value(pb, x); th += H * x; z = to; piece += to === roof ? 1 : -1; h = next; fresh = true;
					ray.low = Math.min(ray.low, z); ray.height = z; ray.angle = b; ray.distanceM = R * th; ray.atBorder = true;
					return true;
				}
			}
			ray.lowM = R * (th + H / 2);
			th = whole ? limit : th + H; z = z1; b = b1; kz[1] = kz[7]; kb[1] = kb[7];
			if (!whole || next > h) h = next;
			ray.low = Math.min(ray.low, z); ray.height = z; ray.angle = b;
			ray.distanceM = th === cell.end / R ? cell.end : R * th;
			return th < end;
		},
	};
	return ray;
}

/** small string hash for cache keys @param {string} s */
function hashString(s) {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

/** ids for profile arrays that come without a key, so the result cache can tell them apart @type {WeakMap<object, number>} */
const pathIds = new WeakMap();
let nextPathId = 0;

/**
 * What identifies a provider's answer in the result cache: its key, or for one without a key its profile array (by
 * identity) or its values. Equal answers give equal times, so equal keys must mean equal air.
 * @param {AtmosphereSpec | null | undefined} spec
 */
function airKey(spec) {
	if (spec == null) return 'std';
	const s = /** @type {any} */ (spec);
	if (typeof s.key === 'string') return s.key;
	if (s.path && typeof s.path === 'object') {
		let id = pathIds.get(s.path);
		if (id === undefined) pathIds.set(s.path, id = ++nextPathId);
		return 'path#' + id;
	}
	return JSON.stringify(spec);
}

/**
 * Atmosphere that varies along the path, from profiles at increasing distances (km) along the Sun's
 * azimuth. The first profile should be at (or near) the observer.
 * @param {PathProfile[]} profiles
 * @param {string} [key] cache key; derived from the data when omitted
 * @param {{ surfaceLayer?: boolean, humidity?: boolean, latitudeDeg?: number }} [options] surfaceLayer: model
 *   the sea surface layer, wave crests and inferior mirages over water (default true here; ROYSPACalculator
 *   turns it off unless asked, see header item 8). humidity: use the levels' td / rh (default false; header,
 *   item 10). latitudeDeg: surface gravity above and below the levels (default standard gravity)
 * @returns {Medium}
 */
export function createPathAtmosphere(profiles, key, options = {}) {
	const surfaceLayer = options.surfaceLayer ?? true;
	const humidity = options.humidity ?? false;
	const latitudeDeg = options.latitudeDeg ?? NaN;
	const sorted = [...profiles].sort((a, b) => a.distanceKm - b.distanceKm);
	if (!sorted.length) throw new Error('No path profiles');
	const ds = sorted.map(p => p.distanceKm * 1000);
	const cols = sorted.map(p => buildColumn(p, surfaceLayer, humidity, latitudeDeg));
	const tabs = cols.map(c => c.table);
	/** heights in the layers that sampling every COL_D1 would miss (ColumnTable.thin), ascending */
	const thin = [...new Set(tabs.flatMap(t => t.thin))].sort((a, b) => a - b);
	const moist = humidity && sorted.some(p => (p.levels ?? []).some(l => Number.isFinite(l.td) || Number.isFinite(l.rh)));
	/**
	 * Lowest height from which a climbing ray past the last column can never come back down, for this
	 * Earth radius (see `run`), or Infinity if there is none. Cached per radius.
	 * @type {Map<number, number>}
	 */
	const climbSafeFrom = new Map();
	/** @param {number} R */
	const safeHeight = R => {
		let z = climbSafeFrom.get(R);
		if (z !== undefined) return z;
		// Past the last column there is no sideways gradient, so a ray at elevation b in (0, pi/2) has
		// db/ds = cos b ((1 + N) + r dN/dz) / (r (1 + N)). With (1 + N) + rMax dN/dz >= 0 at every table node
		// from a height up (rMax: the top of the table), it holds at every interpolated point there too
		// (it is linear in N and dN/dz, and r <= rMax only helps when dN/dz < 0), so b never decreases and
		// the ray only climbs. Checked on the table's own values, from the top down to the first node
		// where it fails.
		const t = tabs[tabs.length - 1], rMax = R + COL_Z1 + (COL_N2 + 1) * COL_D2;
		let i = COL_N1 + COL_N2 + 1;
		for (; i >= 0; i--) {
			if (!(t.filled[i] & 1)) t.fill(i);
			const page = /** @type {Float64Array} */ (t.pages[i >> COL_PAGE_BITS]), k = (i & (COL_PAGE - 1)) << 1;
			if (!(1 + page[k] + rMax * page[k + 1] >= 0)) break;
		}
		const lowest = i + 1;
		z = lowest > COL_N1 + COL_N2 + 1 ? Infinity
			: Math.max(COL_ZEXACT, lowest <= COL_N1 ? lowest * COL_D1 : COL_Z1 + (lowest - COL_N1) * COL_D2);
		for (const h of t.thin) {
			const [N, dN] = t.exact(h);
			if (h > z && !(1 + N + rMax * dN >= 0)) z = h + COL_D2;       // (past that layer, thinner than COL_D1)
		}
		climbSafeFrom.set(R, z);
		return z;
	};
	/** ground distance from which only the last column applies (no sideways gradient) */
	const dLast = tabs.length === 1 ? -Infinity : ds[ds.length - 1];

	/** the air past the last column alone: made when a ray first needs it */
	const sky = once(() => rayTracer([cols[cols.length - 1].pieces], [0], []));
	const lastTop = cols[cols.length - 1].pieces.z[cols[cols.length - 1].pieces.z.length - 1];
	const above = cols[cols.length - 1].pieces.above;
	/**
	 * How much (rad) the direction of a ray still turns, against the ground's own turning, from height z up out of the air, where it climbs at
	 * elevation b (rad). Past the last column and above its levels the air changes only with height, so this depends on z and b alone, and
	 * smoothly on b: rays are traced at a few elevations, and the others lie between them. NaN: too near level or straight up for that (trace it).
	 * @param {number} z @param {number} b @param {number} R
	 */
	const skyBend = (z, b, R) => {
		const x = b / DEG / SKY_STEP_DEG, first = Math.floor(x) - SKY_POINTS / 2 + 1;
		if (first < 1 || (first + SKY_POINTS - 1) * SKY_STEP_DEG >= 90) return NaN;
		const known = skyRays.get(above.exactKey + '|' + R + '|' + z, () => new Map());
		let sum = 0;
		for (let i = first; i < first + SKY_POINTS; i++) {
			let v = known.get(i);
			if (v === undefined) {
				const ray = sky(), from = i * SKY_STEP_DEG;
				ray.aim(z, from, R, Infinity, null);
				while (ray.step() && ray.height < PATH_TOP_M);
				known.set(i, v = ray.height >= PATH_TOP_M ? ray.angle - ray.distanceM / R - from * DEG : NaN);
			}
			// Lagrange's polynomial
			for (let j = first; j < first + SKY_POINTS; j++) if (j !== i) v *= (x - j) / (i - j);
			sum += v;
		}
		return sum;
	};

	/**
	 * The ray integration. With `probe`, the caller only needs to know whether the ray comes down to the
	 * surface (NaN) or not, so it stops as soon as the ray provably can't come down any more: climbing
	 * (0 < b < 1 rad), past the last column and above safeHeight(R), where b only grows and r only
	 * increases. It then returns 0
	 * instead of the refraction. Whether the result is NaN is exactly what the full trace would give.
	 * With `clear`, a probe that measures as well: it returns the ray's least clearance above the surface (m),
	 * as far as the probe would trace it, negative for a ray that comes down to it (traced
	 * on past it until it turns up again or is CLEAR_DEPTH_M below it). Negative exactly where the probe gives
	 * NaN, and it changes smoothly with aDeg, so the sea horizon is found in a few rays (seaHorizon).
	 * A ray that turns down where the air no longer changes along the way never leaves it (it is symmetric about its highest
	 * point), so it is not followed further; with `clear`, until it has passed its lowest point after that.
	 * @param {number} ho @param {number} aDeg @param {number} R @param {number} floorM @param {boolean} probe
	 * @param {NearFloor | null} [near] the surface near the eye, where it differs (see NearFloor)
	 * @param {boolean} [clear] @param {number} [tolerance] see RAY_TOLERANCE
	 */
	const run = (ho, aDeg, R, floorM, probe, near = null, clear = false, tolerance = RAY_TOLERANCE) => {
		// straight up: across every layer squarely, so not bent (and tan b has no value there)
		if (aDeg >= 90) return clear ? Infinity : 0;
		const zSafe = probe || clear ? safeHeight(R) : Infinity;
		/** from here on (m) the air and the surface stay the same */
		const evenFrom = Math.max(dLast, near ? near.m : 0);
		let least = Infinity;
		/** the ray's last elevation that wasn't level, and where the last step ended (m) */
		let last = aDeg, from = 0, turnedDown = false;
		rays.aim(ho, aDeg, R, Infinity, near, tolerance);
		for (;;) {
			const going = rays.step(), c = rays.low - surfaceAt(rays.lowM, floorM, near);
			const z = rays.height, b = rays.angle;
			if (clear) {
				if (c < least) least = c;
				if (least < 0 && (b > 0 || c < -CLEAR_DEPTH_M)) return least;
			} else if (c < 0) return NaN;
			if (b > 0 && b < 1 && z >= zSafe && rays.distanceM >= dLast) return clear ? least : 0;
			if (z >= PATH_TOP_M) return clear ? least : aDeg - (b - rays.distanceM / R) / DEG;
			// at a border of the air above the forecast (its top, or a layer's of the standard atmosphere)
			if (!clear && b > 0 && z >= lastTop && rays.atBorder && rays.distanceM >= dLast) {
				const bend = skyBend(z, b, R);
				if (!Number.isNaN(bend)) return aDeg - (b + bend - rays.distanceM / R) / DEG;
			}
			if (from >= evenFrom) {
				if (last > 0 && b < 0) turnedDown = true;
				if (turnedDown && (!clear || (last < 0 && b > 0))) return clear ? least : NaN;
			}
			if (b !== 0) last = b;
			from = rays.distanceM;
			// held by a duct all the way round (or lost): it never leaves the air
			if (!going) return clear && !Number.isNaN(z) ? least : NaN;
		}
	};
	/**
	 * The surface that blocks a ray at ground distance d: the basin floor, else the wave crests over water (0 when no column is over
	 * water, so the nearest-column search is skipped then)
	 * @param {number} d @param {number} floorM @param {NearFloor | null} near
	 */
	const surfaceAt = (d, floorM, near) => {
		const fl = near && d < near.m ? near.floorM : floorM;
		return fl < 0 ? fl : fl + (anyWater ? clearance(d) : 0);
	};
	/**
	 * Trace a ray from height ho with apparent altitude aDeg. Returns the refraction (degrees), or NaN
	 * if the ray comes down to the surface (sea level, or floorM in a basin below sea level).
	 * @param {number} ho @param {number} aDeg @param {number} R @param {number} [floorM] @param {NearFloor | null} [near]
	 */
	const trace = (ho, aDeg, R, floorM = 0, near = null) => run(ho, aDeg, R, floorM, false, near);

	/**
	 * Height (m above sea level) at ground distance distM of the ray leaving an observer at height ho with
	 * apparent altitude aDeg, traced through the columns as the path medium's solar rays. -Infinity if the ray comes down below the floor (sea level, or a basin floor) before it.
	 * @param {number} ho @param {number} aDeg @param {number} R @param {number} distM @param {number} [floorM]
	 * @param {NearFloor | null} [near] the surface near the eye, where it differs (see NearFloor)
	 */
	const rayHeightAt = (ho, aDeg, R, distM, floorM = 0, near = null) => {
		rays.aim(ho, aDeg, R, distM, near);
		for (;;) {
			const going = rays.step();
			if (!going) return distM <= RAY_REACH_M && !Number.isNaN(rays.height) ? rays.height : -Infinity;
			if (rays.low < (near && rays.lowM < near.m ? near.floorM : floorM)) return -Infinity;
		}
	};

	// without the surface layer the sea is a smooth surface at sea level: no wave crests, no mirage
	const water = sorted.map(p => surfaceLayer && !!p.water);
	const anyWater = water.some(w => w);
	// an inferior mirage needs water warmer than the air above it
	const warmWater = surfaceLayer && sorted.some(p => p.water && Number.isFinite(p.skinC) && p.levels?.length
		&& /** @type {number} */ (p.skinC) > p.levels[0].t);
	/** blocking height of the surface at ground distance d (nearest profile decides water / land) @param {number} d */
	const clearance = d => {
		let j = 0;
		while (j < ds.length - 1 && Math.abs(ds[j + 1] - d) < Math.abs(ds[j] - d)) j++;
		return water[j] ? WAVE_CLEARANCE_M : 0;
	};
	// (over water the surface follows the nearest column's, so it changes halfway between two)
	const rays = rayTracer(cols.map(c => c.pieces), ds, anyWater ? ds.slice(1).map((d, k) => (d + ds[k]) / 2) : []);
	// n (R + z) of every column at the tables' heights (columnInto: 2 m to 3 km, 20 m
	// above), from the Dead Sea shore (about -430 m, the lowest land) to the top of the tables; per radius
	/** @type {Map<number, { z: Float64Array, m: Float64Array[] }>} */
	const grids = new Map();
	/** @param {number} R */
	const invariantGrid = R => {
		let g = grids.get(R);
		if (g) return g;
		const zl = [];
		for (let z = LOWEST_LAND_M; z < COL_Z1; z += COL_D1) zl.push(z);
		for (let z = COL_Z1; z <= COL_Z1 + COL_N2 * COL_D2; z += COL_D2) zl.push(z);
		const z = Float64Array.from(zl), v = new Float64Array(2);
		g = { z, m: tabs.map(t => z.map(h => { columnInto(t, h, v, 0); return (1 + v[0]) * (R + h); })) };
		grids.set(R, g);
		return g;
	};
	/** grid index at or just below height h @param {{ z: Float64Array }} g @param {number} h */
	const gridIndex = (g, h) => {
		let lo = 0, hi = g.z.length - 1;
		if (h <= g.z[0]) return 0;
		if (h >= g.z[hi]) return hi;
		while (hi - lo > 1) { const k = (lo + hi) >> 1; if (g.z[k] <= h) lo = k; else hi = k; }
		return lo;
	};
	/** n (R + z) at height h, linear between grid heights @param {{ z: Float64Array }} g @param {Float64Array} m @param {number} h */
	const gridAt = (g, m, h) => {
		const k = Math.min(gridIndex(g, h), g.z.length - 2);
		return m[k] + (m[k + 1] - m[k]) * (h - g.z[k]) / (g.z[k + 1] - g.z[k]);
	};
	const nearCol = cols[0];
	/** minCurvature's bands: least bending with height, greatest change along the ground @type {Map<number, [number, number]>} */
	const curvatures = new Map();
	/** thresholdDip's K by radius: each column's, every COL_D1 from LOWEST_LAND_M to COL_Z1, and in the thin layers @type {Map<number, { zs: number[], Ks: Float64Array[] }>} */
	const bendings = new Map();
	/** sharpest()'s answer */
	let sharpest = NaN;
	return {
		key: (key ?? 'path|' + hashString(JSON.stringify(sorted))) + (surfaceLayer ? '|sl' : '') + (moist ? '|h' : '')
			+ (Number.isFinite(latitudeDeg) ? '|lat' + latitudeDeg.toFixed(2) : ''),
		nm1: z => nearCol(z)[0],
		dndh: z => nearCol(z)[1],
		refraction: trace,
		boundRefraction: (ho, aDeg, R, floorM) => run(ho, aDeg, R, floorM, false, null, false, BOUND_RAY_TOLERANCE),
		heightAt: rayHeightAt,
		// the sharpest bending of a level ray (-dN/dz / (1 + N), per metre) anywhere in [zLo, zHi], every 2 m,
		// in every column: rays curve more than the Earth (and a ridge can show more than one image) only where
		// it exceeds 1 / R
		maxCurvature(zLo, zHi) {
			const v = new Float64Array(2);
			let best = -Infinity;
			for (const t of tabs) {
				const at = (/** @type {number} */ z) => { columnInto(t, z, v, 0); best = Math.max(best, -v[1] / (1 + v[0])); };
				for (let z = Math.max(0, zLo); z <= zHi; z += 2) at(z);
				for (const z of thin) if (z >= Math.max(0, zLo) && z <= zHi) at(z);
			}
			return best;
		},
		// maxCurvature over all the land's heights up to COL_Z1, looked for once
		sharpest() {
			if (Number.isNaN(sharpest)) {
				const v = new Float64Array(2);
				sharpest = -Infinity;
				for (const t of tabs) {
					const at = (/** @type {number} */ z) => { columnInto(t, z, v, 0); sharpest = Math.max(sharpest, -v[1] / (1 + v[0])); };
					for (let z = LOWEST_LAND_M; z <= COL_Z1; z += COL_D1) at(z);
					for (const z of thin) if (z > LOWEST_LAND_M && z < COL_Z1) at(z);
				}
			}
			return sharpest;
		},
		// the least a ray between those heights bends towards the Earth (per metre), negative where it can bend away
		// (air cooling faster than about 34 K/km). Between two columns the field is their linear mix, so the extremes
		// are at the columns; steepest: the sine of the steepest ray asked about, for the change along the ground.
		// Taken over whole CURVATURE_BAND_M bands (a wider range gives a lower, still valid, bound), so that a
		// vantage set's points mostly ask for the same ones.
		minCurvature(zLo, zHi, steepest) {
			const lo = Math.floor(zLo / CURVATURE_BAND_M), hi = Math.ceil(zHi / CURVATURE_BAND_M);
			let vertical = Infinity, along = 0;
			for (let b = lo; b < Math.max(hi, lo + 1); b++) {
				let band = curvatures.get(b);
				if (!band) {
					band = [Infinity, 0];
					const v = new Float64Array(4);
					const from = b * CURVATURE_BAND_M, to = (b + 1) * CURVATURE_BAND_M, zs = thin.filter(z => z > from && z < to);
					for (let z = from; z <= to; z += COL_D1) zs.push(z);
					for (const z of zs)
						for (let j = 0; j < tabs.length; j++) {
							columnInto(tabs[j], z, v, 0);
							band[0] = Math.min(band[0], -v[1] / (1 + v[0]));
							if (j + 1 < tabs.length) {
								columnInto(tabs[j + 1], z, v, 2);
								band[1] = Math.max(band[1], Math.abs(v[2] - v[0]) / (ds[j + 1] - ds[j]));
							}
						}
					curvatures.set(b, band);
				}
				vertical = Math.min(vertical, band[0]);
				along = Math.max(along, band[1]);
			}
			return vertical - along * steepest;
		},
		// How far the true altitude a ray leads to can fall as the ray is aimed higher, as a part of the angle it is
		// aimed below the level (0: it only climbs). A ray aimed down turns back up at its lowest point, and just under
		// a layer that bends light more than the air beneath it the refraction grows faster than the ray is raised.
		// From Bouguer's invariant c = n r cos(a), with m = n r, k = curvature x R and K = k / (1 - k), the refraction
		// below the eye is 2 x integral of K dm / sqrt(m^2 - c^2). Raising the ray from a to a' (x^2 = a^2 - a'^2) adds
		// at most 2 V x to it, V the sum of K's rises with height below the eye, and takes off at least twice the
		// least K there per degree raised; the air above the eye adds at most its largest K per degree. The ray itself
		// rises by at least x^2 / 2|a|, so the most that can be lost is the largest value of 2 V x - q x^2 / 2|a| for x
		// up to |a|, q = 1 + 2 least K below - largest K above. Each column is taken as if it filled the path.
		thresholdDip(zLo, ho, R) {
			let rows = bendings.get(R);
			if (!rows) {
				const v = new Float64Array(2);
				const zs = thin.filter(z => z > LOWEST_LAND_M && z < COL_Z1);
				for (let z = LOWEST_LAND_M; z <= COL_Z1; z += COL_D1) zs.push(z);
				zs.sort((a, b) => a - b);
				rows = { zs, Ks: tabs.map(t => Float64Array.from(zs, z => {
					columnInto(t, z, v, 0);
					const k = -v[1] / (1 + v[0]) * R;
					return k < 1 ? k / (1 - k) : Infinity;
				})) };
				bendings.set(R, rows);
			}
			const { zs, Ks } = rows;
			/** the last of zs at or below z */
			const at = (/** @type {number} */ z) => {
				let lo = 0, hi = zs.length;
				while (hi - lo > 1) { const m = (lo + hi) >> 1; if (zs[m] <= z) lo = m; else hi = m; }
				return lo;
			};
			const from = at(zLo), eye = at(ho);
			let most = 0;
			for (const K of Ks) {
				let rises = 0, least = K[from], above = 0;
				for (let i = from + 1; i <= eye; i++) { if (K[i] > K[i - 1]) rises += K[i] - K[i - 1]; if (K[i] < least) least = K[i]; }
				for (let i = eye; i < K.length; i++) if (K[i] > above) above = K[i];
				const q = 1 + 2 * least - above;
				if (!(q > 0) || !Number.isFinite(rises)) return Infinity;
				most = Math.max(most, 2 * rises < q ? 2 * rises * rises / q : 2 * rises - q / 2);
			}
			return most;
		},
		// How far the true altitude can fall as a ray from ho is raised, height by height (see thresholdDip). A rise dK of K at a height
		// that a ray grazes at angle g below the level adds 2 dK (sqrt(a^2 - g^2) - sqrt(a'^2 - g^2)) (0 for a square below 0) to the
		// refraction of one raised from a to a'. Where several columns apply the largest rise of any, at whichever of their g adds most.
		// rate: what else it can lose per degree raised (the air above the eye), beyond the degree itself. Null: not bounded.
		fallBelow(zLo, ho, R, scale) {
			this.thresholdDip(zLo, ho, R);
			const { zs, Ks } = /** @type {{ zs: number[], Ks: Float64Array[] }} */ (bendings.get(R));
			let from = 0, eye = 0;
			while (from + 1 < zs.length && zs[from + 1] <= zLo) from++;
			eye = from;
			while (eye + 1 < zs.length && zs[eye + 1] <= ho) eye++;
			let above = 0, least = Infinity;
			for (const K of Ks) {
				for (let i = from; i <= eye; i++) if (K[i] < least) least = K[i];
				for (let i = eye; i < K.length; i++) if (K[i] > above) above = K[i];
			}
			const rate = scale * (above - 2 * least) - 1;
			if (!Number.isFinite(rate)) return null;
			const v = new Float64Array(2), m0 = tabs.map(t => { columnInto(t, ho, v, 0); return (1 + v[0]) * (R + ho); });
			/** each rise: 2 dK, and the squares (deg^2) of the least and greatest g */
			const dK = [], g0 = [], g1 = [];
			// (up to the step the eye is in)
			for (let i = from + 1; i <= Math.min(eye + 1, zs.length - 1); i++) {
				let d = 0, lo = Infinity, hi = 0;
				for (const K of Ks) d = Math.max(d, K[i] - K[i - 1]);
				if (!(d > 0)) continue;
				if (d === Infinity) return null;
				// (the rise is somewhere between the two heights)
				for (let c = 0; c < tabs.length; c++) for (const z of [zs[i - 1], zs[i]]) {
					columnInto(tabs[c], z, v, 0);
					const g = 2 * Math.max(0, 1 - (1 + v[0]) * (R + z) / m0[c]) / (DEG * DEG);
					lo = Math.min(lo, g); hi = Math.max(hi, g);
				}
				dK.push(2 * scale * d); g0.push(lo); g1.push(hi);
			}
			return (a, b) => {
				const A = a * a, B = b * b;
				let sum = Math.max(0, rate) * (b - a);
				for (let i = 0; i < dK.length; i++) {
					const g = Math.min(Math.max(B, g0[i]), g1[i]);
					if (g < A) sum += dK[i] * (Math.sqrt(A - g) - (g < B ? Math.sqrt(B - g) : 0));
				}
				return sum;
			};
		},
		trapLimit(ho, aDeg, R) {
			const g = invariantGrid(R);
			const cosA = Math.cos(aDeg * DEG);
			let top = null;
			for (const m of g.m) {
				// Bouguer's invariant n (R + z) cos(b) is constant along a ray in horizontally layered air (van der
				// Werf 2003, Applied Optics 42, 354, eqs. 5-10); each column is taken as if it filled the path,
				// and any column that could turn a ray counts (the air changes along the path, so no one column
				// decides). A ray rising from ho can only come back down where n (R + z) falls with height to
				// its invariant, i.e. inside a duct (the same condition as ITU-R P.453's, modified refractivity
				// falling with height), and only one at or above the lowest height the family of rays reaches.
				const m0 = gridAt(g, m, ho);
				const c = m0 * cosA;
				// lowest reachable height: ho for rays aimed level or up, else the first solution's own lowest
				// point (where n (R + z) has fallen to its invariant); rays aimed higher stay above it
				let i = gridIndex(g, ho);
				if (aDeg < 0) while (i > 0 && m[i - 1] >= c) i--;
				let mMin = Infinity;
				for (let k = i; k < m.length - 1; k++) {
					if (m[k + 1] < m[k] && m[k + 1] < mMin) mMin = m[k + 1];
				}
				// rays aimed above aDeg have invariants below m0 cos(aDeg) (above m0 cos(aDeg) only for the
				// downward ones, which reach no lower than the first solution); one can be turned where a duct
				// takes n (R + z) below that, the steepest at acos(mMin / m0)
				const cMax = aDeg < 0 ? m0 : c;
				if (mMin < cMax) {
					const lim = Math.acos(Math.min(1, mMin / m0)) / DEG;
					top = Math.max(top ?? -Infinity, lim);
				}
			}
			return top;
		},
		// Apparent altitude of the lowest direction in which the Sun can be seen. Normally that is the
		// sea horizon (the ray grazing the water). Over water warmer than the air, rays aimed just above
		// the water curve back up (inferior mirage); the Sun then vanishes where it meets its mirror image,
		// at the apparent altitude whose ray reaches the lowest true altitude (the "vanishing line").
		// With `near` (see NearFloor) the surface beyond near.m can be above the eye: the lowest ray is then the one
		// that climbs over it at near.m.
		seaHorizon(ho, R, floorM = 0, near = null) {
			if (ho <= floorM && !near) return 0;
			// Each ray's least clearance above the surface (see run: negative for one that reaches it), and a direction
			// already traced isn't traced again (the bracket loops end on one)
			/** @type {Map<number, number>} */
			const seen = new Map();
			const clr = (/** @type {number} */ a) => {
				let v = seen.get(a);
				if (v === undefined) { v = run(ho, a, R, floorM, true, near, true); seen.set(a, v); }
				return v;
			};
			const blocked = (/** @type {number} */ a) => !(clr(a) >= 0);
			// bracket around the estimate for an atmosphere like the observer's column, widening if needed
			// (over a surface above the eye: the geometric angle to it at near.m)
			const n0 = 1 + nearCol(floorM)[0], no = 1 + nearCol(ho)[0];
			const above = ho <= floorM;
			const est = above ? geometricElevation(ho, floorM, /** @type {NearFloor} */ (near).m, R)
				: -Math.acos(Math.min(1, n0 * (R + floorM) / (no * (R + ho)))) / DEG;
			const geo = above ? 0 : Math.acos((R + floorM) / (R + ho)) / DEG;
			let lo = est - 0.005, hi = est + 0.005;
			while (blocked(hi) && hi < Math.max(0.5, est + 1)) { lo = hi; hi += 0.1; }
			while (!blocked(lo) && lo > -2 * geo - 1) { hi = lo; lo -= 0.1; }
			if (!blocked(lo)) return lo;                                      // nothing reaches the surface
			// Narrowed to 1e-5 deg (0.04", far below anything visible) by false position on the clearance, which is
			// nearly linear in the angle there (the Illinois variant: an end that stays put has its value halved, so both
			// ends close in), kept 0.45e-5 deg inside the bracket so its last step straddles the edge. Bisection on
			// blocked / clear took ~10 rays from the bracket; this takes ~3-4.
			const tol = 0.45e-5;
			let glo = clr(lo), ghi = clr(hi), side = 0;
			for (let i = 0; i < 60 && hi - lo > 1e-5; i++) {
				let m = Number.isFinite(glo) && Number.isFinite(ghi) && ghi !== glo ? hi - ghi * (hi - lo) / (ghi - glo) : (lo + hi) / 2;
				m = Math.min(hi - tol, Math.max(lo + tol, m));
				if (!(m > lo && m < hi)) m = (lo + hi) / 2;
				if (blocked(m)) { lo = m; glo = clr(m); if (side < 0) ghi /= 2; side = -1; }
				else { hi = m; ghi = clr(m); if (side > 0) glo /= 2; side = 1; }
			}
			// Within ~1e-6 deg of the edge a ray's steps can fall either side of its lowest point, so clear and blocked
			// directions alternate there. The horizon and the ray 1e-7 deg above it (where RefractionLadder starts)
			// must both be clear, or no refraction can be had for it.
			let aHit = hi + 1e-7;
			for (let i = 0; i < 50 && (blocked(aHit) || blocked(aHit + 1e-7)); i++) aHit += 1e-6;
			if (!warmWater || floorM < 0) return aHit;                        // no mirage possible
			/** true altitude reached by the ray @param {number} a */
			const trueAlt = a => { const x = trace(ho, a, R); return Number.isNaN(x) ? Infinity : a - x; };
			// coarse scan (denser near the water), then golden-section refinement around the minimum
			const span = 0.6, n = 16;
			const as = Array.from({ length: n }, (_, i) => aHit + span * (i / (n - 1)) ** 2);
			const vs = as.map(trueAlt);
			let k = 0;
			for (let i = 1; i < n; i++) if (vs[i] < vs[k]) k = i;
			if (k === 0) return aHit;                                         // normal case: minimum at the water
			let a = as[k - 1], b = as[Math.min(k + 1, n - 1)];
			const gr = (Math.sqrt(5) - 1) / 2;
			let c = b - gr * (b - a), d = a + gr * (b - a), fc = trueAlt(c), fd = trueAlt(d);
			for (let i = 0; i < 14; i++) {
				if (fc < fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = trueAlt(c); }
				else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = trueAlt(d); }
			}
			return (a + b) / 2;
		},
	};
}

/**
 * The common interface over the 1D (spherically symmetric) atmosphere and the path atmosphere.
 * @param {Atmosphere | Medium} atm @returns {Medium}
 */
function mediumOf(atm) {
	if ('refraction' in atm) return atm;
	return {
		key: atm.key, nm1: atm.nm1, dndh: atm.dndh,
		// A surface above the eye from near.m out (NearFloor): no ray aimed down clears it, and the lowest that does
		// is the one-curvature estimate of the climb to it at near.m (as this air's terrain points are, see
		// terrainElevation). One below the eye: its own tangent ray (beyond near.m but for an eye within ~0.1 m of it).
		refraction: (ho, a, R, floorM = 0, near = null) => near && ho <= floorM
			? (a < 0 ? NaN : rayRefraction(atm, ho, a, R, 600, near.floorM))
			: rayRefraction(atm, ho, a, R, 600, floorM),
		seaHorizon: (ho, R, floorM = 0, near = null) => {
			if (!near || ho > floorM) return seaHorizonAltitude(atm, ho, R, floorM);
			const chord = Math.hypot(near.m, (R + floorM) * Math.cos(near.m / R) - (R + ho));
			return geometricElevation(ho, floorM, near.m, R) + terrestrialRefraction(atm, ho, floorM, chord);
		},
	};
}

// ------------------------------------------------------------------------------------------------
// Earth radius of curvature (WGS84)
// ------------------------------------------------------------------------------------------------
const WGS84_A_KM = 6378.137, WGS84_B_KM = 6356.7523142;
const WGS84_E2 = 1 - (WGS84_B_KM * WGS84_B_KM) / (WGS84_A_KM * WGS84_A_KM);

/**
 * Radius of curvature of the WGS84 ellipsoid (km) at a geodetic latitude, in the given azimuth (Euler's
 * formula). Default azimuth 90 = prime-vertical radius, right for sunrise/sunset within ~0.1%.
 * @param {number} latitudeDeg
 * @param {number} [azimuthDeg=90]
 */
export function earthRadiusAtLatitude(latitudeDeg, azimuthDeg = 90) {
	const sinLat = Math.sin(latitudeDeg * DEG);
	const w = 1 - WGS84_E2 * sinLat * sinLat;
	const N = WGS84_A_KM / Math.sqrt(w);
	const M = WGS84_A_KM * (1 - WGS84_E2) / (w * Math.sqrt(w));
	const az = azimuthDeg * DEG;
	return 1 / (Math.cos(az) ** 2 / M + Math.sin(az) ** 2 / N);
}

// ------------------------------------------------------------------------------------------------
// Climate helper (ChaiTables' sunrise = mean daily minimum, sunset = mean daily temperature)
// ------------------------------------------------------------------------------------------------
const MID_MONTH_DOY = [15.5, 45, 74.5, 105, 135.5, 166, 196.5, 227.5, 258, 288.5, 319, 349.5];

/**
 * Interpolate 12 monthly values (assigned to mid-month) to a day of year, wrapping around the year.
 * @param {number[]} values @param {number} doy
 */
function interpolateMonthly(values, doy) {
	for (let i = 0; i < 12; i++) {
		const a = MID_MONTH_DOY[i], b = i < 11 ? MID_MONTH_DOY[i + 1] : MID_MONTH_DOY[0] + 365;
		const d = doy < MID_MONTH_DOY[0] ? doy + 365 : doy;
		if (d >= a && d <= b) return values[i] + (values[(i + 1) % 12] - values[i]) * (d - a) / (b - a);
	}
	return values[0];
}

/**
 * Build an atmosphere provider from monthly climate normals (e.g. WorldClim 2 tmin / tavg for the
 * location), following ChaiTables: sunrise uses the mean daily minimum, sunset the mean temperature.
 * Values are taken to be at the observer's height unless heightM gives the height they were measured
 * at (e.g. a weather station's elevation); they are then carried to the observer along the standard
 * lapse rate. Optional sunriseDewC / sunsetDewC (12 monthly dew points, C) add the air's moisture, used
 * only by a calculator with setHumidity(true).
 * @param {{ minC: number[], meanC: number[], pressureMb?: number, heightM?: number,
 *           sunriseDewC?: number[], sunsetDewC?: number[] }} normals
 * @returns {(date: Temporal.PlainDate, event: 'sunrise'|'sunset') => AtmosphereSpec}
 */
export function monthlyClimate(normals) {
	if (normals.minC?.length !== 12 || normals.meanC?.length !== 12) throw new Error('minC and meanC need 12 monthly values');
	/** @type {((date: Temporal.PlainDate, event: 'sunrise'|'sunset') => any) & { climatology?: boolean }} */
	const provider = (date, event) => {
		const doy = date.dayOfYear;
		/** @type {{ temperatureC: number, pressureMb?: number, heightM?: number, dewPointC?: number, source: 'normals' }} */
		const spec = { temperatureC: interpolateMonthly(event === 'sunrise' ? normals.minC : normals.meanC, doy), source: 'normals' };
		if (normals.pressureMb != null) spec.pressureMb = normals.pressureMb;
		if (normals.heightM != null) spec.heightM = normals.heightM;
		const dew = event === 'sunrise' ? normals.sunriseDewC : normals.sunsetDewC;
		if (dew?.length === 12 && dew.every(Number.isFinite)) spec.dewPointC = interpolateMonthly(dew, doy);
		return spec;
	};
	// chainProviders checks the other sources' air against it
	provider.climatology = true;
	return provider;
}

/**
 * Combine providers: each is asked in turn and the first answer that can be real air is used, e.g.
 * chainProviders(serverPaths.provider, nws.provider, monthlyClimate(normals)). An answer the guardrails refuse
 * (atmosphere-guard.js: values no air can have, or air more than 45 C from the place's normal when a
 * monthlyClimate provider is in the chain) passes to the next provider.
 * @param {...(((date: Temporal.PlainDate, event: 'sunrise'|'sunset', geo: any) => AtmosphereSpec | null | undefined) | null | undefined)} providers
 * The place's monthly averages (the chain's monthlyClimate provider, or a chain's in it) are kept beside it as `monthly`.
 * @returns {((date: Temporal.PlainDate, event: 'sunrise'|'sunset', geo: any) => AtmosphereSpec | null)
 *   & { monthly?: any, netz?: (date: Temporal.PlainDate) => AtmosphereSpec | null, shkiya?: (date: Temporal.PlainDate) => AtmosphereSpec | null }}
 */
export function chainProviders(...providers) {
	const climate = /** @type {any} */ (providers.find(p => /** @type {any} */ (p)?.climatology));
	/** @param {Temporal.PlainDate} date @param {'sunrise'|'sunset'} event @param {any} geo @returns {AtmosphereSpec | null} */
	const chained = (date, event, geo) => {
		for (const p of providers) {
			if (!p) continue;
			const spec = p(date, event, geo);
			if (!spec) continue;
			const problem = specProblem(spec);
			if (problem) { report(`${/** @type {any} */ (spec).source ?? 'provider'} for ${date} ${event}: ${problem}`); continue; }
			if (p !== climate) {
				// the place's normal when the chain has one, else the server's climate envelope for the place
				const normal = climate ? groundTemperature(climate(date, event, geo)) : NaN;
				const anomaly = anomalyProblem(spec, date, geo, normal);
				if (anomaly) { report(`${/** @type {any} */ (spec).source ?? 'provider'} for ${date} ${event}: ${anomaly}`); continue; }
			}
			return spec;
		}
		return null;
	};
	// the visible sunrise's and sunset's own air (setAtmosphereProvider), from the first that has it
	for (const own of ['netz', 'shkiya']) {
		const from = providers.map(p => /** @type {any} */ (p)?.[own]).filter(Boolean);
		if (from.length) /** @type {any} */ (chained)[own] = (/** @type {Temporal.PlainDate} */ date) => {
			for (const f of from) { const spec = f(date); if (spec) return spec; }
			return null;
		};
	}
	const monthly = climate ?? providers.map(p => /** @type {any} */ (p)?.monthly).find(Boolean);
	if (monthly) /** @type {any} */ (chained).monthly = monthly;
	return chained;
}

// ------------------------------------------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------------------------------------------
/** Julian day at 0h UT of a calendar date (Meeus ch. 7). @param {{year:number, month:number, day:number}} d */
function julianDay0(d) {
	let y = d.year, m = d.month;
	if (m <= 2) { y -= 1; m += 12; }
	const a = Math.floor(y / 100), b = 2 - a + Math.floor(a / 4);
	return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d.day + b - 1524.5;
}
const JD_UNIX_EPOCH = 2440587.5;

/** Simple bounded cache. @template V */
class Cache {
	constructor(limit = 64) { /** @type {Map<string, V>} */ this.map = new Map(); this.limit = limit; }
	/** @param {string} k @param {() => V} make @returns {V} */
	get(k, make) {
		let v = this.map.get(k);
		if (v === undefined) {
			v = make();
			if (this.map.size >= this.limit) this.map.delete(/** @type {string} */ (this.map.keys().next().value));
			this.map.set(k, v);
		}
		return v;
	}
}

/**
 * skyBend's rays by the air above the forecast, radius and height, then by their place in steps of SKY_STEP_DEG. The sunrise rule asks for
 * a dozen airs that mostly differ below their top level only. 64: a choice; each holds some tens of numbers
 * @type {Cache<Map<number, number>>}
 */
const skyRays = new Cache(64);

/** leastCurvature's bands for air that changes only with height @type {Cache<number>} */
const bandCurvatures = new Cache(256);

/** @typedef {{ a: Float64Array, refr: Float64Array, rough: Uint8Array }} RefractionTable */

/**
 * Refraction versus apparent altitude for one observer and air, from the sea horizon upward: every 0.1 deg,
 * and in the lowest 1 deg above the sea horizon halved wherever the refraction midway differs from the
 * straight line between the ends by more than 1e-4 deg (about 0.03 s of sunrise), down to 0.1/32 deg. Air
 * over cold water can change the refraction within hundredths of a degree there, which 0.1 deg steps smooth
 * away (by up to 80 s of sunrise on a Lake Michigan morning); smooth air needs one halving. The tolerance and
 * the depth are choices.
 * A single altitude (at) takes only the rays its own part of the table needs: a day's Sun crosses a narrow band of it,
 * and every gap's nodes are the same whichever others are traced. It holds no
 * air (the callers pass theirs, all with the same key).
 */
class RefractionLadder {
	/** @param {number} ho @param {number} R @param {number} seaAlt @param {number} floorM @param {NearFloor | null} near */
	constructor(ho, R, seaAlt, floorM, near) {
		this.ho = ho; this.R = R; this.seaAlt = seaAlt; this.floorM = floorM; this.near = near;
		/** the 0.1 deg nodes traced: altitude, refraction @type {Map<number, [number, number]>} */
		this.nodes = new Map();
		/** gap g: node g and those between it and node g + 1, and which of its parts are rough @type {Map<number, { at: [number, number][], rough: Set<number> }>} */
		this.gaps = new Map();
		/** the refraction of every ray traced, by altitude @type {Map<number, number>} */
		this.rays = new Map();
	}

	/** @param {number} i */
	altitude(i) {
		// the grazing ray itself: nudge up by 1e-7 deg so the perigee solve stays inside the atmosphere
		return i === 0 && (this.ho > this.floorM || this.near) ? this.seaAlt + 1e-7 : this.seaAlt + i * LADDER_STEP_DEG;
	}

	/** the highest node at or below a (below the lowest: -Infinity) @param {number} a */
	nodeUnder(a) {
		let g = Math.floor((a - this.seaAlt) / LADDER_STEP_DEG);
		while (this.altitude(g + 1) <= a) g++;
		while (g >= 0 && this.altitude(g) > a) g--;
		return g < 0 ? -Infinity : this.altitude(g);
	}

	/** @param {number} a @param {Medium} atm @returns {number} */
	ray(a, atm) {
		let v = this.rays.get(a);
		if (v === undefined) this.rays.set(a, v = atm.refraction(this.ho, a, this.R, this.floorM, this.near));
		return v;
	}

	/**
	 * The part of gap g (between two neighbouring nodes) reached by going, at each middle, to its lower half where `lower`
	 * says so: halved as gap() does.
	 * @param {number} g @param {Medium} atm @param {(middle: number) => boolean} lower
	 */
	part(g, atm, lower) {
		let p = this.altitude(g), q = this.altitude(g + 1);
		for (let depth = 0; p < this.seaAlt + 1; depth++) {
			const m = (p + q) / 2;
			if (Math.abs(this.ray(m, atm) - (this.ray(p, atm) + this.ray(q, atm)) / 2) <= 1e-4) break;
			const low = lower(m);
			if (low) q = m; else p = m;
			if (depth === GAP_HALVINGS) return { p, q, rough: true };
		}
		return { p, q, rough: false };
	}

	/**
	 * Refraction at apparent altitude a by cubic Hermite interpolation on the table's (uneven) nodes, or by its own ray
	 * where the table is rough. NaN where a node is a blocked ray.
	 * @param {number} a @param {Medium} atm
	 */
	at(a, atm) {
		let g = Math.max(0, Math.floor((a - this.seaAlt) / LADDER_STEP_DEG));
		while (this.altitude(g + 1) <= a) g++;
		while (g > 0 && this.altitude(g) > a) g--;
		const { p, q, rough } = this.part(g, atm, m => a < m);
		if (rough) return this.ray(a, atm);
		const fp = this.ray(p, atm), fq = this.ray(q, atm);
		/** the slope at x1, from its neighbours @param {number} x0 @param {number} x1 @param {number} x2 */
		const slope = (x0, x1, x2) => {
			const h0 = x1 - x0, h1 = x2 - x1, f1 = this.ray(x1, atm);
			return ((f1 - this.ray(x0, atm)) / h0 * h1 + (this.ray(x2, atm) - f1) / h1 * h0) / (h0 + h1);
		};
		const sp = p > this.altitude(g) ? slope(this.part(g, atm, m => p <= m).p, p, q)
			: g > 0 ? slope(this.part(g - 1, atm, () => false).p, p, q) : (fq - fp) / (q - p);
		const sq = slope(p, q, q < this.altitude(g + 1) ? this.part(g, atm, m => q < m).q : this.part(g + 1, atm, () => true).q);
		const h = q - p, t = (a - p) / h, t2 = t * t, t3 = t2 * t;
		return (2 * t3 - 3 * t2 + 1) * fp + (t3 - 2 * t2 + t) * h * sp + (-2 * t3 + 3 * t2) * fq + (t3 - t2) * h * sq;
	}

	/**
	 * An apparent altitude from which up no ray leads below true altitude t, as low as can be shown, but not looked for
	 * below `from`; seaAlt where that holds for every ray.
	 *
	 * The true altitude a ray leads to climbs with the apparent one from `climb` (level, unless a duct lies above the eye)
	 * up: the higher a ray starts, the steeper it crosses each layer. A ray aimed below level turns back up at its lowest point, and just under a layer that bends
	 * light more than the air beneath it (an inversion) its refraction can grow faster than it is raised: there the true
	 * altitude falls, by up to `dip` (Medium.thresholdDip) and within a few thousandths of a degree, which rays here and there
	 * can miss. So a ray below `climb` is to lead that much above t: then no higher one leads below it.
	 * @param {number} t @param {number} from @param {number} climb @param {number} dip @param {number} scale see _horizonThresholds @param {Medium} atm
	 */
	clearFrom(t, from, climb, dip, scale, atm) {
		/** (no such ray: not known) @param {number} a */
		const over = a => { const v = this.ray(a, atm); return Number.isFinite(v) ? a - scale * v - t : -Infinity; };
		const level = Math.max(0, Math.ceil((climb - this.seaAlt) / LADDER_STEP_DEG));
		let low = this.altitude(level);
		if (over(low) < 0) {
			let below = low;
			for (let up = 0.5; over(low) < 0; up *= 2) { below = low; low += up; if (low > 90) return Infinity; }
			while (low - below > THRESHOLD_SLACK_DEG) { const m = (low + below) / 2; if (over(m) < 0) below = m; else low = m; }
			return low;
		}
		/** @param {number} a */
		const clear = a => over(a) >= (a < climb ? dip : 0);
		let below = Math.max(from, this.seaAlt);
		if (below >= low || clear(below)) return Math.min(below, low);
		while (low - below > LEAST_SLACK_DEG) { const m = (low + below) / 2; if (clear(m)) low = m; else below = m; }
		return low;
	}

	/** The whole table up to half a degree above maxApp @param {number} maxApp @param {Medium} atm @returns {RefractionTable} */
	upTo(maxApp, atm) {
		return this.table(0, Math.ceil((Math.max(maxApp, this.seaAlt) + 0.5 - this.seaAlt) / LADDER_STEP_DEG) - 1, atm);
	}

	/** Gaps `from` to `to` @param {number} from @param {number} to @param {Medium} atm @returns {RefractionTable} */
	table(from, to, atm) {
		/** @type {[number, number][]} */
		const out = [];
		/** intervals still off by more than the tolerance at the smallest step: refraction jumps there (between
		 * rays that run along a warm layer and rays that clear it), so it is traced directly @type {number[]} */
		const rough = [];
		for (let g = from; g <= to; g++) {
			const gap = this.gap(g, atm);
			for (const i of gap.rough) rough.push(out.length + i);
			for (const p of gap.at) out.push(p);
		}
		out.push(this.node(to + 1, atm));
		const flags = new Uint8Array(out.length);
		for (const i of rough) flags[i] = 1;
		return { a: Float64Array.from(out, x => x[0]), refr: Float64Array.from(out, x => x[1]), rough: flags };
	}

	/** @param {number} a @param {Medium} atm @returns {[number, number]} */
	trace(a, atm) {
		return [a, this.ray(a, atm)];
	}

	/** @param {number} i @param {Medium} atm */
	node(i, atm) {
		let p = this.nodes.get(i);
		if (!p) this.nodes.set(i, p = this.trace(this.altitude(i), atm));
		return p;
	}

	/** @param {number} g @param {Medium} atm */
	gap(g, atm) {
		let gap = this.gaps.get(g);
		if (gap) return gap;
		/** @type {[number, number][]} */
		const at = [];
		/** @type {Set<number>} */
		const rough = new Set();
		/** adds p and what is between it and q @param {[number, number]} p @param {[number, number]} q @param {number} depth */
		const refine = (p, q, depth) => {
			if (p[0] < this.seaAlt + 1) {
				const m = this.trace((p[0] + q[0]) / 2, atm);
				const lin = (p[1] + q[1]) / 2;
				if (!(Math.abs(m[1] - lin) <= 1e-4)) {
					if (depth < GAP_HALVINGS) { refine(p, m, depth + 1); refine(m, q, depth + 1); return; }
					rough.add(at.length).add(at.length + 1);
					at.push(p, m);
					return;
				}
			}
			at.push(p);
		};
		refine(this.node(g, atm), this.node(g + 1, atm), 0);
		this.gaps.set(g, gap = { at, rough });
		return gap;
	}
}

/**
 * A profile's thresholds (_computeThresholds), traced as they are read: a visible sunrise reads only the few
 * azimuths the Sun crosses (about 4% of a profile), so only their ridges, and the sea horizons over their floors,
 * are traced. Each value is the one tracing the whole profile gives.
 * azimuthDeg: the points' azimuths, ascending. appAt(k) / thrAt(k): the k-th point's apparent elevation and the
 * true altitude the Sun must reach there (deg). lowerBound: a true altitude no threshold is below, known without
 * tracing a ridge. apparentDeg / thresholdDeg: every point's (traces the rest). thrFloor(app): a true altitude no
 * threshold of a point seen at apparent altitude app or higher is below, from a single ray (null where thresholds
 * need not climb with the apparent altitude: setEarlySunImages), if thresholds climbed with the apparent altitude; they
 * can fall by up to dipDeg on the way (Medium.thresholdDip), below climbDeg (0 or higher) only. leastApp(k): an apparent elevation the k-th point is
 * not below, from its geometry alone (no ray). clearFrom(t, from): whether a ridge seen no lower than an apparent altitude
 * surely hides a Sun whose edge is at true altitude t (no ray aimed there or higher leads below t), looked into for
 * altitudes from `from` up; false where it can't be told.
 * @typedef {{ azimuthDeg: number[], appAt: (k: number) => number, leastApp: (k: number) => number, thrAt: (k: number) => number, lowerBound: number,
 *   traced: (k: number) => boolean, sureFrom: (from: number, top: number, until: number, most: number) => number, thrFloor: ((app: number) => number) | null, dipDeg: number, climbDeg: number, clearFrom: (t: number, from: number) => (app: number) => boolean,
 *   readonly held: boolean, readonly apparentDeg: number[], readonly thresholdDeg: number[] }} HorizonThresholds
 *   held: a forecast's air was found to hold the ray from one of the ridges looked at: it never leaves the air
 */

/**
 * @typedef {{ stepSeconds?: number, maxGapDeg?: number, inversionCorrection?: boolean,
 *             limb?: 'any' | 'top' | 'bottom' | 'full', observerHeightM?: number, eyeAboveGroundM?: number, averageIfHeld?: boolean }} VisibleOptions
 *   averageIfHeld (default true): use the forecast chain and average-air fallback. False requests a single
 *   raw reading, with NaN and sunriseHeld if the forecast holds the ray.
 *   eyeAboveGroundM: relative eye height for a plain profile's forecast correction only. Omit for the ground chain.
 *   observerHeightM: the eye's height above sea level when it differs from the GeoLocation's elevation -
 *   in practice below sea level, which a GeoLocation cannot hold (HorizonSet points carry it themselves).
 *   limb: which part of the Sun's disk decides the moment (sunrise: first moment it clears the terrain;
 *   sunset: last moment it is still clear):
 *     'any' (default) - any part of the disk: the first / last light an observer sees (on a sloping
 *                       horizon that can be a side of the disk rather than the top)
 *     'top'           - the top of the disk (the upper limb)
 *     'bottom'        - the bottom of the disk (the lower limb)
 *     'full'          - the whole disk (on a sloping horizon, later than 'bottom' at sunrise)
 * @typedef {{ lat: number, lon: number, ground: number, height: number,
 *             sunrise?: HorizonPoint[], sunset?: HorizonPoint[], wins?: Record<string, [number, number][]>,
 *             lowest?: { sunrise?: [number | null, number], sunset?: [number | null, number] } }} HorizonSetPoint
 * lowest: where a profile holds only some directions (window), the lowest floor (null: an entry without one) and land of
 * the whole of it: the surface its rays may come down to is then the whole horizon's, and so are the times.
 * @typedef {{ mode: 'point' | 'vantage', points: HorizonSetPoint[], params?: any, own?: OwnBase | null, fullHorizons?: boolean,
 *             id?: string, hasBase?: boolean, baseLeftOut?: boolean, window?: { from: string, to: string },
 *             needed?: boolean, terrain?: any, leftOut?: ('sunrise' | 'sunset' | 'base')[] }} HorizonSet
 * leftOut: what a worker's copy was sent without (horizonForWorker in refraction-snapshot.js). Asking for it throws a
 * LeftOutError, rather than answer as if the place had none.
 * needed: a point has a profile only for the event it is kept for (event-spots.js), an empty one for the other.
 * id: names the whole horizon's contents, a part's too; hasBase: whether the server's horizon carries base candidates, and
 * baseLeftOut: they were not asked for. window: the profiles hold only the directions the Sun passes on these dates
 * (inclusive, ISO); on another the set gives no visible time.
 * own: the base level's candidates for the person's own place and eye (the server's /v1/base, loadRefraction's
 * heightM), used by getBaseLevelFromSet in place of the nearest vantage point's when `asked` is the place given.
 * @typedef {{ asked: { lat: number, lon: number, heightM: number }, lat: number, lon: number, height: number,
 *             ground: number, sunrise: { azimuthDeg: number, baseCandidates?: [number, number][] }[],
 *             sunset: { azimuthDeg: number, baseCandidates?: [number, number][] }[], base: string | null }} OwnBase
 * asked: the place and eye height requested (the location's own, as the calculator gets them); height: the eye the
 * candidates are for (the height asked, or on land below sea level kept at 0 m, the ground there); base: the
 * server's base settings (terrain.base) they were computed with.
 *   What the server's /v1/horizon returns (see horizon-client.js): the exact point, or the vantage
 *   points within a radius that have the lowest horizon in some direction.
 * @typedef {{ azimuthDeg: number, distanceKm: number, heightM: number, alternates?: [number, number][], floorM?: number }} DemHorizonPoint
 *   A horizon point from a DEM: the highest-angle terrain point at this azimuth, its distance along the
 *   surface and its height above sea level. Its apparent elevation is found by tracing the ray to it
 *   (terrainElevation). alternates: [distanceKm, heightM] of other points along the azimuth that would be
 *   the highest in other air (the server's, see its terrain.py); the highest of all in the day's air counts.
 *   floorM: the lowest surface the line of sight crosses out to those points (a lake's own surface, a valley
 *   floor, the sea); rays come down no lower. Horizons from before the server's algorithm 3 have none, and
 *   the floor is then sea level, or the basin floor below it, as before.
 * @typedef {{ azimuthDeg: number, elevationDeg: number }} ObservedHorizonPoint
 *   A measured (theodolite / photo) apparent elevation angle; used as-is (refraction already included).
 * @typedef {DemHorizonPoint | ObservedHorizonPoint} HorizonPoint
 */

/** A part of the horizon was asked for that this copy was sent without (HorizonSet.leftOut): a mistake in what was sent. */
export class LeftOutError extends Error {
	/** @param {string} part */
	constructor(part) {
		super(`The ${part} part of the horizon was not sent here (see VISIBLE_HORIZONS in ROYZmanim.js)`);
		this.name = 'LeftOutError';
	}
}

/**
 * Whether a horizon set holds the directions the Sun passes on a date: a place's first download may not (window).
 * @param {{ window?: { from: string, to: string } } | null | undefined} set @param {Temporal.PlainDate} date
 */
export function inHorizonWindow(set, date) {
	if (!set?.window) return true;
	const day = date.withCalendar('iso8601').toString({ calendarName: 'never' });
	return day >= set.window.from && day <= set.window.to;
}

/**
 * What a horizon profile says whatever the air: its points by azimuth (a stable sort: equal azimuths keep the profile's order) with those
 * azimuths in [0, 360), its lowest terrain (Infinity: none), how many of its points have a floor (DemHorizonPoint.floorM), and the lowest
 * @typedef {{ order: number[], azimuthDeg: number[], lowestM: number, floors: number, lowestFloorM: number,
 *             reach: { ho: number, top: number, far: number, steepest: number } | null }} ProfileFacts
 */
/** kept while the profile is, as the thresholds are: neither expects its points to change @type {WeakMap<HorizonPoint[], ProfileFacts>} */
const profileFacts = new WeakMap();
/** @param {HorizonPoint[]} profile @returns {ProfileFacts} */
function factsOf(profile) {
	let facts = profileFacts.get(profile);
	if (!facts) {
		const az = profile.map(p => ((p.azimuthDeg % 360) + 360) % 360);
		const order = [...profile.keys()].sort((x, y) => az[x] - az[y]);
		facts = { order, azimuthDeg: order.map(i => az[i]), lowestM: Infinity, floors: 0, lowestFloorM: Infinity, reach: null };
		for (const p of profile) {
			if ('heightM' in p && Number.isFinite(p.heightM)) facts.lowestM = Math.min(facts.lowestM, p.heightM);
			if ('floorM' in p && Number.isFinite(p.floorM)) { facts.floors++; facts.lowestFloorM = Math.min(facts.lowestFloorM, /** @type {number} */ (p.floorM)); }
		}
		profileFacts.set(profile, facts);
	}
	return facts;
}
/**
 * The highest of the eye and a profile's points, the farthest point (m), and the steepest straight line from the eye to one (its slope)
 * @param {HorizonPoint[]} profile @param {number} ho
 */
function reachOf(profile, ho) {
	const facts = factsOf(profile);
	if (facts.reach?.ho === ho) return facts.reach;
	let top = ho, far = 1, steepest = 0;
	const take = (/** @type {number} */ dm, /** @type {number} */ hm) => {
		if (hm > top) top = hm;
		if (dm > far) far = dm;
		steepest = Math.max(steepest, Math.abs(hm - ho) / dm);
	};
	for (const p of profile) {
		if (!('distanceKm' in p)) continue;
		take(p.distanceKm * 1000, p.heightM);
		for (const [dk, hm] of p.alternates ?? []) take(dk * 1000, hm);
	}
	return facts.reach = { ho, top, far, steepest };
}

export default class ROYSPACalculator extends SPACalculator {
	/**
	 * @param {{ refractionArcmin?: number, elevationModel?: 'physical'|'kosherjava' }} [options]
	 */
	constructor(options = {}) {
		super();
		this.setRefraction((options.refractionArcmin ?? ROY_REFRACTION_ARCMIN) / 60);
		/** @type {'physical'|'kosherjava'} */
		this._elevationModel = options.elevationModel ?? 'physical';
		this._solarRadiusScale = 1;
		/** @type {(((date: Temporal.PlainDate, event: 'sunrise'|'sunset', geoLocation: GeoLocation) => AtmosphereSpec | null | undefined) & { netz?: (date: Temporal.PlainDate) => AtmosphereSpec | null | undefined }) | null} */
		this._atmosphereProvider = null;
		/** @type {'sunrise'|'sunset'|null} */
		this._event = null;
		/** @type {GeoLocation} */
		this._geo = null;
		/** @type {Cache<{dip:number, refr:number}>} */
		this._horizonCache = new Cache(256);
		/** @type {Cache<RefractionLadder>} */
		this._refrTableCache = new Cache(128);
		/** horizon thresholds per profile (see _horizonThresholds) @type {WeakMap<object, Cache<HorizonThresholds>>} */
		this._thresholdCache = new WeakMap();
		/** per HorizonSet, the point that gave each event's best time last (traced first next time) @type {WeakMap<object, Record<string, HorizonSetPoint>>} */
		this._setWinners = new WeakMap();
		/** while a horizon set's sunrises or sunsets are found: they have air of their own (_terrainAir) */
		this._ofSet = false;
		/** the last getVisibleSunrise found no time in the forecast's air, which held a ray from the horizon */
		this.sunriseHeld = false;
		this._reading = {ms: NaN, eye: 0, angle: NaN};
		this._seaSurfaceLayer = false;
		this._humidity = false;
		this._terrainRays = true;
		/** @type {'auto'|'scan'|'off'} */
		this._terrainImages = 'off';
		this._earlySunImages = false;
		/** weight the inversion correction by night length and horizon height; false: the hard rule (header, item 15) */
		this._inversionRamp = true;
		/** trace the elevated sunrise at the real heights of the eye and the base (header, item 13) */
		this._realHeights = true;
		/** whether the current rise/set adjusts for elevation (false: sea-level sunrise / sunset) */
		this._adjusting = false;
		/** the Sun's full apparent place at 0h UT of nearby days (see solarCoords) @type {Cache<number[]>} */
		this._sunNodes = new Cache(32);
		/** Meeus 3.8 coefficients for each day, from those nodes @type {Cache<Float64Array>} */
		this._sunDays = new Cache(16);
	}

	/**
	 * Include water vapour in the refractivity wherever the atmosphere data carry humidity (header,
	 * item 10). Off by default: at most a few seconds, and only where the data have it.
	 * @param {boolean} on
	 */
	setHumidity(on) {
		this._humidity = !!on;
		this.clearResultCache();
	}

	/**
	 * Trace the ray to each DEM horizon point through a path atmosphere (terrainElevation; default on) rather
	 * than use the one-curvature terrestrial refraction. Off reproduces the earlier behaviour, for comparison.
	 * @param {boolean} on
	 */
	setTerrainRayTracing(on) {
		this._terrainRays = !!on;
		this.clearResultCache();
	}

	/**
	 * Let the Sun be seen first through a ray aimed above the horizon that air over cold water bends more than
	 * the ray at the horizon (an image of the Sun's edge floating just above the horizon before the usual
	 * sunrise; the "Novaya Zemlya" effect). Off by default: it rests on the weather model's thin layer of air
	 * over the water, and whether such an image is sunrise is a halachic question. With it on, each direction's
	 * threshold is the lowest true altitude any ray from the horizon up reaches (not only the ray at the
	 * horizon). Same for sunset. Without such air it changes nothing.
	 * @param {boolean} on
	 */
	setEarlySunImages(on) {
		this._earlySunImages = !!on;
		this.clearResultCache();
	}

	/**
	 * How a ridge seen through a duct, which can show more than one image, is handled (terrainElevation):
	 * 'off' (default) keeps the first solution; 'auto' searches for the highest image only where Bouguer's
	 * invariant allows some ray aimed above the first solution to be turned back down, and only up to the
	 * steepest such ray; 'scan' searches wherever a duct lies in a band of heights around the ray (slower).
	 * Off by default: against timed sunrises and sunsets it changed 2 of 474 events, both for the worse.
	 * @param {'auto'|'scan'|'off'} mode
	 */
	setTerrainImageSearch(mode) {
		if (mode !== 'auto' && mode !== 'scan' && mode !== 'off') throw new RangeError(`unknown mode ${mode}`);
		this._terrainImages = mode;
		this.clearResultCache();
	}

	/**
	 * Choose the form of the inversionCorrection option of the visible sunrise (header, item 15). On (default): a
	 * weight in [0, 1], w = ramp(night, 12.5 h to 13.5 h) x ramp(horizon apparent altitude, +0.1 deg to -0.1 deg),
	 * and the sunrise moves earlier by w x 15 s. Off: the hard rule (night > 13 h and horizon <= 0.01 deg, then
	 * the full 15 s). Either form is ignored where the air is a path profile.
	 * @param {boolean} on
	 */
	setInversionRamp(on) {
		this._inversionRamp = !!on;
		this.clearResultCache();
	}

	/** Whether water vapour is included (see setHumidity). */
	getHumidity() {
		return this._humidity;
	}

	/**
	 * Model the sea surface layer, wave crests and inferior mirages over water in path profiles (header,
	 * item 8). Off by default: unvalidated, and unstable over water colder than the air.
	 * @param {boolean} on
	 */
	setSeaSurfaceLayer(on) {
		this._seaSurfaceLayer = !!on;
		this.clearResultCache();
	}

	getCalculatorName() {
		return super.getCalculatorName() + ' (ROYZmanim corrections)';
	}

	/**
	 * Sets the per-latitude Earth radius (radius of curvature, east-west). Call when the location changes.
	 * @param {GeoLocation} geoLocation
	 */
	configureForLocation(geoLocation, azimuthDeg = 90) {
		this.setEarthRadius(earthRadiusAtLatitude(geoLocation.getLatitude(), azimuthDeg));
	}

	/**
	 * Use the actual air at sunrise / sunset instead of the 34.48' average (see header, item 6).
	 * The provider receives (date, 'sunrise'|'sunset', geoLocation) and returns
	 * { temperatureC, pressureMb?, heightM?, dewPointC?, relativeHumidity? }, { path }, or null to fall back
	 * to the default model for that event.
	 * It may have netz(date) and shkiya(date) beside it: the air at the vantage point the day's visible sunrise (sunset) is
	 * seen from, for a horizon set's alone; without it, or where it returns null, that one has the air of the day's others.
	 * Pass null to remove.
	 * @param {(((date: Temporal.PlainDate, event: 'sunrise'|'sunset', geoLocation: any) => AtmosphereSpec | null | undefined)
	 *   & { netz?: (date: Temporal.PlainDate) => AtmosphereSpec | null | undefined,
	 *       shkiya?: (date: Temporal.PlainDate) => AtmosphereSpec | null | undefined }) | null} provider
	 */
	setAtmosphereProvider(provider) {
		this._atmosphereProvider = provider;
		this.clearResultCache();
	}

	/** The provider set with setAtmosphereProvider (or null), e.g. to restore it after trying others. */
	getAtmosphereProvider() {
		return this._atmosphereProvider ?? null;
	}

	/**
	 * Use a different solar radius than the table's 696,000 km basis, e.g. 695700 (IAU 2015 nominal). null = table.
	 * @param {number | null} km
	 */
	setSolarRadiusKm(km) {
		this._solarRadiusScale = km == null ? 1 : km / 696000;
		this.clearResultCache();
	}

	/** @param {Temporal.PlainDate | null} date */
	getApparentSolarRadius(date) {
		return super.getApparentSolarRadius(date) * this._solarRadiusScale;
	}

	/**
	 * Trace the elevated sunrise and sunset at the real heights of the eye and of the horizon elevation set on
	 * the GeoLocation (header, item 13; default true). false: as if that land were at sea level, in sea-level air.
	 * @param {boolean} on
	 */
	setRefractionAtRealHeights(on) {
		this._realHeights = !!on;
		this.clearResultCache();
	}

	/** @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {number} zenith @param {boolean} adjustForElevation */
	getUTCSunrise(date, geoLocation, zenith, adjustForElevation) {
		return this._withEvent('sunrise', geoLocation, adjustForElevation, () => super.getUTCSunrise(date, geoLocation, zenith, adjustForElevation));
	}

	/** @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {number} zenith @param {boolean} adjustForElevation */
	getUTCSunset(date, geoLocation, zenith, adjustForElevation) {
		return this._withEvent('sunset', geoLocation, adjustForElevation, () => super.getUTCSunset(date, geoLocation, zenith, adjustForElevation));
	}

	/**
	 * KosherJava's result cache, with the air the provider gives for the date and event added to the key: a time
	 * computed before better data arrived, or with another provider (an ensemble member), is never returned for
	 * it. Depression angles and the KosherJava elevation model don't depend on the air and keep the plain key.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {number} zenith @param {boolean} adjustForElevation
	 */
	getCachedUTCSunrise(date, geoLocation, zenith, adjustForElevation) {
		const base = /** @type {any} */ (this);   // isCaching and getCached are TypeScript-private, as in KosherJava
		if (!base.isCaching()) return this.getUTCSunrise(date, geoLocation, zenith, adjustForElevation);
		return base.getCached(date, this._resultKey(date, geoLocation, zenith, adjustForElevation, 'sunrise'),
			() => this.getUTCSunrise(date, geoLocation, zenith, adjustForElevation));
	}

	/** @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {number} zenith @param {boolean} adjustForElevation */
	getCachedUTCSunset(date, geoLocation, zenith, adjustForElevation) {
		const base = /** @type {any} */ (this);
		if (!base.isCaching()) return this.getUTCSunset(date, geoLocation, zenith, adjustForElevation);
		return base.getCached(date, this._resultKey(date, geoLocation, zenith, adjustForElevation, 'sunset'),
			() => this.getUTCSunset(date, geoLocation, zenith, adjustForElevation));
	}

	/**
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {number} zenith @param {boolean} adjustForElevation
	 * @param {'sunrise'|'sunset'} event
	 */
	_resultKey(date, geoLocation, zenith, adjustForElevation, event) {
		const key = SPA.resultKey(geoLocation, zenith, adjustForElevation, event === 'sunrise' ? 'SUNRISE' : 'SUNSET');
		if (zenith !== 90 || this._elevationModel === 'kosherjava' || !this._atmosphereProvider) return key;
		return key + '|' + airKey(this._atmosphereProvider(date, event, geoLocation));
	}

	/** @param {'sunrise'|'sunset'} event @param {GeoLocation} geo @param {boolean} adjusting @param {() => number} fn */
	_withEvent(event, geo, adjusting, fn) {
		const prevE = this._event, prevG = this._geo, prevA = this._adjusting;
		this._event = event; this._geo = geo; this._adjusting = !!adjusting;
		try { return fn(); } finally { this._event = prevE; this._geo = prevG; this._adjusting = prevA; }
	}

	/**
	 * The atmosphere for an event, or null when the default (34.48' + Sweer) model applies.
	 * @param {Temporal.PlainDate | null | undefined} date @param {'sunrise'|'sunset'|null} event @param {GeoLocation} geo @param {number} heightM
	 * @returns {Medium | null}
	 */
	_atmosphereFor(date, event, geo, heightM) {
		return this._mediumFrom(date && event ? this._atmosphereProvider?.(date, event, geo) : null, date, event, geo, heightM);
	}

	/**
	 * The air a sunrise or sunset over the terrain is seen through: a horizon set's (_fromSet) through its own where the
	 * provider has it (setAtmosphereProvider), else as _atmosphereFor.
	 * @param {Temporal.PlainDate} date @param {'sunrise'|'sunset'} event @param {GeoLocation} geo
	 * @returns {AtmosphereSpec | null}
	 * @param {boolean} [ofSet] also true when explaining a horizon set outside the event search
	 */
	_terrainAir(date, event, geo, ofSet = this._ofSet) {
		const provider = this._atmosphereProvider;
		if (!provider) return null;
		if (ofSet) {
			const spec = event === 'sunrise' ? provider.netz?.(date) : provider.shkiya?.(date);
			if (spec && !specProblem(spec) && !anomalyProblem(spec, date, geo)) return spec;
		}
		return provider(date, event, geo) ?? null;
	}

	/**
	 * @param {AtmosphereSpec | null | undefined} spec @param {Temporal.PlainDate | null | undefined} date
	 * @param {'sunrise'|'sunset'|null} event @param {GeoLocation} geo @param {number} heightM
	 * @returns {Medium | null}
	 */
	_mediumFrom(spec, date, event, geo, heightM) {
		if (!spec || !date) return null;
		// air no atmosphere can have (atmosphere-guard.js): the standard model instead
		// a provider set without chainProviders gets the envelope check too (never tighter than the normal's)
		const problem = specProblem(spec) ?? (spec ? anomalyProblem(spec, date, geo) : null);
		if (problem) { report(`${date} ${event}: ${problem}`); return null; }
		return spec ? atmosphereFromSpec(heightM, spec, this._seaSurfaceLayer, this._humidity, geo?.getLatitude?.()) : null;
	}

	/**
	 * Dip and refraction of the ray grazing a level surface floorM metres above sea level, seen from heightM.
	 * @param {Medium} atm @param {number} heightM @param {number} [floorM=0]
	 */
	_rayTracedHorizon(atm, heightM, floorM = 0) {
		const R = this.getEarthRadius() * 1000;
		return this._horizonCache.get(atm.key + '|' + heightM + '|' + floorM + '|' + R, () => {
			try {
				const dip = -atm.seaHorizon(heightM, R, floorM);
				// nudge just above the grazing ray so the tracer does not register it as reaching the surface
				return { dip, refr: atm.refraction(heightM, -dip + (heightM > floorM ? 1e-7 : 0), R, floorM) };
			} catch (e) {
				if (!(e instanceof RayWorkError)) throw e;
				report(`horizon from ${heightM} m: ${e.message}`);
				return { dip: NaN, refr: NaN };                          // the standard horizon instead, as for other air that gives none
			}
		});
	}

	/**
	 * Observed dip of the sea horizon in degrees for an observer `elevationMeters` above it (>= 0).
	 * @param {number} elevationMeters
	 */
	getObservedDip(elevationMeters) {
		return sweerHorizon(elevationMeters, 0, this.getEarthRadius() * 1000).dipDeg;
	}

	/**
	 * Total depression of the Sun's upper limb below the geometric horizon, excluding solar radius, degrees:
	 * observed dip + refraction of the horizon ray. With an atmosphere it is fully ray traced; without, it
	 * is the 34.48' constant scaled by Sweer's ratio (equals the constant at sea level).
	 * @param {number} elevationMeters
	 * @param {Atmosphere | Medium | null} [atmosphere]
	 */
	getHorizonDepression(elevationMeters, atmosphere = null) {
		const h0 = Math.max(0, elevationMeters);
		if (atmosphere) {
			const r = this._rayTracedHorizon(mediumOf(atmosphere), h0);
			const total = r.dip + r.refr;
			// never let odd weather data take sunrise / sunset away: fall back to the default model
			if (Number.isFinite(total)) return total;
		}
		const h = sweerHorizon(h0, 0, this.getEarthRadius() * 1000);
		return h.dipDeg + this.getRefraction() * h.refractionRatio;
	}

	/**
	 * @param {number} zenith
	 * @param {number} elevation
	 * @param {Temporal.PlainDate | null} [date]
	 */
	adjustZenith(zenith, elevation, date) {
		if (zenith !== 90 || this._elevationModel === 'kosherjava') {
			return super.adjustZenith(zenith, elevation, date);
		}
		const radius = this.isUseApparentSolarRadius() ? this.getApparentSolarRadius(date ?? null) : this.getSolarRadius();
		// Negative elevations (e.g. Dead Sea) are treated as sea level: the horizon model needs height >= 0.
		const heightM = Number.isFinite(elevation) ? Math.max(0, elevation) : 0;
		// the eye's real height (header, item 13); without a GeoLocation, the height above the base
		const eyeElevation = this._geo ? this._geo.getElevation() : NaN;
		const eyeM = Number.isFinite(eyeElevation) ? Math.max(0, eyeElevation, heightM) : heightM;
		const atm = this._atmosphereFor(date, this._event, this._geo, eyeM);
		let depression;
		if (this._realHeights && this._adjusting && eyeM > heightM) {
			// the base, eyeM - heightM above sea level: trace from the eye down to it
			const baseM = eyeM - heightM;
			if (atm) {
				const r = this._rayTracedHorizon(atm, eyeM, baseM);
				depression = r.dip + r.refr;
			}
			if (!Number.isFinite(depression)) {
				// standard air: the Sweer model, corrected by the ISA trace at the real heights against the
				// same trace with the base at sea level, the refraction scaled as the visible sunrise scales it
				const isa = atmosphereFromSpec(0, null);
				const R = this.getEarthRadius() * 1000;
				const scale = this.getRefraction() / this._horizonCache.get('isa0|' + R, () => ({ dip: 0, refr: isa.refraction(0, 0, R) })).refr;
				const real = this._rayTracedHorizon(isa, eyeM, baseM), sea = this._rayTracedHorizon(isa, heightM, 0);
				depression = this.getHorizonDepression(heightM, null) + (real.dip - sea.dip) + scale * (real.refr - sea.refr);
			}
		} else {
			depression = this.getHorizonDepression(heightM, atm);
		}
		return zenith + radius + depression;
	}

	// --------------------------------------------------------------------------------------------
	// Visible sunrise / sunset over a horizon profile
	// --------------------------------------------------------------------------------------------

	/**
	 * Visible sunrise: first moment any point of the Sun's limb clears the horizon profile.
	 * @param {Temporal.PlainDate} date
	 * @param {GeoLocation} geoLocation observer; its elevation is the observer's height above sea level
	 * @param {HorizonPoint[] | HorizonSet} profile either horizon points by azimuth (degrees east of north)
	 *   for this observer, or a HorizonSet from the server. With a set in 'vantage' mode the result is the
	 *   earliest sunrise among its points (each seen from its own position and height); in 'point' mode,
	 *   the set's point and height are used. A profile need not cover 360 degrees, but the Sun must rise
	 *   within it: azimuths in a gap wider than maxGapDeg (default 10) count as unknown, and NaN is
	 *   returned if the Sun is there when it would appear.
	 * @param {VisibleOptions} [options]
	 *   stepSeconds: scan step (default 10);
	 *   limb: 'any' (default) or 'top' (see VisibleOptions)
	 *   inversionCorrection: apply Keller & Hall's (2022) correction for dawn inversion layers - sunrise
	 *   15 s earlier when the night is longer than 13 h and the Sun rises over a horizon within 0.01 deg
	 *   of horizontal (Computers & Geosciences 161, 105044), weighted by night length and horizon height
	 *   (setInversionRamp(false) selects the hard switch). Checked against 519 of Rav Druk's sunrises at
	 *   Armon HaNatziv (1993-96), with monthly normals: rms error 13.7 s without the correction, 11.4 s with it
	 *   (ramped), 11.5 s with the hard rule. Applies with temperature-only air (monthly normals, NWS, a plain
	 *   spec) and with standard air; ignored whenever the air for the event is a forecast or ERA5 path profile
	 *   ({ path }), which already contains any inversion it forecasts; a server climatology path (source
	 *   "climatology...") gets the rule.
	 *   averageIfHeld: see VisibleOptions
	 * @returns {number} epoch milliseconds (UTC), or NaN if the Sun is not seen to rise that day
	 */
	getVisibleSunrise(date, geoLocation, profile, options = {}) {
		const rule = this._sunriseRule(date,geoLocation,profile,options);
		if (rule) {
			let step=rule.next();
			while (step.done === false) step=rule.next(this._readSunrise(date,geoLocation,profile,options,step.value));
			if (Number.isFinite(step.value)) this.sunriseHeld=false;
			return step.value;
		}
		const {ms}=this._readSunrise(date,geoLocation,profile,options);
		return this.sunriseHeld && options.averageIfHeld !== false ? this.getAverageSunrise(date, geoLocation, profile, options) : ms;
	}

	/** @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonPoint[] | HorizonSet} profile @param {VisibleOptions} options */
	_sunriseRule(date, geo, profile, options) {
		if (options.averageIfHeld === false) return null;
		const air=this._terrainAir(date,'sunrise',geo,!Array.isArray(profile));
		if (!air || !('path' in air) || !this._airIsPath(date,'sunrise',geo,air)) return null;
		const high=Array.isArray(profile) ? options.eyeAboveGroundM > GROUND_LIMIT : profile.points.some(p=>p.height-p.ground > GROUND_LIMIT);
		return sunriseRule(air,high);
	}

	/** One whole-place or worker-share reading. The set winner cache is a search-order hint only.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonPoint[] | HorizonSet} profile
	 * @param {VisibleOptions} options @param {import('./sunrise-rule.js').Request} request */
	_readSunrise(date, geoLocation, profile, options, request = {}) {
		const saved=this._atmosphereProvider;
		if (request.average) this._atmosphereProvider=saved?.monthly ?? null;
		else if (request.spec) this._atmosphereProvider=()=>request.spec;
		try {
			this._reading={ms:NaN, eye:options.eyeAboveGroundM ?? 0, angle:NaN};
			const ms=this._rawSunrise(date,geoLocation,profile,options);
			return {...this._reading,ms,...(this.sunriseHeld ? {held:/** @type {const} */(true)} : {})};
		} finally { this._atmosphereProvider=saved; }
	}

	/** @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonPoint[] | HorizonSet} profile @param {VisibleOptions} options */
	_rawSunrise(date,geoLocation,profile,options) {
		this.sunriseHeld = false;
		const ms = Array.isArray(profile) ? this._visibleEvent(date, geoLocation, profile, 'sunrise', options)
			: this._fromSet(date, geoLocation, profile, 'sunrise', options, true)[0]?.epochMs ?? NaN;
		if (Number.isFinite(ms)) this.sunriseHeld = false;          // (held from one vantage point, seen from another)
		return ms;
	}

	/**
	 * The visible sunrise in the place's average air: its monthly averages (chainProviders' monthly), or standard air without them.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonPoint[] | HorizonSet} profile
	 * @param {VisibleOptions} [options] @returns {number} as getVisibleSunrise
	 */
	getAverageSunrise(date, geoLocation, profile, options = {}) {
		const provider = this._atmosphereProvider;
		this._atmosphereProvider = provider?.monthly ?? null;
		try {
			return this.getVisibleSunrise(date, geoLocation, profile, { ...options, averageIfHeld: false });
		} finally {
			this._atmosphereProvider = provider;
		}
	}

	/**
	 * Visible sunset: last moment any point of the Sun's limb is above the horizon profile.
	 * @param {Temporal.PlainDate} date
	 * @param {GeoLocation} geoLocation
	 * @param {HorizonPoint[] | HorizonSet} profile as for getVisibleSunrise; with a vantage set, the latest
	 *   sunset among its points
	 * @param {VisibleOptions} [options]
	 * @returns {number} epoch milliseconds (UTC), or NaN
	 */
	getVisibleSunset(date, geoLocation, profile, options = {}) {
		if (!Array.isArray(profile)) return this._fromSet(date, geoLocation, profile, 'sunset', options, true)[0]?.epochMs ?? NaN;
		return this._visibleEvent(date, geoLocation, profile, 'sunset', options);
	}

	/**
	 * Visible sunrise or sunset from every relevant point of a HorizonSet, best first (earliest sunrise,
	 * latest sunset) - e.g. to show where the time is seen from.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonSet} set
	 * @param {'sunrise'|'sunset'} event @param {VisibleOptions} [options]
	 * @returns {{ epochMs: number, lat: number, lon: number, height: number }[]}
	 */
	getVisibleEvents(date, geoLocation, set, event, options = {}) {
		return this._fromSet(date, geoLocation, set, event, options);
	}

	/**
	 * Where a horizon set's visible sunrise (sunset) is seen from: the vantage point that sees the Sun first (last); null
	 * if none does.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonSet} set @param {'sunrise'|'sunset'} event
	 * @param {VisibleOptions} [options]
	 * @returns {HorizonSetPoint | null}
	 */
	getVisiblePoint(date, geoLocation, set, event, options = {}) {
		const best = this._fromSet(date, geoLocation, set, event, options, true)[0];
		return best ? set.points.find(p => p.lat === best.lat && p.lon === best.lon && p.height === best.height) ?? null : null;
	}

	/**
	 * The three sunrises for a date, in epoch milliseconds (NaN where there is none):
	 *   seaLevel  - observer at sea level at the given coordinates, sea-level horizon
	 *   elevated  - observer at the GeoLocation's elevation, sea horizon (includes the dip)
	 *   visible   - over the terrain (only when a horizon profile or HorizonSet is given)
	 * All use the same refraction model and atmosphere provider.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation
	 * @param {HorizonPoint[] | HorizonSet | null} [horizon] @param {VisibleOptions} [options]
	 */
	getSunrises(date, geoLocation, horizon = null, options = {}) {
		const d = this._solarDate(date, geoLocation);
		return {
			seaLevel: this._utcToEpochMs(d, geoLocation, this.getUTCSunrise(d, geoLocation, 90, false), 'sunrise'),
			elevated: this._utcToEpochMs(d, geoLocation, this.getUTCSunrise(d, geoLocation, 90, true), 'sunrise'),
			visible: horizon ? this.getVisibleSunrise(date, geoLocation, horizon, options) : NaN,
		};
	}

	/**
	 * The three sunsets for a date (see getSunrises).
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation
	 * @param {HorizonPoint[] | HorizonSet | null} [horizon] @param {VisibleOptions} [options]
	 */
	getSunsets(date, geoLocation, horizon = null, options = {}) {
		const d = this._solarDate(date, geoLocation);
		return {
			seaLevel: this._utcToEpochMs(d, geoLocation, this.getUTCSunset(d, geoLocation, 90, false), 'sunset'),
			elevated: this._utcToEpochMs(d, geoLocation, this.getUTCSunset(d, geoLocation, 90, true), 'sunset'),
			visible: horizon ? this.getVisibleSunset(date, geoLocation, horizon, options) : NaN,
		};
	}

	/**
	 * The date whose noon by longitude is this place's civil noon on `date`: KosherJava's antimeridian adjustment
	 * (AstronomicalCalendar.getAdjustedDate). It differs only where the time zone lies across the date line from
	 * the longitude (Samoa, Tonga, Kiribati's Line Islands, the Chatham Islands, Attu); there, solving for `date`
	 * itself gives the sunrise and sunset of the day before or after. As KosherJava's getAntimeridianAdjustment(Instant),
	 * the zone's offset is the one in force at the start of `date` (kosher-zmanim's takes the current year's raw offset,
	 * which puts Samoa's dates before its 2011 switch across the date line a day out).
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo
	 */
	_solarDate(date, geo) {
		const offsetMs = date.toZonedDateTime(geo.getTimeZone()).offsetNanoseconds / 1e6;
		const localMeanTimeOffsetMs = Math.trunc(geo.getLongitude() * 4 * 60_000 - offsetMs);
		const hours = localMeanTimeOffsetMs / 3_600_000;
		const k = hours >= 20 ? 1 : hours <= -20 ? -1 : 0;
		return k ? date.add({ days: k }) : date;
	}

	/**
	 * UTC hours (modulo 24, as KosherJava returns them) to epoch ms on the right day for this place.
	 * @param {Temporal.PlainDate} date the solar date (_solarDate) @param {GeoLocation} geo @param {number} hours
	 * @param {'sunrise'|'sunset'} event
	 */
	_utcToEpochMs(date, geo, hours, event) {
		if (!Number.isFinite(hours)) return NaN;
		const noon = julianDay0(date) + 0.5 - geo.getLongitude() / 360;           // approximate local noon (JD)
		const target = noon + (event === 'sunrise' ? -0.25 : 0.25);
		let jd = julianDay0(date) + hours / 24;
		while (jd - target > 0.5) jd -= 1;
		while (target - jd > 0.5) jd += 1;
		return (jd - JD_UNIX_EPOCH) * 86400000;
	}

	/**
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonSet} set
	 * @param {'sunrise'|'sunset'} event @param {VisibleOptions} options
	 * @param {boolean} [bestOnly] only the best time is wanted (getVisibleSunrise / getVisibleSunset): points that
	 *   cannot beat it are not traced, and the result holds the best alone
	 */
	_fromSet(date, geo, set, event, options, bestOnly = false) {
		const before = this._ofSet;
		this._ofSet = true;
		try { return this._setEvents(date, geo, set, event, options, bestOnly); } finally { this._ofSet = before; }
	}

	/**
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonSet} set
	 * @param {'sunrise'|'sunset'} event @param {VisibleOptions} options @param {boolean} bestOnly see _fromSet
	 */
	_setEvents(date, geo, set, event, options, bestOnly) {
		if (!set?.points?.length) throw new Error('Not a horizon profile or HorizonSet');
		if (set.leftOut?.includes(event)) throw new LeftOutError(event);
		if (!inHorizonWindow(set, date)) return [];
		// A GeoLocation cannot be below sea level; the real height goes to the horizon model separately
		/** @param {HorizonSetPoint} p */
		const pointGeo = p => new GeoLocation(geo.getLocationName(), p.lat, p.lon, Math.max(0, p.height), geo.getTimeZone());
		// Horizons come at 0.1 deg steps; one from an older server (no fullHorizons) only around the directions
		// its point wins (+/- 3 deg): never interpolate across what it left out
		const opts = { ...options, maxGapDeg: options.maxGapDeg ?? 0.5 };
		let pts = eventSpots(set, event);
		// With fullHorizons every one of the event's points is traced: its whole horizon is there, and the directions
		// where the server found it lowest need not be where, from its own height, it sees the Sun first. An older server's cut horizons are traced only near the directions they win.
		if (set.mode === 'vantage' && pts.length > 1 && !set.fullHorizons) {
			// only points that win near today's rise / set direction need tracing. The direction comes from the
			// default horizon model rather than the day's air: the windows have 3 degrees to spare and the two
			// differ by seconds (hundredths of a degree), while a ray-traced horizon at this height (its sea
			// horizon found by bisection) cost as much as all the points' refraction tables together.
			const provider = this._atmosphereProvider;
			this._atmosphereProvider = null;
			let t;
			try {
				const d = this._solarDate(date, geo);
				t = this._utcToEpochMs(d, geo, event === 'sunrise' ? this.getUTCSunrise(d, geo, 90, true)
					: this.getUTCSunset(d, geo, 90, true), event);
			} finally {
				this._atmosphereProvider = provider;
			}
			if (Number.isFinite(t)) {
				// Over a high horizon the Sun is first (last) seen well past that direction, along its slanted path:
				// the directions it passes until it stands above the highest of the set's horizons (geometric)
				const R = this.getEarthRadius() * 1000;
				let top = -Infinity;
				for (const p of pts)
					for (const e of /** @type {DemHorizonPoint[]} */ (p[event]))
						if ('distanceKm' in e) top = Math.max(top, geometricElevation(p.height, e.heightM, e.distanceKm * 1000, R));
				const dir = event === 'sunrise' ? 1 : -1, jd0 = t / 86400000 + JD_UNIX_EPOCH;
				/** @type {[number, number]} */
				const span = [Infinity, -Infinity];
				for (let k = 0; k <= 90; k++) {                  // 2-minute steps, up to 3 hours
					const [alt, az] = this._sunTrue(jd0 + dir * k * 2 / 1440, geo);
					// unwrapped around the first direction, so a span across north stays one span
					const a = k === 0 ? az : span[0] === Infinity ? az : az + 360 * Math.round((span[0] - az) / 360);
					span[0] = Math.min(span[0], a); span[1] = Math.max(span[1], a);
					if (alt > top + 1) break;
				}
				const near = pts.filter(p => (p.wins?.[event] ?? []).some(([lo, hi]) => {
					const w = ((hi - lo) % 360 + 360) % 360 + 6;              // the window, 3 deg spare each side
					const from = lo - 3;
					// the window meets the span when either end of one lies inside the other
					const inside = (/** @type {number} */ a) => ((a - from) % 360 + 360) % 360 <= w;
					return inside(span[0]) || inside(span[1]) || ((from - span[0]) % 360 + 360) % 360 <= span[1] - span[0];
				}));
				if (near.length) pts = near;
			}
		}
		/** @param {HorizonSetPoint} p */
		const observerOf = p => ({ heightM: p.height, groundM: p.ground, nearM: (set.params?.minKm ?? 1) * 1000, lowest: p.lowest?.[event] });
		// Only the best wanted: the point that was best last time (usually yesterday) first, and then the others, the most
		// promising first (_horizonAboveSun): those that could still beat the best so far (_cannotBeat), each searched only up to
		// it (_visibleEvent's bestMs). The best is the one tracing every point finds.
		let winners = null;
		if (bestOnly && pts.length > 1) {
			winners = this._setWinners.get(set);
			if (!winners) this._setWinners.set(set, winners = {});
			const last = winners[event];
			if (last && pts.includes(last)) pts = [last, ...pts.filter(p => p !== last)];
		}
		/** @type {{ epochMs: number, lat: number, lon: number, height: number }[]} */
		const out = [];
		/** @type {HorizonSetPoint | null} */
		let bestPoint = null;
		let ranked = !winners;
		const night = once(() => this._longestNight(date, pts.map(pointGeo)));
		for (let i = 0; i < pts.length; i++) {
			// once there is a time to beat, the most promising of the rest first: fewer then beat the best so far, only
			// to be beaten themselves
			if (!ranked && bestPoint) {
				ranked = true;
				const jd = out[0].epochMs / 86400000 + JD_UNIX_EPOCH;
				/** @type {Map<HorizonSetPoint, number>} */
				const rank = new Map();
				for (const p of pts.slice(i)) {
					let v = -Infinity;                             // one that fails here is tried (and reported) next
					try { v = this._horizonAboveSun(date, pointGeo(p), /** @type {HorizonPoint[]} */ (p[event]), event, observerOf(p), jd); } catch { /* as above */ }
					rank.set(p, Number.isNaN(v) ? -Infinity : v);
				}
				const of = (/** @type {HorizonSetPoint} */ p) => /** @type {number} */ (rank.get(p));
				pts = [...pts.slice(0, i), ...pts.slice(i).sort((p, q) => of(p) < of(q) ? -1 : of(p) > of(q) ? 1 : 0)];
			}
			const p = pts[i], g = pointGeo(p), profile = /** @type {HorizonPoint[]} */ (p[event]);
			let ms = NaN;
			try {
				if (bestPoint && this._cannotBeat(date, g, profile, event, opts, observerOf(p), out[0].epochMs, night)) continue;
				ms = this._visibleEvent(date, g, profile, event, opts, observerOf(p), bestPoint ? out[0].epochMs : NaN);
			} catch (e) {
				if (e instanceof RayWorkError) throw e;                // (the point left out could be the first)
				console.error('Visible ' + event + ' failed for vantage point', p.lat, p.lon, e);
			}
			if (!Number.isFinite(ms)) continue;
			const r = { epochMs: ms, lat: p.lat, lon: p.lon, height: p.height };
			if (!winners) { out.push(r); continue; }
			if (!bestPoint || (event === 'sunrise' ? ms < out[0].epochMs : ms > out[0].epochMs)) { out[0] = r; bestPoint = p; }
		}
		if (winners && bestPoint) winners[event] = bestPoint;
		out.sort((a, b) => event === 'sunrise' ? a.epochMs - b.epochMs : b.epochMs - a.epochMs);
		return out;
	}

	/**
	 * About how far (deg) the horizon stands above the Sun at a moment, for one vantage point: the least apparent
	 * elevation its geometry allows across the disk (leastApp, no ridge traced) less the Sun's true altitude. The lower,
	 * the sooner the Sun is likely seen from there. It only orders the points (_fromSet), so it can be this rough.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo the point's @param {HorizonPoint[]} profile
	 * @param {'sunrise'|'sunset'} event @param {{ heightM: number, groundM: number, nearM: number }} observer
	 * @param {number} jd
	 */
	_horizonAboveSun(date, geo, profile, event, observer, jd) {
		const th = this._horizonThresholds(date, geo, profile, event, observer);
		const [alt, sunAz] = this._sunTrue(jd, geo), half = this.getApparentSolarRadius(date) / Math.max(Math.cos(alt * DEG), 1e-6);
		let least = Infinity, nearest = 0, off = Infinity;
		for (let k = 0; k < th.azimuthDeg.length; k++) {
			const d = Math.abs(((th.azimuthDeg[k] - sunAz) % 360 + 540) % 360 - 180);
			if (d < off) { off = d; nearest = k; }
			if (d <= half) least = Math.min(least, th.leastApp(k));
		}
		return (least < Infinity ? least : th.leastApp(nearest)) - alt;
	}

	/**
	 * Whether a vantage point's visible sunrise (sunset) is sure to come no earlier (later) than bestMs, the best
	 * another point gives, so that tracing it cannot change the set's time. Going back from then (forward, at
	 * sunset) minute by minute, the Sun only sinks until its top is below the lowest threshold, the sea horizon's;
	 * in each minute it is no higher than at the minute's end nearer bestMs, and its limb no farther in azimuth
	 * than sd / cos(altitude) from its path. If in every minute the top of the disk is below every threshold
	 * along that stretch, the point is not seen sooner. The whole Sun (limb 'full') needs the lowest point of its edge clear too,
	 * straight below its centre, so there it is enough that that point is below them. Each stretch's thresholds come from its lowest apparent
	 * elevation through single rays (thrFloor), taken at THRESHOLD_LEVEL_DEG steps below it, so the point's
	 * refraction table need not be built: thresholds climb with the apparent elevation, but for the dipDeg they can
	 * fall by below level in an inversion. Where that doesn't settle it, the points' own thresholds do (the ones its time would
	 * be found with): of those not seen high enough for a few rays to answer for them (sureFrom), which in an inversion, where dipDeg
	 * is large, is most of what there is to trace. With the inversion rule a
	 * sunrise can come up to INVERSION_SECONDS sooner (on long nights), so the test starts that much later. False whenever this cannot be
	 * shown (setEarlySunImages; a ray that does not get through).
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo the point's @param {HorizonPoint[]} profile
	 * @param {'sunrise'|'sunset'} event @param {VisibleOptions} options @param {{ heightM: number, groundM: number, nearM: number }} observer
	 * @param {number} bestMs @param {() => number} nightHours no less than the point's own night (_nightHours): the same for a
	 *   whole place (_longestNight), as each takes tracing a sunrise and a sunset
	 */
	_cannotBeat(date, geo, profile, event, options, observer, bestMs, nightHours) {
		const th = this._horizonThresholds(date, geo, profile, event, observer);
		const thrFloor = th.thrFloor;
		if (!thrFloor) return false;
		const dir = event === 'sunrise' ? 1 : -1;
		const sd = this.getApparentSolarRadius(date);
		/** how far above the centre (deg) the point is that must clear the horizon for the Sun to count as seen */
		const needed = options.limb === 'full' ? -sd : sd;
		// the inversion rule's most: its whole correction scaled by the night-length part of the weight alone (the
		// horizon part is at most 1), and none with path air (_visibleEvent)
		let lead = 0;
		if (options.inversionCorrection && event === 'sunrise' && !this._airIsPath(date, event, geo)) {
			const night = nightHours();
			lead = INVERSION_SECONDS * (this._inversionRamp ? linearRamp(night, 12.5, 13.5) : night > 13 ? 1 : 0);
			if (!(lead >= 0)) lead = INVERSION_SECONDS;
		}
		const jdT = (bestMs + dir * lead * 1000) / 86400000 + JD_UNIX_EPOCH;
		const floor0 = thrFloor(-Infinity);                    // the lowest threshold (the sea horizon's)
		if (!Number.isFinite(floor0)) return false;
		const az = th.azimuthDeg, n = az.length;
		/** first index with az >= a (n if none) @param {number} a */
		const lowerIdx = a => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (az[m] < a) lo = m + 1; else hi = m; } return lo; };
		/**
		 * the lowest apparent elevation (or what appOf gives for it) of the points from a to b (deg, a <= b) and the one beyond each end
		 * @param {number} a @param {number} b @param {(k: number) => number} appOf
		 */
		const appMinIn = (a, b, appOf) => {
			if (b - a >= 360) return Math.min(...az.map((_, j) => appOf(j)));
			const a0 = ((a % 360) + 360) % 360, b0 = a0 + (b - a);
			let i = lowerIdx(a0) - 1, m = Infinity;
			// from the point before a to the first point at or past b, around 360 if need be
			for (let k = 0; k <= n; k++, i++) {
				const j = ((i % n) + n) % n, x = az[j] + 360 * Math.floor((i) / n);
				m = Math.min(m, appOf(j));
				if (x >= b0) break;
			}
			return m;
		};
		/** thrFloor at the THRESHOLD_LEVEL_DEG step at or below app (memoized) @type {Map<number, number>} */
		const levels = new Map();
		/** @param {number} app */
		const floorAt = app => {
			const q = Math.floor(app / THRESHOLD_LEVEL_DEG);
			// from climbDeg up the true altitude only climbs with the apparent one, whatever the inversion; below it that is for sureFrom
			const dip = q * THRESHOLD_LEVEL_DEG >= th.climbDeg ? 0 : th.dipDeg;
			if (dip === Infinity || dip > 0 && th.climbDeg === 0) return -Infinity;
			let v = levels.get(q);
			// below the sea horizon a ray meets the surface: there the sea horizon's threshold, the lowest
			if (v === undefined) { v = thrFloor(q * THRESHOLD_LEVEL_DEG); if (!Number.isFinite(v)) v = floor0 - th.dipDeg + dip; levels.set(q, v); }
			return v - dip;
		};
		// no threshold is below this
		const lowest = floor0 - Math.min(th.dipDeg, COARSE_MARGIN_DEG);
		let [altHi, azHi] = this._sunTrue(jdT, geo);
		for (let k = 1; k <= 720 && altHi + sd >= lowest; k++) {       // half a day at most
			const [alt, az0] = this._sunTrue(jdT - dir * k / 1440, geo);
			const azLo = az0 + 360 * Math.round((azHi - az0) / 360);
			const pad = sd / Math.max(Math.cos(Math.max(Math.abs(alt), Math.abs(altHi)) * DEG), 1e-6);
			const a = Math.min(azLo, azHi) - pad, b = Math.max(azLo, azHi) + pad;
			// the points' geometry first, which is enough for most and traces nothing; then their rays; then their thresholds
			const top = altHi + needed, least = appMinIn(a, b, th.leastApp);
			if (!(top < floorAt(least))) {
				let left = 0;
				const highest = -appMinIn(a, b, j => { if (!th.traced(j)) left++; return -th.leastApp(j); });
				const from = th.sureFrom(least, top, highest, left / RIDGES_PER_SURE_RAY);
				if (!(from <= least) && !(top < floorAt(appMinIn(a, b, j => th.leastApp(j) >= from ? Infinity : th.appAt(j))))
					&& !(top < appMinIn(a, b, j => th.leastApp(j) >= from || th.appAt(j) >= from ? Infinity : th.thrAt(j)))) return false;
			}
			altHi = alt; azHi = azLo;
		}
		return altHi + sd < lowest;
	}

	/**
	 * The profile reduced to the true (unrefracted) altitude the Sun must reach at each azimuth.
	 * Exposed for inspection / plotting.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonPoint[]} profile @param {'sunrise'|'sunset'} event
	 * @param {{ heightM?: number, groundM?: number, nearM?: number }} [observer] the eye's real height above sea level
	 *   (and the ground's) when the GeoLocation cannot hold it, i.e. below sea level; nearM: the distance (m) from
	 *   which the profile's floorM hold (the server's min_km; 1 km, its default, when not given)
	 * @returns {{ azimuthDeg: number[], apparentDeg: number[], thresholdDeg: number[] }}
	 */
	getHorizonThresholds(date, geoLocation, profile, event, observer = {}) {
		const th = this._horizonThresholds(date, geoLocation, profile, event, observer);
		// the cached arrays are shared; callers get their own
		return { azimuthDeg: [...th.azimuthDeg], apparentDeg: [...th.apparentDeg], thresholdDeg: [...th.thresholdDeg] };
	}

	/**
	 * Refraction in the air the visible sunrise / sunset of a date is computed with (the provider's for that
	 * date and event, else the default model), for an observer: what a viewer needs to draw the Sun and the
	 * terrain as the calculator sees them.
	 *   apparentOf(trueDeg): where a body at that true altitude is seen
	 *   trueOf(apparentDeg): the true altitude seen at that apparent altitude
	 *   elevationOf(heightM, distM): the apparent elevation angle of terrain that high (above sea level) that far
	 *     (ground distance), traced as the visible sunrise traces the horizon's points
	 *   seaHorizonDeg: the apparent altitude of the sea horizon (the lowest direction the Sun can be seen in; over
	 *     water warmer than the air, the mirage's vanishing line), e.g. to draw the Earth's curve in this air
	 * From the sea horizon to 5 deg above it from this air's refraction table (the one the visible times use),
	 * higher by direct traces; below the sea horizon the refraction there.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {'sunrise'|'sunset'} event
	 * @param {{ heightM?: number, groundM?: number, horizonSet?: boolean }} [observer] horizonSet selects visible-event air
	 */
	getRefractionFor(date, geoLocation, event, observer = {}) {
		const ho = Number.isFinite(observer.heightM) ? /** @type {number} */ (observer.heightM) : Math.max(0, geoLocation.getElevation());
		const floorM = ho < 0 ? Math.min(Number.isFinite(observer.groundM) ? /** @type {number} */ (observer.groundM) : ho, ho) : 0;
		const R = this.getEarthRadius() * 1000;
		const provided = observer.horizonSet
			? this._mediumFrom(this._terrainAir(date, event, geoLocation, true), date, event, geoLocation, ho)
			: this._atmosphereFor(date, event, geoLocation, ho);
		const atm = provided ?? atmosphereFromSpec(ho, null);
		// as _horizonThresholds: without a provider, the ISA trace scaled to getRefraction() at sea level
		const scale = provided ? 1 : this.getRefraction() / this._horizonCache.get('isa0|' + R,
			() => ({ dip: 0, refr: atm.refraction(0, 0, R) })).refr;
		const seaAlt = atm.seaHorizon(ho, R, floorM);
		const table = this._refractionLadder(atm, ho, R, seaAlt, floorM).upTo(seaAlt + 5, atm);
		const A = table.a, tab = table.refr, N = A.length;
		/** traced above the table, rounded to 0.01 deg @type {Map<number, number>} */
		const above = new Map();
		/** refraction (deg) at apparent altitude a @param {number} a */
		const refr = a => {
			if (a <= A[0]) return scale * tab[0];
			if (a >= A[N - 1]) {
				const k = Math.round(a * 100);
				let v = above.get(k);
				if (v === undefined) { v = atm.refraction(ho, k / 100, R, floorM); above.set(k, v); }
				return scale * v;
			}
			let i = 0, j = N - 1;
			while (j - i > 1) { const m = (i + j) >> 1; if (A[m] <= a) i = m; else j = m; }
			const f = (a - A[i]) / (A[j] - A[i]), v = tab[i] + (tab[j] - tab[i]) * f;
			return scale * (Number.isFinite(v) ? v : atm.refraction(ho, a, R, floorM));
		};
		const trueOf = (/** @type {number} */ a) => a - refr(a);
		return {
			seaHorizonDeg: seaAlt,
			trueOf,
			/** @param {number} t */
			apparentOf: t => {
				let a = t + refr(t);
				for (let k = 0; k < 6; k++) a += t - trueOf(a);
				return a;
			},
			/** @param {number} heightM @param {number} distM */
			elevationOf: (heightM, distM) => this._terrainRays
				? terrainElevation(atm, ho, heightM, distM, R, floorM, this._terrainImages)
				: geometricElevation(ho, heightM, distM, R) + terrestrialRefraction(atm, ho, heightM,
					Math.hypot(distM, (R + heightM) * Math.cos(distM / R) - (R + ho))),
		};
	}

	/**
	 * The base level of an elevated sunrise or sunset (KosherJava's horizonElevationAtSunrise / AtSunset): the
	 * height of the level surface whose horizon is seen as low as the land the horizon lies on, without the
	 * mountains, in the same air the visible sunrise reads. The land comes from the server as candidate points
	 * (its baseCandidates: the mountain-free surface's points that can be the horizon in some air); each is
	 * traced as the visible sunrise traces a horizon point (getRefractionFor's elevationOf), the one seen highest
	 * is the horizon, and its apparent altitude is matched by the grazing ray over a level surface (the medium's
	 * seaHorizon with that surface as its floor). With the eye and the base at their real heights, KosherJava's
	 * elevated sunrise over that base (header, item 13) then comes when the Sun clears that horizon.
	 * A horizon at or above eye level gives no adjustment: the base is the eye itself.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation the spot; its elevation is the eye
	 * @param {[number, number][]} candidates [distance km, height m]
	 * @param {'sunrise'|'sunset'} event
	 * @param {{ heightM?: number, groundM?: number }} [observer] the eye's height above sea level (and the ground's)
	 * @returns {{ baseM: number, aboveM: number, horizonKm: number, apparentDeg: number } | null}
	 */
	getBaseLevel(date, geoLocation, candidates, event, observer = {}) {
		if (!candidates || !candidates.length) return null;
		const ho = Number.isFinite(observer.heightM) ? /** @type {number} */ (observer.heightM) : geoLocation.getElevation();
		const refr = this.getRefractionFor(date, geoLocation, event, { heightM: ho, groundM: observer.groundM });
		let best = -Infinity, at = NaN, atZ = NaN;
		for (const [dKm, z] of candidates) {
			const e = refr.elevationOf(z, dKm * 1000);
			if (e > best) { best = e; at = dKm; atZ = z; }
		}
		if (!Number.isFinite(best)) return null;
		if (best >= 0) return { baseM: ho, aboveM: 0, horizonKm: at, apparentDeg: best };
		const R = this.getEarthRadius() * 1000;
		const atm = this._atmosphereFor(date, event, geoLocation, ho) ?? atmosphereFromSpec(ho, null);
		/** apparent altitude of the ray grazing a level surface b metres above sea level @param {number} b */
		const seen = b => atm.seaHorizon(ho, R, b);
		// a level surface at a point's own height is seen at or above that point, so the base is no higher than
		// the lowest candidate; lower it until its horizon is seen below the land's
		let lo = Math.min(...candidates.map(c => c[1])), hi = ho;
		for (let step = 50; seen(lo) > best && step < 40000; step *= 2) lo -= step;
		while (hi - lo > 0.05) {
			const m = (lo + hi) / 2;
			if (seen(m) > best) hi = m; else lo = m;
		}
		let baseM = (lo + hi) / 2;
		// within a metre below the land that is the horizon: that land's own level. Only the candidates' spacing
		// (every 0.5-2 km, so the one seen highest can sit just short of its level's own horizon) and the search's
		// 5 cm leave a gap that small; a real dip below it (a valley between the eye and a plateau) is tens of
		// metres or more. Over the sea this gives 0 exactly, so a base at sea level is the elevated time itself.
		if (baseM < atZ && atZ - baseM < 1) baseM = atZ;
		return { baseM, aboveM: ho - baseM, horizonKm: at, apparentDeg: best };
	}

	/**
	 * getBaseLevel for a horizon set from the server, for the person's own place and height (geoLocation: its
	 * elevation is the eye), as the elevated sunrise without a base is. With the set's `own` candidates for this
	 * very place and height (the server's /v1/base, loadRefraction's heightM), the base is found from that place
	 * and eye, at the entry nearest the Sun's azimuth (they lie every 0.5 degrees, so at most 0.25 off), and
	 * fromKm is 0. Without them (not asked, not yet built, or for another place or height), the base is the land's
	 * as found at the set's point nearest that place that carries candidates in the Sun's direction (its entry nearest the
	 * Sun's azimuth, within 1 degree), from that point's own position and eye, the ones the server chose the
	 * candidates for (from a lower eye the sea horizon is nearer than the nearest candidate, which then reads a
	 * little below sea level). The person's eye is then measured from that base, so with the base at sea level
	 * the times are the elevated ones at the person's height. A place kept at 0 m whose nearest vantage point
	 * is below sea level takes that point's height as its eye (the site keeps no negative heights).
	 * null when no point has candidates there (an older server, a place with no bare-earth terrain, an override
	 * with no base): the caller counts as before.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation the person's place (the eye at its elevation)
	 * @param {HorizonSet} set @param {'sunrise'|'sunset'} event @param {number} azimuthDeg the Sun's at sea-level sunrise / sunset
	 * @returns {{ baseM: number, aboveM: number, eyeM: number, horizonKm: number, apparentDeg: number, fromKm: number } | null}
	 */
	getBaseLevelFromSet(date, geoLocation, set, event, azimuthDeg) {
		const lat = geoLocation.getLatitude(), lon = geoLocation.getLongitude();
		/** @param {number} a */
		const gapTo = a => Math.abs((((a - azimuthDeg) % 360) + 540) % 360 - 180);
		const own = set?.own;
		if (own && own.asked?.lat === lat && own.asked?.lon === lon && own.asked?.heightM === geoLocation.getElevation()) {
			/** @type {any} */ let e = null;
			for (const q of own[event] ?? [])
				if (q.baseCandidates && (!e || gapTo(q.azimuthDeg) < gapTo(e.azimuthDeg))) e = q;
			if (e) {
				const spot = new GeoLocation('base', lat, lon, Math.max(0, own.height), geoLocation.getTimeZone());
				const b = this.getBaseLevel(date, spot, e.baseCandidates, event, { heightM: own.height, groundM: own.ground });
				if (b) return { ...b, eyeM: own.height, aboveM: Math.max(0, own.height - b.baseM), fromKm: 0 };
			}
		}
		if (set?.leftOut?.includes('base')) throw new LeftOutError('base');
		const kx = Math.cos(lat * Math.PI / 180);
		/** @type {any} */ let entry = null;
		/** @type {any} */ let point = null;
		let nearest = Infinity;
		// (own candidates for another height or a place nearby are the nearest spot's until this one's are here)
		for (const p of own ? [own, ...(set?.points ?? [])] : set?.points ?? []) {
			/** @type {any} */ let e = null;
			let gap = 1;
			for (const q of /** @type {any[]} */ (p[event] ?? [])) {
				if (!q.baseCandidates) continue;
				const g = gapTo(q.azimuthDeg);
				if (g <= gap) { gap = g; e = q; }
			}
			if (!e) continue;
			const km = Math.hypot((p.lat - lat) * 111.19, (p.lon - lon) * 111.19 * kx);
			if (km < nearest) { nearest = km; entry = e; point = p; }
		}
		if (!entry) return null;
		const spot = new GeoLocation('base', point.lat, point.lon, Math.max(0, point.height), geoLocation.getTimeZone());
		const b = this.getBaseLevel(date, spot, entry.baseCandidates, event, { heightM: point.height, groundM: point.ground });
		if (!b) return null;
		// the site keeps no height below sea level (KosherJava refuses one), so a place at 0 may be far below it,
		// as on the Dead Sea's shore (-390 m): there the land's own height, the nearest vantage point's, is the eye.
		// Measured from 0 instead, the eye would stand hundreds of metres above a base the cliffs around it tower over
		const eyeM = geoLocation.getElevation() <= 0 && point.height < 0 ? point.height : geoLocation.getElevation();
		return { ...b, eyeM, aboveM: Math.max(0, eyeM - b.baseM), fromKm: nearest };
	}

	/**
	 * getHorizonThresholds, cached: the visible sunrise for each limb option ('any', 'full', ...) needs the
	 * same thresholds, and finding the sea horizon alone takes dozens of ray traces through a path medium.
	 * The result depends only on the profile, the medium (its key covers the date's air), the observer's
	 * height and floor, the Earth radius and, without a provider, the refraction constant. Read-only.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geoLocation @param {HorizonPoint[]} profile @param {'sunrise'|'sunset'} event
	 * @param {{ heightM?: number, groundM?: number, nearM?: number, lowest?: [number | null, number] }} [observer] nearM: the distance (m)
	 *   from which the profile's floors hold (the server's min_km); lowest: of a profile cut to some directions (HorizonSetPoint)
	 * @returns {HorizonThresholds}
	 */
	_horizonThresholds(date, geoLocation, profile, event, observer = {}) {
		const ho = Number.isFinite(observer.heightM) ? /** @type {number} */ (observer.heightM) : Math.max(0, geoLocation.getElevation());
		// Rays can reach down to sea level, or in a depression to the basin floor: the lowest of the
		// observer's ground and the terrain heights in the profile (which include the lake where the
		// line of sight crosses it)
		let floorM = 0;
		if (ho < 0) {
			floorM = Math.min(Number.isFinite(observer.groundM) ? /** @type {number} */ (observer.groundM) : ho, ho);
			floorM = Math.min(floorM, factsOf(profile).lowestM);
			if (observer.lowest) floorM = Math.min(floorM, observer.lowest[1]);
		}
		// with each direction's own floor from the server (DemHorizonPoint.floorM), the lowest of them: the
		// refraction table and the measured points' sea horizon start there
		// Those floors hold from the server's min_km out (it leaves out the terrain nearer, and from a hill what lies
		// beyond can all be above the eye); nearer the eye, rays come down to the surface they would without them
		// (sea level, or the basin floor)
		const floors = factsOf(profile);
		const base = floorM;
		if (floors.floors === profile.length && observer.lowest?.[0] !== null)
			floorM = Math.min(ho < 0 ? floorM : Infinity, observer.lowest?.[0] ?? Infinity, floors.lowestFloorM);
		const nearM = floors.floors ? (Number.isFinite(observer.nearM) ? /** @type {number} */ (observer.nearM) : 1000) : 0;
		const R = this.getEarthRadius() * 1000;
		const provided = this._mediumFrom(this._terrainAir(date, event, geoLocation), date, event, geoLocation, ho);
		const atm = provided ?? atmosphereFromSpec(ho, null);
		// Without a provider, match the default sunrise model: the ISA ray trace scaled so that the
		// sea-level horizon refraction equals getRefraction() (34.48' by default), as Sweer's ratio is.
		const scale = provided ? 1 : this.getRefraction() / this._horizonCache.get('isa0|' + R,
			() => ({ dip: 0, refr: atm.refraction(0, 0, R) })).refr;

		let byProfile = this._thresholdCache.get(profile);
		if (!byProfile) {
			// a few days are enough (the limb options and nearby zmanim of one day): each keeps arrays as long as the profile,
			// for every vantage point, some 20 MB a day for a large area (130 points), so 64 days took over 1 GB a worker
			byProfile = new Cache(4);
			this._thresholdCache.set(profile, byProfile);
		}
		return byProfile.get([atm.key, scale, ho, floorM, base, nearM, R, this._terrainRays, this._terrainImages, this._earlySunImages].join('|'),
			() => this._computeThresholds(profile, atm, ho, floorM, R, scale, base, nearM));
	}

	/**
	 * @param {HorizonPoint[]} profile @param {Medium} atm @param {number} ho @param {number} floorM
	 * @param {number} R @param {number} scale see _horizonThresholds
	 * @param {number} [base] the surface rays come down to within nearM of the eye @param {number} [nearM]
	 */
	_computeThresholds(profile, atm, ho, floorM, R, scale, base = floorM, nearM = 0) {
		/** a floor's NearFloor: the base surface within nearM, where the floor is higher @param {number} fl @returns {NearFloor | null} */
		const nearFor = fl => nearM > 0 && fl > base ? { m: nearM, floorM: base } : null;
		const near = nearFor(floorM);
		/** the water (or level ground) horizon over a floor, per floor height; each is traced when it is first needed @type {Map<number, number>} */
		const seaAlts = new Map();
		/** @param {number} fl */
		const seaAltOver = fl => {
			let v = seaAlts.get(fl);
			if (v === undefined) { v = atm.seaHorizon(ho, R, fl, nearFor(fl)); seaAlts.set(fl, v); }
			return v;
		};
		// Behind a ridge its floor says nothing, but the sea (or the basin floor) is still there: no ray aimed below
		// its horizon gets past, so a point seen lower than that (a hilltop with the open sea beyond) is hidden by it
		const lowFloor = Math.min(base, floorM);
		// Each is a search of several rays, so they wait until a point or a time needs them: a point ruled out before that
		// (_cannotBeat) needs none, only an altitude they are not below (seaBound)
		const seaAlt = () => seaAltOver(floorM), lowSea = () => seaAltOver(lowFloor);
		const isPath = 'heightAt' in atm;
		/** a surface as far below lowFloor as the eye is above it (or the lowest land): what a ray at seaBound may come down to */
		const deepFloor = Math.max(LOWEST_LAND_M, lowFloor - (ho - lowFloor));
		// A ray that bends towards the Earth by at least c is at every distance no higher than one that bends by c all along,
		// which aimed at an angle a below level comes down a^2 / (2 (1/R - c)) (small angles; SEA_BOUND_MARGIN covers their
		// error). Aimed lower than this it meets the surface, whatever the air: the sea horizon over lowFloor is not below it.
		// NaN: not known.
		const seaBound = once(() => {
			const fall = 2 * (ho - lowFloor);
			if (!(fall > 0) || deepFloor >= lowFloor) return NaN;
			const steepest = 2 * Math.sqrt(fall / R);              // twice the straight line's: checked below
			const a = SEA_BOUND_MARGIN * Math.sqrt(fall * Math.max(0, 1 / R - leastCurvature(atm, deepFloor, ho, steepest)));
			return a <= steepest ? -a / DEG : NaN;
		});
		/** an altitude the sea horizon over lowFloor is not below; itself once it is known */
		const leastSea = () => seaAlts.has(lowFloor) || Number.isNaN(seaBound()) ? lowSea() : seaBound();
		/**
		 * The rays that tell which ridges stand clear of the sea horizon (aboveSea, clearFrom): a table's nodes from the step at or
		 * below seaBound, so the sea horizon need not be known. Null: that horizon is a formula in this air (no path), or not
		 * bounded, or every ray counts.
		 */
		const openLadder = once(() => !isPath || this._earlySunImages || Number.isNaN(seaBound()) ? null
			: this._refractionLadder(atm, ho, R, Math.floor(seaBound() / LADDER_STEP_DEG) * LADDER_STEP_DEG, floorM, near));
		/** the lowest altitude a ray is known to clear the surface at, and the highest one is known to meet it at */
		let clearAt = Infinity, meetsAt = -Infinity;
		/**
		 * Whether a point seen at a surely stands above the sea horizon over floorM (so over lowFloor too): the ray of the
		 * table's node under it clears the surface. The same for a point whichever was asked about first. @param {number} a
		 */
		const aboveSea = a => {
			const open = openLadder();
			if (!open || !Number.isFinite(a)) return false;
			const under = open.nodeUnder(a);
			if (under >= clearAt) return true;
			if (under <= meetsAt || !(under > seaBound())) return false;
			const clears = Number.isFinite(open.ray(under, atm));
			if (clears) clearAt = under; else meetsAt = under;
			return clears;
		};
		const n = profile.length;
		if (n < 2) throw new Error('Horizon profile needs at least two points');
		/** the points by azimuth, and their azimuths in that order */
		const { order, azimuthDeg } = factsOf(profile);
		/** each point's apparent elevation (the sea horizon over its floor where that is higher), NaN until traced */
		const apps = new Float64Array(n).fill(NaN);
		/** traces the i-th point @param {number} i */
		const trace = i => {
			const p = profile[i];
			/** over: the horizon over the point's floor, where that counts @type {number | null} */
			let app, over = null;
			if ('elevationDeg' in p && p.elevationDeg != null) {
				app = p.elevationDeg;
				if (!aboveSea(app)) over = seaAlt();
			} else {
				const q = /** @type {DemHorizonPoint} */ (p);
				// this direction's own floor (the server's floorM), else the one for the whole horizon
				const fl = Number.isFinite(q.floorM) ? /** @type {number} */ (q.floorM) : floorM;
				// the ray to the terrain traced through the same air as the Sun's (terrainElevation). The server
				// picks each azimuth's highest point under standard refraction; where other air could make a
				// farther (or nearer) point the higher one it sends those too (alternates), and the highest wins
				const elevation = (/** @type {number} */ hm, /** @type {number} */ dm) => this._terrainRays
					? terrainElevation(atm, ho, hm, dm, R, fl, this._terrainImages, nearFor(fl))
					: geometricElevation(ho, hm, dm, R) + terrestrialRefraction(atm, ho, hm,
						Math.hypot(dm, (R + hm) * Math.cos(dm / R) - (R + ho)));
				app = elevation(q.heightM, q.distanceKm * 1000);
				let farM = q.distanceKm * 1000;
				for (const [dk, hm] of q.alternates ?? []) {
					app = Math.max(app, elevation(hm, dk * 1000));
					farM = Math.max(farM, dk * 1000);
				}
				// The floor is the lowest surface out to the farthest point only: it says nothing of the land
				// beyond, so the level horizon over it (a plain at that height out to wherever its horizon
				// lies) holds only where that surface is known to be there:
				//  - the point itself is on the floor: the horizon is that surface (the sea, a lake, a plain);
				//  - the floor's horizon lies nearer than the farthest point: a ray to the point would pass
				//    beneath it (the far shore across Lake Michigan). A traced ray finds that itself: it
				//    stops at the surface, and the point's elevation is the surface's edge (firstSolution).
				// A ridge nearer than the floor's horizon (a hill's valley below a nearer ridge) stands
				// as it is seen.
				const onFloor = !(q.heightM > fl);
				const traced = this._terrainRays && 'heightAt' in atm;
				if (onFloor || !(traced || floorTangentM(atm, ho, fl, R) > farM)) over = seaAltOver(fl);
			}
			apps[i] = over === null && aboveSea(app) ? app : Math.max(app, over ?? -Infinity, lowSea());
		};
		/** the k-th point by azimuth's apparent elevation @param {number} k */
		const appAt = k => {
			const i = order[k];
			if (Number.isNaN(apps[i])) trace(i);
			return apps[i];
		};

		// A ridge is never seen below its geometric elevation less a margin that follows from the air: a ray bending away
		// from the Earth with curvature c over a length L arrives at most c L / 2 under the straight line
		// (terrestrialRefraction's formula at the air's least curvature), and the tracer comes within RAY_MISS_M of it.
		/** c, 0 where the air bends every ray towards the Earth */
		let bend = NaN;
		const bendOnce = () => {
			const { top, far, steepest } = reachOf(profile, ho);
			// the rays stay between the lowest surface and the highest end, plus the arc's sagitta over the farthest
			return Math.max(0, -leastCurvature(atm, Math.min(base, floorM), top + far * far / (8 * R), Math.min(1, steepest)));
		};
		/** @param {number} heightM @param {number} dm */
		const lowestSeen = (heightM, dm) => {
			const geo = geometricElevation(ho, heightM, dm, R);
			if (bend > 0 || !atm.sharpest) return geo - (bend * dm / 2 + RAY_MISS_M / dm) / DEG;
			// Air that bends every ray on the way towards the Earth by at least c lifts the ridge by c L / 2. On the way: no farther under
			// the straight line than the Earth's curve takes it, nor over it than the sharpest bending does, and no steeper
			const over = Math.max(0, atm.sharpest() - 1 / R), steep = Math.abs(heightM - ho) / dm + Math.max(1 / R, over) * dm;
			if (steep >= 1) return geo - RAY_MISS_M / dm / DEG;
			const c = leastCurvature(atm, Math.min(ho, heightM) - dm * dm / (8 * R), Math.max(ho, heightM) + over * dm * dm / 8, steep);
			return geo + (Math.max(0, c) * (1 - steep * steep) * dm / 2 - RAY_MISS_M / dm) / DEG;
		};
		/** an apparent elevation the k-th point by azimuth is not below, without tracing it @param {number} k */
		const leastApp = k => {
			const p = profile[order[k]];
			if (!Number.isNaN(apps[order[k]])) return apps[order[k]];
			if ('elevationDeg' in p && p.elevationDeg != null) return Math.max(p.elevationDeg, leastSea());
			const q = /** @type {DemHorizonPoint} */ (p);
			if (Number.isNaN(bend)) bend = bendOnce();
			let app = lowestSeen(q.heightM, q.distanceKm * 1000);
			for (const [dk, hm] of q.alternates ?? []) app = Math.max(app, lowestSeen(hm, dk * 1000));
			return Math.max(app, leastSea());
		};

		const ladder = once(() => this._refractionLadder(atm, ho, R, seaAlt(), floorM, near));
		/**
		 * From the table; a direct trace where one of its nodes is a blocked ray. In a forecast's air (a path) always by a ray of
		 * its own: the table is checked at its midpoints only, and where such air changes sharply it was up to 0.9 s of sunrise
		 * off between them, while a day's Sun crosses too few ridges for it to save any time. @param {number} a
		 */
		const refrAt = a => {
			const open = aboveSea(a);
			// a ridge below the level horizon over floorM: outside the table, and beyond the ridge only lowFloor holds
			if (!open && a < seaAlt()) return scale * atm.refraction(ho, Math.max(a, lowSea() + 1e-7), R, lowFloor);
			// (the grazing ray itself is nudged up as the table's first node is)
			if (isPath) return scale * atm.refraction(ho, open || !(ho > floorM || near) ? a : Math.max(a, seaAlt() + 1e-7), R, floorM, near);
			const v = ladder().at(a, atm);
			return scale * (Number.isFinite(v) ? v : atm.refraction(ho, a, R, floorM, near));
		};
		// The higher a ray starts from level up, the steeper it crosses each layer, so the true altitude it leads to climbs with
		// it; but one so near level that a duct above the eye turns it back down is like one aimed below level
		const climbDeg = once(() => Math.max(0, ('trapLimit' in atm && atm.trapLimit ? atm.trapLimit(ho, 0, R) : null) ?? 0));
		/** @param {number} t @param {number} from @returns {(app: number) => boolean} see HorizonThresholds */
		const clearFrom = (t, from) => {
			// where every ridge asked about is clear of the sea horizon
			if (aboveSea(from)) {
				const over = /** @type {RefractionLadder} */ (openLadder()).clearFrom(t + LEAST_SLACK_DEG, from, climbDeg(), dipDeg(), scale, atm);
				return app => app >= from && app >= over;
			}
			const sea = seaAlt(), over = ladder().clearFrom(t + LEAST_SLACK_DEG, from, climbDeg(), dipDeg(), scale, atm);
			// a ridge below seaAlt is seen past floorM's surface, over lowFloor's; its threshold is from a ray of its own (refrAt)
			const overLow = from >= sea || over > sea ? Infinity
				: this._refractionLadder(atm, ho, R, lowSea(), lowFloor).clearFrom(t + THRESHOLD_SLACK_DEG, from, climbDeg(), dipDeg(), scale, atm);
			return app => app >= (app < sea ? overLow : over);
		};
		let held = false;
		/** the true altitude the ray at an apparent one leads to; NaN: to none @param {number} app */
		const trueAt = app => {
			const t = app - refrAt(app);
			if (isPath && Number.isNaN(t)) held = true;
			return t;
		};
		/** @type {(k: number) => number} */
		let thrAt;
		/** @type {number} */
		let lowerBound;
		/** @type {((app: number) => number) | null} */
		let thrFloor = null;
		if (this._earlySunImages) {
			// the lowest true altitude a ray at or above each table node reaches: it needs the table as high as the
			// highest point, so every point is traced first, as before
			for (let k = 0; k < n; k++) appAt(k);
			const maxApp = Math.max(...apps);
			const table = ladder().upTo(maxApp, atm);
			const A = table.a, tab = table.refr, N = tab.length;
			const lowestAbove = new Float64Array(N + 1).fill(Infinity);
			for (let k = N - 1; k >= 0; k--)
				lowestAbove[k] = Math.min(lowestAbove[k + 1], Number.isFinite(tab[k]) ? A[k] - scale * tab[k] : Infinity);
			const thr = azimuthDeg.map((_, k) => {
				const app = appAt(k), t = trueAt(app);
				let j = 0;
				while (j < N && A[j] <= app) j++;
				return Math.min(t, lowestAbove[j]);
			});
			thrAt = k => thr[k];
			lowerBound = Math.min(...thr);
		} else {
			// (NaN is an answer too: a ray that leads nowhere. It is not traced again)
			const thr = new Float64Array(n).fill(NaN), done = new Uint8Array(n);
			thrAt = k => {
				if (!done[k]) { thr[k] = trueAt(appAt(k)); done[k] = 1; }
				return thr[k];
			};
			// every point is at or above the sea horizon over lowFloor (lowSea), so its threshold is at or above
			// that horizon's (the true altitude climbs with the apparent one, but for the part of a degree it can fall by
			// in an inversion (clearFrom), well within the margin the search for the time starts with)
			lowerBound = NaN;
			// a true altitude no threshold of a point seen at or above apparent altitude `app` is below, from one ray
			// rather than the table: the same climb, less THRESHOLD_SLACK_DEG for the table's interpolation
			// Both limbs query the same thresholds. Keep the sea bound and one other successful
			// ray for this profile and air only. A failed deep ray still needs the original app below.
			let least = NaN, lastAngle = NaN, lastFloor = NaN;
			thrFloor = app => {
				// -Infinity: the lowest threshold, the sea horizon's over lowFloor. Below that horizon the ray meets the
				// surface (NaN); between it and floorM's (seaAlt) thresholds come from lowFloor, as refrAt's do
				// No point is seen below seaBound, and a ray leads to the same altitude whatever surface it clears: one that
				// would meet this one is let down to deepFloor, and the sea horizon need not be known
				const bound = seaBound();
				if (!Number.isNaN(bound)) {
					const a = Math.max(app, bound);
					if (Object.is(a, bound) && !Number.isNaN(least)) return least;
					if (!Number.isNaN(lastFloor) && Object.is(a, lastAngle)) return lastFloor;
					const r = scale * (atm.boundRefraction ?? atm.refraction)(ho, a, R, deepFloor);
					if (Number.isFinite(r)) {
						const value = a - r - THRESHOLD_SLACK_DEG;
						if (Object.is(a, bound)) least = value;
						else { lastAngle = a; lastFloor = value; }
						return value;
					}
				}
				const low = lowSea(), sea = seaAlt(), a = app === -Infinity ? low : app;
				const r = scale * (a < sea ? atm.refraction(ho, a === low ? a + 1e-7 : a, R, lowFloor)
					: atm.refraction(ho, a === sea && (ho > floorM || near) ? a + 1e-7 : a, R, floorM, near));
				return Number.isFinite(r) ? a - r - THRESHOLD_SLACK_DEG : -Infinity;
			};
		}
		const lazyLower = Number.isNaN(lowerBound);
		const lowest = () => {
			const v = openLadder() && thrFloor ? thrFloor(-Infinity) : -Infinity;
			return Number.isFinite(v) ? v : lowSea() - refrAt(lowSea());
		};
		const dipDeg = once(() => {
			const known = !Number.isNaN(seaBound()), sea = known ? seaBound() : lowSea();
			return atm.thresholdDip && sea < 0 ? -sea * atm.thresholdDip(known ? deepFloor : lowFloor, ho, R) : 0;
		});
		/** how far the true altitude can fall between two apparent ones, below level (Medium.fallBelow) */
		const fall = once(() => atm.fallBelow && thrFloor ? atm.fallBelow(Number.isNaN(seaBound()) ? lowFloor : deepFloor, ho, R, scale) : null);
		/** the rays traced for sureFrom: apparent altitude, and what thrFloor gives for it, by altitude @type {[number, number][]} */
		const sure = [];
		let raysLeft = SURE_RAYS;
		/**
		 * The least apparent altitude found, at or above from, such that every ridge seen at it or higher surely has a threshold above
		 * top (Infinity: none found), from a few rays and no ridge's. From level up the true altitude only climbs with the
		 * apparent one; below it, it can fall by fallBelow, so a ray that leads well above top answers for those up to some
		 * way above it, where the next is traced.
		 * @param {number} from @param {number} top @param {number} until no ridge is seen higher @param {number} most new rays
		 */
		const sureFrom = (from, top, until, most) => {
			let step = SURE_STEP_DEG;
			// (where a duct above the eye turns rays aimed above level back down, the ridges are traced)
			const f = climbDeg() > 0 ? null : fall();
			if (!f || !thrFloor || !Number.isFinite(from)) return Infinity;
			let start = from, a = from;
			for (;;) {
				// the highest ray at or below a that is known
				let i = sure.length - 1;
				while (i >= 0 && sure[i][0] > a) i--;
				/** how far up a ray answers for (a itself: not even for a) @param {[number, number]} ray */
				const reach = ([b, t]) => {
					const spare = t - top;
					if (!(spare > 0)) return -Infinity;
					if (b >= 0 || f(b, 0) < spare) return Infinity;
					let lo = b, hi = 0;
					for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (f(b, m) < spare) lo = m; else hi = m; }
					return lo;
				};
				const to = i >= 0 ? reach(sure[i]) : -Infinity;
				if (!(to > a + SURE_STEP_DEG / 10)) {
					if (i >= 0 && sure[i][0] === a) { a += step; step *= 2; start = a; if (a > until) return Infinity; continue; }
					if (most-- < 1 || raysLeft-- <= 0) return Infinity;
					sure.splice(i + 1, 0, [a, thrFloor(a)]);
					continue;
				}
				if (to === Infinity) return start;
				a = to;
			}
		};
		return {
			azimuthDeg, appAt, leastApp, traced: (/** @type {number} */ k) => !Number.isNaN(apps[order[k]]), thrAt, thrFloor, clearFrom, sureFrom,
			// (air that changes only with height is the standard lapse rate's: it bends light less the higher it is)
			get dipDeg() { return dipDeg(); },
			get climbDeg() { return climbDeg(); },
			get held() { return held; },
			// read by every sunrise traced with these thresholds; built on first read, since its refraction traces
			// the table's lowest (and costliest) gaps, which a point ruled out by thrFloor never needs
			get lowerBound() { if (lazyLower && Number.isNaN(lowerBound)) lowerBound = lowest(); return lowerBound; },
			get apparentDeg() { return azimuthDeg.map((_, k) => appAt(k)); },
			get thresholdDeg() { return azimuthDeg.map((_, k) => thrAt(k)); },
		};
	}

	/**
	 * The refraction table for this observer and air (RefractionLadder), as far as it has been traced
	 * @param {Medium} atm @param {number} ho @param {number} R @param {number} seaAlt the sea horizon over floorM
	 * @param {number} [floorM] lowest surface the rays can reach (see getHorizonThresholds)
	 * @param {NearFloor | null} [near] the surface near the eye, where it differs (see NearFloor)
	 */
	_refractionLadder(atm, ho, R, seaAlt, floorM = 0, near = null) {
		return this._refrTableCache.get([atm.key, ho, R, seaAlt, floorM, near?.m, near?.floorM].join('|'),
			() => new RefractionLadder(ho, R, seaAlt, floorM, near));
	}

	/**
	 * Topocentric true (unrefracted) altitude and azimuth of the Sun's centre.
	 * @param {number} jd UT Julian day @param {GeoLocation} geo @returns {[number, number]}
	 */
	_sunTrue(jd, geo) {
		// @ts-ignore - SPACalculator.topocentric is TypeScript-private but present at runtime
		if (typeof this.topocentric === 'function') {
			// @ts-ignore
			const t = this.topocentric(jd, geo.getLatitude(), geo.getLongitude(), geo.getElevation());
			return [t[0], t[2]];
		}
		// Fallback through the public API: pressure 0 switches SPA's refraction off.
		const T = (globalThis).Temporal;
		if (!T) throw new Error('Temporal is not available for the public-API fallback');
		const inst = T.Instant.fromEpochMilliseconds(Math.round((jd - JD_UNIX_EPOCH) * 86400000));
		const p = this.getPressure();
		this.setPressure(0);
		try { return [this.getSolarElevation(inst, geo), this.getSolarAzimuth(inst, geo)]; }
		finally { this.setPressure(p); }
	}

	/**
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonPoint[]} profile
	 * @param {'sunrise'|'sunset'} event @param {VisibleOptions} options
	 * @param {{ heightM?: number, groundM?: number, nearM?: number }} [observer] see getHorizonThresholds
	 * @param {number} [bestMs] a time to beat: NaN is returned where this one can't come before it (after it, at sunset)
	 */
	_visibleEvent(date, geo, profile, event, options, observer = { heightM: options.observerHeightM }, bestMs = NaN) {
		const th = this._horizonThresholds(date, geo, profile, event, observer);
		const sd = this.getApparentSolarRadius(date);
		const limb = options.limb ?? 'any';
		if (!['any', 'top', 'bottom', 'full'].includes(limb)) throw new Error(`Unknown limb option '${limb}'`);
		/** the one point that counts, in semidiameters above the centre; null: the whole edge */
		const single = limb === 'top' ? 1 : limb === 'bottom' ? -1 : null;
		const all = limb === 'full';
		const fine = (options.stepSeconds ?? 10) / 86400;
		const az = th.azimuthDeg, n = az.length;

		const maxGap = options.maxGapDeg ?? 10;
		/** while set: whether a ridge seen no lower than this surely hides the Sun, up to the time to beat @type {((app: number) => boolean) | null} */
		let hides = null;
		/** @param {number} a */
		const turn = a => ((a % 360) + 360) % 360;
		/** the last point at or before an azimuth in [0, 360), around the circle @param {number} a */
		const before = a => {
			if (a < az[0] || a >= az[n - 1]) return n - 1;
			let lo = 0, hi = n - 1;
			while (hi - lo > 1) { const m = (lo + hi) >> 1; if (az[m] <= a) lo = m; else hi = m; }
			return lo;
		};
		/** threshold at an azimuth (circular interpolation); NaN inside a gap wider than maxGap @param {number} a */
		const thresholdAt = a => {
			a = turn(a);
			const lo = before(a), hi = (lo + 1) % n;
			const gap = turn(az[hi] - az[lo]);
			if (gap === 0) return Math.max(th.thrAt(lo), th.thrAt(hi));
			if (gap > maxGap) return NaN;
			if (hides?.(th.leastApp(lo)) && hides(th.leastApp(hi))) return Infinity;    // neither need be traced
			const off = turn(a - az[lo]);
			const tLo = th.thrAt(lo), tHi = th.thrAt(hi);
			return tLo + (tHi - tLo) * off / gap;
		};
		let outside = false;
		/**
		 * Whether the Sun counts as seen. Between two neighbouring points the threshold is a straight line, so the point of the
		 * Sun's edge that stands highest over it (the upper edge), or lowest ('full': the lower edge), is known exactly: where the
		 * edge, sd sqrt(1 - (d / half)^2) from the centre at d degrees of azimuth from it, runs parallel to the line; or the
		 * nearer end of the stretch. @param {number} jd @returns {boolean}
		 */
		const visible = jd => {
			const [alt, azi] = this._sunTrue(jd, geo);
			if (single !== null) {
				const lim = thresholdAt(azi);
				if (Number.isNaN(lim)) outside = true;
				return alt + single * sd >= lim;
			}
			/** half the disk's width in azimuth */
			const half = Math.min(180, sd / Math.max(Math.cos(alt * DEG), 1e-6));
			const west = turn(azi - half);
			let k = before(west), at = -half - turn(west - az[k]);      // at: point k's azimuth from the Sun's centre
			for (let i = 0; i <= n && at < half; i++) {                 // (once around, and the first stretch's rest)
				const next = (k + 1) % n, gap = turn(az[next] - az[k]);
				const a = Math.max(at, -half), b = Math.min(at + gap, half);
				if (b > a) {
					if (gap > maxGap) { outside = true; if (all) return false; }
					else if (hides?.(th.leastApp(k)) && hides(th.leastApp(next))) { if (all) return false; }    // neither need be traced
					else {
						const from = th.thrAt(k), rise = (th.thrAt(next) - from) / gap, s = rise * half;
						const d = Math.min(b, Math.max(a, (all ? s : -s) / Math.hypot(sd, s) * half));
						const edge = sd * Math.sqrt(Math.max(0, 1 - (d / half) ** 2));
						const clear = alt + (all ? -edge : edge) >= from + rise * (d - at);
						if (clear && !all) return true;        // 'any': this point is enough
						if (!clear && all) return false;       // 'full': every point must be clear
					}
				}
				at += gap; k = next;
			}
			return all;
		};

		/**
		 * The first moment from p (not seen) to q, a step apart, at which the Sun is seen, and one before it at which it is not,
		 * with nothing missed between them; null: none. Through a gap between ridges the Sun can be seen for less than a step.
		 * Its altitude and azimuth run straight in so short a time, so over each stretch between two points the edge stands
		 * highest when one of the points passes that place of the edge where it runs parallel to the Sun's path (for a single
		 * point of the disk, when it passes a point), or at p or q: those moments are looked at. ('full': only q.)
		 * @param {number} p @param {number} q @returns {[number, number] | null}
		 */
		const firstSeen = (p, q) => {
			let unseen = p;
			if (!all) {
				const [alt0, az0] = this._sunTrue(p, geo), [alt1, az1] = this._sunTrue(q, geo);
				const go = turn(az1 - az0 + 180) - 180, fwd = go > 0;
				let d = 0;                                            // that place, from the Sun's centre (deg of azimuth)
				if (single === null) {
					const half = Math.min(180, sd / Math.max(Math.cos(alt0 * DEG), 1e-6)), w = -(alt1 - alt0) * half / (sd * go);
					d = half * w / Math.hypot(1, w);
				}
				const start = turn(az0 + d);
				for (let i = 0, k = fwd ? (before(start) + 1) % n : before(start); go !== 0 && i < n; i++, k = (k + (fwd ? 1 : n - 1)) % n) {
					const f = turn(fwd ? az[k] - start : start - az[k]) / Math.abs(go);
					if (!(f < 1)) break;
					const t = p + (q - p) * f;
					if (visible(t)) return [unseen, t];
					unseen = t;
				}
			}
			return visible(q) ? [unseen, q] : null;
		};

		// Local apparent noon as a Julian day (getUTCNoon is modulo 24 h, so pick the right day).
		const solarDate = this._solarDate(date, geo);
		const jd0 = julianDay0(solarDate);
		const approx = jd0 + 0.5 - geo.getLongitude() / 360;
		const nh = this.getUTCNoon(solarDate, geo) / 24;
		let jdNoon = jd0 + nh;
		for (const k of [-1, 1]) if (Math.abs(jd0 + nh + k - approx) < Math.abs(jdNoon - approx)) jdNoon = jd0 + nh + k;

		const dir = event === 'sunrise' ? 1 : -1;
		const minThr = th.lowerBound;
		const coarse = 5 / 1440, margin = COARSE_MARGIN_DEG;
		let jd = jdNoon - dir * 0.5;
		if (visible(jd)) return NaN;                     // never sets that night / day
		// coarse: advance in 5-minute steps while the Sun's centre is clearly below every threshold.
		// From (about) the lower culmination towards noon the Sun only climbs, so "still clearly below" holds
		// for a run of steps and then never again: a binary search over the same steps finds where the walk
		// would stop with ~8 solar positions instead of one per step (~70). The steps are accumulated just as
		// the walk adds them, so the fine scan starts from the identical Julian day.
		const stillBelow = (/** @type {number} */ x) => dir * (jdNoon - x) > 0 && this._sunTrue(x + dir * coarse, geo)[0] < minThr - sd - margin;
		const steps = [jd];
		while (dir * (jdNoon - steps[steps.length - 1]) > 0) steps.push(steps[steps.length - 1] + dir * coarse);
		if (stillBelow(steps[0])) {
			let lo = 0, hi = steps.length - 1;             // stillBelow(steps[lo]); not at hi (past noon)
			while (hi - lo > 1) {
				const mid = (lo + hi) >> 1;
				if (stillBelow(steps[mid])) lo = mid; else hi = mid;
			}
			jd = steps[hi];
		}
		// the inversion rule's most: its whole correction scaled by the night-length part of the weight alone (the
		// horizon part is at most 1), and none with path air
		const corrects = options.inversionCorrection && event === 'sunrise' && !this._airIsPath(date, event, geo);
		/** the latest moment (earliest, at sunset) at which this one can still be the best */
		let last = NaN;
		if (Number.isFinite(bestMs) && !this._earlySunImages) {
			let lead = 0;
			if (corrects) {
				const night = this._nightHours(date, geo);
				lead = INVERSION_SECONDS * (this._inversionRamp ? linearRamp(night, 12.5, 13.5) : night > 13 ? 1 : 0);
				if (!(lead >= 0)) lead = INVERSION_SECONDS;
			}
			last = bestMs / 86400000 + JD_UNIX_EPOCH + dir * (lead + 2 * SEARCH_TOLERANCE_S) / 86400;
			// the Sun climbs (sinks) steadily, so up to then its edge is never higher than then; and the directions it crosses
			const [alt0, az0] = this._sunTrue(jd, geo), [alt1, az1] = this._sunTrue(last, geo);
			const turn = (/** @type {number} */ a) => ((a - az0) % 360 + 540) % 360 - 180;
			const spare = sd / Math.max(Math.cos(Math.max(Math.abs(alt0), Math.abs(alt1)) * DEG), 1e-6) + maxGap;
			const a0 = Math.min(0, turn(az1)) - spare, a1 = Math.max(0, turn(az1)) + spare;
			let from = Infinity;
			for (let k = 0; k < n; k++) { const d = turn(az[k]); if (d >= a0 && d <= a1) from = Math.min(from, th.leastApp(k)); }
			hides = th.clearFrom(alt1 + sd, from);
		}
		// fine scan
		let prev = jd;
		/** @type {[number, number] | null} */
		let seen = null;
		for (jd = prev + dir * fine; dir * (jdNoon - jd) > 0; prev = jd, jd += dir * fine) {
			seen = firstSeen(prev, jd);
			if (hides && dir * (jd - last) >= 0) {             // the step that reaches the time to beat
				if (!seen || dir * (seen[0] - last) > 0) return NaN;
				hides = null;
				seen = firstSeen(prev, jd);                    // (past it a ridge ruled out may no longer hide the Sun)
			}
			if (seen) break;
		}
		if (!seen || (outside && Number.isNaN(thresholdAt(this._sunTrue(seen[1], geo)[1])))) {
			if (event === 'sunrise' && th.held) this.sunriseHeld = true;
			return NaN;
		}
		jd = seen[1];
		// bisect between prev (not visible) and jd (visible)
		let [a, b] = seen;
		for (let i = 0; i < 30 && Math.abs(b - a) * 86400 > SEARCH_TOLERANCE_S; i++) {
			const m = (a + b) / 2;
			if (visible(m)) b = m; else a = m;
		}
		let ms = (b - JD_UNIX_EPOCH) * 86400000;
		if (corrects) {
			if (this._inversionRamp) ms -= INVERSION_SECONDS * 1000 * this._inversionWeight(date, geo, th, b);
			else if (this._inversionLikely(date, geo, th, b)) ms -= INVERSION_SECONDS * 1000;
		}
		if (event==='sunrise' && !(ms>=this._reading.ms)) {
			const eye=observer.groundM == null ? options.eyeAboveGroundM ?? 0 : observer.heightM-observer.groundM;
			this._reading={ms, eye, angle:eye > GROUND_LIMIT ? this._horizonAtSun(geo,th,b) : 0};
		}
		return ms;
	}

	/**
	 * Whether the air for this event is a path profile: the provider's answer carries `path` (AtmosphereSpec) and
	 * the guardrails accept it, as _atmosphereFor decides. A path whose `source` starts with "climatology" is not
	 * path air: a climatology lacks the shallow dawn inversion, so the rule applies to it. A refused answer means standard air, so it is not a path.
	 * @param {Temporal.PlainDate} date @param {'sunrise'|'sunset'} event @param {GeoLocation} geo
	 */
	_airIsPath(date, event, geo, spec = this._terrainAir(date, event, geo)) {
		// a stored forecast from before path specs carried their source still shows it in the key ("srv|climatology-…")
		return !!spec && 'path' in spec && !(typeof spec.source === 'string' && spec.source.startsWith('climatology'))
			&& !(typeof spec.key === 'string' && spec.key.startsWith('srv|climatology'))
			&& !specProblem(spec) && !anomalyProblem(spec, date, geo);
	}

	/**
	 * Keller & Hall's inversion criteria: night longer than 13 h, and the horizon where the Sun rises
	 * within 0.01 deg of horizontal.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonThresholds} th
	 * @param {number} jd Julian day of the visible sunrise
	 */
	_inversionLikely(date, geo, th, jd) {
		const night = this._nightHours(date, geo);
		if (!(night > 13)) return false;
		return this._horizonAtSun(geo, th, jd) <= 0.01;
	}

	/**
	 * The ramped form of the inversion rule (setInversionRamp): the weight in [0, 1] of the full correction.
	 * @param {Temporal.PlainDate} date @param {GeoLocation} geo @param {HorizonThresholds} th
	 * @param {number} jd Julian day of the visible sunrise
	 */
	_inversionWeight(date, geo, th, jd) {
		const wNight = linearRamp(this._nightHours(date, geo), 12.5, 13.5);
		if (wNight === 0) return 0;
		return wNight * linearRamp(this._horizonAtSun(geo, th, jd), 0.1, -0.1);
	}

	/** Length of the night before the sunrise of `date`, hours (sea-level sunset to sunrise). @param {Temporal.PlainDate} date @param {GeoLocation} geo */
	_nightHours(date, geo) {
		const rise = this.getUTCSunrise(date, geo, 90, false);
		const set = this.getUTCSunset(date.subtract({ days: 1 }), geo, 90, false);
		return ((rise - set) % 24 + 24) % 24;
	}

	/**
	 * A length no point of a place has a longer night than, hours: at one time of year nights only grow or only shrink with
	 * latitude, so the longest is at one end of it. NaN where the Sun does not rise or set at an end.
	 * @param {Temporal.PlainDate} date @param {GeoLocation[]} geos
	 */
	_longestNight(date, geos) {
		const [south, north] = geos.reduce(([s, n], g) => [g.getLatitude() < s.getLatitude() ? g : s, g.getLatitude() > n.getLatitude() ? g : n], [geos[0], geos[0]]);
		return Math.max(this._nightHours(date, south), this._nightHours(date, north)) + NIGHT_SPARE_HOURS;
	}

	/** Apparent altitude (deg) of the horizon profile at the azimuth of the Sun at `jd`. @param {GeoLocation} geo @param {HorizonThresholds} th @param {number} jd */
	_horizonAtSun(geo, th, jd) {
		const az = this._sunTrue(jd, geo)[1];
		let k = 0;
		for (let i = 1; i < th.azimuthDeg.length; i++) {
			if (Math.abs(th.azimuthDeg[i] - az) < Math.abs(th.azimuthDeg[k] - az)) k = i;
		}
		return th.appAt(k);
	}
}

// ------------------------------------------------------------------------------------------------
// The Sun's apparent place (header, item 11). Replaces SPACalculator's solarCoords and equationOfTime,
// which are TypeScript-private, so they are set on the prototype rather than declared in the class.
// ------------------------------------------------------------------------------------------------
const SPA = /** @type {any} */ (SPACalculator);

/**
 * UT1 - UTC (s) the calculator applies: from the leap seconds and Delta-T (delta-t.js), or 0 with Delta-T off
 * (then times are taken as they come, as SPACalculator does).
 * @param {SPACalculator} calc @param {number} jdUT UTC Julian day
 */
function dut1(calc, jdUT) {
	return calc.isApplyDeltaT() ? ut1MinusUtc(jdUT) : 0;
}

/**
 * @param {SPACalculator} calc @param {number} jdUT UTC Julian day (the clock's; UT1 = UTC + dut1, TT = UT1 + Delta-T)
 * @returns {number} TT Julian centuries from J2000.0
 */
function julianCenturiesTT(calc, jdUT) {
	const override = calc.getDeltaTOverride();
	const dt = calc.isApplyDeltaT() ? (override !== null ? override : deltaT(jdUT)) : 0;
	return (jdUT + (dt + dut1(calc, jdUT)) / 86400 - 2451545) / 36525;
}

/**
 * The Sun's geocentric apparent place: VSOP87D with more terms (vsop87-earth.js), the VSOP87 to FK5 correction
 * (Meeus 32.3), IAU 2006 precession (equinox, obliquity), IAU 2000B nutation.
 * @param {SPACalculator} calc @param {number} jdUT UT Julian day
 * @returns {number[]} [RA (deg), declination (deg), true obliquity (deg), equation of the equinoxes (deg),
 *   distance (AU), apparent longitude (deg)]
 */
function solarPlace(calc, jdUT) {
	const t = julianCenturiesTT(calc, jdUT), tau = t / 10;
	const radius = SPA.sumSeries(EARTH_R, tau);
	let theta = SPA.sumSeries(EARTH_L, tau) / DEG + 180;   // geocentric longitude, VSOP87 dynamical frame
	let beta = -SPA.sumSeries(EARTH_B, tau) / DEG;
	const lp = (theta - 1.397 * t - 0.00031 * t * t) * DEG;
	// to FK5 (Meeus 32.3), then from IAU 1976 to IAU 2006 general precession in longitude (5029.0966" vs
	// 5028.796195" per century; without it the longitude drifts from DE421's by 0.3" per century)
	theta += (-0.09033 - 0.300405 * t) / 3600;
	beta += 0.03916 / 3600 * (Math.cos(lp) - Math.sin(lp));
	const [dpsi, deps] = nutation(t);
	const eps = (meanObliquity(t) + deps) / 3600 * DEG;
	const lambda = (theta + (dpsi - 20.4898 / radius) / 3600) * DEG;
	const b = beta * DEG;
	const alpha = Math.atan2(Math.sin(lambda) * Math.cos(eps) - Math.tan(b) * Math.sin(eps), Math.cos(lambda)) / DEG;
	const delta = Math.asin(Math.sin(b) * Math.cos(eps) + Math.cos(b) * Math.sin(eps) * Math.sin(lambda)) / DEG;
	return [(alpha % 360 + 360) % 360, delta, eps / DEG, dpsi / 3600 * Math.cos(eps), radius, ((lambda / DEG) % 360 + 360) % 360];
}

/**
 * Geocentric apparent coordinates of the Sun and the apparent sidereal time, replacing SPACalculator.solarCoords.
 * The place is computed in full only at 0h UT of each day and interpolated between the five nearest days
 * (Meeus 3.8): the series are the slow part, and the rise / set solvers ask for many instants of one day.
 * @this {ROYSPACalculator} @param {number} jdUT UT Julian day
 * @returns {number[]} [RA (deg), declination (deg), true obliquity (deg), apparent Greenwich sidereal time (deg),
 *   distance (AU), apparent longitude (deg)]
 */
function solarCoords(jdUT) {
	const n0 = Math.round(jdUT - 0.5) + 0.5, n = jdUT - n0;   // nearest 0h UT, |n| <= 0.5
	const override = this.getDeltaTOverride();
	const key = this.isApplyDeltaT() ? (override === null ? 'iers-ut1' : override) : 'none';
	const c = this._sunDays.get(n0 + '|' + key, () => {
		const y = [-2, -1, 0, 1, 2].map(k => this._sunNodes.get((n0 + k) + '|' + key, () => solarPlace(this, n0 + k)));
		const out = new Float64Array(30);
		for (let i = 0; i < 6; i++) {
			const angle = i === 0 || i === 5;   // RA and longitude wrap at 360
			const [A, B, C, D] = [0, 1, 2, 3].map(k => angle ? (y[k + 1][i] - y[k][i] + 540) % 360 - 180 : y[k + 1][i] - y[k][i]);
			const E = B - A, F = C - B, G = D - C, H = F - E, J = G - F;
			out.set([y[2][i], (B + C) / 2, F / 2, (H + J) / 12, (J - H) / 24], 5 * i);
		}
		return out;
	});
	const n2 = n * n, m = n * (n2 - 1), q = n2 * (n2 - 1);
	const at = (/** @type {number} */ i) => c[5 * i] + n * c[5 * i + 1] + n2 * c[5 * i + 2] + m * c[5 * i + 3] + q * c[5 * i + 4];
	const wrap = (/** @type {number} */ x) => (x % 360 + 360) % 360;
	const gast = greenwichMeanSiderealTime(jdUT + dut1(this, jdUT) / 86400, julianCenturiesTT(this, jdUT)) + at(3);
	return [wrap(at(0)), at(1), at(2), wrap(gast), at(4), wrap(at(5))];
}

/** IAU 2006 mean obliquity of the ecliptic (arcsec). @param {number} t TT Julian centuries from J2000.0 */
function meanObliquity(t) {
	return 84381.406 + t * (-46.836769 + t * (-0.0001831 + t * (0.0020034 + t * (-0.000000576 - t * 0.0000000434))));
}

/**
 * IAU 2006 Greenwich mean sidereal time (deg): Earth rotation angle plus the precession polynomial.
 * @param {number} jdUT UT1 Julian day @param {number} t TT Julian centuries from J2000.0
 */
function greenwichMeanSiderealTime(jdUT, t) {
	const era = 360 * ((0.7790572732640 + 0.00273781191135448 * (jdUT - 2451545) + jdUT % 1) % 1);
	return era + (0.014506 + t * (4612.156534 + t * (1.3915817 + t * (-0.00000044 + t * (-0.000029956 - t * 0.0000000368))))) / 3600;
}

/**
 * Equation of time in minutes (Meeus 28.1), from the apparent place above. Meeus's 0.0057183 deg is the
 * aberration plus the FK5 correction, which the right ascension now includes.
 * @this {ROYSPACalculator} @param {number} jdUT UT Julian day
 */
function equationOfTime(jdUT) {
	const [alpha, , eps] = solarCoords.call(this, jdUT);
	const jce = julianCenturiesTT(this, jdUT), jme = jce / 10;
	const l0 = 280.4664567 + jme * (360007.6982779 + jme * (0.03032028 + jme * (1 / 49931 - jme * (1 / 15300 + jme / 2000000))));
	const e = (l0 % 360 + 360) % 360 - 0.0057183 - alpha + nutation(jce)[0] / 3600 * Math.cos(eps * DEG);
	return (((e + 180) % 360 + 360) % 360 - 180) * 4;
}

Object.assign(ROYSPACalculator.prototype, { solarCoords, equationOfTime });
