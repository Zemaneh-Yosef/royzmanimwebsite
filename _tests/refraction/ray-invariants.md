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

Which image of the Sun counts when the horizon's own ray is held is a separate decision, not settled here.

Rollback by reverting the corresponding commit. Finite times are unchanged, so no version or stored time changes.
