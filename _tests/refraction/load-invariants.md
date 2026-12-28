# Load regressions

Run node --test "_tests/refraction/*.test.mjs" "_tests/core/*.test.mjs" after pnpm install --frozen-lockfile.
The IndexedDB tests run against fake-indexeddb in memory.

* An incomplete path is usable offline. Retry on the next ordinary load, respecting any provider backoff.
  Preserve good paths even if a partial write finishes later. Missing partial flags keep their old meaning.
* A valid ground pixel is opaque, in a full Terrarium tile and physically plausible.
  Preserve signed land heights. On bad input try AWS once and retain its seabed clamp.
  Allow 2.5 s for the server and 4 s for AWS. A reported 107 KiB zoom-14 tile takes
  2.19 s at 50,000 bytes/s. Budget four 400 ms round trips for DNS, TCP, TLS and
  first byte, then round up to whole seconds. These are planning assumptions.
  See [Chromium Slow3GConditions](https://chromium.googlesource.com/devtools/devtools-frontend/+/HEAD/front_end/core/sdk/NetworkManager.ts).
* The elevation diagram compares ridges with the same validated Netz air as the visible event.
  Ordinary refraction queries still use the observer's air. Neither changes the time calculation.
* Visible sunrises asked for ahead (prefetchAround) are sent to the workers only once no day needed now is waiting. A day takes
  several readings one after the other, each as slow as its slowest worker, and between them the workers would start on other
  days. On the calendar the day on screen is needed now, and the "up next" marker's tomorrow is asked for ahead.
  A day that becomes needed starts at once. Every day is still answered once, with the same time.
* A place's first visit downloads several things. One waits for another only where its request is made of the other's answer:
  * The location's own base level is asked for beside the horizon. It is used only if the base settings it names are the
    horizon's. Otherwise it is asked for again by the horizon's, as with a stored horizon. Never a base level of other settings.
  * Netz's own air is of the area's vantage points, so it waits for the horizon but not for that base level.
  * The ground heights along a path are asked for beside its forecast where every observer's own height is given. Where one
    isn't, they come first, as its forecast is asked for at that height. Sea temperatures always wait for the heights.
  The times are the same in any order of the answers.
* The time on screen comes before the whole horizon: that is downloaded, read and put in only once no day needed now is being
  computed and the last time is drawn. An export still waits for it. It replaces only the days' directions, not the times.
* The workers are started while a place's data download, where the day on screen has no stored visible sunrise. A returning
  visitor's page starts them as they are needed. Unused ones stop after IDLE_MS as before.

Rollback by reverting the corresponding change. No database upgrade or deletion is required.
