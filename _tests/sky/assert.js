// @ts-check
/** Small assertions for the sky's Deno tests (no downloads needed). */
export function assert(/** @type {unknown} */ ok, msg = "assertion failed") { if (!ok) throw new Error(msg); }
export function assertEquals(/** @type {unknown} */ a, /** @type {unknown} */ b, msg = "") {
	if (a !== b) throw new Error(`${msg} expected ${String(b)}, got ${String(a)}`);
}
export function assertNear(/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol, msg = "") {
	if (!(Math.abs(a - b) <= tol)) throw new Error(`${msg} expected ${b} +- ${tol}, got ${a}`);
}
