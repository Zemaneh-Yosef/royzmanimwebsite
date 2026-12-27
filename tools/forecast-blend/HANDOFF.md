# Forecast air for netz: handoff (24 December 2026)

Built on the website (`fdc7cdb`), and in main since 25 December 2026 with the forecasts from our own server. Nothing was done in
the Android or iOS app. The prototype it grew from is still in this folder; the site does not use it.

## The problem

Netz (visible sunrise) moved with the spot the forecast was downloaded at, though the terrain and the vantage point are the
same. Usually under 2 s; in Jerusalem 28.7 s, on one day, for a move of 500 m.

## Why

The path has nine points, from the person out to 400 km towards the Sun, and all of them move when the person does. For
each point, Open-Meteo answers from one weather cell and adjusts it to the exact ground height, unless `elevation=nan`. The
point 50 km from Jerusalem lies in the hills across the Jordan; in a strong inversion its ground height decides where the
ray passes the warm layer. That point alone made 28.1 of the 28.7 s.

Docs: https://open-meteo.com/en/docs and https://open-meteo.com/en/docs/dwd-api

## What was built

1. **Netz** uses the air along the path from the vantage point that sets it. Each day has its own point, found in standard
   air before the forecast is asked for. Everyone in an area gets the same netz.
   Since `AIR_VERSION` 4 (December 2026) the **visible sunset** is done the same way, from the point that sees the Sun last.
2. **The other times** (sea-level and elevated sunrise and sunset, and the rest) keep the air of the person's own place.
3. **No height adjustment along the path** (`elevation=nan`). Only the observer's own column is moved to the real ground:
   the vantage point's height from our terrain, a person's own from Open-Meteo's elevation API.
4. **Blending:** points from 10 to 150 km are blended from the four corners around them of a fixed lattice as fine as the
   model's cells. From 200 km on the nearest cell serves (0.3 s at most).
5. **Days downloaded:** through this week's Saturday, and from Wednesday on through next week's.
6. **Reuse:** a place's forecast serves within 250 m of it; netz's air serves its whole area.

| File (`assets/js/astro/`) | What it does |
|---|---|
| `netz-points.js` | which vantage point sets each day's netz, and which its visible sunset; runs in the shared worker |
| `netz-air.js` | downloads the air of those points; `withNetzAir` puts it beside the place's own air |
| `open-meteo-path.js` | the path, blending, heights, days (`forecastDays`), cells shared between requests |
| `refraction-data.js` | storage and reuse (`loadNetzAir`, `FORECAST_REUSE_M`) |
| `royzmanim-spa-corrections.js` | reads the provider's `netz(date)` for the visible sunrise and `shkiya(date)` for the visible sunset (`getVisiblePoint` finds the point) |

In the stored tables, netz's air is under "date|netz" and the visible sunset's under "date|shkiya", beside "date|sunrise" and "date|sunset".

## Is it more accurate?

Observed minus computed sunrise, rms in seconds:

| Path air | Golan 2010-13, 153 sunrises, ICON | 2,207 sunrises, ERA5 |
|---|---|---|
| Standard air | 15.12 | 16.83 |
| No column adjusted | 8.63 | 11.72 |
| **Only the observer's (as built)** | **8.62** | **11.66** |
| Every column adjusted (as before) | 9.11 | 12.47 |

- **Leaving the heights alone is supported.** With ICON, adjusting every column is 0.49 s worse (95% range 0.23 to 0.93).
  Rely on the ICON column: ERA5's ground in Israel is far from the real one (245 m at the Dead Sea's south end, 434 m at
  Eilat; see `cf19b84`).
- **Blending is there to stop the jumps, not for accuracy.** In Jerusalem the largest change per 250 m went from 14.8 to
  0.2 s. Against the observed sunrises it made no difference that could be told (8.58 against 8.62 s).
- **Limits:** the ICON test is one place, with 13 sunrises in November to January, when inversions matter most. Its air is a
  reanalysis (DWD's ICON-DREAM-EU), not the live forecast. The adjustment tested was our own version of Open-Meteo's (6.5 K/km).

## Checks

All pass, run from the repository root (they need `temporal-polyfill`, and the tests `fake-indexeddb`):

- `node _tests/refraction/netz-air.test.mjs`: this change; also `stored-path-429`, `units` and `vantage-skip` beside it
- `node scripts/check-refraction-cells.mjs`: what is reused where. Its last section still expected a stored fallback forecast
  to be used again; since `81c8625` it is asked for again on every load, unless Open-Meteo said to wait. It now checks that.

By hand, in a browser with real weather (24 December, Jerusalem): netz's own air was there 2 s after opening the page, a reload
asked for no forecast, and two parts of the city 6 km apart got netz within 1 ms of each other on all nine days compared.
Outside a browser, Jerusalem's and Tzfat's netz stayed within 0.01 s over a 500 m move.

## The notification server

It runs a copy of the site's code from 1 December (`1329b59`), so nothing changes there until that copy is updated. It loads every
place's forecast anew each time, so with the calls below it should move to our own server's forecasts in the same step.

## Known consequences

- **More calls:** Jerusalem's first load costs 273 (Thursday, 11 days, two models; 1.8 a forecast point, 1 a ground height), not
  counting the archive's and the haze's. Another place in a stored area cost 217. Free limits: 600 a minute, 5,000 an hour,
  10,000 a day (https://open-meteo.com/en/pricing). A print of several places could reach the first.
- **Birkat Halevana's panel** loads the moon's horizon right after the page's own load, before the forecast was stored, and
  so downloaded it again (446 calls). A load now waits for the save of a forecast that would serve it (`forecastSaving`).
- **Later dates** than the last day downloaded use typical air, and so does the whole of a print that runs past it.
- **Netz's point is the one that wins in standard air.** In the day's real air another may win; netz is then still computed
  for every point, all with the first one's air.
- **Fallback days and the US:** where a model's cells are larger than the lattice, a jump is spread out rather than removed. HRRR
  lasts 48 h at most, and GFS follows it.
- Lakewood was not measured with real forecasts in the finished version.

## The apps

Both still work the old way: the person's own air for netz, the height adjustment on, and a stored forecast used again within half
a weather cell (`forecastCellRadiusM`, in `RefractionRepository.kt` and `RefractionStore.swift`). That rule looks only at the
person's cell, not the other eight points', and assumes ICON's regular grid. Port only when asked.

## The prototype in this folder

- `open-meteo-path-blended.js`: the site's module at `7ace279` with the options `blend`, `events` and `noFb`.
- `measure.mjs`: netz as the spot moves, before and blended. Its header says how to run it. It needs a horizon set per place
  (`<Place>.json`, 2 to 17 MB, not in the branch; `fetchHorizonForArea` in `horizon-client.js` downloads them).
- `week-window.js`: the days to download, now `forecastDays` in `open-meteo-path.js`.
