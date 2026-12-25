// @ts-check
/** Extra official-area observers carry sunrise only. Decode one at a time so workers
 * need not retain a second set of full profiles and refraction tables for the year.
 * @param {number[]} rays
 * @returns {import('./royzmanim-spa-corrections.js').DemHorizonPoint[]}
 */
export function unpackSunrise(rays) {
	if (!Array.isArray(rays) || !rays.length) throw new Error('Missing sunrise rays');
	const profile = [];
	let i = 0;
	while (i < rays.length) {
		const azimuthDeg = rays[i++], distanceKm = rays[i++], heightM = rays[i++], floorM = rays[i++];
		const count = rays[i++];
		if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(azimuthDeg)
			|| !Number.isFinite(distanceKm) || !Number.isFinite(heightM) || !Number.isFinite(floorM))
			throw new Error('Invalid sunrise ray');
		/** @type {[number, number][]} */
		const alternates = [];
		for (let n = 0; n < count; n++) {
			const distance = rays[i++], height = rays[i++];
			if (!Number.isFinite(distance) || !Number.isFinite(height)) throw new Error('Invalid alternate ridge');
			alternates.push([distance, height]);
		}
		const ray = { azimuthDeg, distanceKm, heightM, floorM };
		profile.push(count ? { ...ray, alternates } : ray);
	}
	return profile;
}

/** Partition both lists in the same round-robin pass. Each observer goes to exactly one worker.
 * @param {any} set @param {number} index @param {number} workers
 */
export function workerHorizon(set, index, workers) {
	/** @param {unknown} _ @param {number} j */
	const belongs = (_, j) => j % workers === index;
	const points = set.points.filter(belongs);
	if (!set.sunriseCandidates) return { ...set, points };
	const sunriseCandidates = set.sunriseCandidates.filter(belongs);
	return { ...set, points, sunriseCandidates, candidates: points.length + sunriseCandidates.length };
}
