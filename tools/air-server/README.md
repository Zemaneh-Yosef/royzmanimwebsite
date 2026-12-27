# The combined weather request

`GET /v1/air` answers with the finished air of a place's sunrises and sunsets, and of its area's netz and visible sunset: what the website
otherwise puts together from the ground heights, one or two forecasts and the sea temperatures (4 to 11 requests).
`main.js` runs the website's own modules on the machine that keeps our copy of the weather models, so there is one version
of the method. The website asks for it in `assets/js/astro/server-air.js`, and does it itself whenever the answer is
missing, refused or of another `AIR_VERSION`.

- **Changing how the air is put together** (`open-meteo-path.js`, `sunset-air.js`, `netz-air.js`, `netz-points.js`): raise
  `AIR_VERSION` and deploy this folder's copy again (the server's repository, `deploy/open-meteo/README.md`, has the
  steps), before the website goes live. Until then visitors put the air together themselves.
- **Netz's and the visible sunset's own air** need the area's vantage points, 1-2 s of work for each of the two on 20-35 MB of terrain. The first to ask from an area
  isn't kept waiting: the answer goes without it (`netz: null`), the website works it out itself, and the next has it.
- **A model our copy has fallen behind with** (`checkedAt` in `runs.json`) stops only the answers that need it, the sea's
  temperatures only those whose paths cross the sea; the website puts those together itself, asking the hosted service for
  that model. Changing this needs no new `AIR_VERSION`: the air is the same.
- Not in it: the terrain and the monthly averages (they hardly change and are kept by the browser) and the haze.
- Its service, public address and installation are in the server's repository, `deploy/open-meteo`.

Compared with the website's own on 25 December 2026: 1,152 visible, elevated and sea-level sunrises and sunsets at 12
places, at most 0.043 s apart (the digits sent). 22-25 KB compressed (and 10-14 KB more since version 4, with the visible
sunset's own air). Loading a place took 1.4 s instead of 1.9 (medians);
the first from an area, with nothing ready, 2.6 s.

## Air version 5

The website asks for /v1/path-profiles?airVersion=5 (alongside the usual parameters)
and checks airVersion before reading any event or ensemble. Unversioned requests retain v4.
The query and server cache key distinguish the versions. Both consume the same raw model grids
and climatology statistics. Build the columns at request time. No archive conversion or terrain rebuild.
Keep the query string in CDN cache keys.

* Lift surface pressure hydrostatically to the temperature sensor using its temperature.
  Higher fixed levels start at ground pressure independently. Sunset and terrain adjustments
  integrate only the remaining height differences. The website skips pressure levels at or above
  the sensor pressure, even when the reported height clears the sensor. Pressure must
  decrease strictly upwards or the entire path is rejected.
* The two forecast directions use the same solar centre altitude as the time estimate
  (minus 0.833 degrees). The terrain server retains its existing sun_event.
* Convert geopotential height H at the source latitude to geometric metres before blending
  or comparing heights. With the calculator's normal gravity g and US76 radius R,
  X = H times standard gravity / g and z = R X / (R - X).
  GFS HGT includes model orography. Convert that reference before adding fixed AGL offsets.
  Terrain observations and Open-Meteo elevation are already ground metres.
  See https://open-meteo.com/en/docs/gem-api (pressure variables) and
  https://www.nco.ncep.noaa.gov/pmb/products/gfs/gfs.t00z.pgrb2.0p25.f000.shtml (HGT).

Roll out terrain support, then restart the combined air service with matching site modules,
then publish the site. The service response version and browser forecast and Netz keys
follow AIR_VERSION. Roll back in reverse order. Browser cleanup may evict a previous version's forecasts.
On rollback the prior client can download them again. Visible sunrise results also use a versioned key.

### Comparing the six places

From the website root with Node 26 and the baseline commit available locally, run

    node --no-warnings tools/air-server/compare-v5.mjs > air.csv 2> changes.log

Use --synthetic for a network-free smoke test. Optionally add --load-ref=origin/review/load-fixes
to assert that its calculator gives identical times on the baseline's complete forecasts.
Use only a trusted local ref because the script runs that calculator. The coordinates in the
script use Venice in Italy and a central Five Towns point. The other four follow calendarGenerator.ts.
Ground comes from /v1/elevation. The five days start today by solar longitude.
Humidity and sea skin temperature are off. No observation data are used.

The script pins the v4 main commit and runs each v5 change in isolation in memory, then the
actual combined change. It uses the same raw responses for repeated requests, reuses matching
forecast cells across batches, and rejects a change of model runs. A different direction may need
additional cells. The service check runs main.js with its JSON rounding and compression, using
the same model replies and preliminary terrain points in place of live I/O. It does not exercise
the remote Deno process or worker transport.

Each CSV row contains one event's UTC baseline and signed changes in seconds (positive means later).
The interaction column is the combined change less the sum of the three individual effects.
Wire compares the service response to local v5. The log lists each difference above 0.1 seconds.
Check that all 180 events completed before interpreting any differences. No inference about
accuracy follows without independent observations.

The calculator reads AIR_VERSION from the dependency-free assets/js/astro/air-version.js.
open-meteo-path.js re-exports it for existing callers. The VPS installer reads the new
file first and uses the old declaration in open-meteo-path.js only for older archives
without the new file. A malformed new file must fail before installation.
