import test from 'node:test';
import assert from 'node:assert/strict';
import { moonWorkers, preloadWeeks } from '../../assets/js/print/weekly/scheduling.js';

test('preload only workers that fit alongside the planned moon pool', () => {
	assert.equal(moonWorkers(13, 16), 4);
	assert.equal(preloadWeeks(56, 16, 13), 11);
	assert.equal(preloadWeeks(56, 16, 0), 15);
	assert.equal(preloadWeeks(56, 16, 2), 13);
	assert.equal(preloadWeeks(2, 16, 13), 2);
});
test('small and unknown core counts keep a weekly worker and original moon limits', () => {
	for (const cores of [1, 2, 4]) assert.equal(preloadWeeks(56, cores, 13), 1);
	assert.equal(moonWorkers(13, undefined), 2);
	assert.equal(preloadWeeks(56, undefined, 13), 1);
	assert.equal(preloadWeeks(56, undefined, 0), 3);
});
