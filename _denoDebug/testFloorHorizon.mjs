// node _denoDebug/testFloorHorizon.mjs - the level horizon over a direction's floor (floorM) is used only where
// that surface is known to be there (_computeThresholds), in standard air, in monthly normals and in a traced
// path medium:
//
//  1. a ridge nearer than its floor's horizon (Kever Shmuel HaNavi's roof, eye 903.4 m, looking west over the
//     valley at 693.8 m to the ridge 5.0 km away at 844.6 m): the ridge as it is seen, not the horizon of a
//     plain at 693.8 m that would lie ~55 km off, beyond what the floor describes
//  2. a far shore beyond a lake's horizon (eye 500 m over Lake Michigan at 176 m, shore 90 km off at 200 m):
//     the lake's horizon, as for a point on the lake itself
//  3. the sea itself (the point on its floor): the sea horizon
//  4. a hilltop seen just below the sea's horizon, with the open sea beyond (from Mount Wilson, eye 1739 m, a
//     400 m hill 67 km off): the sea's horizon, and a finite threshold there (a ray at the hilltop meets the sea)
// Exits 1 on a failure.
import "../assets/libraries/temporal-polyfill/global.min.js";
import ROYSPACalculator, { monthlyClimate, floorTangentM, createAtmosphere } from "../assets/js/astro/royzmanim-spa-corrections.js";
import { GeoLocation } from "../assets/libraries/kosherZmanim/kosher-zmanim.js";

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "  ok" : "FAIL"}: ${msg}`); if (!ok) failed++; };

/** a profile of one kind of point every 0.5 degrees around azimuth 250 (west) */
const profile = (point) => Array.from({ length: 41 }, (_, i) => ({ azimuthDeg: 240 + i * 0.5, ...point }));
/** the apparent elevation the calculator gives the profile at azimuth 250 */
function apparent(calc, geo, ho, ground, prof, date) {
	const th = calc.getHorizonThresholds(date, geo, prof, "sunset", { heightM: ho, groundM: ground, nearM: 1000 });
	return th.apparentDeg[th.azimuthDeg.findIndex(a => Math.abs(a - 250) < 1e-9)];
}

// a traced medium: one ISA-like column, the same all along the path (15 C at the sea, -6.5 K/km)
const levels = Array.from({ length: 31 }, (_, i) => {
	const h = i * 100;
	return { h, t: 15 - 0.0065 * h, p: 1013.25 * Math.pow(1 - 0.0065 * h / 288.15, 5.25588) };
});
const path = [0, 50, 100, 150].map(distanceKm => ({ distanceKm, levels }));
const airs = {
	standard: () => null,
	normals: () => monthlyClimate({ minC: [2, 3, 5, 10, 13, 16, 19, 20, 18, 16, 10, 5], meanC: [8, 9, 11, 16, 20, 22, 24, 24, 23, 20, 15, 10] }),
	traced: () => () => ({ path, key: "test-isa" }),
};
const date = Temporal.PlainDate.from("2027-01-21");

for (const [name, provider] of Object.entries(airs)) {
	console.log(`${name} air`);
	const mk = () => { const c = new ROYSPACalculator(); const p = provider(); if (p) c.setAtmosphereProvider(p); return c; };

	// 1. the ridge nearer than its floor's horizon
	{
		const ho = 903.4, ground = 881.7, geo = new GeoLocation("kever", 31.8328, 35.1801, ho, "Asia/Jerusalem");
		const ridge = { distanceKm: 5.022, heightM: 844.6 };
		const withFloor = apparent(mk(), geo, ho, ground, profile({ ...ridge, floorM: 693.8 }), date);
		const plain = apparent(mk(), geo, ho, ground, profile({ ...ridge, heightM: 693.8, floorM: 693.8, distanceKm: 60 }), date);
		// the same ridge with the sea as its floor: the plain's horizon is lower than the ridge, so only the ridge counts
		const ridgeOnly = apparent(mk(), geo, ho, ground, profile({ ...ridge, floorM: 0 }), date);
		const R = mk().getEarthRadius() * 1000;
		const tangentKm = floorTangentM(createAtmosphere(15, 1013.25, 0), ho, 693.8, R) / 1000;
		check(tangentKm > ridge.distanceKm, `the floor's horizon lies ${tangentKm.toFixed(0)} km off, beyond the ridge (${ridge.distanceKm} km)`);
		check(Math.abs(withFloor - ridgeOnly) < 1e-6, `the ridge as it is seen: ${withFloor.toFixed(4)} deg (the same ridge over the sea ${ridgeOnly.toFixed(4)})`);
		check(withFloor < plain - 0.2, `not the plain's horizon (${plain.toFixed(4)} deg)`);
	}

	// 2 and 3. the far shore beyond a lake's horizon, and the lake itself
	{
		const ho = 500, ground = 175.6, geo = new GeoLocation("chicago", 41.88, -87.615, ho, "America/Chicago");
		const lake = apparent(mk(), geo, ho, ground, profile({ distanceKm: 90, heightM: 176, floorM: 176 }), date);
		const shore = apparent(mk(), geo, ho, ground, profile({ distanceKm: 90, heightM: 200, floorM: 176 }), date);
		check(Math.abs(shore - lake) < 1e-3, `the far shore hidden by the lake: ${shore.toFixed(4)} deg, the lake's horizon ${lake.toFixed(4)}`);
		const sea = apparent(mk(), geo, ho, ground, profile({ distanceKm: 70, heightM: 0, floorM: 0 }), date);
		check(sea < 0 && sea > -1, `the sea itself: its horizon, ${sea.toFixed(4)} deg (dip from 500 m)`);
	}

	// 4. a hilltop below the sea's horizon
	{
		const ho = 1739, geo = new GeoLocation("wilson", 34.2263, -118.0656, ho, "America/Los_Angeles");
		const at = point => {
			const th = mk().getHorizonThresholds(date, geo, profile(point), "sunset", { heightM: ho, groundM: 1732, nearM: 1000 });
			return [th.apparentDeg[20], th.thresholdDeg[20]];
		};
		const [seaApp, seaThr] = at({ distanceKm: 160, heightM: 0, floorM: 0 });
		const [hillApp, hillThr] = at({ distanceKm: 67, heightM: 400, floorM: 0 });
		check(Math.abs(hillApp - seaApp) < 1e-6, `the hilltop hidden by the sea beyond: ${hillApp.toFixed(4)} deg, the sea's horizon ${seaApp.toFixed(4)}`);
		check(Number.isFinite(hillThr) && Math.abs(hillThr - seaThr) < 1e-6, `its threshold is the sea's: ${hillThr.toFixed(4)} deg (${seaThr.toFixed(4)})`);
	}
}
console.log(failed ? `${failed} failed` : "all floor horizon tests passed");
process.exit(failed ? 1 : 0);
