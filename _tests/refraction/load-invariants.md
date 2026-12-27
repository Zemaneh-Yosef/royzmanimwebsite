# Load regressions

Run node --test "_tests/refraction/*.test.mjs" "_tests/core/*.test.mjs" after pnpm install --frozen-lockfile.
The IndexedDB tests run against fake-indexeddb in memory.

* An incomplete path is usable offline. Retry on the next ordinary load, respecting any provider backoff.
  Preserve good paths even if a partial write finishes later. Missing partial flags keep their old meaning.
* A valid ground pixel is opaque, in a full Terrarium tile and physically plausible.
  Preserve signed land heights. On bad input try AWS once with the same wait budget and retain its seabed clamp.
* The elevation diagram compares ridges with the same validated Netz air as the visible event.
  Ordinary refraction queries still use the observer's air. Neither changes the time calculation.

Rollback by reverting the corresponding change. No database upgrade or deletion is required.
