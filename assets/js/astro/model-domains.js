// @ts-check
/**
 * What Open-Meteo's combined ("seamless") models are made of at a place, by the names of its records
 * (<domain>/static/meta.json) and of our own copy's (open-meteo-server.js).
 */

/** @param {number} lat @param {number} lon @param {number} s @param {number} n @param {number} w @param {number} e */
export const inBox = (lat, lon, s, n, w, e) => lat >= s && lat <= n && lon >= w && lon <= e;

/**
 * @param {string} model gfs_seamless, icon_seamless or gem_seamless @param {number} lat @param {number} lon
 * @returns {string[]}
 */
export function modelDomains(model, lat, lon) {
	const names = [];
	if (model === 'icon_seamless') {
		names.push('dwd_icon');
		if (inBox(lat, lon, 29.5, 70.5, -23.5, 62.5)) names.push('dwd_icon_eu');
		if (inBox(lat, lon, 43.18, 58.08, -3.94, 20.34)) names.push('dwd_icon_d2');
	} else if (model === 'gem_seamless') {
		names.push('cmc_gem_gdps', 'cmc_gem_rdps');
		if (inBox(lat, lon, 39.6, 75, -152, -40.7)) names.push('cmc_gem_hrdps');
	} else {
		if (inBox(lat, lon, 21, 53, -135, -60)) names.push('ncep_hrrr_conus');
		names.push('ncep_gfs013', 'ncep_gfs025');
	}
	return names;
}
