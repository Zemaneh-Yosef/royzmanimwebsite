import test from 'node:test';
import assert from 'node:assert/strict';
import { sunriseStatus, summarize, comparePages } from './metrics.mjs';

test('no terrain, empty ranges and cache misses cannot pass as full reuse', () => {
	assert.equal(sunriseStatus([]), 'unverified');
	assert.equal(sunriseStatus(['Visible sunrises: 0 of 0 days traced']), 'unverified');
	assert.equal(sunriseStatus(['Visible sunrises: 0 of 392 days traced in 0.1 s']), 'reused');
	assert.equal(sunriseStatus(['Visible sunrises: 3 of 392 days traced']), 'traced');
	assert.equal(sunriseStatus(['The visible sunrises could not be traced ahead', 'Visible sunrises: 392 of 392 days traced']), 'failed');
});

test('median time and peak private memory use distinct samples, missing memory stays unknown', () => {
	const runs = [8, 10, 5, 20].map(ms => ({ ms, peakMiB: null }));
	assert.deepEqual(summarize(runs), { medianMs: 9, maxPeakMiB: null });
	assert.deepEqual(summarize([{ms: 7, peakMiB: 32}, {ms: 5, peakMiB: 50}, {ms: 6, peakMiB: 40}]),
		{ medianMs: 6, maxPeakMiB: 50 });
});

test('page comparison checks ordered text and Hiloulot counts separately', () => {
	const a = { layout: 'y', digest: 'x', pages: 200, hiloulot: 15, extra: 2 };
	assert.ok(comparePages(a, {...a}));
	for (const key of Object.keys(a)) assert.equal(comparePages(a, {...a, [key]: null}), false);
});
