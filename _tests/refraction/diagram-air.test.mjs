import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/libraries/temporal-polyfill/global.min.js';
const { default: Calculator } = await import('../../assets/js/astro/royzmanim-spa-corrections.js');
const { GeoLocation } = await import('../../assets/libraries/kosherZmanim/kosher-zmanim.js');
const { planElevationProfile } = await import('../../assets/js/ui/elevation-profile.js');

test('only the Netz ridge uses the vantage air, with the same fallback as visible sunrise', () => {
	const date = Temporal.PlainDate.from('2026-06-21');
	const geo = new GeoLocation('test', 40, -74, 20, 'America/New_York');
	const calc = new Calculator();
	const person = { temperatureC: 22, pressureMb: 1013 };
	const netz = { temperatureC: 12, pressureMb: 1013 };
	const provider = () => person;
	provider.netz = () => netz;
	calc.setAtmosphereProvider(provider);
	const point = { lat: 40, lon: -74, height: 20, ground: 18,
		sunrise: [{ azimuthDeg: 60, distanceKm: 10, heightM: 80, alternates: [[20, 155]] }] };
	const instant = Temporal.Instant.from('2026-06-21T09:30Z');
	const time = () => instant.toZonedDateTimeISO('America/New_York');
	const zc = { config: { baseLevel: true }, astroCalc: calc, getShkiya: time,
		coreZC: { getGeoLocation: () => geo, getDate: () => date, getSeaLevelSunrise: time, getSeaLevelSunset: time } };
	calc.getSolarAzimuth = () => 60;
	calc.getBaseLevelFromSet = () => ({ eyeM: 20, baseM: 0 });
	calc.getVisibleEvents = () => [{ ...point, epochMs: instant.epochMilliseconds }];
	// Give each medium a distinct winning ridge. Exercise the actual provider choice and diagram.
	let selected;
	const medium = calc._mediumFrom.bind(calc);
	calc._mediumFrom = (spec, ...args) => { selected = spec; return medium(spec, ...args); };
	const refract = calc.getRefractionFor.bind(calc);
	calc.getRefractionFor = (...args) => {
		const result = refract(...args);
		const direction = selected === netz ? 1 : -1;
		return { ...result, elevationOf: h => direction * h };
	};
	const ridge = () => planElevationProfile(zc, { points: [point] }).sides[0].ridge.km;
	assert.equal(ridge(), 20);
	refract(date, geo, 'sunrise');
	assert.equal(selected, person);
	provider.netz = () => null;
	assert.equal(ridge(), 10);
});
