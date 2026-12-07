// @ts-check
/**
 * The 3D horizon view's sky (astro/sky/physical-sky.js) in a worker, so building an air's tables (~0.3-1.5 s) and
 * drawing a frame (tens of ms) never hold up the page. The tables stay here, the last few airs' (sky-spectrum.js).
 * Messages:
 *   { id, sky: SkyAsk, view: SkyView }  ->  { id, cols, rows, rgba: Uint8ClampedArray, adaptCdM2, ground, groundColour,
 *                                              skyMs, renderMs, newTables }   or   { id, error }
 * The page sends one at a time and keeps only the newest it wants next, so nothing queues up here.
 */
import { PhysicalSky } from "../astro/sky/physical-sky.js";
import { SkyAir } from "../astro/sky/sky-air.js";

/**
 * @typedef {{ sunAltDeg: number, sunAzDeg: number, air: ConstructorParameters<typeof SkyAir>[0], elevationM: number,
 *             lightPollutionBlp: number | null, year: number, moon: import("../astro/sky/physical-sky.js").Moon | null }} SkyAsk
 */

/** @param {MessageEvent<{ id: number, sky: SkyAsk, view: import("../astro/sky/physical-sky.js").SkyView }>} e */
self.onmessage = (e) => {
	const { id, sky, view } = e.data;
	try {
		const t0 = performance.now();
		const ps = new PhysicalSky({ ...sky, air: new SkyAir(sky.air) });
		const t1 = performance.now();
		const im = ps.render(view);
		const t2 = performance.now();
		self.postMessage({ id, cols: im.cols, rows: im.rows, rgba: im.rgba, adaptCdM2: im.adaptCdM2, ground: im.ground,
			groundColour: im.groundColour, skyMs: t1 - t0, renderMs: t2 - t1, newTables: ps.newTables }, { transfer: [im.rgba.buffer] });
	} catch (err) {
		self.postMessage({ id, error: String(/** @type {any} */ (err)?.message ?? err) });
	}
};
