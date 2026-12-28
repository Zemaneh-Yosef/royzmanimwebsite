// @ts-check
/**
 * visible-horizon-client.js — the page's side of the shared worker (visible-horizon-worker.js, see there for why
 * it exists and the protocol), shared by every job:
 *   - sunrise: VisibleSunriseClient (visible-sunrise-client.js) registers a slot and sends its messages through here
 *   - moon: requestMoon() (used by the Birkat Halevana card, features/levanaWeb.js)
 *   - netz: requestNetzPoints() (where each day's netz and visible sunset are seen from, for their forecast: netz-air.js)
 * One worker runs both; a vantage set traced whole (every point's whole horizon: fullHorizons) is shared out among
 * more, up to a core each but the page's own, as the apps share each sunrise's rays out among the cores (workers share
 * no memory, so here whole vantage points): each worker holds only every k-th point (so the set is held about once in
 * all), answers the best sunrise of its points, and the page takes the best of the answers, the time tracing every
 * point gives. Each worker takes the day on screen first, as before.
 *
 * The workers start on the first use and are terminated after IDLE_MS with nothing queued or running. That loses
 * nothing: answers are already cached on the main thread (setCachedVisibleSunrise for sunrise, LevanaCard.results
 * for the moon). The next request starts a new worker, which first gets the latest config of every sunrise slot
 * again (the moon needs none: each moon request carries its own refraction data).
 *
 * No settings or storage in here: pages that must never follow visitor settings (the Hazon Yosef calendar) use it.
 */

import { spawnWorker } from "../misc/worker.js";
import { eventSpots } from "./event-spots.js";

/** @typedef {import("./visible-horizon-worker.js").HorizonAnswer} HorizonAnswer */
/** @typedef {import("./visible-horizon-worker.js").MoonMessage} MoonMessage */
/** @typedef {import("./visible-sunrise-worker.js").SunriseAnswer} SunriseAnswer */
/** @typedef {import("../print/weekly/moon-birkat-worker.js").MonthResult} MonthResult */

/** No client's slot (they count from 1): a message for it only has a worker load the sunrise job */
const NO_SLOT = 0;
/** How long the worker may sit with nothing to do before it is terminated */
export const IDLE_MS = 30_000;
/** After the worker crashed, starting another is refused for this long (so a render loop can't spawn crash after crash) */
const RETRY_AFTER_CRASH_MS = 60_000;

/**
 * A sunrise client's registration.
 * @typedef {Object} Slot
 * @property {Record<string, any> | null} init its latest init message (whole), re-sent to every new worker unless split
 * @property {Worker[] | null} [to] its config split among these workers, each with its share (sendInit); null: whole on every worker
 * @property {(answer: SunriseAnswer) => void} onAnswer
 * @property {() => number} pendingCount how many dates it is waiting for
 * @property {() => void} onWorkerLost the worker crashed: forget what was pending
 */

/**
 * The workers: the first runs the moon and sunrise jobs; the rest, started with the first config with a vantage set
 * traced whole, a share of its points (see the header). `sunrise`: how many sunrise answers it owes.
 * @type {{ w: Worker, sunrise: number }[]}
 */
let workers = [];
/**
 * The sunrises waiting ("slot:gen:date"): the workers asked, how many answers are still due, the best so far, and
 * whether a share failed (the earliest of the others may then not be the earliest) or had a ray held (visible-sunrise-worker.js)
 * @type {Map<string, { to: Worker[], left: number, ms: number, rank?: number, winner?: SunriseAnswer, failed?: true, held?: true }>}
 */
const waiting = new Map();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let idleTimer;
let crashedAt = -Infinity;
let nextSlot = 1;
let nextMoonId = 1;
/** @type {Map<number, Slot>} */
const slots = new Map();
/** @type {Map<number, { resolve: (result: MonthResult) => void, reject: (error: Error) => void }>} */
const moonPending = new Map();

let nextNetzId = 1;
/** @type {Map<number, { resolve: (points: import("./netz-points.js").NetzPoints) => void, reject: (error: Error) => void }>} */
const netzPending = new Map();

/** @type {() => Worker} replaceable for tests */
let createWorker = () => spawnWorker(new URL("./visible-horizon-worker.js", import.meta.url));

/** How many workers sunrise days may be spread over: a core each, but the page's own (replaceable for tests) */
let maxWorkers = () => Math.max(1, ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 1) - 1);

/** @param {() => Worker} factory @param {number} [most] how many workers at most (default: the cores but one) */
export function setWorkerFactory(factory, most) {
	createWorker = factory;
	if (most !== undefined) maxWorkers = () => most;
}

/** Whether a worker is running (for tests / diagnostics). */
export function isWorkerRunning() {
	return workers.length > 0;
}

/** How many workers are running (for tests / diagnostics). */
export function workerCount() {
	return workers.length;
}

function outstanding() {
	let n = moonPending.size + netzPending.size;
	for (const slot of slots.values()) n += slot.pendingCount();
	return n;
}

/** Called whenever something was answered or abandoned: starts the idle countdown when nothing is left */
function checkIdle() {
	clearTimeout(idleTimer);
	if (!workers.length || outstanding() > 0)
		return;
	idleTimer = setTimeout(() => {
		if (workers.length && outstanding() === 0)
			stopWorkers();
	}, IDLE_MS);
}

function stopWorkers() {
	clearTimeout(idleTimer);
	for (const { w } of workers) w.terminate();
	workers = [];
	waiting.clear();
}

/** @param {unknown} reason */
function workerLost(reason) {
	console.error("Visible horizon worker failed", reason);
	stopWorkers();
	crashedAt = Date.now();
	const error = reason instanceof Error ? reason : new Error("The visible horizon worker failed");
	for (const { reject } of [...moonPending.values()]) reject(error);
	moonPending.clear();
	for (const { reject } of [...netzPending.values()]) reject(error);
	netzPending.clear();
	for (const slot of slots.values()) slot.onWorkerLost();
}

/**
 * Starts a worker and gives it every sunrise slot's latest config. Throws where workers can't be started.
 * @returns {{ w: Worker, sunrise: number }}
 */
function startWorker() {
	if (Date.now() - crashedAt < RETRY_AFTER_CRASH_MS)
		throw new Error("The visible horizon worker failed recently");
	const w = createWorker();
	const entry = { w, sunrise: 0 };
	workers.push(entry);
	w.addEventListener("message", (/** @type {MessageEvent<HorizonAnswer>} */ event) => {
		if (!workers.includes(entry)) return;
		const answer = event.data;
		if (answer.job === "sunrise") {
			const key = `${answer.slot}:${answer.gen}:${answer.date}`, day = waiting.get(key);
			if (!day || !day.to.includes(w)) return;
			entry.sunrise = Math.max(0, entry.sunrise - 1);
			// the earliest sunrise any share saw (NaN: none saw it rise)
			if (Number.isFinite(answer.ms) && (!(answer.ms >= day.ms) ||
				(answer.ms === day.ms && day.to.indexOf(w) < day.rank))) {
				day.ms = answer.ms;
				day.rank = day.to.indexOf(w);
				day.winner = answer;
			}
			if (answer.failed) day.failed = true;
			if (answer.held) day.held = true;
			if (--day.left > 0) return;
			waiting.delete(key);
			slots.get(answer.slot)?.onAnswer({ job: "sunrise", slot: answer.slot, gen: answer.gen, date: answer.date,
				...(day.failed ? { ms: NaN, failed: true } : day.held && Number.isNaN(day.ms) ? { ms: NaN, held: true } : { ms: day.ms, eye:day.winner?.eye, angle:day.winner?.angle }) });
		} else if (answer.job === "moon") {
			const pending = moonPending.get(answer.id);
			if (pending) {
				moonPending.delete(answer.id);
				if (answer.result) pending.resolve(answer.result);
				else pending.reject(Object.assign(new Error(answer.superseded ? "Replaced by a newer request" : answer.error ?? "No result"),
					{ superseded: answer.superseded === true }));
			}
		} else if (answer.job === "netz") {
			const pending = netzPending.get(answer.id);
			if (pending) {
				netzPending.delete(answer.id);
				if (answer.points) pending.resolve(answer.points);
				else pending.reject(new Error(answer.error ?? "No result"));
			}
		}
		checkIdle();
	});
	w.addEventListener("error", (e) => { if (workers.includes(entry)) workerLost(e); });
	// the configs every worker has whole; a split one is shared out again where it is used (workersForDay)
	for (const [slot, { init }] of slots)
		if (init && !splittable(init)) w.postMessage({ ...init, job: "sunrise", slot });
	return entry;
}

/**
 * The first worker, started if need be. Throws where workers can't be started.
 * @returns {Worker}
 */
function ensureWorker() {
	clearTimeout(idleTimer);
	return (workers[0] ?? startWorker()).w;
}

/** Starts workers until there are `most`, or one can't be started. @param {number} most */
function startWorkers(most) {
	while (workers.length < most) {
		try {
			startWorker();
		} catch (e) {
			console.warn("Another visible horizon worker could not start", e);
			break;
		}
	}
}

/**
 * Whether a config's horizon is shared out among the workers: a vantage set traced whole. An older set (cut horizons)
 * is not: which of its points are traced depends on all of them.
 * @param {Record<string, any> | null} init
 */
function splittable(init) {
	const set = init?.horizon;
	return !!(set && !Array.isArray(set) && set.fullHorizons && set.points?.length > 1);
}

/**
 * Gives a slot's config to the workers. A vantage set traced whole is split: the workers started up to maxWorkers() (one
 * that fails to start is not missed: the set is shared among the others) and each given the points i, i + k, ... (every
 * k-th, so each share has points from all over the set's order, best-placed first, alike); the rest whole to every worker.
 * Only the points kept for sunrise are shared out: the workers compute no other event.
 * @param {number} id @param {Slot} slot
 */
function sendInit(id, slot) {
	const init = slot.init;
	if (!init) return;
	ensureWorker();
	if (!splittable(init)) {
		slot.to = null;
		for (const e of workers) e.w.postMessage({ ...init, job: "sunrise", slot: id });
		return;
	}
	const points = eventSpots(init.horizon, "sunrise");
	startWorkers(Math.min(maxWorkers(), points.length));
	// a worker started for a set with more points than this one gets none, and lets go of what it held
	const k = Math.min(workers.length, Math.max(1, points.length)), used = workers.slice(0, k);
	for (const e of workers.slice(k)) e.w.postMessage({ job: "sunrise", slot: id, type: "drop" });
	slot.to = used.map(e => e.w);
	used.forEach((e, i) => e.w.postMessage({ ...init, job: "sunrise", slot: id,
		horizon: { ...init.horizon, points: points.filter((/** @type {unknown} */ _, /** @type {number} */ j) => j % k === i) } }));
}

/**
 * The workers a new sunrise goes to: a split config's (shared out again first if they were stopped since); else the
 * one owing the fewest answers.
 * @param {number} id @param {Slot} slot
 * @returns {{ w: Worker, sunrise: number }[]}
 */
function workersForDay(id, slot) {
	ensureWorker();
	if (splittable(slot.init)) {
		if (!slot.to?.every(w => workers.some(e => e.w === w))) sendInit(id, slot);
		const to = /** @type {Worker[]} */ (slot.to);
		return workers.filter(e => to.includes(e.w));
	}
	let best = workers[0];
	for (const e of workers) if (e.sunrise < best.sunrise) best = e;
	return [best];
}

/**
 * Forgets a slot's waiting sunrises (the workers drop them on its init or drop), and what the workers owed for them.
 * @param {number} id
 */
function forget(id) {
	for (const [key, day] of [...waiting])
		if (key.startsWith(`${id}:`)) {
			waiting.delete(key);
			for (const w of day.to) { const e = workers.find(x => x.w === w); if (e) e.sunrise = Math.max(0, e.sunrise - 1); }
		}
}

/**
 * Registers a sunrise client; returns its handle. Starts the worker if need be (throws where it can't).
 * @param {{ onAnswer: (answer: SunriseAnswer) => void, pendingCount: () => number, onWorkerLost: () => void }} handlers
 */
export function registerSunriseSlot(handlers) {
	const id = nextSlot++;
	slots.set(id, { init: null, to: null, ...handlers });
	try {
		ensureWorker();
	} catch (e) {
		slots.delete(id);
		throw e;
	}
	checkIdle();
	return {
		/**
		 * Posts a sunrise message (init, compute, bump) for this slot. An init is remembered and given to the workers
		 * (sendInit: split, or whole to every worker and to later ones); a compute to the workers workersForDay() picks;
		 * a repeat compute or a bump to the ones that have that day.
		 * @param {Record<string, any>} message
		 */
		send(message) {
			const slot = slots.get(id);
			if (!slot) return;
			const out = { ...message, job: "sunrise", slot: id };
			if (message.type === "init") {
				slot.init = message;
				forget(id);                                   // the days asked before were for the old config: the workers drop them
				sendInit(id, slot);
			} else if (message.type === "compute" || message.type === "bump") {
				const key = `${id}:${message.gen}:${message.date}`, day = waiting.get(key);
				if (day) {
					for (const w of day.to) w.postMessage(out);   // a repeat: raises the waiting day (a compute adds its specs)
				} else if (message.type === "compute") {
					const to = workersForDay(id, slot);
					waiting.set(key, { to: to.map(e => e.w), left: to.length, ms: NaN });
					for (const e of to) {
						e.sunrise++;
						e.w.postMessage(out);
					}
				}
			}
			checkIdle();
		},
		/** Starts the workers a config's vantage set will be split among, before there is one: they load meanwhile */
		warm() {
			startWorkers(maxWorkers());
			for (const { w } of workers) w.postMessage({ job: "sunrise", slot: NO_SLOT, type: "drop" });
			checkIdle();
		},
		/** Forgets the slot (and tells the workers to drop its engine) */
		release() {
			if (!slots.delete(id)) return;
			forget(id);
			for (const e of workers) e.w.postMessage({ job: "sunrise", slot: id, type: "drop" });
			checkIdle();
		}
	};
}

/**
 * Asks where each date's netz and visible sunset are seen from (netz-points.js netzPoints).
 * @param {import("../core/refraction-snapshot.js").Horizon} horizon @param {number} lat @param {number} lon
 * @param {string[]} dates ISO
 * @returns {Promise<import("./netz-points.js").NetzPoints>}
 */
export function requestNetzPoints(horizon, lat, lon, dates) {
	return new Promise((resolve, reject) => {
		const id = nextNetzId++;
		try {
			const w = ensureWorker();
			netzPending.set(id, { resolve, reject });
			w.postMessage({ job: "netz", id, horizon, lat, lon, dates });
		} catch (e) {
			netzPending.delete(id);
			reject(e);
		}
	});
}

/**
 * Asks for a month of Birkat Halevana (see moon-birkat-worker.js). A newer request with the same `key` replaces
 * an older one still waiting in the worker's queue; the older promise then rejects with `superseded: true`.
 * @param {string} key place + year + month
 * @param {import("../print/weekly/worker.js").RefractionInit | null} init
 * @param {import("../print/weekly/moon-birkat-worker.js").birkatWorkerParam} params
 * @returns {Promise<MonthResult>}
 */
export function requestMoon(key, init, params) {
	return new Promise((resolve, reject) => {
		const id = nextMoonId++;
		try {
			const w = ensureWorker();
			moonPending.set(id, { resolve, reject });
			/** @type {MoonMessage} */
			const message = { job: "moon", type: "compute", id, key, init, params };
			w.postMessage(message);
		} catch (e) {
			moonPending.delete(id);
			reject(e);
		}
	});
}
