// @ts-check
/**
 * visible-sunrise-client.js — main-thread side of the visible-sunrise job (visible-sunrise-worker.js), a thin
 * wrapper over the page's shared worker (visible-horizon-client.js).
 *
 * Plug it into a ZemanFunctions config:
 *     const config = { ...settings, atmosphereProvider, horizon };
 *     config.deferVisibleSunrise = (date) => netz.request(date);
 *     netz.configure(config, geoLocation);
 * On a cache miss getNetz() then shows an estimate (or its fallback: the later of sea-level and the listed sunrise) and asks the worker; when the answer
 * comes back it goes into the same cache getNetz() reads, and `onResult(date)` fires so the page re-renders.
 * prefetchAround(date) asks for the surrounding days, nearest first; they wait here until no day needed now is left, so the
 * workers don't start on them between two readings of one that is.
 * Results are kept between visits (visible-sunrise-store.js, loaded here): a day stored from the same data is
 * shown at once and not asked again.
 * A day whose calculation failed is asked for once more; failing again, the page shows its fallback and nothing is kept.
 * Each step asks all shares for one reading. Only the earliest whole-place sharp and rounded
 * times enter the rule. A failed share invalidates the reading, even if other shares saw sunrise.
 */

import { setCachedVisibleSunrise, persistVisibleSunrises, takeStoredVisibleSunrise } from "../core/ROYZmanim.js";
import { loadVisibleSunriseStore, visibleSunriseStoreLoaded } from "../core/visible-sunrise-store.js";
import { snapshotProvider, horizonForWorker } from "../core/refraction-snapshot.js";
import Calculator, { inHorizonWindow } from "./royzmanim-spa-corrections.js";
import { registerSunriseSlot } from "./visible-horizon-client.js";

/** @typedef {import("../core/ROYZmanim.js").ZemanimConfig} ZemanimConfig */

/** @param {Temporal.PlainDate} date */
const isoKey = (date) => date.withCalendar("iso8601").toString({ calendarName: "never" });

export default class VisibleSunriseClient {
	/**
	 * Throws where the worker can't be started (the caller then computes on the main thread).
	 * @param {(date: Temporal.PlainDate) => void} onResult called on the main thread after a result is cached
	 * @param {() => void} [onLost] the worker failed: what was asked will not be answered (a page that can't do
	 *   without the times, like the shul-wall screens, then computes them itself)
	 */
	constructor(onResult, onLost = () => {}) {
		this.onResult = onResult;
		this.onLost = onLost;
		/** bumped by configure(); results from an older config are ignored */
		this.gen = 0;
		/** @type {ZemanimConfig | null} */
		this.config = null;
		/** @type {any} */
		this.geo = null;
		/** dates asked for and not answered yet (-> the best priority asked), current config @type {Map<string, number>} */
		this.pending = new Map();
		/** the dates of `pending` not sent yet: asked for ahead while a day needed now is computed @type {Map<string, Temporal.PlainDate>} */
		this.ahead = new Map();
		/** dates that failed once and were asked for again, current config @type {Set<string>} */
		this.retried = new Set();
		/** dates asked for in average air, current config @type {Set<string>} */
		this.averaged = new Set();
		/** @type {Map<string, {rule: NonNullable<ReturnType<Calculator['_sunriseRule']>>, request: import('./sunrise-rule.js').Request}>} */
		this.chains = new Map();
		this.selector = new Calculator();
		/** the date last asked for as "needed now", so repeated asks in one render don't each send a bump */
		this.lastNow = "";
		loadVisibleSunriseStore();

		this.slot = registerSunriseSlot({
			onAnswer: ({ gen, date, ms, failed, held, eye, angle }) => {
				if (gen !== this.gen || !this.config)
					return;
				const plainDate = Temporal.PlainDate.from(date);
				if (failed && !this.retried.has(date)) {
					this.retried.add(date);
					this._compute(plainDate, date, this.pending.get(date) ?? 0);
					return;
				}
				const active = this.chains.get(date);
				if (active) {
					if (!failed) {
						const step = active.rule.next({ms,held,eye,angle});
						if (step.done === false) {
							active.request = step.value;
							this._compute(plainDate, date, this.pending.get(date) ?? 0);
							return;
						}
						ms = step.value;
					}
					this.chains.delete(date);
				} else if (held && !this.averaged.has(date)) {
					this.averaged.add(date);
					this._compute(plainDate, date, this.pending.get(date) ?? 0);
					return;
				}
				this.pending.delete(date);
				setCachedVisibleSunrise(this.config, plainDate, ms, failed);
				this.onResult(plainDate);
				this._sendAhead();
			},
			pendingCount: () => this.pending.size,
			onWorkerLost: () => { this.pending.clear(); this.ahead.clear(); this.chains.clear(); this.onLost(); }
		});
	}

	/**
	 * Point the worker at a new config (new location, or fresh forecast data). Sends the horizon once.
	 * @param {ZemanimConfig} config @param {any} geoLocation KosherZmanim GeoLocation
	 * @param {string | null} [refractionStamp] the data's stamp (place-refraction.js Refraction): with it the results
	 *   are kept between visits
	 */
	configure(config, geoLocation, refractionStamp = null) {
		this.gen++;
		this.config = config;
		this.geo = geoLocation;
		this.pending.clear();
		this.ahead.clear();
		this.retried.clear();
		this.averaged.clear();
		this.chains.clear();
		this.selector.setAtmosphereProvider(config.atmosphereProvider ?? null);
		if (!config.horizon)
			return;
		persistVisibleSunrises(config, geoLocation, refractionStamp);
		this._send({
			type: "init",
			gen: this.gen,
			geo: [geoLocation.getLocationName() ?? "", geoLocation.getLatitude(), geoLocation.getLongitude(),
				geoLocation.getElevation(), geoLocation.getTimeZone()],
			// the workers look for the sunrise alone; the rest would be copied to each of them
			horizon: Array.isArray(config.horizon) ? config.horizon
				: horizonForWorker(config.horizon, { events: new Set(["sunrise"]), base: false, moon: false, geo: geoLocation }),
			visibleOptions: config.visibleOptions,
			humidity: config.humidity === true,
			seaSurfaceLayer: config.seaSurfaceLayer === true
		});
	}

	/**
	 * Ask for one date. Cheap to call repeatedly: a repeat only sends a small "bump" when it asks with a
	 * higher priority than before (e.g. a prefetched day the user has now navigated to).
	 * @param {Temporal.PlainDate} date
	 * @param {number} [priority=0] 0 = needed now (on screen); k = k days from the day on screen
	 */
	request(date, priority = 0) {
		const config = this.config;
		// (a day the first part of a horizon doesn't hold waits for the whole: the page then asks again)
		if (!config?.horizon || !inHorizonWindow(config.horizon, date))
			return;
		const key = isoKey(date);
		const asked = this.pending.get(key);
		if (asked !== undefined) {
			// bump when it got more urgent, or when the user came back to it (needed now, but another day was
			// asked for as "now" since) - not on every repeated ask within the same render
			if (priority < asked || (priority === 0 && key !== this.lastNow)) {
				this.pending.set(key, Math.min(asked, priority));
				if (this.ahead.has(key))
					this._start(date, key);
				else
					this._send({ type: "bump", gen: this.gen, date: key, priority });
				if (priority === 0) this.lastNow = key;
			}
			return;
		}
		this.pending.set(key, priority);
		if (priority === 0) this.lastNow = key;

		if (!visibleSunriseStoreLoaded()) {
			// asked before the stored ones were read: a day stored from these data needs no tracing
			const gen = this.gen;
			loadVisibleSunriseStore().then(() => {
				if (gen !== this.gen || this.pending.get(key) === undefined)
					return;
				if (takeStoredVisibleSunrise(config, date)) {
					this.pending.delete(key);
					this.onResult(date);
					this._sendAhead();
				} else {
					this._start(date, key);
				}
			});
			return;
		}
		this._start(date, key);
	}

	/**
	 * Has a pending date computed: at once when it is needed now or nothing else is, else once that is so (_sendAhead).
	 * @param {Temporal.PlainDate} date @param {string} key
	 */
	_start(date, key) {
		const priority = this.pending.get(key) ?? 0;
		if (priority > 0 && this.busy) {
			this.ahead.set(key, date);
			return;
		}
		this.ahead.delete(key);
		this._compute(date, key, priority);
	}

	/** Sends the dates asked for ahead, unless a day needed now is still being computed. */
	_sendAhead() {
		if (this.busy)
			return;
		for (const [key, date] of [...this.ahead])
			this._start(date, key);
	}

	/** @param {Temporal.PlainDate} date @param {string} key @param {number} priority */
	_compute(date, key, priority) {
		const config = /** @type {ZemanimConfig} */ (this.config);
		// The provider is a closure and can't be posted; send its results for the days around this one
		if (!this.chains.has(key) && !this.averaged.has(key)) {
			const rule = this.selector._sunriseRule(date, this.geo, config.horizon, config.visibleOptions ?? {});
			if (rule) {
				rule.next(); // original sharp forecast
				this.chains.set(key, {rule,request:{}});
			}
		}
		const request = this.chains.get(key)?.request;
		const average = request?.average || this.averaged.has(key);
		const provider = average ? config.atmosphereProvider?.monthly : request?.spec ? null : config.atmosphereProvider;
		const table = provider
			? snapshotProvider(provider, this.geo, date.subtract({ days: 1 }), 3)
			: {};
		this._send({ type: "compute", gen: this.gen, date: key, table, priority, ...request, ...(average ? { average } : {}) });
	}

	/**
	 * Ask for the days around `date` (nearest first), once nothing needed now is left, so navigating to them is
	 * instant. Already-cached days aren't asked again (the caller's cache check happens in getNetz;
	 * here we skip only what's pending - results for cached days are cheap and simply ignored).
	 * @param {Temporal.PlainDate} date @param {number} [radius=7] days on each side
	 * @param {(date: Temporal.PlainDate) => boolean} [isCached] skip days that are already known
	 */
	prefetchAround(date, radius = 7, isCached = () => false) {
		for (let k = 1; k <= radius; k++)
			for (const d of [date.add({ days: k }), date.subtract({ days: k })])
				if (!isCached(d))
					this.request(d, k);
	}

	/** A day will be asked for once the place's data are there: the workers start and load meanwhile. */
	warm() {
		this.slot.warm();
	}

	/** Whether a day needed now (not prefetched) is still being computed. */
	get busy() {
		return [...this.pending.values()].some(priority => priority === 0);
	}

	/** Gives up this client's place in the shared worker (which keeps running for others until it is idle). */
	terminate() {
		this.pending.clear();
		this.ahead.clear();
		this.chains.clear();
		this.slot.release();
	}

	/** @param {Record<string, any>} message */
	_send(message) {
		try {
			this.slot.send(message);
		} catch (e) {
			// worker unavailable or crashed: nothing will answer these, so don't wait for them
			console.warn("Visible sunrise worker unavailable", e);
			this.pending.clear();
			this.ahead.clear();
			this.chains.clear();
			this.onLost();
		}
	}
}
