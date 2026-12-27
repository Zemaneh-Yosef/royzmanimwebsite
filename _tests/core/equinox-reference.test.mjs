// The degree-based dawn and nightfall count from 17 March: of the shown date's own year, in the place's monthly
// average air, however the calendar got to the date. Also: haze never moves Tzet past solar midnight, and candle
// lighting 0 minutes before sunset is kept.
// Run: node --test _tests/core/equinox-reference.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { ZemanFunctions } = await import('../../assets/js/core/ROYZmanim.js');
const { chainProviders, monthlyClimate } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');
const { withNetzAir } = await import('../../assets/js/astro/netz-air.js');
const { zemanimSettings } = await import('../../assets/js/core/zmanimSettings.js');

const day = (iso) => Temporal.PlainDate.from(iso);
const newYork = new GeoLocation('test', 40.71, -74, 0, 'America/New_York');
const config = (air = null, more = {}) => ({ elevation: false, fixedMil: false, rtKulah: false, candleLighting: 20, melakha: { degree: 7.165, minutes: 30 }, atmosphereProvider: air, ...more });
const TIMES = ['getAlotHashahar', 'getTzet', 'getTzetHumra', 'getTzetRT', 'getShkiya'];
const times = (calc) => TIMES.map(f => calc[f]().epochMilliseconds);

test('a date has the same times however the calendar got to it', () => {
	const cfg = config(), reused = new ZemanFunctions(newYork, cfg, day('2026-12-25'));
	for (const iso of ['2027-01-01', '2027-06-01', '2028-02-29', '2026-07-01']) {
		reused.setDate(day(iso));
		assert.deepEqual(times(reused), times(new ZemanFunctions(newYork, config(), day(iso))), iso);
		assert.deepEqual(times(reused), times(reused.chainDate(day(iso))), `${iso}, chained`);
	}
});

test('the 17 March counts are the same for a date in the Hebrew calendar', () => {
	// (the times themselves need an ISO date: the calculator reads its year, month and day)
	const calc = new ZemanFunctions(newYork, config(), day('2027-01-01')), minutes = (d) => calc.chainDate(d).timeRange.equinox.dawn.total('minutes');
	assert.equal(minutes(day('2027-06-01').withCalendar('hebrew')), minutes(day('2027-06-01')));
});

const normals = (c) => ({ minC: Array(12).fill(c), meanC: Array(12).fill(c + 5) });
/** a forecast for every day, at 15 degrees but on 17 March */
const forecast = (march) => (d) => ({ temperatureC: d.month === 3 && d.day === 17 ? march : 15 });

test("17 March's own weather does not move the rest of the year; its monthly average does", () => {
	const june = (air) => times(new ZemanFunctions(newYork, config(air), day('2027-06-01')));
	const mild = june(chainProviders(forecast(15), monthlyClimate(normals(8))));
	assert.deepEqual(june(chainProviders(forecast(-5), monthlyClimate(normals(8)))), mild);
	assert.notDeepEqual(june(chainProviders(forecast(15), monthlyClimate(normals(-8)))), mild);
	// no averages at hand: standard air, not that day's weather
	assert.deepEqual(june(chainProviders(forecast(-5))), june(chainProviders(forecast(15))));
	// the averages are still found when netz's own air is put beside the place's
	const netz = { table: {} };
	assert.deepEqual(june(withNetzAir(chainProviders(forecast(-5), monthlyClimate(normals(8))), netz)), mild);
});

test('the calculator is left on its own air and date', () => {
	const cfg = config(chainProviders(forecast(-5), monthlyClimate(normals(8)))), calc = new ZemanFunctions(newYork, cfg, day('2027-03-17'));
	assert.equal(calc.coreZC.getAstronomicalCalculator(), calc.astroCalc);
	assert.equal(calc.coreZC.getDate().toString(), '2027-03-17');
	const cold = new ZemanFunctions(newYork, config((d) => ({ temperatureC: -5 }), { fixedMil: true }), day('2027-03-17'));
	assert.equal(calc.getShkiya().epochMilliseconds, cold.getShkiya().epochMilliseconds, "the day's own sunset keeps its weather");
});

test('haze never moves Tzet Melakha past solar midnight', () => {
	const north = new GeoLocation('test', 59.4, 25.7, 0, 'Europe/Helsinki'), date = day('2027-06-01');
	/** a calculator whose haze delay is given */
	class Hazy extends ZemanFunctions { getHazeDelay() { return Temporal.Duration.from({ minutes: this.minutes }); } }
	const at = (minutes, melakha) => Object.assign(new Hazy(north, config(null, { melakha }), date), { minutes });
	const one = { degree: 7.165, minutes: 30 }, two = [one, { degree: 8, minutes: 40 }];
	const plain = at(0, one), midnight = plain.getSolarMidnight();
	const room = plain.getTzetMelakha().time.until(midnight).total('minutes');
	assert.ok(room > 1 && room < 600);
	const late = at(Math.ceil(room) + 5, one).getTzetMelakha();
	assert.ok(late.time.equals(midnight), `${late.time} is past ${midnight}`);
	assert.ok(Math.abs(late.hazeDelay.total('minutes') - room) < 0.01, 'the delay it reports is the one it got');
	const some = at(1, one).getTzetMelakha();
	assert.equal(plain.getTzetMelakha().time.until(some.time).total('seconds'), 60, 'a delay with room is unchanged');
	for (const handle of ['LENIENT', 'STRINGENT', 'PRETTY']) {
		const got = at(Math.ceil(room) + 5, two.map(x => ({ ...x }))).getTzetMelakha(undefined, handle);
		assert.ok(Temporal.ZonedDateTime.compare(got.time ?? got, midnight) <= 0, handle);
	}
});

test('candle lighting 0 minutes before sunset is kept; nothing or nonsense is 20', () => {
	const read = (value) => zemanimSettings({ get: (key) => key === 'candles' ? value : null }).customTimes.candleLighting();
	assert.deepEqual(['0', '18', null, '', 'x'].map(read), [0, 18, 20, 20, 20]);
});
