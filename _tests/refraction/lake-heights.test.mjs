// Run from the repository root:  node --test _tests/refraction/lake-heights.test.mjs
// Lakes the weather models give as height 0, put at their own height (open-meteo-path.js), against made-up weather: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCellDeg } from '../../assets/js/astro/open-meteo-path.js';

/** a page of its own each time: the module remembers the points' heights */
let pages = 0;
const LAT = 45, LON = 12, DAY = Date.parse('2026-12-24T00:00:00Z'), DATE = { year: 2026, month: 12, day: 26 };
const LEVELS = { 1000: 110, 975: 330, 950: 540, 925: 760, 900: 990, 850: 1460, 800: 1950, 700: 3010 }, SEA_LEVEL_MB = 1013.25;
// Synthetic cells. Convert each cell's H before interpolation, then lift pressure to the sensor.
// Four bilinear terms can differ from their common input by a few ulps.
const close = (a, b) => Math.abs(a - b) <= 4 * Number.EPSILON * Math.max(1, Math.abs(b));
const sensorFactor = Math.exp(-9.80665 * 2 / (287.05 * 283.15));
const STEP = modelCellDeg('icon_seamless', LAT, LON);
const observer = (a, o) => Math.abs(a - LAT) < 1e-6 && Math.abs(o - LON) < 1e-6;

/** The day's air over cells that are all water, on this terrain. @param {(lat: number, lon: number) => number | null | undefined} terrain @param {(lat: number, lon: number) => number} [cell] */
async function air(terrain, options = {}, cell = () => 0, { surface = SEA_LEVEL_MB, levels = LEVELS, observerGround = 7 } = {}) {
	const now = Date.now, asked = { heights: 0 };
	Date.now = () => DAY + 6 * 3600e3;
	const fetch = async input => {
		const url = new URL(String(input)), q = url.searchParams, list = k => (q.get(k) ?? '').split(',');
		const las = list('latitude').map(Number), los = list('longitude').map(Number);
		if (url.pathname.endsWith('/v1/elevation')) {
			asked.heights++;
			const elevation = las.map((a, i) => observer(a, los[i]) ? observerGround : terrain(a, los[i]));
			return elevation.includes(undefined) ? new Response('{}', { status: 500 }) : Response.json({ elevation });
		}
		const t0 = Date.parse(q.get('start_date')) / 1000, hours = (Date.parse(q.get('end_date')) / 1000 - t0) / 3600 + 24;
		const time = Array.from({ length: hours }, (_, i) => t0 + i * 3600);
		return Response.json(las.map((a, i) => ({ latitude: a, longitude: los[i], elevation: list('elevation')[i] === 'nan' ? cell(a, los[i]) : Number(list('elevation')[i]),
			hourly: { time, ...Object.fromEntries(q.get('hourly').split(',').map(v => {
				const m = /^(temperature|geopotential_height)_(\d+)hPa$/.exec(v);
				return [v, time.map(() => v === 'temperature_2m' ? 10 : v === 'surface_pressure' ? surface : m[1] === 'temperature' ? 14 - 0.004 * levels[m[2]] : levels[m[2]])];
			})) } })));
	};
	try {
		const { createOpenMeteoPathAtmosphere } = await import(`../../assets/js/astro/open-meteo-path.js?lakes=${pages++}`);
		const atm = await createOpenMeteoPathAtmosphere(LAT, LON, { fetch, models: 'icon_seamless', fallbackModel: null, ...options });
		const whole = atm.provider(DATE, 'sunset')?.path;
		assert.ok(whole, String(atm.lastError));
		return { atm, asked, path: whole.slice(1), whole };
	} finally { Date.now = now; }
}

test('a lake above the sea: its air at its own height, the pressure of that height', async () => {
	const { path } = await air(() => 176), sea = await air(() => 0);
	path.forEach((p, i) => {
		const [low, next] = p.levels;
		assert.ok(close(low.h, 178));
		assert.equal(low.t, 10, 'its temperature as the model has it');
		// Bounds at the surrounding latitudes include the four blended cells.
		const between = (h, lo, hi) => assert.ok(h > lo && h < hi, String(h));
		const pressure = (a,b) => sensorFactor * 1000 * (975 / 1000) ** ((176 - a) / (b - a));
		between(low.p, pressure(109.9,329.7), pressure(110.1,330.3));
		between(next.h, 329.7, 330.3);
		assert.deepEqual(p.levels.slice(1), sea.path[i].levels.filter(l => l.h > 178), 'the air above is the same');
	});
});

test('a lake below the sea: down from sea level by the weight of the air between', async () => {
	const { path } = await air(() => -430);
	for (const p of path) {
		assert.ok(close(p.levels[0].h, -428));
		assert.ok(Math.abs(p.levels[0].p - SEA_LEVEL_MB * Math.exp(9.80665 * (430 - 2) / (287.05 * 283.15))) < 1e-6);
		assert.ok(Math.abs(p.levels[1].h - 110) < 0.1);
	}
});

test('a lake is still water to the sunset correction', async () => {
	const { path } = await air(() => 176), raw = await air(() => 176, { sunsetAirCorrection: false });
	assert.deepEqual(path, raw.path);
});

test('the open sea stays as it is, and so does land', async () => {
	const { path, asked } = await air(() => 0);
	assert.ok(path.every(p => p.levels[0].h === 2 && close(p.levels[0].p, SEA_LEVEL_MB * sensorFactor)));
	assert.ok(asked.heights === 2, 'the points, and the cells\' middles: nothing more to ask about open sea');
	const land = await air(() => 300, {}, () => 40);
	assert.ok(land.path.every(p => close(p.levels[0].h, 42)));
});

test("a cell's middle on the shore: the lowest ground in the cell is the water", async () => {
	const middle = (a, o) => [a, o].every(v => Math.abs(v / STEP - Math.round(v / STEP)) < 1e-2);
	assert.ok((await air((a, o) => middle(a, o) ? 260 : 176)).path.every(p => close(p.levels[0].h, 178)), 'a lake');
	assert.ok((await air((a, o) => middle(a, o) ? 260 : a % STEP > STEP / 2 ? 0 : 90)).path.every(p => p.levels[0].h === 2), 'a cape: sea in the cell');
});

test('no heights to be had: as before, and said to be incomplete', async () => {
	let calls = 0;
	const { path, atm } = await air(() => calls > 0 ? undefined : (queueMicrotask(() => calls++), 176));
	assert.ok(path.every(p => p.levels[0].h === 2));
	assert.ok(atm.lastError);
	const { path: unknown } = await air(() => null);
	assert.ok(unknown.every(p => p.levels[0].h === 2));
});

test('pressure levels are geometric metres, terrain stays geometric and pressure is at 2 m', async () => {
	const { whole } = await air(() => 0, { sunsetAirCorrection: false });
	const [low, first] = whole[0].levels;
	assert.equal(low.h, 7 + 2);
	assert.ok(close(low.p, SEA_LEVEL_MB * sensorFactor));
	// Invert US76 height and REF2023 gravity at the fixture latitude of 45 degrees.
	const g = 9.780356 * (1 + 0.0052885 / 2 - 0.0000059);
	const H = first.h / (1 + first.h / 6356766) * g / 9.80665;
	assert.ok(Math.abs(H - LEVELS[first.p]) < 1e-9);
});

test('a 925 hPa level above the sensor with higher pressure cannot invalidate the path', async () => {
	// Synthetic Jerusalem regression. At the fixture latitude H=834 m clears 831.2 m by over 1 m.
	const sensorP = 924.961, ground = 829.2;
	const levels = Object.fromEntries(Object.entries(LEVELS).map(([p, h]) => [p, h + (834 - LEVELS[925])]));
	const { whole } = await air(() => ground, { sunsetAirCorrection: false }, () => ground, {
		surface: sensorP / sensorFactor, levels, observerGround: ground
	});
	assert.ok(whole.length);
	for (const { levels } of whole) {
		assert.ok(close(levels[0].p, sensorP));
		assert.equal(levels[1].p, 900);
	}
});
