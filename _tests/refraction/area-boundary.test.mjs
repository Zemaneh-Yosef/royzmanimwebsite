// Run from the repository root:  node --test _tests/refraction/area-boundary.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { terrainOf, sameTerrain } from '../../assets/js/astro/horizon-client.js';

test("an area's changed outline makes its stored horizon old, with the same terrain and box", () => {
	const version = { layers: 'ground', fine: null, algo: 8, base: 'b' };
	const before = terrainOf({ terrain: version }), now = terrainOf({ terrain: { ...version, boundary: 'village' } });
	assert.equal(sameTerrain(before, version), true, 'a server without outlines in its search');
	assert.equal(sameTerrain(now, version), false);
	assert.equal(sameTerrain(now, { ...version, boundary: 'village' }), true);
	assert.equal(sameTerrain(now, { ...version, boundary: 'changed' }), false);
});
