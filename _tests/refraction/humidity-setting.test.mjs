// The humidity setting reaches the weather download of the shul-wall screens and the calendar exports, as on the calendar: without
// dew points in the data, a calculator asked for humidity has none to use.
// Run from the repository root:  node --test _tests/refraction/humidity-setting.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
/** what was asked for since the last call; every request fails, as offline: only what is asked matters here */
let asked = [];
globalThis.fetch = async (url) => { asked.push(decodeURIComponent(String(url))); return new Response('{"error":true,"reason":"test"}', { status: 400 }); };
const HUMIDITY = /dew_point_2m|relative_humidity/;

const wall = (lat, refraction) => JSON.stringify({
	seconds: false, timeFormat: 'h12', language: 'en',
	location: { name: 'test', lat, long: -73.7, elevation: 0, timezone: 'America/New_York' },
	calendarToggle: { rtKulah: true, tekufaCalc: 'shemuel', forceSunSeasonal: false },
	customTimes: { candleLighting: 20, tzeithIssurMelakha: { minutes: 30, degree: 7.14 } }, ...(refraction ? { refraction } : {})
});
let config = wall(40.1);
globalThis.window = globalThis;
globalThis.location = new URL('https://x.test/');
globalThis.document = { getElementById: () => ({ textContent: config }), addEventListener() {}, documentElement: { lang: 'en' } };
/** until the background download has asked for the monthly averages, the last thing it asks for */
const settled = async () => { for (let i = 0, n = -1; i < 100 && (n !== asked.length || !asked.some(u => /archive/.test(u))); i++) { n = asked.length; await new Promise(r => setTimeout(r, 100)); } };

test('a shul-wall screen asks for humidity only when its config turns it on', async () => {
	const base = await import('../../assets/js/shul-wall/base.js');
	await settled();
	assert.ok(asked.length > 0, 'it asks for weather');
	assert.ok(!asked.some(u => HUMIDITY.test(u)), 'off by default');
	assert.equal(base.zmanCalc.config.humidity, false);

	asked = [];
	await base.refreshBase(wall(41.1, { humidity: true }));
	await settled();
	assert.equal(base.zmanCalc.config.humidity, true);
	assert.ok(asked.some(u => HUMIDITY.test(u)), 'on');
});

test('an export past the forecast asks for humidity only with the setting on', async () => {
	const { workerCalcInputs } = await import('../../assets/js/features/export.js');
	const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
	const start = Temporal.Now.plainDateISO().add({ days: 60 }), range = { start, end: start.add({ days: 30 }), label: 'test' };
	for (const [lat, humidity] of [[42.1, false], [43.1, true]]) {
		asked = [];
		const { config } = await workerCalcInputs({
			horizonComplete: async () => {}, geoLocation: new GeoLocation('test', lat, -73.7, 0, 'America/New_York'),
			zmanCalc: { config: { humidity, atmosphereProvider: () => null } }
		}, range);
		assert.equal(config.humidity, humidity);
		assert.ok(asked.some(u => /archive/.test(u)), 'it asks for the monthly averages');
		assert.equal(asked.some(u => HUMIDITY.test(u)), humidity, `humidity ${humidity}`);
	}
});
