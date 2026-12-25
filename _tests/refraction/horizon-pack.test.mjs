// Run from the repository root:  node _tests/refraction/horizon-pack.test.mjs
// The packed horizon (horizon-client.js unpackHorizonSet; the server's horizon_pack.py makes it): every value comes back,
// a set from an older server is left alone, and a place's first part gives the whole horizon's times to the last digit.
const REPO = process.argv[2] ?? new URL('../../', import.meta.url).href.replace(/\/$/, '');
await import(`${REPO}/assets/libraries/temporal-polyfill/global.min.js`);
const { unpackHorizonSet, fetchHorizonForArea } = await import(`${REPO}/assets/js/astro/horizon-client.js`);
const { default: ROYSPACalculator, RIDGE_RUN, inHorizonWindow } = await import(`${REPO}/assets/js/astro/royzmanim-spa-corrections.js`);
const { horizonHasBase } = await import(`${REPO}/assets/js/core/zmanimSettings.js`);
const { GeoLocation } = await import(`${REPO}/assets/libraries/kosherZmanim/kosher-zmanim.js`);

let failures = 0;
const check = (/** @type {unknown} */ cond, /** @type {string} */ what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failures++; };
const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);

// as horizon_pack.py writes them
const packed = () => ({ mode: 'vantage', fullHorizons: true, packed: 1, id: 'abc', hasBase: true, area: null,
	points: [{ lat: 40, lon: -74, ground: 5, height: 6.8, wins: {} }],
	columns: { count: [2, 1],
		'sunrise.azimuth': [6010, 10], 'sunrise.distance': [12345, -345], 'sunrise.height': [152, -3], 'sunrise.hasFloor': [1, 0], 'sunrise.floor': [-4],
		'sunrise.alternates.count': [3, 0], 'sunrise.alternates.distance': [1001, 1], 'sunrise.alternates.height': [55, -60],
		'sunrise.baseCandidates.count': [0, 1], 'sunrise.baseCandidates.distance': [], 'sunrise.baseCandidates.height': [],
		'sunset.azimuth': [24000], 'sunset.distance': [2000], 'sunset.height': [0], 'sunset.hasFloor': [1], 'sunset.floor': [0],
		'sunset.alternates.count': [0], 'sunset.alternates.distance': [], 'sunset.alternates.height': [],
		'sunset.baseCandidates.count': [2], 'sunset.baseCandidates.distance': [30500], 'sunset.baseCandidates.height': [12] } });
const set = unpackHorizonSet(packed());
check(same(set.points[0].sunrise, [
	{ azimuthDeg: 60.1, distanceKm: 12.345, heightM: 15.2, floorM: -0.4, alternates: [[1.001, 5.5], [1.002, -0.5]] },
	{ azimuthDeg: 60.2, distanceKm: 12, heightM: 14.9, baseCandidates: [] }])
	&& same(set.points[0].sunset, [{ azimuthDeg: 240, distanceKm: 2, heightM: 0, floorM: 0, baseCandidates: [[30.5, 1.2]] }]), 'every value comes back');
check(set.id === 'abc' && set.points[0].height === 6.8 && !('columns' in set) && !set.baseLeftOut && horizonHasBase(set), 'the rest of the answer with it');
const bare = packed();
for (const k of Object.keys(bare.columns)) if (k.includes('baseCandidates')) delete (/** @type {any} */ (bare.columns))[k];
const left = unpackHorizonSet(bare);
check(left.baseLeftOut && horizonHasBase(left) && !left.points[0].sunset[0].baseCandidates, 'without base candidates: known to have been left out');
const old = { mode: 'point', points: [{ lat: 1, lon: 2, sunrise: [] }] };
check(unpackHorizonSet(old) === old, "an older server's answer: as it is");
let threw = false;
try { unpackHorizonSet({ ...packed(), packed: 2 }); } catch { threw = true; }
check(threw, 'a later form: refused');

/** @type {string[]} */ const asked = [];
const fake = /** @type {any} */ (async (/** @type {string} */ u) => { asked.push(u); return new Response(JSON.stringify(old)); });
await fetchHorizonForArea('https://s.test', 40, -74, { fetch: fake });
await fetchHorizonForArea('https://s.test', 40, -74, { fetch: fake, base: false, days: { from: '2026-12-24', to: '2027-01-02' } });
check(asked[0].endsWith('area=auto&packed=1') && asked[1].endsWith(`&packed=1&base=0&from=2026-12-24&to=2027-01-02&block=${RIDGE_RUN}`), 'asked for as the server reads it');

// a made-up coast: hills, a far shore, and to the north a valley far below sea level, whose floor counts for every direction
const profile = (/** @type {number} */ from, /** @type {number} */ seed) => Array.from({ length: 693 }, (_, i) => {
	const w = Math.sin(i / 7 + seed) + Math.sin(i / 2.3 + 2 * seed), km = 14 + 9 * Math.sin(i / 11 + seed);
	return { azimuthDeg: +(from + i / 10).toFixed(2), distanceKm: +km.toFixed(3), heightM: +(60 + 25 * w).toFixed(1),
		floorM: i < 40 ? -31.5 : +(4 + 3 * w).toFixed(1), alternates: [[+(km + 22).toFixed(3), +(95 + 20 * w).toFixed(1)]] };
});
const whole = { mode: 'vantage', fullHorizons: true, params: { minKm: 1 }, points: [0, 1, 2, 3].map(k => ({ lat: 40.6 + k / 200, lon: -73.97,
	ground: 20 + 9 * k, height: 21.8 + 9 * k, sunrise: profile(55.5, k), sunset: profile(235.5, k + 0.5) })) };
const window = { from: '2026-12-24', to: '2027-01-04' };
const cut = (/** @type {any[]} */ l, /** @type {number} */ lo, /** @type {number} */ hi) => {
	const at = l.flatMap((e, i) => e.azimuthDeg >= lo && e.azimuthDeg <= hi ? [i] : []);
	return l.slice(Math.floor(at[0] / RIDGE_RUN) * RIDGE_RUN, (Math.floor(/** @type {number} */ (at.at(-1)) / RIDGE_RUN) + 1) * RIDGE_RUN);
};
const lowest = (/** @type {any[]} */ l) => [Math.min(...l.map(e => e.floorM)), Math.min(...l.map(e => e.heightM))];
const part = { ...whole, window, points: whole.points.map(p => ({ ...p, sunrise: cut(p.sunrise, 113, 125), sunset: cut(p.sunset, 235, 247),
	lowest: { sunrise: lowest(p.sunrise), sunset: lowest(p.sunset) } })) };
const geo = new GeoLocation('test', 40.6, -73.97, 20, 'America/New_York');
const calc = () => { const c = new ROYSPACalculator(); c.configureForLocation(geo); return c; };
const [a, b] = [calc(), calc()];
for (const iso of ['2026-12-24', '2026-12-30', '2027-01-04']) {
	const date = Temporal.PlainDate.from(iso);
	const rise = a.getVisibleSunrise(date, geo, whole), down = a.getVisibleSunset(date, geo, whole);
	check(Number.isFinite(rise) && rise === b.getVisibleSunrise(date, geo, part) && down === b.getVisibleSunset(date, geo, part), `${iso}: the part's times are the whole's`);
}
const outside = Temporal.PlainDate.from('2027-01-05');
check(!inHorizonWindow(part, outside) && inHorizonWindow(part, Temporal.PlainDate.from('2027-01-04').withCalendar('hebrew')) && inHorizonWindow(whole, outside)
	&& Number.isNaN(b.getVisibleSunrise(outside, geo, part)), 'a day it does not hold: no time from it');

console.log(failures ? `${failures} FAILED` : 'all ok');
process.exit(failures ? 1 : 0);
