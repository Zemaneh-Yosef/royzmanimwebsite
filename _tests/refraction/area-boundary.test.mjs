import test from 'node:test';
import assert from 'node:assert/strict';
import { terrainOf, sameTerrain, fetchTerrainVersion, fetchHorizonForArea } from '../../assets/js/astro/horizon-client.js';

test('a corrected polygon invalidates a horizon even with identical terrain and box', () => {
    const version = { layers: 'ground', fine: null, algo: 7 };
    const old = terrainOf({ terrain: version });
    const current = terrainOf({ terrain: { ...version, boundary: 'village' } });
    assert.equal(sameTerrain(old, version), true);
    assert.equal(sameTerrain(current, version), false);
    assert.equal(sameTerrain(current, { ...version, boundary: 'village' }), true);
    assert.equal(sameTerrain(current, { ...version, boundary: 'changed' }), false);
});

test('both area requests preserve the requesting position near a boundary', async () => {
    const lat = 40.79557449, lon = -73.71584349;
    const urls = [];
    const fetch = async url => {
        urls.push(new URL(url));
        return { ok: true, json: async () => ({}) };
    };
    await fetchTerrainVersion('https://example.invalid', lat, lon, { area: true, fetch });
    await fetchHorizonForArea('https://example.invalid', lat, lon, { fetch });
    assert.equal(urls.length, 2);
    for (const { searchParams } of urls) {
        assert.equal(Number(searchParams.get('lat')), lat);
        assert.equal(Number(searchParams.get('lon')), lon);
    }
});
