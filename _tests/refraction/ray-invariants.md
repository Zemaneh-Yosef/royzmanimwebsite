# Ray invariants

Run node --test "_tests/refraction/*.test.mjs". Tests use made-up air only (duct-air.mjs).

* In air that changes only with height, M = (1 + N)(R + h) times the cosine of a ray's elevation stays the same
  along it (Bouguer). A level ray from the eye is held when M somewhere above falls to M at the eye.
* A ray that turns down is symmetric about its highest point, and one that turns up about its lowest. So once the air
  no longer changes along the way (past the last column, and past the nearer surface where there is one), a ray that
  turns down can never rise above that height again: it meets the surface or is held for good. Either way it leads to
  no true altitude, and is not followed further. A ray that turns down before that may still leave, and is followed.
* Where the air bends light more than the Earth curves above a forecast level and less below it, a level ray at that
  level stays on it. It is carried along the level for as long as that holds, not stepped back and forth across it.
* A ray that leads nowhere is an answer (NaN): it is worked out once, and never becomes a time or a zero.
* Running out of steps is not an answer. It throws RayWorkError. A visible time then fails as a whole, since the
  vantage point left out could be the first; the site shows its fallback and stores nothing. The listed sunrise uses the
  standard horizon, as for any weather it can't use.
* A ray's last stretch is looked up only between rays that all climb at less than straight up: there tan of the elevation
  has no value, and the bending no smooth course. Steeper rays are traced.
* The whole Sun is up only once the lowest point of its edge, straight below its centre, is clear of the horizon there. So a
  vantage point whose horizon stays above that point until the best time so far can't give an earlier whole Sun, and is not
  searched. For any other part of the Sun it is the top of the disk that must stay below. Leaving points out changes no time.
* That test allows for the 15 s rule by starting later, by the most the rule could take off in a night of that length. A longer
  night only starts it later and leaves out fewer points, so one night serves the whole place: the longer of those at its
  northernmost and southernmost points, plus a margin. It is never shorter than any point's own. The time itself is always
  corrected by its own point's night.

## A sunrise whose horizon ray is held

When a forecast's air holds the ray from the horizon and so gives no visible sunrise from anywhere in the place, the visible sunrise
is worked out over the same horizon in the place's average air: its monthly averages, or standard air without them, with the gradual
15 s rule (header of royzmanim-spa-corrections.js, item 15). That is how a day without a forecast is worked out.

* Any visible time in the forecast's air stands, from any vantage point. The two airs are never mixed in one place's sunrise,
  though its points are shared out among workers: they are asked in average air only once all have answered.
* A Sun not seen for another reason (it does not rise, or rises outside the horizon's data) stays not seen.
* Which image of the Sun is seen through such air is not decided here. Sunsets are left as they were.

Rollback by reverting the corresponding commit. Finite times are unchanged, so AIR_VERSION stays. Stored visible sunrises are worked out
again once (VISIBLE_METHOD), as a stored "not seen" may now have a time.

## Forecast visible sunrise, three-second rule (supersedes the held-only policy above)

For both first and full Sun, first find the earliest sharp time across the entire place. A missing
non-held event stays missing. Work errors fail the calculation. Each worker contributes its earliest
time to each reading before any weighting. A held share cannot veto another share's time.
Sunset, listed and sea-level times, climatology, temperature-only and standard air keep their rules.

Use the locked sunrise-rule-test/final/angles.mjs chain. Round land temperature slopes parabolically
over half the nearer gap on both sides with eight subdivisions and log-linear pressure. Skip rounded
nodes closer than 0.01 m as in round(). Keep water unchanged. Drop the upper end of the steepest
decrease per metre of 77.6e-6 p/(T+273.15) (dry refractivity proxy in that reference) independently
on land, keeping the bottom and at least one higher level. Allocate 9/(9+d²) of remaining weight
to each sharp time, d its disagreement in seconds with the rounded time. Three seconds is the
chosen experimental scale. Held pairs pass weight on. The final finite sharp time takes the rest.
Stop below 1e-4 (largest tested decade within 10 ms of the 1e-6 reference) and reject residual above 0.001, replacing each failed
chain with monthly or standard air before mixing.

For a vantage use height minus ground. Plain profiles may supply eyeAboveGroundM separately from
absolute observerHeightM. A missing relative height uses the ground chain. For high eyes use the
average-air winner's apparent horizon at the Sun, falling back to the forecast winner if missing.
For downward angle a in radians use max(2,eye - 7400000 a²/2), otherwise eye. The effective radius
is the tested average-ray approximation. Up to 3 m (2 m sensor plus 1 m matching tolerance) reuse
the ground chain. Otherwise protect levels through this height, inserting a linear temperature,
log-pressure anchor unless an existing level matches. Mix by linear interpolation of the frozen
knots and cumulative weights from final/blend.json and final/eval.py. No blend sigma is used.
Level switches and anchor snapping can jump, including near 24 m in synthetic inverted air.

The locked final report gives relative angular error 0.9681 [0.944,0.993] over 16 views at 17 stations.
These are balloon calculations. The observed comparison reported +0.03 s [-0.30,+0.41], with no
held forecasts. Whole-place weighting and terrain were outside that single-column, flat-ground test.
A ridge eye still uses local ground. Downward at 50–100 m about 7–8% held balloon targets were
unavailable and could erase those gains. Diagrams retain the original forecast. Phones are unchanged.

Roll back the five commits together or restore 0210177 and its visible method stamp. No schema,
air-version, auth or server changes. Stored times with a different fingerprint are recomputed.
