// @ts-check
/** The physical sky against what is measured, and how it answers the air (the app's PhysicalSkyTest). The Sun is in the east. */
import { assert, assertNear } from "./assert.js";
import { PhysicalSky, LP_SKY_AVERAGE, lightPollutionShape, display } from "../../assets/js/astro/sky/physical-sky.js";
import { SkyAir } from "../../assets/js/astro/sky/sky-air.js";

/** @param {number} sunAlt @param {SkyAir} [air] @param {number | null} [lp] @param {import("../../assets/js/astro/sky/physical-sky.js").Moon | null} [moon] */
const sky = (sunAlt, air = SkyAir.TYPICAL, lp = null, moon = null) =>
	new PhysicalSky({ sunAltDeg: sunAlt, sunAzDeg: 90, air, elevationM: 0, lightPollutionBlp: lp, year: 2026, moon });
const clean = new SkyAir({ aod: 0.03, relativeHumidity: 30, temperatureC: 0 });
const hazy = new SkyAir({ aod: 0.8, relativeHumidity: 60, temperatureC: 30 });
const within = (/** @type {number} */ x, /** @type {number} */ lo, /** @type {number} */ hi) => x >= lo && x <= hi;
/** a tall phone-like view facing the Sun, the horizon low on the screen (the app's 0.82) */
const view = (/** @type {number} */ cols, /** @type {number} */ rows, /** @type {number} */ w, /** @type {number} */ h) =>
	({ cols, rows, width: w, height: h, headingDeg: 90, pitchDeg: 7, vFovDeg: 2 * Math.atan(Math.tan(7 * Math.PI / 180) * h / w) * 180 / Math.PI });

Deno.test("brightness as measured", () => {
	assert(within(sky(30).luminance(90, 0), 1_000, 10_000));
	// on level ground: ~3 lux at the end of civil twilight, ~0.01 at nautical, ~0.001 on a moonless night
	assert(within(sky(-6).groundIlluminance(), 1, 20));
	assert(within(sky(-12).groundIlluminance(), 0.003, 0.05));
	assert(within(sky(-18).groundIlluminance(), 0.0002, 0.003));
	assert(sky(-4).luminance(5, 90) > 4 * sky(-4).luminance(5, 270));
	let last = Infinity;
	for (let a = 30; a >= -18; a--) {
		const l = sky(a).luminance(30, 0);
		assert(l <= last * (1 + 1e-9), `at ${a}: ${l} after ${last}`);
		last = l;
	}
});

Deno.test("the air changes the sky", () => {
	assert(sky(10, clean).extinction < sky(10).extinction && sky(10).extinction < sky(10, hazy).extinction);
	assert(sky(10, new SkyAir({ aod: 0.15, relativeHumidity: 90, temperatureC: 30 })).extinction >
		sky(10, new SkyAir({ aod: 0.15, relativeHumidity: 20, temperatureC: -10 })).extinction);
	const blueness = (/** @type {number[]} */ v) => 1 - v[0] - v[1];
	const zClean = sky(30, clean).xyY(90, 0), zTyp = sky(30).xyY(90, 0), zHazy = sky(30, hazy).xyY(90, 0);
	assert(blueness(zClean) > blueness(zTyp) && blueness(zTyp) > blueness(zHazy));
	assert(zTyp[0] < 0.29 && zTyp[1] < 0.30);
});

Deno.test("twilight colours", () => {
	const s = sky(0);
	assert(s.xyY(2, 90)[0] > 0.45);
	assert(s.xyY(90, 0)[0] < 0.29);
	assert(sky(-4).xyY(90, 0)[0] < 0.28);
	const deep = sky(-8).xyY(90, 0);
	assert(deep[0] < 0.24 && deep[1] < 0.24, String(deep));
});

Deno.test("light pollution", () => {
	const dark = sky(-18), city = sky(-18, SkyAir.TYPICAL, 0.03);
	assertNear(city.luminance(90, 0), dark.luminance(90, 0) + 0.03 / LP_SKY_AVERAGE, 1e-9);
	assert(city.luminance(5, 0) - dark.luminance(5, 0) > 3 * 0.03 / LP_SKY_AVERAGE);
	const n = 2000;
	let mean = 0;
	for (let i = 0; i < n; i++) mean += lightPollutionShape((i + 0.5) / n) / n;   // even in cos z: even in solid angle
	assertNear(mean, LP_SKY_AVERAGE, 1e-3);
	assert(city.groundIlluminance() > 10 * dark.groundIlluminance());
	assert(city.xyY(45, 0)[0] > dark.xyY(45, 0)[0]);
});

Deno.test("the screen darkens through the night", () => {
	for (const lp of [null, 0.03]) {
		let last = 2;
		for (let a = -2; a >= -18; a--) {
			const im = sky(a, SkyAir.TYPICAL, lp).render(view(24, 42, 400, 700));
			assert(im.ground <= last + 1e-3, `ground at ${a} with ${lp}`);
			last = im.ground;
		}
	}
	const night = sky(-18).render(view(8, 8, 400, 400));
	assert(night.rgba[0] < 20 && night.rgba[1] < 20 && night.rgba[2] < 30, String(night.rgba.slice(0, 3)));
	assertNear(sky(30).render(view(8, 8, 400, 400)).ground, 1, 0.05);
	assert(sky(-5).render(view(8, 8, 400, 400)).ground > 0.8);
	const nautical = sky(-12).render(view(8, 8, 400, 400));
	assert(nautical.ground < 0.3 && nautical.groundColour < 0.1);
});

Deno.test("moonlight", () => {
	const moon = { altDeg: 45, azDeg: 270, phaseAngleDeg: 0 };
	const lit = sky(-25, SkyAir.TYPICAL, null, moon), dark = sky(-25);
	assert(within(lit.groundIlluminance(), 0.08, 0.4), String(lit.groundIlluminance()));
	assert(lit.luminance(60, 0) > 10 * dark.luminance(60, 0));
	const crescent = sky(-25, SkyAir.TYPICAL, null, { altDeg: 45, azDeg: 270, phaseAngleDeg: 140 });
	assert(crescent.groundIlluminance() < lit.groundIlluminance() / 10);
	assertNear(sky(20).luminance(60, 0), sky(20, SkyAir.TYPICAL, null, moon).luminance(60, 0), 1e-9);
});

Deno.test("dust yellows the sky", () => {
	const dusty = sky(30, SkyAir.of(0.5, null, { depthM: 2000, fineShare: 0.15, dustShare: 0.85, seaSaltShare: 0 }));
	const smoky = sky(30, SkyAir.of(0.5, null, { depthM: 2000, fineShare: 0.9, dustShare: 0, seaSaltShare: 0 }));
	// overhead: dust takes out blue there. (Away from the Sun it need not: dust scatters more strongly forward than
	// smoke, so less of its light goes that way, and the sky there keeps more of the molecules' blue.)
	const d = dusty.xyY(90, 0), f = smoky.xyY(90, 0);
	assert(d[0] + d[1] > f[0] + f[1], `dust ${d} smoke ${f}`);
});

Deno.test("display keeps grey grey and whitens bright warm light", () => {
	const rgb = (/** @type {number} */ c) => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
	for (const lum of [100, 1_000, 10_000]) {
		const c = rgb(display(0.3127, 0.3290, lum, 1_000));
		assert(Math.max(...c) - Math.min(...c) <= 3, `grey at ${lum}: ${c}`);
	}
	const sat = (/** @type {number} */ lum) => { const c = rgb(display(0.41, 0.40, lum, 1_000)); return (Math.max(...c) - Math.min(...c)) / Math.max(...c); };
	assert(sat(20_000) < sat(1_000), `glow ${sat(1_000)} vs ${sat(20_000)}`);
	const blue = rgb(display(0.26, 0.275, 1_000, 1_000));
	assert(blue[2] - blue[0] > 30, `sky ${blue}`);
});
