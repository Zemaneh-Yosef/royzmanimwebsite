// Halachic midnight: Tzet Melakha by minutes is never after it, and last night's can be "up next" after 12 AM.
// Run: node --test _tests/core/midnight.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';

const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { ZemanFunctions } = await import('../../assets/js/core/ROYZmanim.js');
const { default: WebsiteLimudCalendar } = await import('../../assets/js/core/WebsiteLimudCalendar.js');
const { default: ZmanimList } = await import('../../assets/js/ui/zmanim-list.js');

const config = (minutes) => ({ elevation: false, fixedMil: true, rtKulah: true, candleLighting: 20, melakha: { minutes, degree: null } });
const calc = (lat, lon, tz, date, minutes = 40) => {
	const c = new ZemanFunctions(new GeoLocation('test', lat, lon, 0, tz), config(minutes));
	c.setDate(Temporal.PlainDate.from(date));
	return c;
};
const same = (a, b) => assert.equal(a.toString(), b.toString());
/** as `same`, for a time of the list, which may be rounded up to the minute it is shown as */
const shownAs = (a, b) => assert.ok(b.until(a).total('seconds') >= 0 && b.until(a).total('seconds') < 60, `${a} is not ${b}, rounded`);

test('Tzet Melakha by minutes stops at midnight', () => {
	// Rovaniemi area, just south of the midnight sun: sunset is less than 40 minutes before midnight
	const north = calc(65.6, 25.7, 'Europe/Helsinki', '2027-06-19');
	assert.ok(Temporal.ZonedDateTime.compare(north.timeRange.current.listedSunset.add({ minutes: 40 }), north.getSolarMidnight()) > 0);
	same(north.getTzetMelakha().time, north.getSolarMidnight());
	assert.equal(north.getTzetMelakha().minutes, 40);
});

test('Tzet Melakha by minutes is unchanged elsewhere', () => {
	for (const date of ['2027-01-02', '2027-06-19', '2027-12-25'])
		for (const [lat, lon, tz] of [[31.78, 35.21, 'Asia/Jerusalem'], [40.7, -73.9, 'America/New_York'], [59.9, 10.7, 'Europe/Oslo']]) {
			const c = calc(lat, lon, tz, date);
			same(c.getTzetMelakha().time, c.timeRange.current.listedSunset.add({ minutes: 40 }));
		}
});

/** setNextUpcomingZman at a moment, on a list with only the rows it needs */
const upNextAt = (iso, shown) => {
	const tz = 'America/New_York', at = Temporal.ZonedDateTime.from(`${iso}[${tz}]`);
	const { instant, plainDateISO } = Temporal.Now;
	const define = (key, value) => Object.defineProperty(Temporal.Now, key, { value, configurable: true, writable: true });
	define('instant', () => at.toInstant());
	define('plainDateISO', () => at.toPlainDate());
	try {
		const row = (fn) => ({ function: fn, yomTovInclusive: null, luachInclusive: null, condition: null, round: 'later', title: { he: '', en: '', 'he-Latn': '' } });
		const list = Object.create(ZmanimList.prototype);
		let rows = [];
		Object.assign(list, {
			geoLocation: new GeoLocation('test', 40.7, -73.9, 0, tz), zmanCalc: calc(40.7, -73.9, tz, shown ?? at.toPlainDate().toString()),
			jCal: new WebsiteLimudCalendar(at.toPlainDate()), dtF: ['en', {}], nextUpcomingZmanTimeout: null,
			zmanimList: { alot: row('getAlotHashahar'), hatzoth: row('getHatzoth'), chatzotLayla: row('getSolarMidnight') },
			upcomingRows: (r) => { rows = r; }
		});
		if (shown) list.jCal.setDate(Temporal.PlainDate.from(shown));
		list.setNextUpcomingZman();
		clearTimeout(list.nextUpcomingZmanTimeout);
		return { next: list.nextUpcomingZman, rows, list };
	} finally {
		define('instant', instant); define('plainDateISO', plainDateISO);
	}
};
const midnightOf = (date) => calc(40.7, -73.9, 'America/New_York', date).getSolarMidnight();

test("after 12 AM, last night's midnight is up next until it passes", () => {
	const last = midnightOf('2027-07-05');              // about 1:00 AM on the 6th
	assert.equal(last.toPlainDate().toString(), '2027-07-06');
	const before = upNextAt('2027-07-06T00:30:00');
	shownAs(before.next, last);
	assert.ok(before.rows.some(([id, zman]) => id === 'chatzotLayla' && zman.zDTObj.equals(before.next)));
	const after = upNextAt('2027-07-06T01:30:00');
	shownAs(after.next, calc(40.7, -73.9, 'America/New_York', '2027-07-06').getAlotHashahar());
});

test('the rest of the day is unchanged, and the day shown is kept', () => {
	const evening = upNextAt('2027-07-06T23:00:00', '2027-08-01');
	shownAs(evening.next, midnightOf('2027-07-06'));
	assert.equal(evening.rows.length, 6);
	assert.equal(evening.list.zmanCalc.coreZC.getDate().toString(), '2027-08-01');
	// in winter midnight is before 12 AM: last night's has passed
	shownAs(upNextAt('2027-01-06T00:30:00').next, calc(40.7, -73.9, 'America/New_York', '2027-01-06').getAlotHashahar());
});
