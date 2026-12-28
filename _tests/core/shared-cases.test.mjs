// Times shared with the soferbooks.com engine (shared-cases.json): the same place, day and air must give the same times in
// both programs, so neither moves without the other noticing.
// Run: node --test _tests/core/shared-cases.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { ZemanFunctions } = await import('../../assets/js/core/ROYZmanim.js');
const { default: Calculator } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');

const shared = JSON.parse(readFileSync(new URL('./shared-cases.json', import.meta.url), 'utf8'));
const GETTERS = { dawn: 'getAlotHashahar', misheyakir: 'getMisheyakir', shemaMga: 'getSofZemanShemaMGA', shemaGra: 'getSofZemanShemaGRA', tefila: 'getSofZemanBerakhothShema',
	minchaKetana: 'getMinchaKetana', plagHalachaBerura: 'getPlagHaminhaHalachaBrurah', plagYalkutYosef: 'getPlagHaminhaYalkutYosef', sunset: 'getShkiya', nightfall: 'getTzet', fastEnds: 'getTzetHumra', rabbeinuTam: 'getTzetRT' };
const config = { elevation: false, baseLevel: false, fixedMil: false, rtKulah: false, candleLighting: 20, melakha: { degree: 7.165, minutes: 30 }, hazeTzet: false };
const near = (got, want, limit, what) => {
	const seconds = (Number(got.epochMilliseconds ?? got) - Date.parse(want)) / 1000;
	assert.ok(Math.abs(seconds) <= limit, `${what}: ${seconds.toFixed(1)} s`);
};

test('zemanim at a level horizon', () => {
	for (const c of shared.cases) {
		const calc = new ZemanFunctions(new GeoLocation(c.place, c.lat, c.lon, 0, c.tz), { ...config }, Temporal.PlainDate.from(c.date));
		for (const [key, want] of Object.entries(c.times))
			near(key === 'sunrise' ? calc.coreZC.getSeaLevelSunrise() : calc[GETTERS[key]](), want, shared.toleranceS, `${c.place} ${c.date} ${key}`);
	}
});

test('visible sunrise and sunset over one horizon', () => {
	const p = shared.horizon.points[0], geo = new GeoLocation('x', p.lat, p.lon, p.height, 'Asia/Jerusalem'), calc = new Calculator();
	for (const v of shared.visible) {
		const date = Temporal.PlainDate.from(v.date);
		near(calc.getVisibleSunrise(date, geo, shared.horizon, { inversionCorrection: true }), v.sunrise, shared.toleranceVisibleS, `sunrise ${v.date}`);
		near(calc.getVisibleSunset(date, geo, shared.horizon), v.sunset, shared.toleranceVisibleS, `sunset ${v.date}`);
	}
});
