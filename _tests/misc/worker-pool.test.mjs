// The limit on how many workers hold a copy of the horizon (assets/js/misc/worker.js).
// Run: node --test _tests/misc/worker-pool.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

let live = 0, started = 0;
globalThis.Temporal ??= {};
globalThis.Worker = class extends EventTarget {
	constructor(_url, options) { super(); void options?.type; live++; started++; }
	terminate() { if (!this.gone) { this.gone = true; live--; } }
	postMessage(m) {
		if (typeof m === 'number') setTimeout(() => this.gone || this.dispatchEvent(Object.assign(new Event('message'), { data: m * 2 })));
	}
};
Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 20, deviceMemory: 32 }, configurable: true });
const { createPool, horizonBytes, workersWithin, workingBytes, HORIZON_COPIES_BUDGET, WORKING_BUDGET } = await import('../../assets/js/misc/worker.js');

const entry = { azimuthDeg: 90, alternates: [[1, 2], [3, 4]], baseCandidates: [[5, 6]] };
/** 58 points of 1390 entries, about a real large area's */
const large = { points: Array.from({ length: 58 }, () => ({ sunrise: Array(700).fill(entry), sunset: Array(690).fill(entry) })) };

test('a large horizon limits the workers, a small or missing one does not', () => {
	const bytes = horizonBytes([large]);
	assert.ok(bytes > 50 * 2 ** 20 && bytes < 70 * 2 ** 20);
	assert.equal(HORIZON_COPIES_BUDGET, 2 ** 30);      // no more than 1 GB, however much memory there is
	assert.equal(workersWithin(bytes), 18);
	assert.equal(workersWithin(bytes, 2 ** 29), 9);
	assert.equal(workersWithin(horizonBytes([large, large, large])), 6);
	assert.equal(workersWithin(HORIZON_COPIES_BUDGET * 9), 1);
	assert.equal(workersWithin(bytes, -1), 1);
	assert.equal(workersWithin(horizonBytes([null, undefined, {}, { points: [{ sunrise: null }] }])), Infinity);
	assert.ok(workersWithin(horizonBytes([{ points: large.points.slice(0, 1) }])) > 100);
});

for (const [max, expected] of [[undefined, 19], [5, 5], [1, 1]])
	test(`a pool limited to ${max} still answers every task in order`, async () => {
		live = started = 0;
		const tasks = Array.from({ length: 40 }, (_, i) => i);
		const run = createPool('w.js', tasks.length).run([], tasks, undefined, max);
		assert.equal(live, expected);
		assert.deepEqual(await run, tasks.map(t => t * 2));
		assert.equal(live, 0);
	});

test('tracing counts against the budget, by profile', () => {
	const points = (n) => ({ points: Array.from({ length: n }, () => ({ sunrise: Array(700).fill({ azimuthDeg: 90 }), sunset: [] })) });
	assert.equal(workersWithin(workingBytes([points(106)]), WORKING_BUDGET), 9);
	assert.ok(workersWithin(workingBytes([points(5)]), WORKING_BUDGET) > 100);
	assert.equal(workersWithin(workingBytes([null]), WORKING_BUDGET), Infinity);
});
