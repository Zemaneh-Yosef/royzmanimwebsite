// @ts-check
const DEG = Math.PI / 180;
/** Earth radius of the US1976 geopotential height (m) */
export const GEOPOTENTIAL_R = 6356766;
/**
 * Surface gravity (m/s^2) at a geodetic latitude, as REF2023.
 * @param {number} latitudeDeg
 */
export function gravityAtLatitude(latitudeDeg) {
	const s = Math.sin(latitudeDeg * DEG), s2 = Math.sin(2 * latitudeDeg * DEG);
	return 9.780356 * (1 + 0.0052885 * s * s - 0.0000059 * s2 * s2);
}
