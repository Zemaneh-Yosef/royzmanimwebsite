// @ts-check
/** The air the sky is drawn through (assets/js/astro/sky/sky-air.js, sky-air-client.js): the app's SkyAirTest. */
import { assert, assertEquals, assertNear } from "./assert.js";
import { SkyAir, ozoneClimatologyDu, humidityOf, temperatureOf, TYPICAL_ANGSTROM, TYPICAL_HAZE_HEIGHT_M, AOD_TYPICAL } from "../../assets/js/astro/sky/sky-air.js";
import { hazeOf } from "../../assets/js/astro/sky/sky-air-client.js";

const r = (/** @type {number} */ c) => (c >> 16) & 0xff, g = (/** @type {number} */ c) => (c >> 8) & 0xff, b = (/** @type {number} */ c) => c & 0xff;
const chroma = (/** @type {number} */ c) => Math.max(r(c), g(c), b(c)) - Math.min(r(c), g(c), b(c));

Deno.test("typical air is the old haze", () => {
	const t = SkyAir.TYPICAL;
	assertNear(t.hazeScaleM, 45_000, 1e-9);
	assertNear(t.hazeMax, 0.75, 1e-12);
	assertEquals(t.hazeColour, 0xc4ccd6);
	assertNear(new SkyAir({ aod: AOD_TYPICAL, relativeHumidity: 20 }).haziness, 0, 1e-12);
});

Deno.test("visibility follows the haze", () => {
	assertNear(SkyAir.TYPICAL.visibilityKm, 35, 1);
	const clean = new SkyAir({ aod: 0.03, relativeHumidity: 30 }), hazy = new SkyAir({ aod: 0.8, relativeHumidity: 30 });
	assert(clean.visibilityKm > 100);
	assert(hazy.visibilityKm < 8);
	assert(clean.hazeScaleM > 100_000 && hazy.hazeScaleM < 15_000);
	assert(clean.hazeMax < 0.75 && hazy.hazeMax > 0.75);
	assertEquals(new SkyAir({ aod: 0.01 }).haziness, -1);
	assertEquals(new SkyAir({ aod: 5 }).haziness, 1);
	const c = clean.hazeColour;
	assert(b(c) - r(c) > 0xd6 - 0xc4);
	const dry = new SkyAir({ aod: 0.8, relativeHumidity: 20 }).hazeColour, wet = new SkyAir({ aod: 0.8, relativeHumidity: 95 }).hazeColour;
	assert(r(dry) > b(dry));
	assert(chroma(wet) < chroma(dry));
});

Deno.test("humidity from the weather", () => {
	assertEquals(humidityOf({ temperatureC: 10, relativeHumidity: 55 }), 55);
	assertNear(/** @type {number} */ (humidityOf({ temperatureC: 20, dewPointC: 10 })), 52.6, 0.5);
	assertEquals(humidityOf({ temperatureC: 20 }), null);
	const path = { path: [{ distanceKm: 0, levels: [{ h: 900, t: 5, p: 900, rh: 40 }, { h: 30, t: 12, p: 1010, rh: 80 }] }] };
	assertEquals(humidityOf(path), 80);
	const air = SkyAir.of(0.1234, { temperatureC: 20, dewPointC: 10 });
	assertEquals(air.relativeHumidity, 55);
	assertNear(/** @type {number} */ (air.aod), 0.1234, 0.004);
	assertEquals(air.temperatureC, 20);
	assertEquals(temperatureOf(path), 12);
	// rounding keeps nearby values equal (the sky's tables are keyed by them)
	assertEquals(SkyAir.of(0.1234, null).key, SkyAir.of(0.1236, null).key);
});

Deno.test("ozone by place and season", () => {
	assertNear(ozoneClimatologyDu(0, 35, 100), 235, 1);
	const april = ozoneClimatologyDu(31.8, 35.2, 100), december = ozoneClimatologyDu(31.8, 35.2, 340);
	assert(april >= 300 && april <= 340 && december >= 270 && december <= 300 && april > december, `${april} ${december}`);
	assert(ozoneClimatologyDu(-35, 150, 280) > ozoneClimatologyDu(-35, 150, 100));
});

Deno.test("what the haze is", () => {
	const dust = SkyAir.of(0.4, null, { depthM: null, fineShare: 0.2, dustShare: 0.8, seaSaltShare: 0 });
	const fine = SkyAir.of(0.4, null, { depthM: null, fineShare: 0.9, dustShare: 0, seaSaltShare: 0 });
	assert(dust.angstrom < 0.7 && fine.angstrom > 1.7);
	assert(dust.albedoBlue < dust.albedoRed && dust.asymmetry > fine.asymmetry);
	assertEquals(SkyAir.TYPICAL.angstrom, TYPICAL_ANGSTROM);
	assertEquals(SkyAir.TYPICAL.hazeScaleHeightM, TYPICAL_HAZE_HEIGHT_M);
	const shallow = SkyAir.of(0.2, null, { depthM: 800, fineShare: null, dustShare: null, seaSaltShare: null });
	const deep = SkyAir.of(0.2, null, { depthM: 3000, fineShare: null, dustShare: null, seaSaltShare: null });
	assert(shallow.visibilityKm < deep.visibilityKm);
});

Deno.test("the haze still fills last afternoon's layer", () => {
	// hourly from midnight: the boundary layer 2 km in the afternoon, 150 m at dawn (06:00 next day); the depth is the 2 km
	const blh = Array.from({ length: 31 }, (_, h) => h >= 12 && h <= 16 ? 2000 : h === 30 ? 150 : h <= 8 ? 200 : 600);
	const fill = (/** @type {number} */ v) => Array(31).fill(v);
	const h = /** @type {import("../../assets/js/astro/sky/sky-air.js").HazeMakeUp} */ (hazeOf(0, 3600, blh, fill(10), fill(2), fill(20), fill(8), 30 * 3600));
	assertEquals(h.depthM, 2000);
	assertNear(/** @type {number} */ (h.dustShare), 0.5, 1e-9);
	assertNear(/** @type {number} */ (h.seaSaltShare), 0.1, 1e-9);
	assertNear(/** @type {number} */ (h.fineShare), 0.4, 1e-9);
	assertEquals(hazeOf(0, 3600, null, null, null, null, null, 0), null);
});
