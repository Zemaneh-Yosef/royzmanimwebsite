// Checks that skipping vantage points (getVisibleSunrise / getVisibleSunset on a HorizonSet trace only the points
// that could still beat the best so far) gives exactly the time tracing every point gives (getVisibleEvents), and how
// much sooner. The air changes from day to day, as a forecast's does, so each day's thresholds are traced afresh.
//
//   node _denoDebug/checkSkipping.mjs SET.json TIMEZONE [START] [DAYS]
//
// SET.json: a horizon set from the server (make_horizon ... --radius-km 1.5 --out SET.json). START defaults to
// 2027-01-01 and DAYS to 30.
import "../assets/libraries/temporal-polyfill/global.min.js";
import { readFileSync } from "node:fs";
import ROYSPACalculator, { monthlyClimate } from "../assets/js/astro/royzmanim-spa-corrections.js";
import { GeoLocation } from "../assets/libraries/kosherZmanim/kosher-zmanim.js";

const [file, tz, start = "2027-01-01", days = "30"] = process.argv.slice(2);
if (!file || !tz) {
	console.error("usage: node _denoDebug/checkSkipping.mjs SET.json TIMEZONE [START] [DAYS]");
	process.exit(2);
}
const set = JSON.parse(readFileSync(file, "utf8"));
const lat = set.params?.lat ?? set.points[0].lat, lon = set.params?.lon ?? set.points[0].lon;
// any normals that change through the year do: each day's air differs from the last's
const normals = { minC: [2, 3, 6, 10, 15, 19, 22, 21, 17, 11, 6, 3], meanC: [7, 8, 12, 16, 21, 25, 28, 27, 23, 17, 11, 8] };
const calculator = () => {
	const c = new ROYSPACalculator();
	c.setAtmosphereProvider(monthlyClimate(normals));
	return c;
};
const skipping = calculator(), every = calculator();
const geo = new GeoLocation("check", lat, lon, 0, tz);
skipping.configureForLocation(geo);
every.configureForLocation(geo);
const options = { inversionCorrection: true };
let tSkip = 0, tAll = 0, differ = 0;
console.log(`${set.points.length} vantage points, ${days} days from ${start}: each day's sunrise and sunset both ways`);
for (let d = 0; d < Number(days); d++) {
	const date = Temporal.PlainDate.from(start).add({ days: d });
	for (const event of /** @type {const} */ (["sunrise", "sunset"])) {
		let t = performance.now();
		const fast = event === "sunrise" ? skipping.getVisibleSunrise(date, geo, set, options) : skipping.getVisibleSunset(date, geo, set, options);
		tSkip += performance.now() - t;
		t = performance.now();
		const all = every.getVisibleEvents(date, geo, set, event, options)[0]?.epochMs ?? NaN;
		tAll += performance.now() - t;
		if (!Object.is(fast, all)) {
			differ++;
			console.log(`DIFFERS ${date} ${event}: ${fast} skipping, ${all} every point`);
		}
	}
}
console.log(`every point ${(tAll / Number(days)).toFixed(0)} ms a day, skipping ${(tSkip / Number(days)).toFixed(0)} ms a day; ${differ} times differ`);
process.exit(differ ? 1 : 0);
