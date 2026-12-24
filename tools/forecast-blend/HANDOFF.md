# Forecast air for netz: handoff (24 December 2026)

Everything here is a test. The site and the apps do not use it, and nothing in them was changed for it.

## The problem

Netz (visible sunrise) moves with the spot the phone asked for the forecast at, though the terrain and the vantage
point are the same. Usually under 2 s; in Jerusalem 28.7 s, on one day, for a move of 500 m.

## Why

`assets/js/astro/open-meteo-path.js` asks for nine points, from the person out to 400 km towards the Sun, along two
directions per event. When the person moves, all of them move. For each point, Open-Meteo:

1. adjusts to the exact ground height (90 m terrain map), unless `elevation=nan`;
2. answers from one weather cell. The docs describe choosing a cell and mention no blending.

The point 50 km from Jerusalem lies in the hills across the Jordan. In a strong inversion its ground height decides
where the ray passes the warm layer: that point alone made 28.1 of the 28.7 s. The air at the person's own place
hardly matters (0.13 s at most in the five places).

Docs: https://open-meteo.com/en/docs and https://open-meteo.com/en/docs/dwd-api

## Measured (real forecasts, netz of 25-28 December 2026, largest change of the four days)

| Place | 500 m away | At the vantage point that sets netz |
|---|---|---|
| Jerusalem | 28.7 s | 26.4 s |
| Haifa | 0.3 s | 1.8 s |
| Lakewood | 0.2 s | 1.0 s |
| Five Towns | 0.01 s | 0.8 s |
| Tzfat | 0.03 s | 0.7 s |

Jerusalem on 26 December, moving north, with the height adjustment and without it (`elevation=nan`):

| Moved | As now | Adjustment off |
|---|---|---|
| 250 m | 14.8 s | 0.0 s |
| 500 m | 28.7 s | 31.3 s |
| 750 m | 16.2 s | 31.3 s |
| 1 km | 28.7 s | 31.3 s |

So without the adjustment netz stays put until one of the points enters another cell, then jumps.

## Also found: the rule for reusing a stored forecast

`forecastCellRadiusM` in `refraction-data.js` (and its counterparts in both apps) reuses a forecast within half a
weather cell, as if the data were the same there. They are not:

- it checks the person's cell only, not those of the other eight points;
- it ignores the height adjustment (up to 2.9 s in the Five Towns between spots that share a forecast);
- it assumes ICON's regular grid. The docs say ICON moved to its native grid on 30 November 2026.

## The proposal

1. **Netz** uses the air of the vantage point: the same netz for everyone in the area.
2. **Sunset and the other times** use the air of the person's own place.
3. The points from 10 to 150 km are **blended** from the four corners around them of a fixed lattice, with the height
   adjustment off, so the air changes gradually. The points from 200 km on are not: they moved netz by 0.3 s at most.
4. **Days to download**, as the user asked: through this week's Saturday, and from Wednesday on through next week's.
   That is 7, 6, 5, 11, 10, 9 and 8 days, Sunday to Saturday, instead of 16.

## Files

- `open-meteo-path-blended.js`: a copy of the site's module (at `7ace279`) with the options `blend`, `events` and `noFb`.
- `measure.mjs`: netz as the spot moves, as now and blended. Its header says how to run it.
- `week-window.js`: the days to download.

`measure.mjs` needs a horizon set for each place (`<Place>.json`). They are 2 to 17 MB each and are not in the branch;
`fetchHorizonForArea` in `assets/js/astro/horizon-client.js` downloads them from the refraction server.

## Not done or not known

- **Blending has not been measured with real forecasts.** Open-Meteo's hourly limit was reached first. The code was only
  run on made-up answers. A measurement was waiting for the limit to reset when this was written.
- Which netz is nearer the real sunrise is not known: neither blending nor turning the adjustment off was compared with
  observed sunrises. Steadier is not the same as more accurate.
- With the adjustment off, land whose cell averages 0 m would pass for sea. The prototype therefore takes sea and the
  person's own height from Open-Meteo's elevation API, one more request.
- Which vantage point sets netz depends on the air (Jerusalem had two in four days), and it is only known once the
  terrain has come. How to choose it before the forecast is asked for is open; the winner in standard air is one way.
- HRRR (US) lasts 48 h at most; the days after come from GFS, whose cells are much larger than the 0.03 degree lattice,
  so blending there spreads a jump over about 3 km rather than removing it. ICON-EU has the same limit after day 5.
- Nothing was done in the Android or iOS app.

## Rate limits

Free: 600 calls a minute, 5,000 an hour, 10,000 a day (https://open-meteo.com/en/pricing). The site's own reckoning
is points x (variables / 10) x (days / 14, at least 1). By it, one load now is about 72 calls and 59 more for the
fallback model. The new number of days takes the 72 to 59, and on Mondays and Tuesdays the fallback is not needed for
ICON places. Blending adds points; how many calls in all is not measured yet.
