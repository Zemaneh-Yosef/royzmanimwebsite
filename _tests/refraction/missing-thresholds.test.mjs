// A horizon direction whose ray leads nowhere is traced once, not at every look, and stays missing.
// Run: node --test _tests/refraction/missing-thresholds.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculator, date, flat, place } from './duct-air.mjs';

const watched = () => {
	const c = calculator(3), from = c._mediumFrom.bind(c), seen = { rays: 0, fail: false };
	c._mediumFrom = (...args) => {
		const atm = from(...args);
		return atm && { ...atm, refraction: (...a) => { seen.rays++; if (seen.fail) throw new Error('made to fail'); return atm.refraction(...a); } };
	};
	return { c, seen };
};

test('a missing threshold is worked out once', () => {
	const { c, seen } = watched(), th = c._horizonThresholds(date, place(1.8), flat(0), 'sunrise', { heightM: 1.8 });
	assert.ok(Number.isNaN(th.thrAt(0)));
	const before = seen.rays;
	for (let i = 0; i < 5; i++) assert.ok(Number.isNaN(th.thrAt(0)));
	assert.equal(seen.rays, before);
});

test('one that failed is tried again', () => {
	const { c, seen } = watched(), th = c._horizonThresholds(date, place(1.8), flat(1), 'sunrise', { heightM: 1.8 });
	seen.fail = true;
	assert.throws(() => th.thrAt(0), /made to fail/);
	seen.fail = false;
	assert.ok(Number.isFinite(th.thrAt(0)));
});
