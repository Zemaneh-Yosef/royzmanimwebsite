// Made-up air for the ray tests: warmer by `rise` C from 25 to 200 m than at 2 m, the same all along the path.
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
export const module = await import('../../assets/js/astro/royzmanim-spa-corrections.js');
const { default: ROYSPACalculator } = module;

const HEIGHTS = [2, 25, 50, 100, 200, 500, 1000, 3000, 9000];
export function ductPath(rise, distancesKm = [0, 10, 25, 50, 100, 200, 400]) {
	const temps = [4, 4 + rise, 4 + rise, 4 + rise, 4 + rise, 6, 3, -9, -47];
	let p = 1013.25;
	const levels = HEIGHTS.map((h, i) => {
		if (i) p *= Math.exp(-9.80665 * (h - HEIGHTS[i - 1]) / (287.053 * (273.15 + (temps[i - 1] + temps[i]) / 2)));
		return { h, t: temps[i], p };
	});
	return distancesKm.map(distanceKm => ({ distanceKm, levels }));
}
export const date = Temporal.PlainDate.from('2026-12-27');
export const place = (eyeM) => new GeoLocation('made up', 45, 12, eyeM, 'Europe/Rome');
export const flat = (elevationDeg, from = 105) => Array.from({ length: 9 }, (_, i) => ({ azimuthDeg: from + 5 * i, elevationDeg }));
export function calculator(rise) {
	const c = new ROYSPACalculator();
	c.configureForLocation(place(0));
	c.setAtmosphereProvider(() => ({ key: 'duct' + rise, path: ductPath(rise) }));
	return c;
}
/** the Earth's radius (m) the calculator uses there */
export const EARTH_M = calculator(0).getEarthRadius() * 1000;
/** the medium of `rise` @param {number} rise @param {number[]} [distancesKm] */
export const medium = (rise, distancesKm) => module.createPathAtmosphere(ductPath(rise, distancesKm), `m${rise}|${distancesKm}`, { surfaceLayer: false, latitudeDeg: 45 });

/** runs f, throwing once it takes more than `most` tangents: the tracer takes one at each of a step's six or seven slopes @param {() => any} f @param {number} most */
export function within(most, f) {
	const tan = Math.tan;
	let n = 0;
	Math.tan = x => { if (++n > most) throw new Error(`more than ${most} slopes`); return tan(x); };
	try { return f(); } finally { Math.tan = tan; }
}
