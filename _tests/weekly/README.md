# Brooklyn weekly print benchmark

Run against the Jekyll server on localhost port 4000. From the repository root,
install the browser tooling separately from the site dependencies if needed.
Windows memory sampling uses Python 3 on PATH with only its standard library.
The initial measurement used Node 26.13.1 and playwright-core 1.45.3 with
headless Chromium 127.0.6533.17, GPU disabled and classic workers.

```sh
npm install --prefix _tests/weekly --no-save --package-lock=false playwright-core
node _tests/weekly/node_modules/playwright-core/cli.js install chromium
node --test _tests/weekly/benchmark.test.mjs
node _tests/weekly/benchmark.mjs 3
```

The argument counts fresh browser launches (default one). Each runs the
Brooklyn 5787 Syrian URL with two extra Hiloulot pages, then reloads in the
same context. No changes to the user's browser profile or the site are needed.
Compare medians on the same machine, build, browser and data availability.
Keep the raw JSON for each run. A single pair is a smoke test.

- Time runs from navigation to removal of the print status after fitting and
  the appearance of both extra Hiloulot pages, whichever comes last.
  Browser startup, output hashing and opening the print dialog are excluded.
- Stage boundaries come from the page's progress and console messages.
  Moon work overlaps week work. Do not sum their durations.
- Missing sunrise telemetry means terrain tracing was unverified. Only a
  positive day count with zero days traced demonstrates full reuse.
  Failed requests and worker failures must be investigated before comparisons.
- On Windows, sample every 250 ms plus collection time. Report the sum of Chromium process private bytes, including
  workers and browser overhead. The sampled peak can miss brief allocations.
  A reload inherits memory from the first run. Missing samples mean unknown.
- Compare ordered page text excluding randomized Hiloulot pages. Check their
  counts separately. Matching text does not establish identical layout or images.
  A mismatch requires inspection before accepting an optimization.

## Optimization checks

Reserve the moon pool's planned cores when preloading, keep at least one
weekly worker, and let the existing memory limits and work queue control
dispatch. No moon pages means no reservation. Never change dates, order,
calculation settings, caching, the header size grid or final overflow checks.
Release completed jobs only after their final consumer. Check the layout
digest against a baseline on the same browser and viewport. It includes
weekly header sizes, page order, fit factors and overflow flags.
