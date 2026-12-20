// node _denoDebug/checkVantage.mjs CHOSEN.json ALL.json TIMEZONE [YEAR]
//
// How far an area's chosen vantage spots (the server's /v1/horizon answer, or make_horizon.py's) are from
// every candidate spot traced (make_horizon.py --all-spots, same place and options): the earliest visible
// sunrise and latest visible sunset over each set on the 15th of every month, in standard air. The chosen set
// should give the same times; the difference is what the server's choice of spots costs. Run the two
// make_horizon.py commands on the server, so both are on its own terrain:
//
//   python3 -m zemaneh_shamayim.terrain.make_horizon 31.784 35.2137 --radius-km 1.5 --out chosen.json
//   python3 -m zemaneh_shamayim.terrain.make_horizon 31.784 35.2137 --radius-km 1.5 --all-spots --out all.json
//   node _denoDebug/checkVantage.mjs chosen.json all.json Asia/Jerusalem 2027
import "../assets/libraries/temporal-polyfill/global.min.js";
import { readFileSync } from "node:fs";
import ROYSPACalculator from "../assets/js/astro/royzmanim-spa-corrections.js";
import { GeoLocation } from "../assets/libraries/kosherZmanim/kosher-zmanim.js";

const [chosenPath, allPath, tz, year = String(new Date().getFullYear())] = process.argv.slice(2);
if (!allPath || !tz) {
	console.error("usage: node _denoDebug/checkVantage.mjs CHOSEN.json ALL.json TIMEZONE [YEAR]");
	process.exit(2);
}
const chosen = JSON.parse(readFileSync(chosenPath, "utf8")), all = JSON.parse(readFileSync(allPath, "utf8"));
const calc = new ROYSPACalculator();
const geo = new GeoLocation("check", chosen.params.lat, chosen.params.lon, 0, tz);
/** earliest sunrise / latest sunset over a set, epoch ms */
const best = (set, date, event) => {
	const ms = calc.getVisibleEvents(date, geo, set, event, { inversionCorrection: true }).map(e => e.epochMs);
	return ms.length ? (event === "sunrise" ? Math.min(...ms) : Math.max(...ms)) : NaN;
};
const fmt = ms => Number.isFinite(ms) ? Temporal.Instant.fromEpochMilliseconds(Math.round(ms)).toZonedDateTimeISO(tz).toPlainTime().toString({ fractionalSecondDigits: 1 }) : "none";
console.log(`${chosen.points.length} chosen of ${all.points.length} spots: tracing them all on 12 days, each row as its day finishes`);
console.log("date        sunrise chosen / all       (s)   sunset chosen / all        (s)");
let worst = 0;
for (let m = 1; m <= 12; m++) {
	const date = Temporal.PlainDate.from({ year: Number(year), month: m, day: 15 });
	const row = [date.toString()];
	for (const event of ["sunrise", "sunset"]) {
		const c = best(chosen, date, event), a = best(all, date, event), d = (c - a) / 1000;
		if (Number.isFinite(d)) worst = Math.max(worst, Math.abs(d));
		row.push(`${fmt(c)} / ${fmt(a)} ${Number.isFinite(d) ? d.toFixed(1).padStart(6) : "   n/a"}`);
	}
	console.log(row.join("   "));
}
console.log(`largest difference: ${worst.toFixed(1)} s`);
