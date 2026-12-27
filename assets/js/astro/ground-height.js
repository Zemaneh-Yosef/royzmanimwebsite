// @ts-check
/**
 * The ground height at a point, from the refraction server's terrain tiles (/v1/terrain-tiles: the heights its
 * horizons are computed from), else the AWS Terrain Tiles (the same Terrarium format, worldwide).
 *
 *   const m = await fetchGroundHeight(REFRACTION_SERVER, 40.7298, -73.8221);   // metres above sea level
 *
 * One 256 x 256 tile at zoom 14 (~10 m pixels at 30 deg; a few tens of KB), cached by the browser (the server's
 * for 30 days). The server makes a tile the first time it is asked for, which can take a while where it has no
 * terrain yet: after SERVER_WAIT_MS the AWS tile is used instead (the server still finishes and keeps its own).
 * Main thread or worker (needs createImageBitmap and a canvas).
 */

import { LIMITS } from './atmosphere-guard.js';

const AWS_TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const ZOOM = 14;
const SERVER_WAIT_MS = 2500;
// Give the fallback the same transfer budget as the primary, bounding total network wait to two attempts.
const AWS_WAIT_MS = SERVER_WAIT_MS;
// Terrarium RGB encodes metres in base 256 with a signed offset (terrain_tiles.py).
const TILE_SIZE = 256, BYTE_BASE = 256, HEIGHT_OFFSET = BYTE_BASE ** 2 / 2;
const CHANNELS = 4, OPAQUE = BYTE_BASE - 1;

/** @param {Blob} blob @returns {Promise<Uint8ClampedArray>} RGBA */
async function decode(blob) {
	// no colour management or premultiplying: the colours are numbers
	const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
	if (bmp.width !== TILE_SIZE || bmp.height !== TILE_SIZE) {
		bmp.close?.();
		throw new Error("terrain tile: wrong dimensions");
	}
	const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
		: Object.assign(document.createElement("canvas"), { width: TILE_SIZE, height: TILE_SIZE });
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d", { willReadFrequently: true }));
	ctx.drawImage(bmp, 0, 0);
	bmp.close?.();
	return ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
}

/**
 * @param {string} server the refraction server root (REFRACTION_SERVER)
 * @param {number} lat @param {number} lon
 * @returns {Promise<number>} metres above sea level (the sea, and AWS's sea bed, at 0)
 */
export async function fetchGroundHeight(server, lat, lon) {
	const n = 2 ** ZOOM;
	const l = Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180;
	const px = (lon + 180) / 360 * n * TILE_SIZE, py = (1 - Math.asinh(Math.tan(l)) / Math.PI) / 2 * n * TILE_SIZE;
	const x = Math.floor(px / TILE_SIZE) % n, y = Math.floor(py / TILE_SIZE);
	const i = Math.min(TILE_SIZE - 1, Math.floor(py - y * TILE_SIZE)) * TILE_SIZE + Math.min(TILE_SIZE - 1, Math.floor(px - Math.floor(px / TILE_SIZE) * TILE_SIZE));

	/** @param {string} url @param {number} timeout @param {boolean} aws */
	const sample = async (url, timeout, aws) => {
		const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
		if (!r.ok) throw new Error("terrain tile: HTTP " + r.status);
		const p = await decode(await r.blob());
		const offset = CHANNELS * i;
		const h = p[offset] * BYTE_BASE + p[offset + 1] + p[offset + 2] / BYTE_BASE - HEIGHT_OFFSET;
		const [low, high] = LIMITS.groundM;
		// AWS includes bathymetry. Reject the empty RGB sentinel before clamping seabed.
		if (p[offset + 3] !== OPAQUE || !Number.isFinite(h) || h === -HEIGHT_OFFSET || h > high || (!aws && h < low))
			throw new Error("terrain tile: invalid ground pixel");
		return aws ? Math.max(0, h) : h;
	};
	const tile = [ZOOM, x, y].join("/") + ".png";
	try {
		return await sample(server.replace(/\/+$/, "") + "/v1/terrain-tiles/" + tile, SERVER_WAIT_MS, false);
	} catch {
		return sample(AWS_TERRARIUM + "/" + tile, AWS_WAIT_MS, true);
	}
}
