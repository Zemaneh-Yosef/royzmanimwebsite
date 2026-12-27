import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';
import { AIR_VERSION, eventAzimuth, eventTime } from '../../assets/js/astro/open-meteo-path.js';
import { createServerPathAtmosphere } from '../../assets/js/astro/path-atmosphere.js';

const day = Temporal.PlainDate.from('2026-06-21');
test('weather directions agree with common.sun_event at both limbs of the day', () => {
	// Reference from unmodified common.py. Allow the low-precision ephemeris and -0.8333 vs -0.833.
	const toleranceDeg = 0.05;
	for (const [lat, lon, rise, set] of [[40.68,-73.94,57.51668,302.48109], [31.78,35.23,61.51257,298.48715], [65,0,13.47889,346.51206]]) {
		for (const [event, expected] of [['sunrise',rise],['sunset',set]]) {
			const a = eventAzimuth(lat, eventTime(day, lat, lon, event), event);
			assert.ok(Math.abs(a - expected) < toleranceDeg, String(a));
		}
	}
	for (const lat of [-90, 90]) {
		assert.ok(Number.isNaN(eventTime(day, lat, 0, 'sunrise')));
		assert.ok(Number.isFinite(eventAzimuth(lat, Date.UTC(2026,5,21), 'sunrise')));
	}
});

test('terrain paths negotiate v5 and reject old or unmarked answers', async () => {
	for (const airVersion of [undefined, 4, 5]) {
		let query;
		const fetch = async url => {
			query = new URL(url).searchParams;
			return Response.json({ airVersion, events: [] });
		};
		const air = await createServerPathAtmosphere('https://test.invalid', 45, 12, { fetch, days: 1 });
		assert.equal(query.get('airVersion'), '5');
		assert.equal(!!air.lastError, airVersion !== 5);
	}
	assert.equal(AIR_VERSION, 5);
});

test('the core imports only the standalone version and the provider re-exports it', async () => {
	const { readFileSync } = await import('node:fs');
	const source = file => readFileSync(new URL('../../assets/js/' + file, import.meta.url), 'utf8');
	const core = source('core/ROYZmanim.js');
	assert.doesNotMatch(core, /['"][^'"]*\/open-meteo-path\.js['"]/);
	assert.match(core, /import\s*{\s*AIR_VERSION\s*}\s*from\s*['"]\.\.\/astro\/air-version\.js['"]/);
	assert.doesNotMatch(source('astro/air-version.js'), /^\s*(?:import\b|export .* from )/m);
	assert.equal((await import('../../assets/js/astro/air-version.js')).AIR_VERSION, AIR_VERSION);
});
