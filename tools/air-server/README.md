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
- Not in it: the terrain and the monthly averages (they hardly change and are kept by the browser) and the haze.
- Its service, public address and installation are in the server's repository, `deploy/open-meteo`.

Compared with the website's own on 25 December 2026: 1,152 visible, elevated and sea-level sunrises and sunsets at 12
places, at most 0.043 s apart (the digits sent). 22-25 KB compressed (and 10-14 KB more since version 4, with the visible
sunset's own air). Loading a place took 1.4 s instead of 1.9 (medians);
the first from an area, with nothing ready, 2.6 s.
