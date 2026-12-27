import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchGroundHeight } from '../../assets/js/astro/ground-height.js';

const origin = 'https://terrain.test';
async function sample(first, second) {
	const calls = [];
	globalThis.fetch = async (url, { signal } = {}) => {
		calls.push({ url, signal });
		return new Response(calls.length === 1 ? first : second);
	};
	globalThis.createImageBitmap = async blob => {
		const tile = JSON.parse(await blob.text());
		return { width: 256, height: 256, ...tile };
	};
	globalThis.OffscreenCanvas = class {
		getContext() {
			return {
				drawImage(image) { this.image = image; },
				getImageData() { return { data: this.image.pixel }; }
			};
		}
	};
	// Equator and prime meridian meet at pixel zero of the tile.
	const h = await fetchGroundHeight(origin, 0, 0);
	return { h, calls };
}
const tile = (pixel, options) => JSON.stringify({ pixel, ...options });
const land = tile([128, 42, 128, 255]);
const below = tile([127, 255, 0, 255]);
test('valid land below sea level is retained', async () => {
	const { h, calls } = await sample(below, land);
	assert.equal(h, -1);
	assert.equal(calls.length, 1);
});
test('decode, dimensions, alpha and invalid elevation each trigger AWS', async () => {
	for (const bad of ['broken', tile([128, 42, 0, 255], { width: 1 }), tile([128, 0, 0, 0]), tile([0, 0, 0, 255]), tile([255,255,255,255])]) {
		const { h, calls } = await sample(bad, land);
		assert.equal(h, 42.5);
		assert.equal(calls.length, 2);
		assert.match(calls[1].url, /amazonaws/);
		assert.ok(calls[1].signal instanceof AbortSignal);
	}
	await assert.rejects(sample('broken', 'broken'));
	assert.equal((await sample('broken', below)).h, 0);
});

test('keep the primary deadline and allow a cold 3G download on AWS', async t => {
	const waits = [];
	t.mock.method(AbortSignal, 'timeout', ms => {
		waits.push(ms);
		return new AbortController().signal;
	});
	assert.equal((await sample('broken', land)).h, 42.5);
	// See load-invariants.md for the transfer and connection budgets.
	assert.deepEqual(waits, [2500, 4000]);
});
