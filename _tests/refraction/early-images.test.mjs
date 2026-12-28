// The opt-in search for early images of the Sun (setEarlySunImages) runs, and never puts a sunrise later nor a sunset earlier.
// Run: node --test _tests/refraction/early-images.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculator, date, flat, place } from './duct-air.mjs';

for (const rise of [-1, 1, 2]) test(`early images in air ${rise} C warmer above`, () => {
	const early = calculator(rise), plain = calculator(rise), geo = place(1.8);
	early.setEarlySunImages(true);
	for (const el of [0, 0.2, 1]) {
		const rises = [early, plain].map(c => c.getVisibleSunrise(date, geo, flat(el), { observerHeightM: 1.8 }));
		const sets = [early, plain].map(c => c.getVisibleSunset(date, geo, flat(el, 215), { observerHeightM: 1.8 }));
		assert.ok([...rises, ...sets].every(Number.isFinite));
		assert.ok(rises[0] <= rises[1] + 1 && sets[0] >= sets[1] - 1, `${el} deg`);
	}
});
